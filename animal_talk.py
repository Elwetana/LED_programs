"""HTTP adapter for the Animal Talk controller source."""

import json
import re
import unicodedata
from http import HTTPStatus

import zmq


ACTIONS = {
    "/animal_talk/" + action: action
    for action in ("start", "join", "status", "tap", "tap/1", "tap/2", "leave", "show", "teach",
                   "vocabulary", "demo", "play", "different_lesson", "intro", "cancel", "report")
}
TOOL_COMMANDS = {
    "/animal_talk/join_info": "join_info",
    "/animal_talk/calibration/palette": "calibration_palette",
    "/animal_talk/calibration/preview": "calibration_preview",
    "/animal_talk/calibration/stop": "calibration_stop",
    "/animal_talk/admin/status": "admin_status",
    "/animal_talk/admin/reset": "admin_reset",
    "/animal_talk/admin/grant": "admin_grant",
    "/animal_talk/admin/super_tap": "admin_super_tap",
}
SESSION = re.compile(r"[0-9a-f]{32}")
ACTION_ID = re.compile(r"[0-9a-f]{16}")
EVENTS_ROUTE = re.compile(r"/animal_talk/events/([0-9a-f]{32})")
CLUE_KEY = re.compile(r"[a-z0-9_-]{1,23}")
WORD_ROUTE = re.compile(r"/animal_talk/word/([A-Za-z0-9_-]{1,23})")
COLOUR_PAIR = re.compile(r"[0-9a-fA-F]{6} [0-9a-fA-F]{6}")
CONTROLLER = "tcp://127.0.0.1:5557"
UPDATES = "tcp://127.0.0.1:5558"

RESULT_STATUS = {
    "ok": HTTPStatus.OK,
    "ignored": HTTPStatus.OK,
    "pending": HTTPStatus.OK,
    "complete": HTTPStatus.OK,
    "cancelled": HTTPStatus.OK,
    "invalid": HTTPStatus.BAD_REQUEST,
    "full": HTTPStatus.CONFLICT,
    "join_required": HTTPStatus.CONFLICT,
    "waiting_for_players": HTTPStatus.CONFLICT,
    "wrong_phase": HTTPStatus.CONFLICT,
    "busy": HTTPStatus.CONFLICT,
    "all_learned": HTTPStatus.CONFLICT,
    "no_round": HTTPStatus.CONFLICT,
    "no_alternative": HTTPStatus.CONFLICT,
    "word_not_learned": HTTPStatus.NOT_FOUND,
    "clue_not_found": HTTPStatus.NOT_FOUND,
    "no_clue": HTTPStatus.CONFLICT,
    "no_intro": HTTPStatus.CONFLICT,
}


def _controller_request(message):
    # Each HTTP handler owns its socket and drops it on timeout.
    try:
        with zmq.Context.instance().socket(zmq.REQ) as socket:
            socket.linger = 0
            socket.immediate = 1
            socket.sndtimeo = 300
            socket.rcvtimeo = 300
            socket.connect(CONTROLLER)
            socket.send_string(message)
            return socket.recv_json()
    except zmq.ZMQError:
        return {"result": "unavailable"}


def _action_request(handler, action, token):
    action_id = handler.headers.get("X-Animal-Talk-Action")
    if action_id is None:
        return _controller_request(f"{action} {token}")
    if not ACTION_ID.fullmatch(action_id):
        return {"result": "invalid"}
    return _controller_request(f"{action} {token} {action_id}")


def serve_get(handler):
    route = EVENTS_ROUTE.fullmatch(handler.path)
    if route is None:
        return False

    handler.quiet_request = True
    handler.close_connection = True
    try:
        with zmq.Context.instance().socket(zmq.SUB) as subscriber:
            subscriber.linger = 0
            subscriber.subscribe(route[1].encode("ascii"))
            subscriber.connect(UPDATES)
            handler.send_response(HTTPStatus.OK)
            handler.send_header("Content-Type", "text/event-stream")
            handler.send_header("Cache-Control", "no-store")
            handler.end_headers()
            handler.connection.settimeout(5)
            client = handler.connection.fileno()
            poller = zmq.Poller()
            poller.register(client, zmq.POLLIN)
            poller.register(subscriber, zmq.POLLIN)
            while True:
                if client in dict(poller.poll()):
                    break
                _, state = subscriber.recv_multipart()
                handler.wfile.write(b"data: " + state + b"\n\n")
                handler.wfile.flush()
    except (OSError, zmq.ZMQError):
        pass
    return True


def _serve_tool(handler, command):
    preview = command == "calibration_preview"
    expected_length = "13" if preview else "0"
    if handler.headers.get("Content-Length", "0") != expected_length:
        handler.close_connection = True
        _reply(handler, HTTPStatus.BAD_REQUEST, {"result": "invalid"})
        return
    if preview:
        colours = handler.rfile.read(13).decode("ascii", errors="replace")
        if not COLOUR_PAIR.fullmatch(colours):
            _reply(handler, HTTPStatus.BAD_REQUEST, {"result": "invalid"})
            return
        command += " " + colours

    _reply_result(handler, _controller_request(command))


def _serve_join_answer(handler):
    length = handler.headers.get("Content-Length", "")
    if not re.fullmatch(r"[0-9]{1,3}", length) or not 1 <= int(length) <= 512:
        handler.close_connection = True
        _reply_result(handler, {"result": "invalid"})
        return
    try:
        data = json.loads(handler.rfile.read(int(length)))
    except (ValueError, UnicodeError):
        _reply_result(handler, {"result": "invalid"})
        return

    if not isinstance(data, dict):
        _reply_result(handler, {"result": "invalid"})
        return
    token, answer = data.get("session"), data.get("answer")
    if not isinstance(token, str) or not SESSION.fullmatch(token) or not isinstance(answer, str):
        _reply_result(handler, {"result": "invalid"})
        return

    letters = unicodedata.normalize("NFD", answer.casefold())
    key = "".join(c for c in letters if not c.isspace() and not unicodedata.category(c).startswith("M"))
    if not CLUE_KEY.fullmatch(key):
        _reply_result(handler, {"result": "clue_not_found"})
        return
    _reply_result(handler, _action_request(handler, f"join:{key}", token))


def serve_post(handler):
    """Return whether this request belonged to Animal Talk."""
    if handler.path == "/animal_talk/join_answer":
        _serve_join_answer(handler)
        return True

    tool = TOOL_COMMANDS.get(handler.path)
    if tool:
        _serve_tool(handler, tool)
        return True

    word = WORD_ROUTE.fullmatch(handler.path)
    action = "word:" + word[1] if word else ACTIONS.get(handler.path)
    if action is None:
        return False

    length = handler.headers.get("Content-Length", "")
    if length != "32":
        handler.close_connection = True
        _reply(handler, HTTPStatus.BAD_REQUEST, {"result": "invalid"})
        return True
    token = handler.rfile.read(32).decode("ascii", errors="replace")
    if SESSION.fullmatch(token) is None:
        _reply(handler, HTTPStatus.BAD_REQUEST, {"result": "invalid"})
        return True

    if action == "report":
        # Reports are available to joined players through the existing controller API.
        result = _controller_request(f"status {token}")
        if result["result"] == "ok":
            result = _controller_request("report")
    else:
        result = _action_request(handler, action, token)

    if action == "status" and result["result"] == "ok":
        handler.quiet_request = True
    _reply_result(handler, result)
    return True


def _reply_result(handler, result):
    _reply(handler, RESULT_STATUS.get(result["result"], HTTPStatus.SERVICE_UNAVAILABLE), result)


def _reply(handler, status, result):
    body = json.dumps(result).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)

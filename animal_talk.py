"""HTTP adapter for the Animal Talk controller source."""

import json
import re
from http import HTTPStatus

import zmq


ACTIONS = {
    "/animal_talk/" + action: action
    for action in ("start", "join", "status", "tap", "leave", "show", "teach", "vocabulary", "demo", "play", "cancel", "report")
}
CALIBRATION = {
    "/animal_talk/calibration/palette": "calibration_palette",
    "/animal_talk/calibration/preview": "calibration_preview",
    "/animal_talk/calibration/stop": "calibration_stop",
}
SESSION = re.compile(r"[0-9a-f]{32}")
WORD_ROUTE = re.compile(r"/animal_talk/word/([A-Za-z0-9_-]{1,23})")
COLOUR_PAIR = re.compile(r"[0-9a-fA-F]{6} [0-9a-fA-F]{6}")
CONTROLLER = "tcp://127.0.0.1:5557"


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


def _serve_calibration(handler, command):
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

    result = _controller_request(command)
    status = {
        "ok": HTTPStatus.OK,
        "busy": HTTPStatus.CONFLICT,
        "invalid": HTTPStatus.BAD_REQUEST,
    }.get(result["result"], HTTPStatus.SERVICE_UNAVAILABLE)
    _reply(handler, status, result)


def serve_command(handler):
    """Return whether this request belonged to Animal Talk."""
    calibration = CALIBRATION.get(handler.path)
    if calibration:
        _serve_calibration(handler, calibration)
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
        result = _controller_request(f"{action} {token}")

    status = {
        "ok": HTTPStatus.OK,
        "ignored": HTTPStatus.OK,
        "pending": HTTPStatus.OK,
        "complete": HTTPStatus.OK,
        "cancelled": HTTPStatus.OK,
        "invalid": HTTPStatus.BAD_REQUEST,
        "full": HTTPStatus.CONFLICT,
        "join_required": HTTPStatus.CONFLICT,
        "leader_only": HTTPStatus.FORBIDDEN,
        "waiting_for_players": HTTPStatus.CONFLICT,
        "wrong_phase": HTTPStatus.CONFLICT,
        "busy": HTTPStatus.CONFLICT,
        "all_learned": HTTPStatus.CONFLICT,
        "no_round": HTTPStatus.CONFLICT,
        "word_not_learned": HTTPStatus.NOT_FOUND,
        "audio_unavailable": HTTPStatus.SERVICE_UNAVAILABLE,
        "unavailable": HTTPStatus.SERVICE_UNAVAILABLE,
    }[result["result"]]
    _reply(handler, status, result)
    return True


def _reply(handler, status, result):
    body = json.dumps(result).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)

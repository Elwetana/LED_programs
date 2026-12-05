"""HTTP adapter for the Animal Talk controller source."""

import json
import re
from http import HTTPStatus

import zmq


ACTIONS = {
    "/animal_talk/" + action: action
    for action in ("start", "join", "status", "tap", "leave", "demo", "tryout", "play", "report")
}
SESSION = re.compile(r"[0-9a-f]{32}")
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


def serve_command(handler):
    """Return whether this request belonged to Animal Talk."""
    action = ACTIONS.get(handler.path)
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

"""HTTP adapter for the Animal Talk controller source."""

import json
import re
from http import HTTPStatus

import zmq


ACTIONS = {"/animal_talk/" + action: action for action in ("join", "tap", "leave")}
SESSION = re.compile(r"[0-9a-f]{32}")
CONTROLLER = "tcp://127.0.0.1:5557"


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

    try:
        # Each threaded HTTP request owns its socket and drops it on timeout.
        with zmq.Context.instance().socket(zmq.REQ) as socket:
            socket.linger = 0
            socket.immediate = 1
            socket.sndtimeo = 300
            socket.rcvtimeo = 300
            socket.connect(CONTROLLER)
            socket.send_string(f"{action} {token}")
            result = socket.recv_json()
    except zmq.ZMQError:
        _reply(handler, HTTPStatus.SERVICE_UNAVAILABLE, {"result": "unavailable"})
        return True

    status = {
        "ok": HTTPStatus.OK,
        "invalid": HTTPStatus.BAD_REQUEST,
        "full": HTTPStatus.CONFLICT,
        "join_required": HTTPStatus.CONFLICT,
        "audio_unavailable": HTTPStatus.SERVICE_UNAVAILABLE,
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

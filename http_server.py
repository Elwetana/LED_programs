#!/usr/bin/python3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import socket
import argparse
import logging
import json
import sys
import os
import os.path
import re
import zmq

import animal_talk
import tree_painter
from typing import Dict, List
from urllib.parse import unquote

logger = logging.getLogger(__name__)


class LEDHttpServerClass(ThreadingHTTPServer):
    broadcaster: zmq.Socket
    config_path: str
    state: Dict[str, str]

    def __init__(self, server_address, handler_class):
        super().__init__(server_address, handler_class)
        self.state = {"source": "embers", "color": "#FFFFFF", "mode": ""}
        self.source_adapters = {
            "paint": tree_painter.TreePainter(),
            "animal_talk": animal_talk,
        }

    def publish(self, message):
        self.broadcaster.send_string(message)
        logger.info("ZMQ message sent: %s", message)


class LEDHttpHandler(BaseHTTPRequestHandler):

    server: LEDHttpServerClass
    quiet_request = False

    def serve_index(self):
        with open("http/index.html", encoding="utf-8") as file:
            page = file.read()
        system_info = self.get_sys_info() if sys.platform == "linux" else ""
        state = json.dumps(self.server.state).replace("<", "\\u003c")
        page = page.replace("{{systeminfo}}", system_info).replace("{{state}}", state)
        self.wfile.write(page.encode("utf-8"))

    def change_source(self):
        payload = (self.path[len("/source/"):]).upper()
        msg = "LED SOURCE %s" % payload
        self.server.publish(msg)
        self.wfile.write('{"result":"ok"}'.encode())
        source_args = payload.split("?")
        source = source_args[0].lower()
        self.server.state.update(source=source, mode="")
        if len(source_args) > 1:
            self.server.state["color"] = "#" + source_args[1]
        activate = getattr(self.server.source_adapters.get(source), "activate", None)
        if activate is not None:
            activate()

    def send_message(self):
        payload = self.path[len("/msg/"):]
        msg = "LED MSG %s" % payload
        self.server.publish(msg)
        self.wfile.write('{"result":"ok"}'.encode())
        command, _, value = payload.partition("?")
        if command == "mode":
            self.server.state["mode"] = unquote(value)
        elif command == "color" and re.fullmatch(r"[0-9a-fA-F]{6}", value):
            self.server.state["color"] = "#" + value.upper()


    def serve_config(self):
        if "?" not in self.path:
            d = self.get_config()
            d["result"] = "ok"
            s = json.dumps(d)
            self.wfile.write(s.encode())
        else:
            d = self.save_config(self.path[8:])
            s = json.dumps(d)
            if "result" in d and d["result"] == "ok":
                self.server.publish("LED RELOAD COLOR")
            self.wfile.write(s.encode())

    def serve_file(self, is_binary):
        file_name = "http%s" % self.path
        if os.path.exists(file_name):
            if is_binary:
                f = open(file_name, 'rb')
                self.wfile.write(f.read())
            else:
                f = open(file_name, 'r', encoding="utf-8")
                self.wfile.write(f.read().encode())
        else:
            self.wfile.write("FILE NOT FOUND".encode())
            logger.warning("File not found: %s" % file_name)


    def log_request(self, code="-", size="-"):
        if code != 200 or not self.quiet_request:
            super().log_request(code, size)

    def serve_source_request(self, method):
        self.quiet_request = False
        for adapter in self.server.source_adapters.values():
            serve = getattr(adapter, method, None)
            if serve is not None and serve(self):
                return True
        return False

    def do_POST(self):
        if not self.serve_source_request("serve_post"):
            self.send_error(404)

    def do_GET(self):
        if self.serve_source_request("serve_get"):
            return

        # Send headers
        self.send_response(200)
        is_binary = False
        if len(self.path) > 3 and self.path[-2:] == 'js':
            self.send_header("Content-Type", "text/javascript; charset=UTF-8")
        elif self.path.endswith(".css"):
            self.send_header("Content-Type", "text/css; charset=UTF-8")
        elif len(self.path) > 4 and self.path[-3:] == 'svg':
            self.send_header("Content-Type", "image/svg+xml")
        elif len(self.path) > 4 and self.path[-3:] == 'png':
            self.send_header("Content-Type", "image/png")
            is_binary = True
        else:
            self.send_header("Content-Type", "text/html; charset=UTF-8")
        self.end_headers()

        # Serve requests
        if self.path == "/favicon.ico":
            f = open("http/favicon.ico", 'rb')
            self.wfile.write(f.read())
        elif self.path == "/":
            self.serve_index()
        elif self.path[0:7] == "/source":
            self.change_source()
        elif self.path[0:4] == "/msg":
            self.send_message()
        elif self.path[0:7] == "/config":
            self.serve_config()
        else:
            self.serve_file(is_binary)

    @staticmethod
    def get_sys_info():
        fproc = open("/proc/loadavg")
        proc = fproc.readline().split(" ")
        proc_info = "<tr><td>CPU Load:</td>"
        proc_info += "<td>" + "</td><td>".join(proc[0:3]) + "</td></tr>\n"
        ftemp = open("/sys/class/thermal/thermal_zone0/temp")
        temp_info = "<tr><td colspan=4>CPU temperature: %s°C</td></tr>\n" % (int(ftemp.readline()) / 1000)
        return "<table>\n" + proc_info + temp_info + "</table>\n"


    def get_config(self):
        if not os.path.exists(self.server.config_path):
            return {"error": "config file not found"}
        d: Dict[str, Dict[int, Dict[str, str]]] = {}
        with open(self.server.config_path, "r") as fc:
            ll = fc.readlines()
        i = 0
        while ll[i][0] == ";" or ll[i][0] == "#":  # skip comments in beginning of file
            i += 1
        while i < len(ll):
            name = ll[i][0:ll[i].index(" ")]
            i += 1
            if len(ll[i]) > 0 and ll[i][0] == "#":  # this is commented config line, we want to put it in dictionary
                d[name] = {}
                color_comments = ll[i][1:].strip().split('-')
                for cc in color_comments:
                    if ':' not in cc:
                        print("ERROR in comment %s." % cc)
                        continue
                    ii = cc.index(":")
                    n = int(cc[0:ii])
                    c = cc[cc.index(":") + 1:]
                    d[name][n] = {"comment": c}
                i += 1
                colors = re.split(" +", ll[i].strip())
                j = 0
                n = 0
                while True:
                    if n not in d[name]:
                        d[name][n] = {}
                    d[name][n]["color"] = colors[j]
                    if j == len(colors) - 1:
                        break
                    grad_len = int(colors[j + 1])
                    if grad_len == 0:
                        n += 1
                    elif grad_len == 1:
                        n += 1
                    elif j + 3 == len(colors):
                        n += grad_len - 1
                    elif int(colors[j + 3]) == 0:
                        n += grad_len - 1
                    else:
                        n += grad_len
                    j += 2
            elif len(ll[i]) > 0 and ll[i][0] == ";":  # this is commented config line, we want to skip
                i += 1
            i += 1
        return d

    def save_config(self, s):
        if not os.path.exists(self.server.config_path):
            return {"error": "config file not found"}
        aa = s[0:-1].split("&")
        d: Dict[str, Dict[int, str]] = {}
        for a in aa:
            name_n, col = a.split("=")
            name, n = name_n.split("__")
            if name not in d:
                d[name] = {}
            d[name][int(n)] = col

        # print(d)
        out_lines = []
        with open(self.server.config_path, "r") as fc:
            ll = fc.readlines()
        i = 0
        while ll[i][0] == ";" or ll[i][0] == "#":  # skip comments in beginning of file
            out_lines.append(ll[i])
            i += 1
        while i < len(ll):
            name = ll[i][0:ll[i].index(" ")]
            out_lines.append(ll[i])
            i += 1
            if len(ll[i]) > 0 and ll[i][0] == "#":  # we will update the next line
                if name not in d:
                    return {"error": "name %s not found in config" % name}
                out_lines.append(ll[i])
                i += 1

                # this is the line we shall update
                colors = re.split(" +", ll[i].strip())
                j = 0
                n = 0
                line = ""
                while True:
                    if n not in d[name]:
                        return {"error": "value for color %s not received in source %s" % (n, name)}
                    line += "0x" + d[name][n]
                    if j == len(colors) - 1:
                        break
                    grad_len = int(colors[j + 1])
                    line += " %s " % grad_len
                    if grad_len == 0:
                        n += 1
                    elif grad_len == 1:
                        n += 1
                    elif j + 3 == len(colors):
                        n += grad_len - 1
                    elif int(colors[j + 3]) == 0:
                        n += grad_len - 1
                    else:
                        n += grad_len
                    j += 2
                # print(line)
                out_lines.append(line + "\n")
                i += 1
            elif len(ll[i]) > 0 and ll[i][0] == ";":  # this is commented config line, we want to skip
                out_lines.append(ll[i])
                i += 1
                out_lines.append(ll[i])
                i += 1
            else:
                out_lines.append(ll[i])
                i += 1
        with open(self.server.config_path, "w") as fc2:
            fc2.writelines(out_lines)
        return {"result": "ok"}


class LEDHttpServer:

    serverIP = ""
    serverPort = 80
    timeout = 0.1
    zmqPort = "tcp://*:5556"

    def get_IP_address(self):
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        s.connect(('<broadcast>', 0))
        return s.getsockname()[0]

    def __init__(self, args):
        if args.ip != "default":
            LEDHttpServer.serverIP = args.ip
        else:
            LEDHttpServer.serverIP = self.get_IP_address()
        logger.info("Server address: %s" % LEDHttpServer.serverIP)
        self.server = LEDHttpServerClass((LEDHttpServer.serverIP, LEDHttpServer.serverPort), LEDHttpHandler)
        self.server.timeout = LEDHttpServer.timeout
        self.server.config_path = args.config_path
        logger.warning("Threading HTTP server running")

    def start(self):
        context = zmq.Context()
        self.server.broadcaster = context.socket(zmq.PUB)
        self.server.broadcaster.bind(LEDHttpServer.zmqPort)

        try:
            while True:
                self.server.handle_request()
        except:
            print(sys.exc_info())
            logger.fatal(sys.exc_info())
        logger.warning("Threading HTTP server terminating")


if __name__ == "__main__":
    print("HTTP server class")
    logging.basicConfig(format='%(asctime)s - %(name)s - %(levelname)s: %(message)s',
                        filename='server.log', level=logging.INFO)
    parser = argparse.ArgumentParser(description='HTTP server for controlling LEDs')
    parser.add_argument("-i", "--ip", help='IP address', default="default", type=str)
    parser.add_argument("-c", "--config_path", help="Controller config path", default="d:\\code\\C++\\filter_test\\LED_controller\\config", type=str)
    args = parser.parse_args()
    server = LEDHttpServer(args)
    print("Serving on IP %s" % server.serverIP)
    server.start()
    while True:
        pass

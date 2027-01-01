"""Tests that use real sockets, but only on 127.0.0.1: the speed-test engine against a
local fake server, the port checker against local listeners, and the HTTP API guards."""

import http.client
import http.server
import json
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.setdefault("NETINTEL_HOME", tempfile.mkdtemp(prefix="netintel-test-"))

from netintel import speedtest  # noqa: E402
from netintel.discovery import scan  # noqa: E402


class FakeSpeed(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def do_GET(self):
        n = int(self.path.split("bytes=")[1]) if "bytes=" in self.path else 0
        self.send_response(200)
        self.send_header("Content-Length", str(n))
        self.send_header("Server-Timing", "cfRequestDuration;dur=0.2")
        self.end_headers()
        chunk = b"\0" * 65536
        try:
            while n > 0:
                self.wfile.write(chunk[:min(n, 65536)])
                n -= 65536
        except (ConnectionResetError, BrokenPipeError):
            pass  # the client stops reading when its timed transfer ends

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        while n > 0:
            n -= len(self.rfile.read(min(n, 65536)))
        self.send_response(200)
        self.send_header("Content-Length", "0")
        self.end_headers()


def serve(handler):
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


class TestSpeedEngine(unittest.TestCase):
    def test_transfer_and_latency(self):
        srv = serve(FakeSpeed)
        port = srv.server_address[1]
        with mock.patch.object(speedtest, "_conn", lambda timeout=15: http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)):
            c = speedtest._conn()
            self.assertIsNotNone(speedtest.http_rtt(c))
            down, lat = speedtest._transfer("down", 1.5, 2, None, 0, 1)
            up, _ = speedtest._transfer("up", 1.5, 2, None, 0, 1)
        srv.shutdown()
        self.assertGreater(down, 10)  # loopback is far faster than 10 Mbps
        self.assertGreater(up, 10)
        self.assertTrue(lat, "loaded-latency samples are collected during the transfer")


class TestPortCheck(unittest.TestCase):
    def test_open_closed_and_banner(self):
        srv = socket.socket()
        srv.bind(("127.0.0.1", 0))
        srv.listen()
        port = srv.getsockname()[1]

        def accept():
            while True:
                try:
                    c, _ = srv.accept()
                except OSError:
                    return
                c.sendall(b"SSH-2.0-OpenSSH_5.3\r\n")
                c.close()
        threading.Thread(target=accept, daemon=True).start()
        closed = socket.socket()
        closed.bind(("127.0.0.1", 0))
        closed_port = closed.getsockname()[1]
        closed.close()
        with mock.patch.object(scan, "BANNER_PORTS", scan.BANNER_PORTS | {port}):
            res = scan.probe_host("127.0.0.1", [port, closed_port], timeout=0.5)
        srv.close()
        self.assertEqual([r["port"] for r in res], [port])
        self.assertEqual(res[0]["banner"], "SSH-2.0-OpenSSH_5.3")

    def test_sweep_is_capped(self):
        self.assertLessEqual(len(scan.sweep_targets("10.0.0.0/8", "10.1.2.3")), scan.MAX_SWEEP)
        self.assertEqual(len(scan.sweep_targets("192.168.1.0/24", "192.168.1.5")), 253)


class TestServerGuards(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import uvicorn
        from netintel.core import Engine
        from netintel.server import create_app
        cls.engine = Engine(os.path.join(tempfile.mkdtemp(), "api.db"))
        cls.engine.net = {"_ipv4": "192.168.1.5"}
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        cls.port = s.getsockname()[1]
        s.close()
        cls.server = uvicorn.Server(uvicorn.Config(create_app(cls.engine, cls.port), host="127.0.0.1", port=cls.port, log_level="error"))
        threading.Thread(target=cls.server.run, daemon=True).start()
        for _ in range(50):
            try:
                socket.create_connection(("127.0.0.1", cls.port), 0.2).close()
                break
            except OSError:
                time.sleep(0.1)

    @classmethod
    def tearDownClass(cls):
        cls.server.should_exit = True

    def req(self, method, path, body=None, headers=None):
        r = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method=method,
                                   data=json.dumps(body).encode() if body is not None else None,
                                   headers={"Content-Type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(r, timeout=10) as resp:
                return resp.status, json.loads(resp.read() or b"null")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"null")

    def test_basic_endpoints(self):
        for p in ("/api/settings", "/api/devices", "/api/security", "/api/live", "/api/live/history?range=1m",
                  "/api/traffic/per-device", "/api/agents", "/api/settings/oui"):
            self.assertEqual(self.req("GET", p)[0], 200, p)

    def test_rebinding_and_cross_origin(self):
        self.assertEqual(self.req("GET", "/api/settings", headers={"Host": "attacker.test"})[0], 400)
        self.assertEqual(self.req("PUT", "/api/settings", {}, headers={"Origin": "http://attacker.test"})[0], 403)
        self.assertEqual(self.req("GET", "/api/settings", headers={"Host": "192.168.1.5:8640"})[0], 200)

    def test_consent_required_for_active_scan(self):
        self.assertEqual(self.req("POST", "/api/scan", {"kind": "ports", "confirm": True})[0], 403)

    def test_agent_token_flow(self):
        code, tok = self.req("POST", "/api/agents/token")
        self.assertEqual(code, 200)
        self.assertEqual(self.req("POST", "/api/agent/report", {"system": {"hostname": "box"}},
                                  headers={"Authorization": "Bearer wrong"})[0], 401)
        code, res = self.req("POST", "/api/agent/report", {"system": {"hostname": "box", "os": "Linux"}, "processes": [{}] * 500},
                             headers={"Authorization": f"Bearer {tok['token']}"})
        self.assertEqual(code, 200)
        self.assertTrue(res["ok"])
        stored = self.engine.agents_cache[tok["id"]]["report"]
        self.assertLessEqual(len(stored["processes"]), 60, "agent reports are bounded")

    def test_router_connect_rejects_public_hosts(self):
        code, body = self.req("POST", "/api/router/connect", {"adapter": "openwrt", "url": "http://8.8.8.8", "username": "root", "password": "x"})
        self.assertEqual(code, 400)
        self.assertIn("private", body["detail"])


if __name__ == "__main__":
    unittest.main()

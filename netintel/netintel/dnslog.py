"""Optional DNS logging forwarder (like a minimal Pi-hole, without blocking).

When enabled it listens on UDP (default port 5353 on this computer; port 53
needs administrator rights) and forwards every query, unchanged, to the
upstream resolver. It records only: time, client IP, queried name, type and
response code. It never sees page contents: modern sites use HTTPS, and this
only learns which *names* a device looked up.

Devices use it only if you point them at it: set this computer's IP as the DNS
server in the router's DHCP settings (port 53), or per device.
Devices using encrypted DNS (DoH/DoT, e.g. Chrome "secure DNS", iCloud Private
Relay) bypass it, and that is reported as a limitation, not hidden.
"""

from __future__ import annotations

import socket
import threading
import time

from . import dnsmini
from .util import log


class DNSLogger:
    def __init__(self, db, resolve_device, upstream_getter):
        self.db = db
        self.resolve_device = resolve_device  # ip -> device_id | None
        self.upstream_getter = upstream_getter
        self.sock: socket.socket | None = None
        self.port: int | None = None
        self.error: str | None = None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._buf: list[tuple] = []
        self._lock = threading.Lock()
        self.queries = 0

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def start(self, port: int, bind: str = "0.0.0.0") -> None:
        self.stop()
        self.error = None
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind((bind, port))
            s.settimeout(1.0)
        except OSError as e:
            self.error = (f"Cannot listen on UDP port {port}: {e.strerror or e}. "
                          + ("Port 53 needs administrator rights." if port < 1024 else "Another program may be using it."))
            return
        self.sock, self.port = s, port
        self._stop.clear()
        self._thread = threading.Thread(target=self._serve, name="dnslog", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(2)
        if self.sock:
            self.sock.close()
        self.sock = None
        self._thread = None
        self._flush()

    def _serve(self) -> None:
        last_flush = time.time()
        while not self._stop.is_set():
            try:
                data, addr = self.sock.recvfrom(4096)  # type: ignore[union-attr]
            except socket.timeout:
                data = None
            except OSError:
                break
            if data:
                threading.Thread(target=self._handle, args=(data, addr), daemon=True).start()
            if time.time() - last_flush > 2:
                self._flush()
                last_flush = time.time()

    def _handle(self, data: bytes, addr) -> None:
        upstream = self.upstream_getter()
        try:
            _txid, qname, qtype = dnsmini.parse_question(data)
        except Exception:
            return
        if not upstream:
            return
        rcode = "TIMEOUT"
        up = socket.socket(socket.AF_INET6 if ":" in upstream else socket.AF_INET, socket.SOCK_DGRAM)
        up.settimeout(3)
        try:
            up.sendto(data, (upstream, 53))
            resp, _ = up.recvfrom(4096)
            if self.sock:
                self.sock.sendto(resp, addr)
            rcode = dnsmini.RCODES.get(resp[3] & 0xF, str(resp[3] & 0xF)) if len(resp) > 3 else "?"
        except OSError:
            pass
        finally:
            up.close()
        with self._lock:
            self._buf.append((time.time(), addr[0], self.resolve_device(addr[0]), qname, qtype, rcode))
            self.queries += 1

    def _flush(self) -> None:
        with self._lock:
            rows, self._buf = self._buf, []
        if rows:
            try:
                self.db.executemany("INSERT INTO dns_queries(ts,client_ip,device_id,qname,qtype,rcode) VALUES(?,?,?,?,?,?)", rows)
            except Exception:
                log.exception("dns flush failed")

"""Minimal DNS wire-format client and parser (RFC 1035). Standard library only."""

from __future__ import annotations

import os
import socket
import struct
import time

QTYPES = {1: "A", 2: "NS", 5: "CNAME", 6: "SOA", 12: "PTR", 15: "MX", 16: "TXT", 28: "AAAA",
          33: "SRV", 64: "SVCB", 65: "HTTPS", 255: "ANY"}
QTYPE_NUM = {v: k for k, v in QTYPES.items()}
RCODES = {0: "NOERROR", 1: "FORMERR", 2: "SERVFAIL", 3: "NXDOMAIN", 4: "NOTIMP", 5: "REFUSED"}


def build_query(name: str, qtype: str = "A", qclass: int = 1, txid: int | None = None) -> bytes:
    txid = txid if txid is not None else struct.unpack("!H", os.urandom(2))[0]
    header = struct.pack("!HHHHHH", txid, 0x0100, 1, 0, 0, 0)  # RD set
    q = b"".join(bytes([len(p)]) + p.encode("idna") for p in name.rstrip(".").split(".") if p) + b"\x00"
    return header + q + struct.pack("!HH", QTYPE_NUM.get(qtype, 1), qclass)


def _read_name(buf: bytes, off: int, depth: int = 0) -> tuple[str, int]:
    labels = []
    jumped_end = None
    while True:
        if off >= len(buf) or depth > 20:
            raise ValueError("bad name")
        ln = buf[off]
        if ln == 0:
            off += 1
            break
        if ln & 0xC0 == 0xC0:
            ptr = struct.unpack("!H", buf[off:off + 2])[0] & 0x3FFF
            if jumped_end is None:
                jumped_end = off + 2
            off = ptr
            depth += 1
            continue
        off += 1
        labels.append(buf[off:off + ln].decode("ascii", "replace"))
        off += ln
    return ".".join(labels), (jumped_end if jumped_end is not None else off)


def parse_question(buf: bytes) -> tuple[int, str, str]:
    """Returns (txid, qname, qtype) of the first question."""
    txid = struct.unpack("!H", buf[:2])[0]
    name, off = _read_name(buf, 12)
    qtype = struct.unpack("!H", buf[off:off + 2])[0]
    return txid, name.lower(), QTYPES.get(qtype, str(qtype))


def parse_response(buf: bytes) -> dict:
    txid, flags, qd, an, _ns, _ar = struct.unpack("!HHHHHH", buf[:12])
    off = 12
    for _ in range(qd):
        _, off = _read_name(buf, off)
        off += 4
    answers = []
    for _ in range(an):
        name, off = _read_name(buf, off)
        rtype, _rclass, ttl, rdlen = struct.unpack("!HHIH", buf[off:off + 10])
        off += 10
        rdata = buf[off:off + rdlen]
        value: object = rdata.hex()
        if rtype == 1 and rdlen == 4:
            value = socket.inet_ntoa(rdata)
        elif rtype == 28 and rdlen == 16:
            value = socket.inet_ntop(socket.AF_INET6, rdata)
        elif rtype == 16:
            parts, i = [], 0
            while i < len(rdata):
                ln = rdata[i]
                parts.append(rdata[i + 1:i + 1 + ln].decode("utf-8", "replace"))
                i += 1 + ln
            value = "".join(parts)
        elif rtype in (5, 12, 2):
            value, _ = _read_name(buf, off)
        answers.append({"name": name, "type": QTYPES.get(rtype, str(rtype)), "ttl": ttl, "value": value})
        off += rdlen
    return {"txid": txid, "rcode": RCODES.get(flags & 0xF, str(flags & 0xF)), "answers": answers}


def query(server: str, name: str, qtype: str = "A", timeout: float = 2.0, port: int = 53,
          qclass: int = 1) -> tuple[dict | None, float | None]:
    """Send one UDP query. Returns (parsed response, elapsed ms) or (None, None)."""
    fam = socket.AF_INET6 if ":" in server else socket.AF_INET
    s = socket.socket(fam, socket.SOCK_DGRAM)
    s.settimeout(timeout)
    try:
        pkt = build_query(name, qtype, qclass)
        t0 = time.perf_counter()
        s.sendto(pkt, (server, port))
        while True:
            data, _ = s.recvfrom(4096)
            if data[:2] == pkt[:2]:
                break
        ms = (time.perf_counter() - t0) * 1000
        return parse_response(data), ms
    except (OSError, ValueError, struct.error):
        return None, None
    finally:
        s.close()

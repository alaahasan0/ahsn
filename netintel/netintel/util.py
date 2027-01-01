"""Small helpers: safe subprocess calls, platform checks, IP maths."""

from __future__ import annotations

import ipaddress
import logging
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import time
from functools import lru_cache

log = logging.getLogger("netintel")

SYSTEM = platform.system()  # "Linux", "Darwin", "Windows"
IS_LINUX = SYSTEM == "Linux"
IS_MAC = SYSTEM == "Darwin"
IS_WIN = SYSTEM == "Windows"


@lru_cache(maxsize=None)
def which(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    # Common sbin locations are often missing from PATH for normal users.
    for d in ("/usr/sbin", "/sbin", "/usr/local/sbin", "/opt/homebrew/bin", "/usr/local/bin",
              "/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources"):
        p = os.path.join(d, name)
        if os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    return None


def run(args: list[str], timeout: float = 8.0, ok_codes: tuple[int, ...] = (0,)) -> str | None:
    """Run a command without a shell. Returns stdout, or None if it is missing or fails.

    Never logs output (it can contain network names); only logs the command name.
    """
    exe = which(args[0]) if not os.path.isabs(args[0]) else args[0]
    if not exe:
        return None
    try:
        kwargs = {}
        if IS_WIN:
            kwargs["creationflags"] = 0x08000000  # CREATE_NO_WINDOW
        proc = subprocess.run([exe, *args[1:]], capture_output=True, timeout=timeout,
                              stdin=subprocess.DEVNULL, **kwargs)
    except (OSError, subprocess.TimeoutExpired) as exc:
        log.debug("command %s failed: %s", args[0], type(exc).__name__)
        return None
    if proc.returncode not in ok_codes:
        log.debug("command %s exited %s", args[0], proc.returncode)
        return None
    return proc.stdout.decode("utf-8", "replace")


def is_privileged() -> bool:
    if IS_WIN:
        try:
            import ctypes
            return bool(ctypes.windll.shell32.IsUserAnAdmin())  # type: ignore[attr-defined]
        except Exception:
            return False
    return hasattr(os, "geteuid") and os.geteuid() == 0


def os_version() -> str:
    if IS_MAC:
        return platform.mac_ver()[0] or platform.release()
    if IS_LINUX:
        try:
            with open("/etc/os-release") as fh:
                for line in fh:
                    if line.startswith("PRETTY_NAME="):
                        return line.split("=", 1)[1].strip().strip('"')
        except OSError:
            pass
    return platform.version()


def os_name() -> str:
    return {"Darwin": "macOS"}.get(SYSTEM, SYSTEM)


def python_version() -> str:
    return sys.version.split()[0]


MAC_RE = re.compile(r"([0-9a-fA-F]{1,2}[:-]){5}[0-9a-fA-F]{1,2}")


def norm_mac(mac: str | None) -> str | None:
    if not mac:
        return None
    parts = re.split(r"[:\-.]", mac.strip().lower())
    if len(parts) == 3 and all(len(p) == 4 for p in parts):  # cisco dotted
        joined = "".join(parts)
        parts = [joined[i:i + 2] for i in range(0, 12, 2)]
    if len(parts) != 6:
        return None
    try:
        parts = [f"{int(p, 16):02x}" for p in parts]
    except ValueError:
        return None
    mac = ":".join(parts)
    if mac in ("00:00:00:00:00:00", "ff:ff:ff:ff:ff:ff"):
        return None
    return mac


def is_locally_administered(mac: str | None) -> bool:
    """Randomised ('private') Wi-Fi addresses set the locally-administered bit."""
    if not mac:
        return False
    try:
        return bool(int(mac.split(":")[0], 16) & 0x02)
    except ValueError:
        return False


def is_multicast_mac(mac: str | None) -> bool:
    if not mac:
        return False
    try:
        return bool(int(mac.split(":")[0], 16) & 0x01)
    except ValueError:
        return False


def is_private_ip(ip: str | None) -> bool:
    try:
        return ipaddress.ip_address(ip).is_private  # type: ignore[arg-type]
    except ValueError:
        return False


def is_cgnat(ip: str | None) -> bool:
    try:
        return ipaddress.ip_address(ip) in ipaddress.ip_network("100.64.0.0/10")  # type: ignore[arg-type]
    except ValueError:
        return False


def in_network(ip: str, cidr: str | None) -> bool:
    if not cidr:
        return False
    try:
        return ipaddress.ip_address(ip) in ipaddress.ip_network(cidr, strict=False)
    except ValueError:
        return False


def reverse_dns(ip: str, timeout: float = 1.5) -> str | None:
    old = socket.getdefaulttimeout()
    socket.setdefaulttimeout(timeout)
    try:
        name = socket.gethostbyaddr(ip)[0]
        return name if name and name != ip else None
    except (OSError, UnicodeError):
        return None
    finally:
        socket.setdefaulttimeout(old)


def now() -> float:
    return time.time()

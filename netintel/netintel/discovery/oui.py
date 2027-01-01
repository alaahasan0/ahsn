"""MAC address → vendor lookup (IEEE OUI registry).

A bundled snapshot ships with the app. With consent, Settings can download the
current IEEE registry (standards-oui.ieee.org) into ~/.netintel.
"""

from __future__ import annotations

import csv
import gzip
import io
import os
import threading
import time
import urllib.request
from pathlib import Path

from ..db import data_dir
from ..util import is_locally_administered, norm_mac

BUNDLED = Path(__file__).resolve().parent.parent / "data" / "oui.tsv.gz"
IEEE_URLS = {
    24: "https://standards-oui.ieee.org/oui/oui.csv",
    28: "https://standards-oui.ieee.org/oui28/mam.csv",
    36: "https://standards-oui.ieee.org/oui36/oui36.csv",
}

_lock = threading.Lock()
_table: dict[int, dict[str, str]] | None = None
_meta = {"source": None, "entries": 0, "updated": None}


def _local_file() -> Path:
    return data_dir() / "oui.tsv.gz"


def _load() -> None:
    global _table
    table: dict[int, dict[str, str]] = {24: {}, 28: {}, 36: {}}
    path = _local_file() if _local_file().exists() else BUNDLED
    src = "ieee (downloaded)" if path != BUNDLED else "bundled snapshot"
    if path.exists():
        with gzip.open(path, "rt", encoding="utf-8") as fh:
            for line in fh:
                if line.startswith("#"):
                    continue
                parts = line.rstrip("\n").split("\t")
                if len(parts) == 3:
                    try:
                        table.setdefault(int(parts[1]), {})[parts[0]] = parts[2]
                    except ValueError:
                        continue
    _table = table
    _meta.update(source=src, entries=sum(len(v) for v in table.values()),
                 updated=os.path.getmtime(path) if path.exists() else None)


def lookup(mac: str | None) -> str | None:
    mac = norm_mac(mac)
    if not mac:
        return None
    with _lock:
        if _table is None:
            _load()
    hexs = mac.replace(":", "")
    for bits in (36, 28, 24):
        v = _table.get(bits, {}).get(hexs[: bits // 4])  # type: ignore[union-attr]
        if v:
            return v
    return None


def explain(mac: str | None) -> tuple[str | None, str | None]:
    """Returns (vendor, note). The note explains a missing vendor."""
    if not mac:
        return None, "MAC address unknown (device is outside this subnet or the ARP entry expired)"
    if is_locally_administered(mac):
        # Checked first: a random address can collide with a registered company ID, which would mislabel it.
        return None, ("Randomised (private) MAC address. Phones, tablets and laptops use these for "
                      "privacy, so the manufacturer cannot be read from it.")
    vendor = lookup(mac)
    if vendor:
        return vendor, None
    return None, "Prefix not found in the OUI registry snapshot (try updating it in Settings)."


def meta() -> dict:
    with _lock:
        if _table is None:
            _load()
    return dict(_meta)


def download_ieee(progress=None) -> dict:
    """Fetch the IEEE registries and store a compact copy. Needs consent (checked by caller)."""
    rows: list[str] = []
    for i, (bits, url) in enumerate(IEEE_URLS.items()):
        if progress:
            progress(i / len(IEEE_URLS), f"Downloading {url}")
        req = urllib.request.Request(url, headers={"User-Agent": "NetIntel/0.1"})
        with urllib.request.urlopen(req, timeout=60) as r:
            text = r.read().decode("utf-8", "replace")
        for rec in csv.DictReader(io.StringIO(text)):
            assignment = (rec.get("Assignment") or "").strip().lower()
            name = (rec.get("Organization Name") or "").strip()
            if assignment and name:
                rows.append(f"{assignment}\t{bits}\t{name}")
    if len(rows) < 10000:
        raise RuntimeError("IEEE download looked incomplete; keeping the existing table")
    tmp = _local_file().with_suffix(".tmp")
    with gzip.open(tmp, "wt", encoding="utf-8") as fh:
        fh.write(f"# IEEE registry downloaded {time.strftime('%Y-%m-%d')}\n")
        fh.write("\n".join(rows))
    os.replace(tmp, _local_file())
    with _lock:
        _load()
    return meta()

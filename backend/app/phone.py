"""What Tailscale says about this PC and the phones that can reach it."""

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from urllib.parse import quote

import segno

PHONES = ("android", "ios")
PLACE = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Tailscale" / "tailscale.exe"
LINK = re.compile(r"https://login\.tailscale\.com/\S+")


class Failed(Exception):
    """Tailscale could not connect mtgDB. The message says why."""


def _program() -> str | None:
    # A terminal opened before Tailscale was installed does not know where it is.
    return shutil.which("tailscale") or (str(PLACE) if PLACE.exists() else None)


def _run(*args: str, timeout: float = 5) -> str:
    """What Tailscale answers, with whatever it said before the time ran out."""
    try:
        done = subprocess.run([_program() or "tailscale", *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=timeout,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        said = done.stdout
    except subprocess.TimeoutExpired as error:
        said = error.stdout or b""
    except OSError:
        said = b""
    return said.decode("utf-8", "replace")


def _json(*args: str) -> dict:
    try:
        found = json.loads(_run(*args, "--json"))
    except ValueError:
        return {}
    return found if isinstance(found, dict) else {}


def _shared(name: str) -> str | None:
    """What this PC's address opens now, if anything."""
    web = _json("serve", "status").get("Web") or {}
    handlers = (web.get(f"{name}:443") or {}).get("Handlers") or {}
    return (handlers.get("/") or {}).get("Proxy", "something else") if handlers else None


def state(port: int, deck: str = "") -> dict:
    """How far the setup is, and the code that opens the scanner when it is finished."""
    answer = {"installed": bool(_program()), "running": False, "phones": [], "address": None, "code": None}
    if not answer["installed"]:
        return answer
    status = _json("status")
    name = ((status.get("Self") or {}).get("DNSName") or "").rstrip(".")
    answer["running"] = status.get("BackendState") == "Running" and bool(name)
    if not answer["running"]:
        return answer
    answer["phones"] = [{"name": p.get("HostName") or "Your phone", "online": bool(p.get("Online"))}
                        for p in (status.get("Peer") or {}).values() if str(p.get("OS")).lower() in PHONES]
    if (_shared(name) or "").rstrip("/").endswith(f":{port}"):
        answer["address"] = f"https://{name}"
        code = segno.make(f"https://{name}/?scan={quote(deck, safe='')}", error="m", micro=False)
        answer["code"] = code.svg_data_uri(dark="#0b0a08", light="#efe6d2", border=3)
    return answer


def connect(port: int) -> str | None:
    """Give mtgDB its private address. Returns a link if Tailscale has to be allowed to do it first."""
    status = _json("status")
    shared = _shared(((status.get("Self") or {}).get("DNSName") or "").rstrip("."))
    if shared and not shared.rstrip("/").endswith(f":{port}"):
        raise Failed("Tailscale already uses this address for another program")
    said = _run("serve", "--bg", str(port), timeout=15)
    link = LINK.search(said)
    if link:
        return link.group()
    if not state(port)["address"]:
        raise Failed(said.strip()[-300:] or "Tailscale did not answer. Check that it is open and connected")
    return None

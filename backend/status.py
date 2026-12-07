"""Live status for one reply: what the assistant is doing right now.

One Status lives for the length of a reply. Each change, plus a heartbeat
every TICK seconds, goes to the client as {"t": "status", ...}. The client
shows the model's own one-line plan (set with set_status), the tool that is
running, elapsed time and how long it has been since anything happened, so a
long silent think reads as "still going, 2m 14s" instead of a hang.

Status does not write to the socket itself. It calls the ``emit`` it was
given, which must serialise writes (server.agent wraps the socket in a lock,
because the heartbeat thread writes too).
"""
import threading, time
from urllib.parse import urlparse

TICK = 2


def _clip(v, n=60):
    s = " ".join(str(v or "").split())
    return s if len(s) <= n else s[: n - 1] + "…"


def _host(url):
    try:
        return urlparse(str(url or "")).netloc or _clip(url)
    except ValueError:
        return _clip(url)


TOOL_LABELS = {
    "web_search":       lambda a: f'searching the web for "{_clip(a.get("query"))}"',
    "fetch_page":       lambda a: f"reading {_host(a.get('url'))}",
    "read_file":        lambda a: f"reading {_clip(a.get('path'))}",
    "list_dir":         lambda a: f"listing {_clip(a.get('path') or '.')}",
    "search_files":     lambda a: f'searching files for "{_clip(a.get("pattern"))}"',
    "write_file":       lambda a: f"writing {_clip(a.get('path'))}",
    "run_shell":        lambda a: f"running `{_clip(a.get('command'))}`",
    "run_python":       lambda a: ("running a python script" if not str(a.get("commands") or "").strip()
                                   else "running a python script and %d commands"
                                        % len([x for x in str(a.get("commands")).splitlines() if x.strip()])),
    "knowledge_search": lambda a: f'checking the knowledge base for "{_clip(a.get("query"))}"',
    "search_memory":    lambda a: "checking saved memories",
    "remember":         lambda a: "saving a memory",
    "update_memory":    lambda a: "updating a memory",
    "save_to_library":  lambda a: f"saving {_clip(a.get('name') or a.get('path'))} to the library",
    "list_library":     lambda a: "checking the library",
    "read_library":     lambda a: f"reading {_clip(a.get('name'))} from the library",
    "update_plan":      lambda a: "updating the plan",
    "current_time":     lambda a: "checking the time",
    "nb_run":           lambda a: "running a notebook cell",
    "nb_write":         lambda a: "writing a notebook cell",
    "nb_list":          lambda a: "reading the notebook",
    "nb_delete":        lambda a: "deleting a notebook cell",
    "rename_chat":      lambda a: f'renaming the chat to "{_clip(a.get("title"))}"',
    "forget":           lambda a: "forgetting a memory",
    "ui_get":           lambda a: "reading the theme",
    "ui_set_color":     lambda a: f"changing the {_clip(a.get('token') or 'colour', 20)} colour",
    "ui_set_css":       lambda a: "editing the custom styles",
    "ui_append_css":    lambda a: "adding custom styles",
}


def describe_tool(name, args):
    fn = TOOL_LABELS.get(name)
    try:
        return fn(args or {}) if fn else f"using {_clip(name, 40)}"
    except Exception:
        return f"using {_clip(name, 40)}"


SET_STATUS_TOOL = {
    "name": "set_status",
    "description": ("Tell the user, in one short plain line, what you are about to do. "
                    "Call it ONLY when your plan changes - the harness already labels each tool step in the spinner, so do not call it before every batch."),
    "parameters": {
        "type": "object",
        "properties": {"text": {"type": "string",
                                "description": "one plain line, under 12 words"}},
        "required": ["text"],
    },
}


class Status:
    def __init__(self, emit):
        self._emit = emit
        self._lock = threading.RLock()
        self._t0 = self._last = time.monotonic()
        self._done = False
        self._stop = threading.Event()
        self.phase, self.detail = "starting", "getting started"
        self.plan = ""
        self._think = "thinking"
        self._current = ""
        self.steps = []
        self._ticker = threading.Thread(target=self._tick, daemon=True)

    def start(self):
        self._ticker.start()
        self._send()
        return self

    def set(self, phase, detail=""):
        with self._lock:
            if self._done:
                return
            self._last = time.monotonic()
            if (phase, detail) == (self.phase, self.detail):
                return
            self.phase, self.detail = phase, detail
            self._send_locked()

    def think(self):
        self.set("thinking", self._think)

    def set_plan(self, text):
        with self._lock:
            if self._done:
                return
            self.plan = _clip(text, 100)
            self._last = time.monotonic()
            self._send_locked()

    def tool_start(self, name, args):
        self._current = describe_tool(name, args)
        self.set("working", self._current)

    def tool_end(self, ok=True):
        with self._lock:
            if self._done:
                return
            if self._current:
                self.steps = (self.steps + [{"text": self._current, "ok": bool(ok)}])[-6:]
                self._current = ""
            self._think = "thinking about the next step"
            self._last = time.monotonic()
            self.phase, self.detail = "thinking", self._think
            self._send_locked()

    def finish(self):
        self._stop.set()
        self._send(final=True)

    def _snapshot(self, final=False):
        now = time.monotonic()
        return {
            "t": "status",
            "phase": "done" if final else self.phase,
            "detail": self.detail,
            "plan": self.plan,
            "elapsed": int(now - self._t0),
            "quiet_for": int(now - self._last),
            "steps": list(self.steps),
        }

    def _send_locked(self, final=False):
        if self._done:
            return
        if final:
            self._done = True
        try:
            self._emit(self._snapshot(final))
        except (ConnectionError, OSError):
            self._done = True
            self._stop.set()

    def _send(self, final=False):
        with self._lock:
            self._send_locked(final)

    def _tick(self):
        while not self._stop.wait(TICK):
            self._send()


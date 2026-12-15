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


# One table for everything the UI says about a tool call: the short verb that
# names the card, and the summary sentence used for the live status line.
# Entries are (verb, summary-fn). A tool missing here still gets a label from
# its name and first argument, so no call ever falls back to raw text.
TOOL_LABELS = {
    "web_search":       ("Search the web", lambda a: f'searching the web for "{_clip(a.get("query"))}"'),
    "fetch_page":       ("Open", lambda a: f"reading {_host(a.get('url'))}"),
    "read_file":        ("Read", lambda a: f"reading {_clip(a.get('path'))}"),
    "list_dir":         ("List", lambda a: f"listing {_clip(a.get('path') or '.')}"),
    "glob":             ("Find files", lambda a: f"finding files matching {_clip(a.get('pattern'))}"),
    "grep":             ("Search code", lambda a: f'searching code for "{_clip(a.get("pattern"))}"'),
    "search_files":     ("Search files", lambda a: f'searching files for "{_clip(a.get("pattern"))}"'),
    "edit":             ("Edit", lambda a: f"editing {_clip(a.get('path') or a.get('file_path'))}"),
    "multi_edit":       ("Edit", lambda a: f"editing {_clip(a.get('path') or a.get('file_path'))}"),
    "apply_patch":      ("Patch", lambda a: "applying a patch"),
    "write_file":       ("Write", lambda a: f"writing {_clip(a.get('path'))}"),
    "run_shell":        ("Run", lambda a: f"running `{_clip(a.get('command'))}`"),
    "bash":             ("Run", lambda a: f"running `{_clip(a.get('command'))}`"),
    "bash_output":      ("Check job", lambda a: "checking a background job"),
    "run_python":       ("Run script", lambda a: ("running a python script" if not str(a.get("commands") or "").strip()
                                                  else "running a python script and %d commands"
                                                       % len([x for x in str(a.get("commands")).splitlines() if x.strip()]))),
    "knowledge_search": ("Search knowledge", lambda a: f'checking the knowledge base for "{_clip(a.get("query"))}"'),
    "search_memory":    ("Search memory", lambda a: "checking saved memories"),
    "remember":         ("Remember", lambda a: "saving a memory"),
    "update_memory":    ("Update memory", lambda a: "updating a memory"),
    "forget":           ("Forget", lambda a: "forgetting a memory"),
    "save_to_library":  ("Save", lambda a: f"saving {_clip(a.get('name') or a.get('path'))} to the library"),
    "list_library":     ("List library", lambda a: "checking the library"),
    "read_library":     ("Read library", lambda a: f"reading {_clip(a.get('name'))} from the library"),
    "update_plan":      ("Update plan", lambda a: "updating the plan"),
    "todo_write":       ("Update todos", lambda a: "updating the todo list"),
    "task":             ("Explore", lambda a: f"exploring {_clip(a.get('description') or a.get('prompt'))}"),
    "load_skill":       ("Load skill", lambda a: f"loading the {_clip(a.get('skill') or a.get('name'))} skill"),
    "current_time":     ("Time", lambda a: "checking the time"),
    "nb_run":           ("Run cell", lambda a: "running a notebook cell"),
    "nb_write":         ("Write cell", lambda a: "writing a notebook cell"),
    "nb_list":          ("Read notebook", lambda a: "reading the notebook"),
    "nb_delete":        ("Delete cell", lambda a: "deleting a notebook cell"),
    "rename_chat":      ("Rename chat", lambda a: f'renaming the chat to "{_clip(a.get("title"))}"'),
    "ui_get":           ("Read theme", lambda a: "reading the theme"),
    "ui_set_color":     ("Set colour", lambda a: f"changing the {_clip(a.get('token') or 'colour', 20)} colour"),
    "ui_set_css":       ("Edit styles", lambda a: "editing the custom styles"),
    "ui_append_css":    ("Add styles", lambda a: "adding custom styles"),
}

_ARG_KEYS = ("command", "commands", "cmd", "path", "file_path", "filename", "file", "query", "url",
             "name", "patch", "pattern", "description", "skill", "old_string")


def tool_label(name, args):
    """{"verb": short card name, "summary": sentence for the status line} for one call.
    The only place tool-call wording is decided; the UI renders what this returns."""
    a = args if isinstance(args, dict) else {}
    entry = TOOL_LABELS.get(name)
    if entry:
        verb, fn = entry
        try:
            summary = fn(a)
        except Exception:
            summary = None
        if summary:
            return {"verb": verb, "summary": summary}
    verb = str(name or "tool").replace("_", " ").strip().capitalize() or "Tool"
    val = next((str(a[k]) for k in _ARG_KEYS if a.get(k)), "")
    val = _clip(" ".join(val.split()), 60)
    return {"verb": verb, "summary": f"{verb.lower()}: {val}" if val else verb.lower()}


def describe_tool(name, args):
    return tool_label(name, args)["summary"]


SET_STATUS_TOOL = {
    "name": "set_status",
    "description": ("MANDATORY before EVERY tool call, including each call in a parallel batch: one short plain sentence "
                    "(under 15 words) saying what that specific call checks or changes and why. Never skip it, never batch it, "
                    "never repeat it after the result. Example: 'Checking the status display's call sites before changing it'."),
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


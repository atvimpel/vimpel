"""Per-reply timing, printed to the backend's terminal (stderr), one line per reply.

first output = the first streamed token (or reasoning token) from the model.

For each reply it records:
  first_event_s  seconds from the prompt until the first thing reached the client
                 (status pings are skipped, so this is the first real output)
  total_s        seconds from the prompt until the reply finished
  steps          one entry per model call: how long the model took (model_s) and how long
                 the tools and bookkeeping took before the next model call (tools_s)
  model_total_s  sum of model_s;  tools_total_s  sum of tools_s

Reading the numbers: if model_total_s is most of total_s, the model is the bottleneck
(fewer tokens, a faster model, less reasoning). If tools_total_s is large, the tools
or the harness around them are. If first_event_s is large, the wait is before the model
starts (prompt building, context compaction, connecting).
"""
import sys, time



class Trace:
    def __init__(self, sid):
        self.sid = str(sid or "")
        self.t0 = time.monotonic()
        self.first = None
        self.steps = []
        self._last_end = None
        self._done = False

    def on_event(self, o):
        """Call from the reply's emit(). Marks the first output and finishes on 'done'."""
        t = o.get("t") if isinstance(o, dict) else None
        if t is None or self._done:
            return
        if self.first is None and t in ("delta", "reasoning"):
            self.first = time.monotonic() - self.t0
        if t == "done":
            self.finish()

    def model(self, fn, *a, **k):
        """Run one model call and record how long it took and what came before it."""
        start = time.monotonic()
        tools_s = round(start - self._last_end, 3) if self._last_end is not None else 0.0
        try:
            return fn(*a, **k)
        finally:
            end = time.monotonic()
            self.steps.append({"model_s": round(end - start, 3), "tools_s": tools_s})
            self._last_end = end

    def finish(self):
        if self._done:
            return
        self._done = True
        total = round(time.monotonic() - self.t0, 3)
        model_total = round(sum(s["model_s"] for s in self.steps), 3)
        tools_total = round(sum(s["tools_s"] for s in self.steps), 3)
        steps = " | ".join(f"model {x['model_s']}s, tools {x['tools_s']}s" for x in self.steps) or "no model calls"
        print(f"[timing] first output {self.first or 0.0:.2f}s · total {total}s · model {model_total}s · "
              f"tools {tools_total}s · {len(self.steps)} step(s): {steps}", file=sys.stderr, flush=True)


_ACTIVE = {}


def start(sid):
    """Begin timing a reply. The trace is also kept by conversation id so end() can finish it."""
    tr = Trace(sid)
    _ACTIVE[str(sid)] = tr
    return tr


def end(sid):
    """Finish the conversation's reply trace, if it has not already finished on its own.
    Called when the reply's run ends, so every reply is written even when no 'done' event fired."""
    tr = _ACTIVE.pop(str(sid), None)
    if tr is not None:
        tr.finish()

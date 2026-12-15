import {
  Container,
  Markdown,
  Spacer,
  Text,
  truncateToWidth,
  type Component,
  type MarkdownTheme,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { ChatEvent } from "./client.ts";
import { ThinkingBlock } from "./thinking.ts";
import { toolVerb, thinkVerb, nextThinkVerb } from "./verbs.ts";
import { basename } from "node:path";
import { spawnSync } from "node:child_process";
import { CFG, ocRand, ocTokFmt, ocLoaderFrames, ocDurFine, ORANGE_RAMP } from "./theme.ts";
import {
  dim as diffDim, bold as diffBold, red as diffRed, green as diffGreen,
  ocDiffHunksFor, ocDiffHunkCounts, ocDiffMode, ocDiffRenderSplit, ocDiffRenderUnified, ocDiffHasBothSides,
  ocDiffStat, ocCost, ocUsageSnapshot,
} from "./diff.ts";
import {
  CtxHistory, ToastManager, newRun, ocReceiptLines,
  ocFinishRun, type RunRecord, type Receipt,
} from "./receipt.ts";

const sgr = (open: number, close: number) => (s: string) => `\x1b[${open}m${s}\x1b[${close}m`;
const dim = sgr(2, 22);
const bold = sgr(1, 22);
const italic = sgr(3, 23);
const underline = sgr(4, 24);
const strike = sgr(9, 29);
const red = sgr(31, 39);
const green = sgr(32, 39);
const cyan = sgr(36, 39);

export const markdownTheme: MarkdownTheme = {
  heading: (t) => bold(t),
  link: (t) => underline(t),
  linkUrl: (t) => dim(t),
  code: (t) => t,
  codeBlock: (t) => t,
  codeBlockBorder: (t) => dim(t),
  quote: (t) => italic(dim(t)),
  quoteBorder: (t) => dim(t),
  hr: (t) => dim(t),
  listBullet: (t) => dim(t),
  bold, italic, strikethrough: strike, underline,
};

export const systemMarkdownTheme: MarkdownTheme = {
  heading: (t) => dim(bold(t)),
  link: (t) => dim(underline(t)),
  linkUrl: (t) => dim(t),
  code: (t) => dim(t),
  codeBlock: (t) => dim(t),
  codeBlockBorder: (t) => dim(t),
  quote: (t) => dim(italic(t)),
  quoteBorder: (t) => dim(t),
  hr: (t) => dim(t),
  listBullet: (t) => dim(t),
  bold: (t) => dim(bold(t)),
  italic: (t) => dim(italic(t)),
  strikethrough: (t) => dim(strike(t)),
  underline: (t) => dim(underline(t)),
};

const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");
const userTint = (s: string) => "\x1b[1m" + s.split("\x1b[22m").join("\x1b[22m\x1b[1m") + "\x1b[22m";

class Hang implements Component {
  private child: Component;
  private first: string;
  private rest: string;
  private tint?: (s: string) => string;
  constructor(child: Component, first: string, rest: string, tint?: (s: string) => string) {
    this.child = child;
    this.first = first;
    this.rest = rest;
    this.tint = tint;
  }
  render(width: number): string[] {
    const w = Math.max(1, width - visibleWidth(this.rest));
    return this.child.render(w).map((l, i) => {
      const body = this.tint ? this.tint(l) : l;
      return (i === 0 ? (this.tint ? this.tint(this.first) : this.first) : this.rest) + body;
    });
  }
  invalidate() { this.child.invalidate?.(); }
}

const USER_ICON = "> ";
const replyText = (raw: string) => raw.replace(/^\s+/, "");
export { ocTokFmt };
export function sparkline(samples: number[]): string {
  const SPARKS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
  if (!samples.length) return "";
  const max = Math.max(...samples, 1);
  return samples.map((v) => SPARKS[Math.min(7, Math.floor((v / max) * 8))]).join("");
}
const MD_RE = /(\*\*|__|`|#{1,6}\s|\[.+?\]\(.+?\)|^\s*[-*]\s|^\s*\d+\.\s|^\s*>\s)/m;
const hasMarkdown = (s: string) => MD_RE.test(s);

const TARGET_KEYS = ["path", "query", "command", "url", "pattern", "title", "name"];
function ocShortPath(s: string): string {
  let out = String(s ?? "");
  out = out.replace(/\/home\/[^\/\s]+\/\.pcchat\/workspaces\/[^\s\/]+\/?/g, "workspace");
  out = out.replace(/\/\.pcchat\/workspaces\/[^\s\/]+\/?/g, "workspace");
  out = out.replace(/\/home\/[^\/\s]+\//g, "~/");
  return out;
}
const OC_BOILERPLATE_RES = [
  /^\s*Ran \d+ steps? in the workspace\b.*$/,
  /^\s*\[\d+\/\d+\]\s+.*$/,
  /^\s*0 files changed\.?\s*$/,
];
function ocCleanToolOut(out: string): string[] {
  const lines: string[] = [];
  for (const raw of String(out ?? "").replace(/\s+$/, "").split("\n")) {
    if (OC_BOILERPLATE_RES.some((re) => re.test(raw))) continue;
    lines.push(ocShortPath(raw));
  }
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines;
}
function ocToolDisplayName(name: string): string {
  const k = String(name || "").toLowerCase().replace(/^.*[.:\/]/, "");
  if (/^(read|list_dir|ls|glob|grep|cat|search|find)$/.test(k)) return "Read";
  if (/^(edit|str_replace|replace|multiedit|multi_edit)$/.test(k)) return "Edit";
  if (/^(write|create|create_file|write_file)$/.test(k)) return "Write";
  if (/^(bash|run_shell|exec|shell|run|run_python)$/.test(k)) return "Bash";
  return String(name || "tool");
}
function targetOf(name: string, args: Record<string, unknown>): string {
  const base0 = String(name || "").toLowerCase().replace(/^.*[.:\/]/, "");
  if (base0 === "run_python" || base0 === "python") {
    for (const k of ["command", "cmd", "cmdline"]) {
      const v = args[k];
      if (typeof v === "string" && v.trim()) return ocShortPath(clip(v.replace(/\s+/g, " ").trim(), 70));
    }
    for (const k of ["file", "filename", "script", "script_path", "path"]) {
      const v = args[k];
      if (typeof v === "string" && v.trim()) return ocShortPath(clip(`python ${v.trim().split("/").pop()}`, 70));
    }
    for (const k of ["code", "source"]) {
      const v = args[k];
      if (typeof v === "string" && v.trim()) {
        const first = v.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("#"));
        if (first) return ocShortPath(clip(`python: ${first}`, 70));
      }
    }
    return "python";
  }
  const base = base0;
  if (/^(bash|run_shell|exec|shell|run)$/.test(base)) {
    for (const k of ["command", "cmd", "cmdline"]) {
      const v = args[k];
      if (typeof v === "string" && v.trim()) return ocShortPath(clip(v.replace(/\s+/g, " ").trim(), 70));
    }
  }
  const label = args["label"];
  if (typeof label === "string" && label.trim()) return ocShortPath(clip(label.replace(/\s+/g, " ").trim(), 70));
  for (const k of TARGET_KEYS) {
    const v = args[k];
    if (typeof v === "string" && v.trim()) return ocShortPath(clip(v.replace(/\s+/g, " ").trim(), 70));
  }
  return "";
}
const CODE_BLOCK_RE = /```(?:\w+)?\n([\s\S]*?)```/g;
function lastCodeBlockIn(text: string): string | null {
  let last: string | null = null;
  let m: RegExpExecArray | null;
  CODE_BLOCK_RE.lastIndex = 0;
  while ((m = CODE_BLOCK_RE.exec(text)) !== null) last = m[1];
  return last;
}

// ---- git branch (cached, patch: ocVimStatusBar git segment) ----
let cachedGit: string | null | undefined = undefined;
function getGitBranch(): string | null {
  if (cachedGit !== undefined) return cachedGit;
  cachedGit = null;
  try {
    const r = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8", timeout: 1500 });
    if (r.status === 0 && r.stdout.trim()) cachedGit = r.stdout.trim();
  } catch {}
  return cachedGit;
}

export function parseGitStatus(text: string): { status: string; path: string }[] {
  const out: { status: string; path: string }[] = [];
  for (const line of String(text ?? "").split("\n")) {
    const m = /^(.{2}) (.+)$/.exec(line);
    if (!m) continue;
    const status = (m[1] ?? "").trim() || "?";
    let path = m[2] ?? "";
    const arrow = path.indexOf(" -> ");
    if (arrow >= 0) path = path.slice(arrow + 4);
    if (path) out.push({ status, path });
  }
  return out;
}

export function pushPromptHistory(history: string[], msg: string, max = 200): string[] {
  const text = String(msg ?? "").trim();
  if (!text) return history;
  if (history[0] === text) return history;
  history.unshift(text);
  if (history.length > max) history.length = max;
  return history;
}

// ---- status bar ----
export interface StepInfo { text: string; ok: boolean; }
export type StatusMode = "INSERT" | "PICKER" | "BUSY" | "IDLE" | "CMD" | "QUEUED";

export class StatusBar implements Component {
  mode: StatusMode = "IDLE";
  modelLabel = "default";
  effortLabel = "Off";
  phase = "idle";
  detail = "";
  plan = "";
  elapsed = 0;
  quiet_for = 0;
  steps: StepInfo[] = [];
  outTokens = 0;
  inTokens = 0;
  ctxTokens = 0;
  ctxWindow = 0;
  ctxHist = new CtxHistory();
  sessCost: number | null = null;
  liveTool: { name: string; seed: number; t0: number } | null = null;
  thinkVerb = "Thinking";
  autoMode = false;
  setAuto(on: boolean) { this.autoMode = !!on; }
  // live token counters during a run
  private costUsd = 0;
  private lastUsageEv: { in?: number; out?: number } = {};

  setMode(m: StatusMode) { this.mode = m; }
  setModel(label: string) { this.modelLabel = label || "default"; }
  setEffort(label: string) { this.effortLabel = label || "Off"; }
  setSessCost(n: number | null) { if (n != null) { this.sessCost = n; this.costUsd = n; } }
  setLiveTool(name: string, seed: number, t0: number) { this.liveTool = { name, seed, t0 }; }
  clearLiveTool() { this.liveTool = null; this.thinkVerb = nextThinkVerb(this.thinkVerb); }

  setCtx(tokens: number, window: number, session: string | null, runKey: unknown) {
    if (Number.isFinite(tokens)) this.ctxTokens = tokens;
    if (Number.isFinite(window) && window > 0) this.ctxWindow = window;
    if (session != null) this.ctxSession = session;
    if (Number.isFinite(tokens) && tokens > 0) this.ctxHist.sample(tokens, window || this.ctxWindow, this.ctxSession, runKey);
  }
  private ctxSession: string | null = null;
  setUsage(outTokens?: number, inTokens?: number) {
    if (outTokens != null) this.outTokens = outTokens;
    if (inTokens != null) this.inTokens = inTokens;
    this.lastUsageEv = { in: this.inTokens, out: this.outTokens };
  }

  // tokens spent across the whole run so far (usage events are per step) + the reply being written
  runIn = 0;
  runOut = 0;
  runDraft = 0;
  addUsage(out?: number, input?: number) {
    if (Number.isFinite(out)) this.runOut += out ?? 0;
    if (Number.isFinite(input)) this.runIn += input ?? 0;
  }
  setDraft(chars: number) { this.runDraft = Math.max(0, Math.round((chars || 0) / 4)); }
  resetRunTokens() { this.runIn = 0; this.runOut = 0; this.runDraft = 0; }

  update(ev: ChatEvent) {
    this.phase = ev.phase ?? this.phase;
    this.detail = ev.detail ?? this.detail;
    this.plan = ev.plan ?? this.plan;
    this.elapsed = ev.elapsed ?? this.elapsed;
    this.quiet_for = ev.quiet_for ?? this.quiet_for;
    if (Array.isArray(ev.steps)) this.steps = ev.steps;
    if (typeof ev.tokens === "number" || typeof ev.window === "number") {
      this.setCtx(ev.tokens ?? this.ctxTokens, ev.window ?? this.ctxWindow, null, null);
    }
  }
  reset() {
    this.phase = "idle"; this.detail = ""; this.plan = "";
    this.elapsed = 0; this.quiet_for = 0; this.steps = [];
    this.outTokens = 0; this.inTokens = 0;
    this.liveTool = null;
  }
  // always measured against the window we currently know about, so changing the
  // window (other model, other settings) moves the percentage right away
  ctxPct(): number {
    if (this.ctxWindow > 0 && this.ctxTokens > 0) return Math.round((this.ctxTokens / this.ctxWindow) * 1000) / 10;
    return this.ctxHist.pct();
  }

  private tokenText(): string {
    const out = this.runOut + (this.mode === "BUSY" ? this.runDraft : 0);
    if (!this.runIn && !out) return "";
    return dim("↑") + ocTokFmt(this.runIn) + dim(" ") + dim("↓") + ocTokFmt(out);
  }

  private costText(): string {
    return this.costUsd > 0 ? dim("$") + this.costUsd.toFixed(4) : "";
  }

  busyText(): string {
    const frames = ocLoaderFrames();
    const frame = frames[Math.floor(Date.now() / 90) % frames.length] || "";
    const verb = this.liveTool ? toolVerb(this.liveTool.name) : this.thinkVerb;
    const base = `${frame} ${verb}…`;
    const tok = this.tokenText();
    return tok ? cyan(base) + "  " + tok : cyan(base);
  }

  render(width: number): string[] {
    const sep = dim(" • ");
    const left: string[] = [];
    if (CFG.vimStatusMode !== false) {
      const m = this.mode;
      const tone = m === "CMD" ? cyan : m === "QUEUED" ? green : dim;
      if (m === "BUSY") {
        left.push(" " + this.busyText() + " ");
      } else {
        left.push(tone(" " + m.toLowerCase() + " "));
      }
    }
    if (CFG.vimStatusProject !== false) {
      try { const base = basename(process.cwd()); if (base) left.push(dim("in:" + base)); } catch {}
    }
    if (CFG.vimStatusGit) {
      const g = getGitBranch();
      if (g) left.push(dim("git:" + g));
    }
    if (this.autoMode) left.push(red("⚠ auto"));
    if (this.plan) left.push(dim(this.plan));
    if (this.quiet_for >= 5 && this.phase !== "done") left.push(dim(`quiet ${this.quiet_for}s`));

    const right: { key: string; text: string; priority: number }[] = [];
    if (CFG.vimStatusTokens !== false && (this.ctxTokens || this.outTokens)) {
      const tok = this.ctxTokens ? ocTokFmt(this.ctxTokens) : ocTokFmt(this.outTokens);
      const pctVal = this.ctxPct();
      const pct = this.ctxWindow ? ` · ${Number.isInteger(pctVal) ? String(pctVal) : pctVal.toFixed(1)}%` : "";
      right.push({ key: "tokens", text: `context ${tok}${pct}`, priority: 3 });
    }
    right.push({ key: "model", text: this.modelLabel || "default", priority: 1 });
    if (CFG.vimStatusCost !== false && this.sessCost != null) {
      right.push({ key: "cost", text: this.sessCost < 0.01 ? "<$0.01" : "$" + this.sessCost.toFixed(2), priority: 4 });
    }
    if (CFG.vimStatusClock !== false) {
      right.push({ key: "clock", text: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }), priority: 6 });
    }
    const joinLeft = () => left.join(" ");
    const joinRight = () => right.map((x) => x.text).join(sep);
    const vis = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "").length;
    const maxWidth = Math.max(1, width - 2);
    const lineWidth = () => vis(joinLeft()) + (left.length && right.length ? vis(sep) : 0) + vis(joinRight());
    while (lineWidth() > maxWidth) {
      let idx = -1;
      for (let i = 0; i < right.length; i++) if (right[i].priority > 2 && (idx < 0 || right[i].priority > right[idx].priority)) idx = i;
      if (idx < 0) break;
      right.splice(idx, 1);
    }
    if (lineWidth() > maxWidth) {
      const m = right.find((x) => x.key === "model") as any;
      if (m) m.text = m.short || m.text;
    }
    if (lineWidth() > maxWidth) {
      const m = right.find((x) => x.key === "model");
      if (m) m.text = m.text.length > 8 ? m.text.slice(0, 7) + "…" : m.text;
    }
    let line = joinLeft() + (left.length && right.length ? sep : "") + joinRight();
    if (vis(line) > maxWidth) {
      const modePlain = left.length ? left[0].replace(/\x1b\[[0-9;]*m/g, "") : "";
      const spark = this.ctxHist.spark(width);
      const sparkPlain = spark.replace(/\x1b\[[0-9;]*m/g, "");
      const room = Math.max(1, maxWidth - vis(modePlain) - (modePlain ? 3 : 0));
      line = modePlain + (modePlain && sparkPlain ? " • " : "") + Array.from(sparkPlain).slice(-room).join("");
    }
    const padded = line + " ".repeat(Math.max(0, width - vis(line)));
    return [truncateToWidth(padded, width)];
  }
  invalidate() {}
}

// ---- toast bar ----
export class ToastBar implements Component {
  private manager: ToastManager;
  constructor(manager: ToastManager) { this.manager = manager; }
  render(width: number): string[] {
    const line = this.manager.line(width);
    if (!line) return [];
    return [truncateToWidth(line, width)];
  }
  invalidate() {}
}

// ---- receipt lines component ----
export class ReceiptLines implements Component {
  private rec: Receipt;
  private sessModel: string;
  private totalTokens: number | null;
  constructor(rec: Receipt, sessModel: string, totalTokens: number | null) {
    this.rec = rec;
    this.sessModel = sessModel;
    this.totalTokens = totalTokens;
  }
  render(width: number): string[] {
    return ocReceiptLines(this.rec, width, { sessModel: this.sessModel, totalTokens: this.totalTokens });
  }
  invalidate() {}
}

// ---- tool card ----
export class ToolCard implements Component {
  name: string;
  target: string;
  args: Record<string, unknown>;
  seed: number;
  startedAt: number;
  secs = 0;
  state: "running" | "ok" | "denied" | "failed" = "running";
  out = "";
  private view: ChatView;
  // a card's lines only change when its state, timing or expanded-ness does, so
  // the wrapped/flickered result is kept and every frame just hands it back
  private cacheKey = "";
  private cacheLines: string[] = [];
  constructor(view: ChatView, name: string, target: string, args: Record<string, unknown> = {}) {
    this.view = view; this.name = name; this.target = target; this.args = args;
    this.seed = ocRand(997);
    this.startedAt = Date.now();
  }
  finish(out: string, denied: boolean) {
    this.secs = Math.round((Date.now() - this.startedAt) / 100) / 10;
    this.out = out ?? "";
    this.state = denied ? "denied" : /^\s*error/i.test(this.out) ? "failed" : "ok";
    this.cacheKey = "";
  }
  render(width: number, compact = false, indent = "  "): string[] {
    const key = `${width}|${compact ? 1 : 0}|${indent}|${this.state}|${this.secs}|${this.out.length}|${this.view.expandTools ? 1 : 0}`;
    if (key === this.cacheKey) return this.cacheLines;
    const lines = this.buildLines(width, compact, indent);
    this.cacheKey = key;
    this.cacheLines = lines;
    return lines;
  }
  private buildLines(width: number, compact: boolean, indent: string): string[] {
    const bullet = this.state === "failed" || this.state === "denied" ? red("✗") : this.state === "running" ? dim("·") : dim("✓");
    const left = `${indent}${bullet} ${bold(ocToolDisplayName(this.name))}${this.target ? " " + this.target : ""}`;
    const timeText = this.state === "running" ? "" : (this.secs < 1 ? "<1s" : `${this.secs}s`);
    const gap = Math.max(1, width - visibleWidth(left) - timeText.length);
    const head = left + (timeText ? " ".repeat(gap) + dim(timeText) : "");
    const lines = [truncateToWidth(head, width)];
    if (compact) {
      if (this.out.trim()) lines[0] = truncateToWidth(head + dim("  · ctrl+o"), width);
      return lines;
    }
    const hunks = ocDiffHunksFor(this.name, this.args);
    if (hunks.length) {
      const st = ocDiffStat(this.name, this.args);
      const at = /at line (\d+)/.exec(this.out);
      const startLine = at ? Number(at[1]) : 1;
      const isNewFile = /^(write|create|create_file|write_file)$/.test(
        String(this.name || "").toLowerCase().replace(/^.*[.:\/]/, ""),
      );
      const totalAdd = st?.add ?? hunks.reduce((s, h) => s + ocDiffHunkCounts(h).add, 0);
      const totalDel = st?.del ?? hunks.reduce((s, h) => s + ocDiffHunkCounts(h).del, 0);
      const statsText = `${green(`+${totalAdd}`)}${totalDel ? ` ${red(`-${totalDel}`)}` : ""}`;
      let head: string;
      if (hunks.length > 1) head = `${hunks.length} edits ${statsText}`;
      else if (isNewFile) head = `${statsText} ${dim("· new file")}`;
      else head = `${statsText}${at ? dim(` at line ${at[1]}`) : ""}`;
      lines.push(truncateToWidth(`${indent}${head}`, width));
      hunks.forEach((hunk, i) => {
        if (hunks.length > 1) {
          lines.push(truncateToWidth(
            `${indent}Edit ${i + 1}/${hunks.length}${i === 0 && at ? dim(` at line ${at[1]}`) : ""}`,
            width,
          ));
        }
        if (ocDiffMode(width) === "split" && !isNewFile && ocDiffHasBothSides(hunk)) {
          for (const l of ocDiffRenderSplit(hunk, width)) lines.push(truncateToWidth(l, width));
        } else {
          for (const l of ocDiffRenderUnified(hunk, width, startLine)) lines.push(truncateToWidth(l, width));
        }
      });
      if (this.out.trim() && this.view.expandTools) {
        for (const l of ocCleanToolOut(this.out).slice(0, 20)) lines.push(truncateToWidth(dim(`${indent}  ${l}`), width));
      }
      return lines;
    }
    if (this.out.trim()) {
      const all = ocCleanToolOut(this.out);
      if (!this.view.expandTools) {
        lines.push(truncateToWidth(dim(`${indent}└ Done (${all.length} line${all.length === 1 ? "" : "s"}) (ctrl+o to toggle)`), width));
        return lines;
      }
      const CAP = 30;
      const shown = all.slice(0, CAP);
      shown.forEach((l, i) => lines.push(truncateToWidth(dim(`${indent}${i === 0 ? "└ " : "  "}${l}`), width)));
      const hidden = all.length - shown.length;
      if (hidden > 0) lines.push(truncateToWidth(dim(`${indent}  … ${hidden} more line${hidden === 1 ? "" : "s"} (truncated)`), width));
      return lines;
    }
    return lines;
  }
  invalidate() { this.cacheKey = ""; }
}

// ---- tool group ----
export class ToolGroup implements Component {
  cards: ToolCard[] = [];
  private view: ChatView;
  private cacheKey = "";
  private cacheLines: string[] = [];
  constructor(view: ChatView) { this.view = view; }
  add(card: ToolCard) { this.cards.push(card); this.cacheKey = ""; }
  render(width: number): string[] {
    const cards = this.cards;
    if (cards.length <= 1) return cards.flatMap((c) => c.render(width));
    const key = `${width}|${this.view.expandTools ? 1 : 0}|${cards.length}|` +
      cards.map((c) => c.state + ":" + c.secs + ":" + c.out.length).join(",");
    if (key === this.cacheKey) return this.cacheLines;
    const expanded = this.view.expandTools;
    const running = cards.some((c) => c.state === "running");
    const bad = cards.filter((c) => c.state === "failed" || c.state === "denied").length;
    const counts = new Map<string, number>();
    for (const c of cards) counts.set(ocToolDisplayName(c.name), (counts.get(ocToolDisplayName(c.name)) ?? 0) + 1);
    const names = [...counts].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", ");
    const secs = cards.reduce((s, c) => s + c.secs, 0);
    const timing = running ? "" : dim(` · ${secs.toFixed(1)}s`);
    const hint = expanded ? "" : dim("  · ctrl+o expand");
    const failedText = bad ? ` ${red(`· ${bad} failed`)}` : "";
    const bar = bad ? red("▌") : dim("▌");
    const lines = [truncateToWidth(`  ${bar} ${bold(names)}${failedText}${timing}${hint}`, width)];
    if (!expanded) { this.cacheKey = key; this.cacheLines = lines; return lines; }
    for (const c of cards) lines.push(...c.render(width, false, "    "));
    this.cacheKey = key; this.cacheLines = lines;
    return lines;
  }
  invalidate() { this.cacheKey = ""; }
}

// ---- chat log ----
type Role = "user" | "assistant" | "system" | "tool";

// where the still-growing reply can be cut into "finished" and "being written"
function stableCut(text: string): number {
  let cut = text.lastIndexOf("\n\n") + 2;
  if (cut < 2) return 0;
  let n = 0, last = -1;
  const re = /^```/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) { n++; last = m.index; }
  if (n % 2 === 1) cut = Math.min(cut, last);
  return cut;
}

// a reply while it is still streaming in: finished paragraphs go through the
// markdown renderer once and are cached, the paragraph being written is just
// wrapped as plain text. keeps a long reply linear instead of re-parsing the
// whole thing on every delta.
class StreamingReply implements Component {
  private md: Markdown | null = null;
  private mdText = "";
  private tailText = "";
  private tailLines: { width: number; text: string; lines: string[] } | null = null;

  setText(text: string, complete = false) {
    if (complete) {
      if (text !== this.mdText) {
        this.mdText = text;
        if (!this.md) this.md = new Markdown(text, 0, 0, markdownTheme);
        else this.md.setText(text);
      }
      this.tailText = "";
      this.tailLines = null;
      return;
    }
    const cut = stableCut(text);
    const stable = text.slice(0, cut);
    if (stable !== this.mdText) {
      this.mdText = stable;
      if (stable.trim()) {
        if (!this.md) this.md = new Markdown(stable, 0, 0, markdownTheme);
        else this.md.setText(stable);
      }
    }
    const tail = text.slice(cut);
    if (tail !== this.tailText) { this.tailText = tail; this.tailLines = null; }
  }

  render(width: number): string[] {
    const out: string[] = [];
    if (this.md && this.mdText.trim()) out.push(...this.md.render(width));
    const tail = this.tailText.replace(/^\n+/, "");
    if (tail.trim()) {
      if (!this.tailLines || this.tailLines.width !== width || this.tailLines.text !== tail) {
        this.tailLines = { width, text: tail, lines: new Text(tail, 0, 0).render(width) };
      }
      if (out.length) out.push("");
      out.push(...this.tailLines.lines);
    }
    return out;
  }

  invalidate() { this.md?.invalidate(); this.tailLines = null; }
}


export class ChatView extends Container {
  showThinking = false;
  expandTools = false;
  title = "";
  onTitle?: (title: string) => void;
  readonly status = new StatusBar();
  readonly toastManager = new ToastManager();
  readonly toastBar = new ToastBar(this.toastManager);

  sessionId: string | null = null;
  sessCost: number | null = null;
  sessModel = "";
  totalTokens: number | null = null;
  run: RunRecord | null = null;
  lastFinish: { ms: number; bits: string; isError: boolean } | null = null;
  private md: StreamingReply | null = null;
  private mdText = "";
  private reasoningAll: { box: ThinkingBlock; text: string }[] = [];
  private curReasoning: { box: ThinkingBlock; text: string } | null = null;
  private pendingArgs = new Map<string, Record<string, unknown>>();
  private cards = new Map<string, ToolCard>();
  private lastCard: ToolCard | null = null;
  private openGroup: ToolGroup | null = null;
  private lastRole: Role | "" = "";
  private transcript: { role: Role; text: string }[] = [];
  private lastCodeBlock: string | null = null;
  private lastReply = "";
  private estChars = 0;
  private finalModel: string | null = null;
  private finalMsgCost: number | null = null;
  private finalUsage: { input: number | null; output: number | null } | null = null;

  setSessionId(id: string) { this.sessionId = id; }
  setSessModel(m: string) { this.sessModel = m; this.status.setModel(m); }
  setEffort(label: string) { this.status.setEffort(label); }

  beginRun() {
    if (this.run && !this.run.receipted && this.run.idleAt && Date.now() - this.run.idleAt < 5000) {
      this.run.idleAt = 0;
    } else {
      this.run = newRun(this.sessCost, this.totalTokens);
    }
    this.estChars = 0;
    this.finalModel = null; this.finalMsgCost = null; this.finalUsage = null;
    this.lastFinish = null;
    this.status.thinkVerb = thinkVerb();
    this.status.resetRunTokens();
    this.status.setMode("BUSY");
  }

  private ensureGap(role: Role) {
    if (this.lastRole && this.lastRole !== role) this.addChild(new Spacer(1));
    this.lastRole = role;
  }

  private groupFor(): ToolGroup {
    if (!this.openGroup) {
      this.ensureGap("assistant");
      this.openGroup = new ToolGroup(this);
      this.addChild(this.openGroup);
    }
    return this.openGroup;
  }

  addUser(text: string) {
    this.openGroup = null;
    this.ensureGap("user");
    this.transcript.push({ role: "user", text });
    this.addChild(new Hang(new Markdown(text, 0, 0, markdownTheme), USER_ICON, "  ", userTint));
  }

  // a local shell command, shown as a tool call so it matches the rest of the transcript
  addShell(cmd: string, out: string, failed: boolean, name = "bash") {
    const card = new ToolCard(this, name, cmd, {});
    card.finish(out, false);
    if (failed) card.state = "failed";
    this.groupFor().add(card);
    this.openGroup = null;
    this.lastRole = "tool";
    this.md = null; this.mdText = "";
  }

  addSystem(text: string) {
    if (this.toastManager.maybeToast(text)) return;
    this.openGroup = null;
    this.ensureGap("system");
    this.transcript.push({ role: "system", text });
    if (hasMarkdown(text)) this.addChild(new Markdown(text, 0, 0, systemMarkdownTheme));
    else this.addChild(new Text(dim(text), 0, 0));
  }

  showToast(text: string) { this.toastManager.show(text); }
  getLastCodeBlock(): string | null { return this.lastCodeBlock; }
  getLastReply(): string { return this.lastReply; }

  searchTranscript(query: string): string[] {
    const q = query.toLowerCase();
    if (!q) return [];
    const out: string[] = [];
    for (const t of this.transcript) {
      for (const line of t.text.split("\n")) {
        if (line.toLowerCase().includes(q)) {
          out.push(`${t.role}: ${clip(line.trim(), 100)}`);
          if (out.length >= 20) return out;
        }
      }
    }
    return out;
  }

  reset() {
    this.clear();
    this.status.reset();
    this.md = null; this.mdText = "";
    this.curReasoning = null; this.reasoningAll = [];
    this.pendingArgs.clear(); this.cards.clear(); this.lastCard = null; this.openGroup = null;
    this.title = ""; this.lastRole = ""; this.transcript = [];
    this.lastCodeBlock = null; this.lastReply = "";
    this.run = null; this.lastFinish = null; this.estChars = 0;
  }

  toggleThinking() {
    this.showThinking = !this.showThinking;
    for (const r of this.reasoningAll) this.paintReasoning(r);
    const n = this.reasoningAll.length;
    this.showToast(this.showThinking
      ? `reasoning shown${n ? "" : " (none yet, shows on the next reply)"}`
      : `reasoning hidden${n ? "" : " (none yet)"}`);
  }
  toggleTools() { this.expandTools = !this.expandTools; }

  private newSegment() { this.md = null; this.mdText = ""; this.curReasoning = null; this.openGroup = null; }
  private paintReasoning(r: { box: ThinkingBlock; text: string }) {
    r.box.set(this.showThinking, r.text);
  }
  private ensureReasoning() {
    if (!this.curReasoning) {
      this.curReasoning = { box: new ThinkingBlock(), text: "" };
      this.addChild(this.curReasoning.box);
      this.reasoningAll.push(this.curReasoning);
    }
    this.paintReasoning(this.curReasoning);
  }
  private ensureMarkdown() {
    if (!this.md) {
      this.ensureGap("assistant");
      this.openGroup = null;
      this.md = new StreamingReply();
      this.md.setText(replyText(this.mdText));
      this.addChild(this.md);
    }
    return this.md;
  }
  private noteCodeBlock(text: string) {
    if (!text.includes("```")) return;
    const found = lastCodeBlockIn(text);
    if (found) this.lastCodeBlock = found;
  }

  apply(ev: ChatEvent) {
    switch (ev.t) {
      case "echo": break;
      case "inject": {
        // a queued message that was pulled into the reply in progress with ctrl+enter
        const said = String((ev.msg && (ev.msg.text || ev.msg.content)) || "").trim();
        if (said) this.addUser(said);
        break;
      }
      case "status": this.status.update(ev); break;
      case "ctx": {
        const tokens = typeof ev.tokens === "number" ? ev.tokens : (typeof ev.ctxTokens === "number" ? ev.ctxTokens : 0);
        const window = typeof ev.window === "number" ? ev.window : (typeof ev.ctxWindow === "number" ? ev.ctxWindow : 0);
        if (tokens) {
          this.totalTokens = tokens;
          this.status.setCtx(tokens, window, this.sessionId, this.run || "idle");
          if (window) this.status.ctxTokens = tokens;
        }
        if (window && tokens) {
          const pct = Math.round(tokens / window * 100);
          const prev = (this as any)._lastCtxPct ?? 0;
          if (pct >= 95 && prev < 95) this.showToast(`context ${pct}% full, /compact or /new now`);
          else if (pct >= 80 && pct < 95 && prev < 80) this.showToast(`context ${pct}% full, consider /compact or /new`);
          (this as any)._lastCtxPct = pct;
        }
        break;
      }
      case "start": this.newSegment(); break;
      case "reasoning":
        this.ensureReasoning();
        this.curReasoning!.text += ev.text ?? "";
        this.paintReasoning(this.curReasoning!);
        break;
      case "delta":
        this.mdText += ev.text ?? "";
        this.estChars += String(ev.text ?? "").length;
        this.lastReply += ev.text ?? "";
        if (this.run) this.run.replySeen = true;
        this.ensureMarkdown().setText(replyText(this.mdText));
        this.noteCodeBlock(this.mdText);
        this.status.setDraft(this.mdText.length);
        break;
      case "usage": {
        const out = typeof ev.out === "number" ? ev.out : (typeof ev.output === "number" ? ev.output : undefined);
        const input = typeof ev.in === "number" ? ev.in : (typeof ev.input === "number" ? ev.input : (typeof ev.inputTokens === "number" ? ev.inputTokens : undefined));
        this.status.setUsage(out, input);
        this.status.addUsage(out, input);
        if (typeof ev.est === "number" && !this.status.outTokens) this.status.setUsage(ev.est, undefined);
        const costInfo = ev.cost != null || ev.costUsd != null || ev.estimatedCostUsd != null || ev.totalCostUsd != null || ev.usage ? (ev.usage && typeof ev.usage === "object" ? { ...ev.usage, model: ev.model || this.sessModel } : { ...ev, model: ev.model || this.sessModel }) : null;
        if (costInfo) {
          const c = ocCost(costInfo, this.sessModel);
          if (c.usd != null && c.usd >= 0) {
            if ((costInfo as any).costUsd != null || (costInfo as any).estimatedCostUsd != null || (costInfo as any).totalCostUsd != null) this.sessCost = Math.max(this.sessCost ?? 0, c.usd);
            this.status.setSessCost(this.sessCost);
          }
        }
        const snap = ocUsageSnapshot(ev.usage ? { usage: ev.usage } : ev);
        if (snap) this.finalUsage = snap;
        if (ev.model && typeof ev.model === "string") this.finalModel = ev.model;
        break;
      }
      case "calls": {
        this.md = null; this.mdText = "";
        this.status.setDraft(0);
        for (const c of (ev.calls ?? []) as { id: string; name: string; args: Record<string, unknown> }[]) {
          const args = c.args ?? {};
          this.pendingArgs.set(c.id, args);
          const card = new ToolCard(this, c.name, targetOf(c.name, args), args);
          this.cards.set(c.id, card);
          this.lastCard = card;
          this.groupFor().add(card);
          if (this.run) {
            this.run.tools++;
            this.run.calls.push({ name: String(c.name || ""), t0: Date.now(), t1: null, failed: false });
          }
          this.status.setLiveTool(c.name, card.seed, card.startedAt);
        }
        break;
      }
      case "tool": {
        let card = this.cards.get(ev.id);
        if (!card) {
          const args = this.pendingArgs.get(ev.id) ?? {};
          card = new ToolCard(this, ev.name ?? "tool", targetOf(ev.name ?? "", args), args);
          this.groupFor().add(card);
        }
        card.finish(String(ev.out ?? ""), Boolean(ev.denied));
        this.lastRole = "tool";
        this.transcript.push({ role: "tool", text: `${ev.name ?? "tool"}: ${String(ev.out ?? "")}` });
        const call = this.run?.calls.find((x) => x.t1 == null && x.name === (ev.name ?? ""));
        if (call) { call.t1 = Date.now(); call.failed = Boolean(ev.denied) || /^\s*error/i.test(String(ev.out ?? "")); }
        if (this.run) {
          const st = ocDiffStat(ev.name ?? "", this.pendingArgs.get(ev.id) ?? {});
          if (st) { for (const f of st.files) this.run.files.add(f); this.run.add += st.add; this.run.del += st.del; }
          if (Boolean(ev.denied) || /^\s*error/i.test(String(ev.out ?? ""))) this.run.failed++;
        }
        const running = Array.from(this.cards.values()).find((x) => x.state === "running");
        if (running) this.status.setLiveTool(running.name, running.seed, running.startedAt);
        else this.status.clearLiveTool();
        this.md = null; this.mdText = "";
        break;
      }
      case "phase": if (ev.text) this.addSystem(ev.text); break;
      case "plan_note": if (ev.text) this.addSystem(ev.text); break;
      case "title":
        if (ev.title) { this.title = ev.title; this.onTitle?.(ev.title); }
        break;
      case "final":
        if (typeof ev.content === "string" && ev.content.trim()) {
          this.mdText = ev.content;
          this.lastReply = ev.content;
          if (this.run) this.run.replySeen = true;
          this.ensureMarkdown().setText(replyText(this.mdText), true);
          this.transcript.push({ role: "assistant", text: ev.content });
          this.noteCodeBlock(ev.content);
          this.status.setDraft(0);
        }
        if (ev.model && typeof ev.model === "string") this.finalModel = ev.model;
        if (ev.usage && typeof ev.usage === "object") {
          const snap = ocUsageSnapshot({ usage: ev.usage });
          if (snap) this.finalUsage = snap;
          if (typeof ev.usage.cost?.total === "number") this.finalMsgCost = ev.usage.cost.total;
        }
        break;
      case "error":
        this.openGroup = null;
        this.ensureGap("system");
        this.addChild(new Text(red("error: " + (ev.text ?? "unknown")), 0, 0));
        if (this.run && !this.run.providerError) this.run.providerError = String(ev.text ?? "");
        break;
      case "queued": this.addSystem(`queued (position ${ev.position ?? "?"})`); break;
      default: break;
    }
  }

  finish(): { ms: number; bits: string; isError: boolean } {
    this.status.update({ t: "status", phase: "done", detail: "done" });
    this.status.clearLiveTool();
    this.status.setMode("IDLE");
    if (this.mdText.trim()) this.transcript.push({ role: "assistant", text: this.mdText });
    const run = this.run;
    let result = { ms: 0, bits: "", isError: false };
    if (run) {
      const fin = ocFinishRun(run, "done");
      result = fin;
      run.idleAt = Date.now();
    }
    this.lastFinish = result;
    return result;
  }

  abort() {
    this.addSystem("run aborted");
    this.status.update({ t: "status", phase: "done", detail: "aborted" });
    if (this.run) this.run.idleAt = Date.now();
  }
}
export { diffDim, diffBold, diffRed, diffGreen, ocDurFine };


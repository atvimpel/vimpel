import {
  ProcessTerminal,
  TuiMainScreen,
  truncateToWidth,
  visibleWidth,
  type Component,
  type SelectItem,
} from "@earendil-works/pi-tui";
import { ChatView, parseGitStatus, pushPromptHistory } from "./chat.ts";
import { streamChat, postStop, waitForStop, newSid, listModels, listSessions, loadSession, getConfig, postConfig, postChatSettings, modelLabelFromList, type ModelList } from "./client.ts";
import { openPicker, pickerOpen } from "./picker.ts";
import { CFG, ocDur, ocRand, ORANGE_RAMP } from "./theme.ts";
import { ocGreeterBlock, ocSessionTip } from "./greeter.ts";
import { clampEffort, effortName, effortSettings, effortPickerItems, parseEffort, effortSummary, type EffortLevel } from "./effort.ts";
import { ChatBarChips, chatBarBorderColor, chatBarShortIds, type ChatBarSeg } from "./chatbar.ts";
import { Composer, normalizeKey } from "./composer.ts";
import { suggestFor } from "./suggest.ts";
import { EffortSlider } from "./slider.ts";
import { Questionnaire, parseAsk, type AskQuestion } from "./questionnaire.ts";
import { spawn, spawnSync } from "node:child_process";
import { ocAwayDigest, ocSeenRead, ocSeenWrite } from "./receipt.ts";
import { PlanBar, normalizePlan, postPlan } from "./plan.ts";
import { approvalFromEvent, postApprove, type ApprovalRequest } from "./permissions.ts";
import { createUsageStore, usageFile, TIERS } from "./usage.ts";
import { recordPrompt, recordTokens, renderStats } from "./stats.ts";

const usage = createUsageStore(usageFile());

let chatBarBusy = false;

const HELP = [
  "**commands:**",
  "- **/cmd <command>** — run a command in your local shell; the output shows here and the agent doesn't see it",
  "- **/stats** — prompts and tokens in/out per day as a contribution grid, saved to ~/.pcchat/usage.json",
  "- **chat bar** — input border dims when idle, accent while the agent is busy · below the input: session · think · ✓ last run, plus char count · ≈tok · +N more · 📋 paste flash · empty box shows a rotating hint",
  "- **Ctrl-o** — scroll mode · j/k lines · Ctrl-d/Ctrl-u half page · gg/G top/bottom · / find · q/Esc back to typing · mouse wheel works too, Shift-drag still selects\n",
  "- **Tab** — autocomplete below the input (slash commands on `/`, file paths elsewhere) · ↑↓ pick · Enter/Tab apply · Esc dismiss",
].join("\n");

const EXIT_TEXTS = [
  "later —",
  "done for now. see you next time.",
  "bye — your chats are saved.",
  "ok, shutting down. 👋",
];
const pickRandom = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];

function setTitle(title: string) {
  if (!CFG.terminalTitle) return;
  process.stdout.write(`\x1b]0;${title}\x07`);
}
function copyOSC52(text: string) {
  const b64 = Buffer.from(text, "utf8").toString("base64");
  process.stdout.write(`\x1b]52;c;${b64}\x07`);
}

const terminal = new ProcessTerminal();
const tui = new TuiMainScreen(terminal);
const view = new ChatView();
const chatBarState = {
  getText: (): string => {
    try {
      return editor.getText();
    } catch { return ""; }
  },
  getBottomSegs: (): ChatBarSeg[] => {
    const segs: ChatBarSeg[] = [];
    if (lastDone && lastDone.bits) segs.push({ p: 1, t: `${lastDone.isError ? "✗" : "✓"} ${lastDone.bits}` });
    segs.push({ p: 2, t: thinkSegText() });
    let typed = "";
    try { typed = editor.getText(); } catch { typed = ""; }
    if (incognito) segs.push({ p: 3, t: "incognito", k: "session" });
    return segs;
  },
  getImages: (): string[] => [],
};
const chatBarChips = new ChatBarChips(chatBarState);
function ocStripLeadingPadding(line: string): string {
  let out = "";
  let i = 0;
  let seenVisible = false;
  while (i < line.length) {
    if (line[i] === "\x1b" && line[i + 1] === "[") {
      const j = line.indexOf("m", i);
      if (j < 0) break;
      out += line.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (!seenVisible && line[i] === " ") { i++; continue; }
    seenVisible = true;
    out += line[i];
    i++;
  }
  return out;
}
class OcChatBarStrip implements Component {
  render(width: number): string[] {
    const lines = chatBarChips.render(width).filter((l) => visibleWidth(l) > 0);
    if (!lines.length) return [];
    return lines.map((l) => truncateToWidth(ocStripLeadingPadding(l), width));
  }
  invalidate() { chatBarChips.invalidate?.(); }
}
const chatBarChipsStrip = new OcChatBarStrip();
class OcComposerGap implements Component {
  render(_width: number): string[] { return [""]; }
  invalidate() {}
}
const composerGap = new OcComposerGap();
let ocScrollTop = 0;
let ocScrollStick = true;
// the title moves into the status bar, as its first element, when the greeter isn't on the page
function ocViewTop(lines: string[], h: number): number {
  const maxTop = Math.max(0, lines.length - h);
  return ocScrollStick ? maxTop : Math.min(Math.max(0, ocScrollTop), maxTop);
}
class OcStatusBar implements Component {
  render(width: number): string[] {
    const lines = view.status.render(width);
    return lines.length ? [lines[0] ?? ""] : [""];
  }
  invalidate() {}
}
const ocStatusBar = new OcStatusBar();
class OcScrollableChat implements Component {
  render(width: number): string[] {
    const lines = view.render(width);
    const h = ocAvailableRows(width);
    // always hand back exactly h rows: a short transcript is padded above, so the
    // bottom components stay pinned to the bottom edge instead of floating up
    // a short transcript sits directly above the composer: blank space goes above it
    const fill = (rows: string[]) => (rows.length >= h ? rows : [...Array(h - rows.length).fill(""), ...rows]);
    // the scroll position never goes past the last full page, so a slice is only ever short
    // when the whole transcript is shorter than the viewport
    const maxTop = Math.max(0, lines.length - h);
    if (ocScrollStick) {
      ocScrollTop = maxTop;
      return fill(lines.slice(ocScrollTop));
    }
    ocScrollTop = ocViewTop(lines, h);
    if (ocScrollTop >= maxTop) ocScrollStick = true;
    return fill(lines.slice(ocScrollTop, ocScrollTop + h));
  }
  invalidate() { view.invalidate?.(); }
  scrollToBottom() { ocScrollStick = true; tui.requestRender(); }
  wheelBy(n: number) { ocScrollStick = false; ocScrollTop = Math.max(0, ocScrollTop + n); tui.requestRender(); }
}
const ocScrollableChat = new OcScrollableChat();
// the chat gets whatever rows the components below it don't use, measured each frame,
// so a growing composer, plan bar or picker shrinks the chat instead of covering it
function ocBottomComponents(): Component[] {
  return [view.toastBar, composerGap, planBar, editor, chatBarChipsStrip];
}
function ocAvailableRows(width: number): number {
  const rows = process.stdout.rows || (terminal as unknown as { height?: number }).height || 24;
  const above = 1; // the status bar is always one line
  const below = ocBottomComponents().reduce((n, c) => n + c.render(width).length, 0);
  return Math.max(3, rows - above - below);
}
let nativeScroll = false;
function toggleNativeScroll() {
  if (!process.stdout.isTTY) return view.showToast("not a terminal");
  if (!nativeScroll) {
    nativeScroll = true;
    process.stdout.write("\x1b[?1006l\x1b[?1000l\x1b[?1049l");
    view.showToast("terminal scrollback on · /scroll to return");
  } else {
    nativeScroll = false;
    process.stdout.write("\x1b[?1049h\x1b[?1000h\x1b[?1006h");
    ocScrollableChat.scrollToBottom();
    view.showToast("internal scrolling on");
  }
  tui.requestRender(true);
}

const editor = new Composer({
  state: chatBarState,
  borderColor: () => chatBarBorderColor(chatBarBusy),
  suggest: suggestFor,
  commandHint: (name) => (name === "model" ? modelLabel : ""),
});
let sid: string = newSid();


const planBar = new PlanBar();
let planEditing = false;



const approvalQueue: ApprovalRequest[] = [];
let approvalOpen = false;
function showNextApproval() {
  if (approvalOpen || !approvalQueue.length) return;
  const a = approvalQueue.shift()!;
  approvalOpen = true;
  let answered = false;
  const firstLine = a.code.split("\n").find((l) => l.trim()) ?? "";
  const title = `approve · ${a.reason || "a tool wants to run"}`.slice(0, 70);
  openPicker({
    tui, above: editor, title,
    items: [
      { value: "allow", label: "allow", description: firstLine.slice(0, 60) },
      { value: "deny", label: "deny" },
    ],
    onClose: () => {
      setTimeout(() => {
        if (!answered) void postApprove(a.id, false).catch(() => {});
        approvalOpen = false;
        refocusEditor();
        showNextApproval();
      }, 0);
    },
    onPick: (item) => {
      answered = true;
      postApprove(a.id, item.value === "allow").catch(() => view.showToast("could not send the answer"));
    },
  });
}
function setPlan(p: unknown) {
  planBar.set(p);
  tui.requestRender();
}
async function planAction(action: "next" | "finish" | "clear" | "edit", extra: { steps?: string[] } = {}) {
  if (busy) return view.showToast("wait for the reply to finish first");
  try {
    const r = await postPlan(sid, action, extra);
    setPlan(r.plan ?? null);
  } catch {
    view.showToast("could not update the plan");
  }
}
let incognito = false;
const incognitoIds = new Set<string>();
let busy = false;
let lastPrompt = "";
let model: string | null = null;
let modelLabel = "default";
let modelListCache: ModelList | null = null;
function friendlyModelLabel(backend: string, model: string): string {
  const c = (modelListCache?.custom ?? []).find((x) => x.backend === backend && x.model === model);
  return c ? (c.name || c.alias) : `${backend}/${model}`;
}

let lastDone: { ms: number; bits: string; isError: boolean } | null = null;

let pendingAsk: { key: string; qs: AskQuestion[] } | null = null;
const dismissedAsks = new Set<string>();
function openPendingAsk(): void {
  const ask = pendingAsk;
  if (!ask || busy || dismissedAsks.has(ask.key)) return;
  view.status.setMode("PICKER");
  editor.setOverlay(new Questionnaire({
    qs: ask.qs,
    onSubmit: (text) => {
      editor.setOverlay(null);
      pendingAsk = null;
      refocusEditor();
      void editor.onSubmit?.(text);
    },
    onDismiss: () => {
      dismissedAsks.add(ask.key);
      editor.setOverlay(null);
      refocusEditor();
    },
  }));
  tui.requestRender(true);
}

let effort: EffortLevel = 0;
let effortLoaded = false;

const stats = { start: Date.now(), tools: 0, failed: 0, ctxHits: 0 };
let focused = true;


const HYPERCODE = 5;
let hotTimer: ReturnType<typeof setInterval> | null = null;
function syncHotTimer(): void {
  const wanted = effort === HYPERCODE || busy;
  if (wanted && !hotTimer) {
    hotTimer = setInterval(() => tui.requestRender(), 90);
    (hotTimer as any).unref?.();
  } else if (!wanted && hotTimer) {
    clearInterval(hotTimer);
    hotTimer = null;
  }
}
function thinkSegText(): string {
  const word = "think " + effortName(effort).toLowerCase();
  if (effort !== HYPERCODE) return word;
  const phase = (Date.now() / 900) % 1;
  return Array.from(word)
    .map((ch, k) => {
      const i = Math.floor((((phase - k * 0.06) % 1) + 1) % 1 * ORANGE_RAMP.length);
      return `\x1b[${ORANGE_RAMP[i]}m${ch}\x1b[39m`;
    })
    .join("");
}

function applyEffort(level: unknown, opts: { announce?: boolean; persist?: boolean } = {}): void {
  const next = clampEffort(level);
  const changed = next !== effort || !effortLoaded;
  effort = next;
  effortLoaded = true;
  syncHotTimer();
  view.setEffort(effortName(effort));
  if (opts.persist && changed && !incognito) {
    postConfig({ thinking_level: effort }).catch(() => {});
    const settings: Record<string, unknown> = {
      ...(model ? { model } : {}),
      ...effortSettings(effort),
    };
    postChatSettings(sid, settings).catch(() => {});
  }
  if (opts.announce) view.showToast(`effort: ${effortSummary(effort)}`);
  tui.requestRender();
}

async function loadEffortFromServer(): Promise<void> {
  try {
    const cfg = await getConfig();
    if (cfg && typeof cfg.thinking_level === "number") applyEffort(cfg.thinking_level);
    else { effortLoaded = true; view.setEffort(effortName(effort)); }
  } catch {
    effortLoaded = true;
    view.setEffort(effortName(effort));
  }
  tui.requestRender();
}
void loadEffortFromServer();

async function loadModelFromServer(): Promise<void> {
  try {
    const list = await listModels();
    modelListCache = list;
    const label = modelLabelFromList(list);
    if (label) {
      modelLabel = label;
      view.setSessModel(modelLabel);
    }
  } catch {
  }
  tui.requestRender();
}
void loadModelFromServer();

function chatSettingsForSend(): Record<string, unknown> | null {
  if (!effortLoaded) return model ? { model } : null;
  return { ...(model ? { model } : {}), ...effortSettings(effort) };
}


async function setAutoMode(on: boolean) {
  try {
    await postConfig({ auto: on });
    view.status.setAuto(on);
    view.showToast(on ? "auto mode on: writes and commands run without asking" : "manual mode: asks before new tools and sites");
  } catch {
    view.showToast("could not change the permission mode");
  }
  tui.requestRender();
}
async function openPermissions() {
  let on = false;
  try { on = !!(await getConfig()).auto; } catch {}
  openPicker({
    tui, above: editor, title: "permission mode",
    items: [
      { value: "manual", label: "manual", description: `${on ? "" : "current · "}asks before new tools or visiting new sites` },
      { value: "auto", label: "auto", description: `${on ? "current · " : ""}works on its own, stops only if something looks risky` },
    ],
    onClose: refocusEditor,
    onPick: (item) => {
      const want = item.value === "auto";
      if (want === on) return;
      if (!want) { void setAutoMode(false); return; }
      openPicker({
        tui, above: editor, title: "enable auto mode?",
        items: [
          { value: "enable", label: "enable auto mode", description: "file writes and shell commands run without asking" },
          { value: "keep", label: "keep manual" },
        ],
        onClose: refocusEditor,
        onPick: (choice) => { if (choice.value === "enable") void setAutoMode(true); },
      });
    },
  });
}

function notifyInit() {
  if (!CFG.focusReporting || !process.stdout.isTTY) return;
  try { process.stdout.write("\x1b[?1004h"); } catch {}
  process.once("exit", () => { try { if (process.stdout.isTTY) process.stdout.write("\x1b[?1004l"); } catch {} });
}
function notifyDone(ms: number, tools: number) {
  if (!CFG.notifyOnCompletion) return;
  if (!(ms >= (CFG.notifyAfterMs ?? 20000))) return;
  if (CFG.focusReporting && focused) return;
  const title = CFG.brand + " done";
  const body = ocDur(ms) + (tools ? " · " + tools + " tools" : "");
  try { process.stdout.write("\x1b]9;" + title + " (" + body + ")\x07"); } catch {}
  try { process.stdout.write("\x1b]777;notify;" + title + ";" + body + "\x07"); } catch {}
  if (!process.env.SSH_CLIENT && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
    try {
      const ch = spawn("notify-send", [title, body], { stdio: "ignore", detached: true });
      if (ch.unref) ch.unref();
    } catch {}
  }
}
function exitText(): string {
  const crises = stats.failed + stats.ctxHits;
  const bits = [
    ocDur(Date.now() - stats.start),
    stats.tools + " tool call" + (stats.tools === 1 ? "" : "s"),
    crises + " existential " + (crises === 1 ? "crisis" : "crises"),
  ];
  const line = "☾ " + bits.join(" · ");
  const closer = CFG.closers.length ? CFG.closers[ocRand(CFG.closers.length)] : "";
  return "\n" + line + (closer ? " — " + closer : "") + "\n";
}

function quit() {
  try { if (process.stdout.isTTY) process.stdout.write("\x1b[?2004l\x1b[?1006l\x1b[?1000l\x1b[?1049l"); } catch {}
  tui.stop();
  console.log(pickRandom(EXIT_TEXTS));
  if (Date.now() - stats.start > 3000) process.stdout.write(exitText());
  setTitle("");
  process.exit(0);
}

function refocusEditor() {
  view.status.setMode(busy ? "BUSY" : "IDLE");
  tui.setFocus(editor);

}

if (process.stdin.isTTY) {
  process.stdin.on("data", (chunk: Buffer) => {
    const key = chunk.toString("utf8");
    if (key.startsWith("\x1b[<")) {
      if (nativeScroll) return;
      const mm = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(key);
      if (mm && mm[4] === "M") {
        if (mm[1] === "64") ocScrollableChat.wheelBy(-3);
        if (mm[1] === "65") ocScrollableChat.wheelBy(3);
      }
      return;
    }
  });
}

tui.addChild(ocStatusBar);
tui.addChild(ocScrollableChat);
tui.addChild(view.toastBar);
tui.addChild(composerGap);
tui.addChild(planBar);
tui.addChild(editor);
tui.addChild(chatBarChipsStrip);
tui.setFocus(editor);

view.status.setMode("IDLE");
view.setSessModel(modelLabel);
view.setEffort(effortName(effort));
view.setSessionId(sid);
view.addSystem(ocGreeterBlock());
setTitle("tui · chat");
view.onTitle = (title) => setTitle(`tui · ${title}`);
notifyInit();
getConfig().then((c) => { view.status.setAuto(!!c.auto); tui.requestRender(); }).catch(() => {});
view.toastManager.onChange = () => {
  tui.requestRender();
  const cur = view.toastManager.current;
  if (cur) setTimeout(() => tui.requestRender(), cur.ms + 50);
};

async function awayDigestAtLoad() {
  try {
    if (!CFG.awayDigest) return;
    const since = ocSeenRead();
    ocSeenWrite();
    setInterval(ocSeenWrite, 60000).unref?.();
    if (!since || Date.now() - since < (CFG.awayMinMs || 600000)) return;
    const rows = await listSessions().catch(() => []);
    const text = ocAwayDigest(
      (rows || []).map((r: any) => ({ id: String(r.id), updated: Number(new Date(r.updated).getTime()) })),
      sid, since,
    );
    if (text && !busy) view.addSystem(text);
    tui.requestRender();
  } catch {}
}
void awayDigestAtLoad();

const promptHistory: string[] = [];
let historyPos = -1;
let historyDraft = "";
function recallPrompt(dir: -1 | 1): boolean {
  const n = promptHistory.length;
  if (!n || pickerOpen() || pendingAsk) return false;
  const text = editor.getText();
  if (historyPos === -1) {
    if (dir === 1 || text !== "") return false;
    historyDraft = text;
    historyPos = n;
  } else if (text !== promptHistory[historyPos]) {
    historyPos = -1;
    return false;
  }
  const next = historyPos + dir;
  if (next >= n) {
    historyPos = -1;
    editor.setText(historyDraft);
  } else {
    historyPos = Math.max(0, next);
    editor.setText(promptHistory[historyPos]);
  }
  tui.requestRender();
  return true;
}
function openPromptHistory() {
  if (!promptHistory.length) { view.showToast("no prompt history yet"); tui.requestRender(); return; }
  view.status.setMode("PICKER");
  openPicker({
    tui, above: editor, title: "history",
    items: promptHistory.map((p) => {
      const first = p.split("\n")[0] ?? "";
      const label = first.length > 70 ? first.slice(0, 69) + "…" : first;
      return { value: p, label, description: p.includes("\n") ? `${p.split("\n").length} lines` : "" };
    }),
    onClose: refocusEditor,
    onPick: (item) => { editor.setText(item.value); tui.requestRender(); },
  });
}

function gitDiffFor(path: string, status: string): string {
  try {
    if (status === "??") {
      const r = spawnSync("git", ["diff", "--no-index", "--", "/dev/null", path], { encoding: "utf8", timeout: 5000 });
      return r.stdout || "(no diff)";
    }
    const r = spawnSync("git", ["diff", "--", path], { encoding: "utf8", timeout: 5000 });
    return r.stdout || "(no diff)";
  } catch (e) { return String(e); }
}
function openChanges() {
  let files: { status: string; path: string }[] | null = null;
  try {
    const r = spawnSync("git", ["status", "--porcelain"], { encoding: "utf8", timeout: 3000 });
    if (r.status === 0) files = parseGitStatus(r.stdout);
  } catch {}
  if (files === null) { view.showToast("not a git repo (or git failed)"); tui.requestRender(); return; }
  if (!files.length) { view.showToast("no changes"); tui.requestRender(); return; }
  view.status.setMode("PICKER");
  openPicker({
    tui, above: editor, title: "changes",
    items: files.map((f) => ({ value: `${f.status}\t${f.path}`, label: f.path, description: f.status })),
    onClose: refocusEditor,
    onPick: (item) => {
      const [status, path] = item.value.split("\t");
      const diff = gitDiffFor(path ?? "", status ?? "");
      const lines = diff.replace(/\s+$/, "").split("\n");
      const shown = lines.length > 200 ? [...lines.slice(0, 200), `… ${lines.length - 200} more lines`] : lines;
      view.addSystem(`**changes · ${path}**\n\`\`\`diff\n${shown.join("\n")}\n\`\`\``);
      tui.requestRender();
    },
  });
}

tui.addInputListener((raw) => {
  const data = normalizeKey(raw);
  if (data === "\x1b[I") { focused = true; return {}; }
  if (data === "\x1b[O") { focused = false; return {}; }
  if (data === "\x03" || data === "\x04") quit();
  if (data === "\x1b" && planEditing) { planEditing = false; editor.setText(""); view.showToast("plan edit cancelled"); tui.requestRender(); return {}; }
  if (data === "\x1b" && busy && !editor.getText().startsWith("/")) stopActiveRun();
  if (data === "\x14") { view.toggleThinking(); tui.requestRender(true); }
  if (data === "\x0f") { view.toggleTools(); tui.requestRender(true); }
  if (data === "\x18") { view.toggleTools(); tui.requestRender(true); }
  if (data === "\x06") { view.showToast("use /find <text> — e.g. /find diff"); tui.requestRender(true); }
  if (data === "\x07") { copyLastCodeBlock(); tui.requestRender(true); }
  if (data === "\x19") { copyLastReply(); tui.requestRender(true); }
  if (data === "\x1by" || data === "\x1bY") { copyLastCodeBlock(); tui.requestRender(true); }
  if (data === "\x1bh" || data === "\x1bH") { openPromptHistory(); tui.requestRender(true); }
  if (!busy && (data === "\x1b[A" || data === "\x1bOA") && recallPrompt(-1)) return {};
  if (!busy && (data === "\x1b[B" || data === "\x1bOB") && recallPrompt(1)) return {};
  if (data === "\x1bg" || data === "\x1bG") { openChanges(); tui.requestRender(true); }
  if (data === "\x12") { showCtxOverlay(); tui.requestRender(true); }
  return {};
});


function copyLastCodeBlock() {
  const block = view.getLastCodeBlock();
  if (!block) { view.showToast("no code block yet"); return; }
  copyOSC52(block);
  const lines = block.split("\n").length;
  view.showToast(`copied last code block (${lines} line${lines === 1 ? "" : "s"})`);
}
function copyLastReply() {
  const reply = view.getLastReply();
  if (!reply) { view.showToast("nothing to copy yet"); return; }
  copyOSC52(reply);
  view.showToast(`reply copied · ${reply.length} chars`);
}
function showCtxOverlay() {
  const pct = view.status.ctxPct();
  const bits: string[] = [];
  bits.push(`context ${pct}%`);
  if (view.status.ctxTokens) bits.push(`${view.status.ctxTokens} tokens`);
  if (view.status.ctxWindow) bits.push(`window ${view.status.ctxWindow}`);
  if (view.status.outTokens) bits.push(`${view.status.outTokens} out`);
  if (view.sessCost != null) bits.push(`cost $${view.sessCost.toFixed(2)}`);
  if (view.sessModel) bits.push(`model ${view.sessModel}`);
  bits.push(`effort ${effortSummary(effort)}`);
  const spark = view.status.ctxHist.spark(80);
  view.addSystem(`**context overlay**\n- ${bits.join(" · ")}` + (spark ? `\n- history ${spark}` : ""));
}

function openTier() {
  if (busy) return view.showToast("wait for the reply to finish first");
  const current = usage.getTier().id;
  view.status.setMode("PICKER");
  openPicker({
    tui, above: editor, title: "insights",
    items: TIERS.map((t) => ({
      value: t.id,
      label: t.id === current ? `${t.name} · current` : t.name,
      description: t.off ? t.blurb : `${t.blurb} · ${Math.round(t.five / 1e5) / 10}M / 5h`,
    })),
    onClose: refocusEditor,
    onPick: (item) => {
      const t = TIERS.find((x) => x.id === item.value);
      if (!t) return;
      usage.setTier(t.id);
      view.showToast(`plan: ${t.name}`);
      tui.requestRender();
    },
  });
}

function showUsageOverlay() {
  usage.setLive({ thinking: effort, window: view.status.ctxWindow ?? 0 });
  const panel = usage.panel(sid);
  view.status.setMode("PICKER");
  editor.setOverlay({
    render: (w: number) => panel.render(w),
    handleInput: (data: string) => {
      if (normalizeKey(data) !== "\x1b") return;
      editor.setOverlay(null);
      refocusEditor();
      tui.requestRender(true);
    },
  });
  tui.requestRender(true);
}

function textOf(m: any): string {
  if (typeof m.text === "string") return m.text;
  if (typeof m.content === "string") return m.content;
  if (Array.isArray(m.content)) {
    return m.content.filter((b: any) => b && b.type === "text" && typeof b.text === "string").map((b: any) => b.text).join("");
  }
  if (Array.isArray(m.text)) return m.text.filter((t: any) => typeof t === "string").join("");
  return "";
}
function reasoningOf(m: any): string {
  if (typeof m.reasoning === "string") return m.reasoning;
  if (typeof m.thinking === "string") return m.thinking;
  if (Array.isArray(m.content)) {
    return m.content.filter((b: any) => b && (b.type === "reasoning" || b.type === "thinking") && typeof b.text === "string").map((b: any) => b.text).join("");
  }
  return "";
}
function callsOf(m: any): { id: string; name: string; args: Record<string, unknown> }[] {
  const raw = m.tool_calls ?? m.calls ?? [];
  if (Array.isArray(raw) && raw.length) {
    return raw.map((c: any, i: number) => ({
      id: String(c.id ?? c.tool_call_id ?? `replayed-${i}`),
      name: String(c.name ?? c.function?.name ?? c.tool ?? "tool"),
      args: (c.args ?? c.input ?? c.function?.arguments ?? {}) as Record<string, unknown>,
    }));
  }
  if (Array.isArray(m.content)) {
    return m.content.filter((b: any) => b && b.type === "tool_use").map((b: any, i: number) => ({
      id: String(b.id ?? `replayed-${i}`),
      name: String(b.name ?? "tool"),
      args: (b.input ?? {}) as Record<string, unknown>,
    }));
  }
  return [];
}

function replay(title: string, msgs: any[]) {
  view.reset();
  view.setSessModel(modelLabel);
  view.setEffort(effortName(effort));
  for (const m of msgs) {
    const text = textOf(m);
    if (m.role === "user") { if (text.trim()) view.addUser(text); }
    else if (m.role === "assistant") {
      const reasoning = reasoningOf(m);
      if (reasoning.trim()) view.apply({ t: "reasoning", text: reasoning });
      const calls = callsOf(m);
      if (calls.length) view.apply({ t: "calls", calls });
      if (text.trim()) { view.apply({ t: "start" }); view.apply({ t: "delta", text }); }
    } else if (m.role === "tool") {
      view.apply({
        t: "tool", id: String(m.id ?? m.tool_call_id ?? m.tool_use_id ?? "replayed"),
        name: String(m.name ?? m.tool ?? "tool"), out: text, denied: Boolean(m.denied),
      });
    } else if (m.role === "system") { if (text.trim()) view.addSystem(text); }
  }
  view.showToast(`resumed: ${title || "untitled"}`);
}

async function openModels() {
  if (busy) return view.showToast("wait for the reply to finish first");
  view.status.setMode("PICKER");
  const h = openPicker({
    tui, above: editor, title: "model",
    onClose: refocusEditor,
    onPick: (item) => {
      model = item.value;
      if (item.value.startsWith("alias:")) modelLabel = item.label;
      else {
        const sep = item.value.indexOf("::");
        modelLabel = sep >= 0 ? friendlyModelLabel(item.value.slice(0, sep), item.value.slice(sep + 2)) : item.label;
      }
      view.setSessModel(modelLabel);
      view.status.ctxWindow = 0;
      view.showToast(`model: ${modelLabel}`);
      tui.requestRender();
    },
  });
  try {
    const list = await listModels();
    modelListCache = list;
    const items: SelectItem[] = [];
    for (const c of list.custom ?? []) items.push({ value: `alias:${c.id}`, label: c.name || c.alias, description: `${c.alias} · ${c.backend}` });
    const configured = new Set((list.custom ?? []).map((c) => `${c.backend}::${c.model}`));
    for (const g of list.groups ?? []) for (const m of g.models) {
      if (configured.has(`${g.backend}::${m}`)) continue;
      items.push({ value: `${g.backend}::${m}`, label: m, description: g.label });
    }
    if (!items.length) { h.close(); return view.showToast("no models configured"); }
    h.setItems(items);
  } catch (e) {
    h.fail(`could not load models: ${e}`);
  }
}

function openEffort(): void {
  if (busy) return view.showToast("wait for the reply to finish first");
  view.status.setMode("PICKER");
  editor.setOverlay(new EffortSlider({
    items: effortPickerItems(),
    current: effort,
    redraw: () => tui.requestRender(),
    onPick: (value) => {
      editor.setOverlay(null);
      refocusEditor();
      applyEffort(value, { persist: true, announce: true });
    },
    onClose: () => {
      editor.setOverlay(null);
      refocusEditor();
    },
  }));
  tui.requestRender(true);
}

async function openSessions() {
  if (busy) return view.showToast("wait for the reply to finish first");
  view.status.setMode("PICKER");
  const h = openPicker({
    tui, above: editor, title: "chats",
    onClose: refocusEditor,
    onPick: async (item) => {
      try {
        const s = await loadSession(item.value);
        sid = item.value;
        incognito = false;
        view.setSessionId(sid);
        replay(item.label, s.msgs ?? []);
        setPlan(s.plan ?? null);
      } catch (e) { view.addSystem(`could not open chat: ${e}`); }
      tui.requestRender();
    },
  });
  try {
    const rows = (await listSessions()).filter((r) => !incognitoIds.has(r.id));
    if (!rows.length) { h.close(); return view.showToast("no saved chats yet"); }
    h.setItems(rows.map((r) => {
      const cwd = (r as { cwd?: string }).cwd ?? (r as { workdir?: string }).workdir;
      const model = (r as { model?: string }).model;
      const parts = [new Date(r.updated).toLocaleString(), cwd, model].filter((p): p is string => !!p);
      return { value: r.id, label: r.title || "untitled", description: parts.join(" • ") };
    }));
  } catch (e) {
    h.fail(`could not load chats: ${e}`);
  }
}

async function askAside(question: string): Promise<void> {
  const aside = newSid();
  incognitoIds.add(aside);
  let streamed = "";
  let final = "";
  let failed = "";
  view.showToast("asking on the side…");
  try {
    for await (const ev of streamChat({ sid: aside, text: question, settings: chatSettingsForSend() })) {
      if (ev.t === "delta") streamed += ev.text ?? "";
      else if (ev.t === "final" && typeof ev.content === "string") final = ev.content;
      else if (ev.t === "error") failed = String(ev.text ?? "unknown error");
    }
  } catch (e) {
    failed = String(e);
  }
  const answer = (final || streamed).trim();
  view.addSystem(`**btw:** ${question}\n\n` + (failed ? `error: ${failed}` : answer || "no answer"));
  tui.requestRender();
}

function runCommand(full: string): void {
  const [cmd, ...rest] = full.split(/\s+/);
  const arg = rest.join(" ").trim();
  switch (cmd) {
    case "/exit": case "/quit": quit(); return;
    case "/cmd": runLocalShell(arg); return;
    case "/stats": view.addShell("", renderStats().join("\n"), false, "stats"); return;
    case "/btw":
      if (!arg) return view.addSystem("usage: /btw <question>");
      void askAside(arg);
      return;
    case "/again": {
      if (busy) return view.showToast("wait for the reply to finish before retrying");
      if (!lastPrompt) return view.showToast("nothing to retry yet");
      view.showToast(lastDone?.isError ? "retrying the failed prompt" : "running the last prompt again");
      void editor.onSubmit?.(lastPrompt);
      return;
    }
    case "/new":
      if (busy) return view.showToast("wait for the reply to finish before starting a new chat");
      incognito = false;
      sid = newSid(); view.setSessionId(sid);
      view.reset(); view.setSessModel(modelLabel); view.setEffort(effortName(effort));
      setPlan(null);
      view.addSystem(ocGreeterBlock());
      return;
    case "/stop": case "/cancel": stopActiveRun(); return;
    case "/permissions": case "/auto": void openPermissions(); return;
    case "/plan": {
      const sub = arg.toLowerCase();
      if (!sub) {
        if (!planBar.get()) return view.showToast("no plan in this chat yet");
        planBar.toggle(); tui.requestRender(); return;
      }
      if (sub === "next" || sub === "finish" || sub === "clear") { void planAction(sub as "next" | "finish" | "clear"); return; }
      if (sub === "edit") {
        const p = planBar.get();
        if (!p) return view.showToast("no plan in this chat yet");
        if (busy) return view.showToast("wait for the reply to finish first");
        planEditing = true;
        editor.setText(p.steps.join("\n"));
        view.showToast("edit the steps, one per line · enter saves · esc cancels");
        return;
      }
      view.showToast("usage: /plan [next|finish|edit|clear]");
      return;
    }
    case "/incognito":
      if (busy) return view.showToast("wait for the reply to finish before starting a new chat");
      incognito = true;
      sid = newSid(); incognitoIds.add(sid); view.setSessionId(sid);
      view.reset(); view.setSessModel(modelLabel); view.setEffort(effortName(effort));
      view.addSystem(ocGreeterBlock());
      view.showToast("incognito chat: not listed or kept in prompt history");
      return;
    case "/sessions": void openSessions().catch((e) => view.addSystem("error: " + String(e))); return;
    case "/model": void openModels().catch((e) => view.addSystem("error: " + String(e))); return;
    case "/effort": {
      if (!arg) { openEffort(); return; }
      const parsed = parseEffort(arg);
      if (parsed == null) {
        view.addSystem(`unknown effort "${arg}" — use /effort, or /effort <off|low|medium|high|hypercode|0-4>`);
        return;
      }
      applyEffort(parsed, { persist: true, announce: true });
      return;
    }
    case "/thinking": view.toggleThinking(); return;
    case "/tools": view.toggleTools(); return;
    case "/copy": copyLastCodeBlock(); return;
    case "/copy-reply": copyLastReply(); return;
    case "/ctx": showCtxOverlay(); return;
    case "/usage": showUsageOverlay(); return;
    case "/tier": openTier(); return;
    case "/reset-limit": {
      const scope = arg.toLowerCase();
      if (!scope) {
        usage.reset("all");
        view.showToast("usage limits reset, back to zero"); showUsageOverlay();
        return;
      }
      if (scope === "5h" || scope === "5-hour" || scope === "5hour") {
        usage.reset("5h");
        view.showToast("5-hour limit reset"); showUsageOverlay();
        return;
      }
      if (scope === "session" || scope === "sess") {
        usage.reset("session");
        view.showToast("session limit reset"); showUsageOverlay();
        return;
      }
      view.addSystem("usage: /reset-limit [5h|session], no argument resets both");
      return;
    }
    case "/find": {
      if (!arg) return view.addSystem("usage: /find <text>");
      const hits = view.searchTranscript(arg);
      if (!hits.length) return view.addSystem(`no matches for "${arg}"`);
      view.addSystem(`**${hits.length} match${hits.length === 1 ? "" : "es"} for "${arg}":**\n` + hits.map((h) => `- ${h}`).join("\n"));
      return;
    }
    case "/scroll": toggleNativeScroll(); return;
    case "/help": view.addSystem(HELP); return;
    default: view.addSystem(`unknown command: ${cmd} (try /help)`);
  }
}


let stopRequested = false;
let stopHook: (() => void) | null = null;
const STOPPED = Symbol("stopped");
async function* stoppable<T>(src: AsyncIterable<T>): AsyncGenerator<T> {
  const it = src[Symbol.asyncIterator]();
  const stopped = new Promise<typeof STOPPED>((res) => { stopHook = () => res(STOPPED); });
  try {
    while (true) {
      const r = await Promise.race([it.next(), stopped]);
      if (r === STOPPED) return;
      if (r.done) return;
      yield r.value;
    }
  } finally {
    stopHook = null;
    void it.return?.(undefined as any)?.catch?.(() => {});
  }
}
function stopActiveRun(): void {
  if (!busy) { view.showToast("nothing running"); tui.requestRender(); return; }
  if (stopRequested) return;
  stopRequested = true;
  pendingAsk = null;
  view.showToast("stopping…");
  stopHook?.();
  void postStop(sid).catch(() => view.showToast("could not reach the server to stop"));
  tui.requestRender();
}

// "/cmd <command>" runs in the local shell and shows the output in the transcript. it isn't sent to the agent.
// programs that take over the terminal. they need the real tty, so the TUI steps aside while they run
const FULLSCREEN = /^(sudo\s+)?(n?vim?|vi|nano|emacs|less|more|top|htop|man|tmux|screen|ssh)(\s|$)/;

function runFullscreen(cmd: string): void {
  tui.stop();
  try {
    spawnSync("bash", ["-lc", cmd], { cwd: process.cwd(), stdio: "inherit" });
  } finally {
    // the TUI owns the terminal again once the program exits
    (tui as unknown as { start?: () => void }).start?.();
    tui.requestRender(true);
  }
}

function runLocalShell(cmd: string): void {
  if (!cmd) return view.addSystem("usage: /cmd <command>");
  if (FULLSCREEN.test(cmd)) return runFullscreen(cmd);
  const r = spawnSync("bash", ["-lc", cmd], { cwd: process.cwd(), encoding: "utf8", timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
  const out = r.error ? `error: ${r.error.message}` : `${r.stdout ?? ""}${r.stderr ?? ""}`.replace(/\s+$/, "");
  const note = r.error ? "" : r.signal ? `stopped by ${r.signal}` : r.status ? `exit ${r.status}` : "";
  view.addShell(cmd, [out, note].filter(Boolean).join("\n"), Boolean(r.error || r.signal || r.status));
}

editor.onSubmit = async (text: string) => {
  if (planEditing) {
    planEditing = false;
    const steps = text.split("\n").map((x) => x.trim()).filter(Boolean);
    editor.setText("");
    if (!steps.length) return view.showToast("a plan needs at least one step");
    void planAction("edit", { steps });
    return;
  }
  const msg = text.trim();
  if (!msg) return;
  if (!incognito) pushPromptHistory(promptHistory, msg);
  historyPos = -1;
  if (msg.startsWith("/")) { editor.setText(""); runCommand(msg); tui.requestRender(); return; }
  if (busy) return;
  editor.setText("");
  lastPrompt = msg;

  busy = true;
  chatBarBusy = true;
  syncHotTimer();
  pendingAsk = null;
  view.addUser(msg);
  usage.recordMessage(sid);
  recordPrompt();
  view.beginRun();
  view.setSessModel(modelLabel);
  tui.requestRender();

  try {
    stopRequested = false;
    const sent = /(^|\s)@\S/.test(msg) ? `[working directory: ${process.cwd()}]\n\n${msg}` : msg;
    for await (const ev of stoppable(streamChat({ sid, text: sent, settings: chatSettingsForSend() }))) {
      if (ev.t === "calls") stats.tools += (ev.calls ?? []).length;
      if (ev.t === "calls") {
        for (const c of ev.calls ?? []) {
          if (c.name !== "ask_user") continue;
          const qs = parseAsk(c.args);
          if (qs.length) pendingAsk = { key: String(c.id ?? Date.now()), qs };
        }
      }
      if (ev.t === "tool" && (ev.denied || /^\s*error/i.test(String(ev.out ?? "")))) stats.failed++;
      if (ev.t === "ctx") {
        const w = typeof ev.window === "number" ? ev.window : (typeof ev.ctxWindow === "number" ? ev.ctxWindow : 0);
        const t = typeof ev.tokens === "number" ? ev.tokens : (typeof ev.ctxTokens === "number" ? ev.ctxTokens : 0);
        if (w && t && Math.round(t / w * 100) >= 80) stats.ctxHits++;
        usage.recordCtx(sid, t, w);
      }
      if (ev.t === "usage") {
        const u = (ev as any).usage ?? ev;
        const inp = u.input ?? u.input_tokens ?? u.inputTokens ?? u.in ?? 0;
        const outp = u.output ?? u.output_tokens ?? u.outputTokens ?? u.out ?? 0;
        if (typeof inp === "number" && inp > 0) usage.recordInput(sid, inp, { thinking: effort, window: view.status.ctxWindow ?? 0, model: modelLabel });
        if (typeof inp === "number" || typeof outp === "number") recordTokens(Number(inp) || 0, Number(outp) || 0);
      }
      if (ev.t === "plan") { setPlan(ev); continue; }
      if (ev.t === "approve") { approvalQueue.push(approvalFromEvent(ev)); showNextApproval(); continue; }
      if (ev.t === "change") { view.showToast(`changed ${ev.name || "a file"}`); continue; }
      view.apply(ev);
      tui.requestRender();
    }
    if (stopRequested) {
      while (!(await waitForStop(sid, 5000))) view.showToast("still stopping on the server…");
    }
    const fin = view.finish();
    if (stopRequested) {
      lastDone = { ...fin, bits: "stopped · " + fin.bits, isError: false };
      view.showToast("run stopped");
    } else {
      lastDone = fin;
    }
    usage.recordDuration(sid, fin.ms);
    if (CFG.bellAfterMs > 0 && fin.ms >= CFG.bellAfterMs) { try { if (process.stdout.isTTY) process.stdout.write("\x07"); } catch {} }
    notifyDone(fin.ms, view.run?.tools ?? 0);
  } catch (e) {
    lastDone = { ms: 0, bits: "error", isError: true };
    view.apply({ t: "error", text: String(e) });
  } finally {
    busy = false;
    chatBarBusy = false;
    syncHotTimer();
    stopRequested = false;
    usage.flush();
    tui.requestRender();
    openPendingAsk();
  }
};

if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
if (process.stdout.isTTY) {
  process.stdout.write("\x1b[?1049h\x1b[?1000h\x1b[?1006h\x1b[?2004h");
  process.once("exit", () => { try { process.stdout.write("\x1b[?2004l\x1b[?1006l\x1b[?1000l\x1b[?1049l"); } catch {} });
}
tui.start();


import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// config.json in the data folder ($VIMPEL_DATA_DIR, else $PCCHAT_DATA, else $PCCHAT_DIR, else ~/.pcchat): { "username": "...", "version": "..." }
function loadPcchatConfig(): { username?: string; version?: string } {
  try {
    const dir = process.env.VIMPEL_DATA_DIR || process.env.PCCHAT_DATA || process.env.PCCHAT_DIR || path.join(os.homedir(), ".pcchat");
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch { return {}; }
}
const PCCHAT = loadPcchatConfig();

export interface Palette {
  text: string; dim: string; accent: string; accentSoft: string;
  border: string; userBg: string; userText: string; systemText: string;
  toolPendingBg: string; toolSuccessBg: string; toolErrorBg: string;
  toolTitle: string; toolOutput: string; quote: string; quoteBorder: string;
  code: string; codeBlock: string; codeBorder: string; link: string;
  error: string; success: string; heading: string; body: string;
  metadata: string; label: string;
}

export const PALETTES: Record<string, Palette> = {
  terminal: {
    text: "", dim: "dim", accent: "", accentSoft: "", border: "dim", userBg: "", userText: "", systemText: "dim",
    toolPendingBg: "", toolSuccessBg: "", toolErrorBg: "", toolTitle: "", toolOutput: "dim", quote: "dim", quoteBorder: "dim",
    code: "", codeBlock: "", codeBorder: "dim", link: "", error: "31", success: "", heading: "", body: "", metadata: "dim", label: "",
  },
};

const ORANGE_IDX = [196, 197, 202, 203, 208, 209, 214, 215, 220, 221, 222,
                    221, 220, 215, 214, 209, 208, 203, 202, 197];
export const ORANGE_RAMP: string[] = ORANGE_IDX.map((n) => `38;5;${n}`);

export function terminalInk(spec: string | undefined): (s: string) => string {
  const v = String(spec ?? "").trim();
  if (!v) return (s: string) => s;
  if (v === "dim") return (s: string) => `\x1b[2m${s}\x1b[22m`;
  if (v.startsWith("bg:")) return (s: string) => `\x1b[${v.slice(3)}m${s}\x1b[49m`;
  if (/^\d+$/.test(v)) return (s: string) => `\x1b[${v}m${s}\x1b[39m`;
  return (s: string) => s;
}

function loadPrices(): Record<string, { in?: number; out?: number; input?: number; output?: number }> {
  try {
    const raw = process.env.OC_PRICES_JSON;
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch { return {}; }
}

export const CFG = {
  brand: "vimpel",
  username: typeof PCCHAT.username === "string" ? PCCHAT.username : "",
  version: typeof PCCHAT.version === "string" ? PCCHAT.version : "",
  prices: loadPrices(),
  receiptIndent: 2,
  receiptTimeline: true,
  receiptGlyph: "\u25b0",
  receiptLegend: true,
  receiptVia: "auto" as "auto" | "always" | "never",
  glyphPack: (process.env.OC_GLYPH_PACK as string) || "blocks",
  loaderFrames: ["|", "/", "-", "\\"] as string[],
  sparkGlyphs: "pack" as string,
  diffSplitMin: 140,
  inlineDiff: "auto" as "auto" | true | false,
  groupMin: 3,
  groupTools: false,
  outputCollapseThreshold: 0,
  maxCollapseLines: 5,
  agentPulseDot: true,
  vimStatusBar: true,
  vimStatusMode: true,
  vimStatusTokens: true,
  vimStatusCost: true,
  vimStatusClock: true,
  vimStatusGit: true,
  vimStatusProject: true,
  // ---- chat bar (composer) — patch "Vimpel composer design" + "chat bar border" ----
  inputCounter: true,
  inputBudget: 2000,
  tokenEstimate: true,
  multiLineIndicator: true,
  pasteIndicator: true,
  pasteTimeout: 2000,
  cmdPrefix: true,
  barMargin: 0,
  cmdPrefixColor: "",
  terminalTitle: true,
  bellAfterMs: 30000,
  notifyOnCompletion: true,
  notifyAfterMs: 20000,
  focusReporting: true,
  awayDigest: true,
  awayMinMs: 600000,
  toastPatterns: ["^model\\b.*\\b(set|switch|chang)", "\\bcop(y|ied)\\b", "\\brenam", "^session (label|name)"],
  toastSwallow: true,
  yaps: [
    "✦ alright, what are we building?", "give me a problem with interesting edges", "I brought a terminal and questionable confidence",
    "your move. I'll bring the tools", "/ opens the command hatch", 
    "ctrl+x: fold / expand tool-call detail", "ctrl+t: show or hide reasoning", "ctrl+f: find the line that started it all",
    "ctrl+y: copy the last answer", "alt+h: dig up an old prompt", "alt+g: inspect the git fallout",
    "small prompt, big consequences", "let's make the computer earn its electricity", "no ceremony. just the work.",
    "the pixels are warm; the shell is ready", "I can be concise. I can also show my working.",
  ],
  closers: ["✦ vimpel signing off", "the shell goes quiet", "until the next interesting problem", "leaving the terminal tidier than we found it", "ctrl+c, with dignity", "go give your eyes a rest"],
  completionVerbs: ["all tied off", "ship it", "clean run", "that's in the bag", "job done; tabs still open", "sorted. next?", "neatly handled", "and we're cooking", "wrapped with intent", "the machine delivers"],
  toolVerbs: {
    "read": ["reading the fine print", "following the paper trail", "peeking under the hood", "eyes on the source", "dusting off the files"],
    "write": ["putting thought to disk", "making it official", "ink to filesystem", "drafting the next move"],
    "edit|apply_patch": ["precision surgery", "making the diff behave", "one careful cut", "straightening the wiring", "less chaos, more craft"],
    "bash|exec|process": ["asking the shell nicely", "letting the terminal cook", "rattling the pipes", "hands on the machinery"],
    "code_execution": ["testing the theory", "science, but reproducible", "checking the landing", "running the numbers"],
    "web_search": ["out past the local filesystem", "consulting the wider world", "following a lead", "trawling the signal"],
    "web_fetch|api": ["waiting on the wire", "bringing back the bytes", "knocking on the endpoint", "pulling the thread"],
    "browser|canvas": ["taking the scenic route through the web", "driving the browser", "clicking with intent"],
    "image": ["reading the pixels", "inspecting the evidence", "looking closer"],
    "image_generate": ["teaching pixels some manners", "building a picture from a thought", "mixing light and math"],
    "pdf": ["turning pages without the paper cuts", "working through the document", "reading the tiny print"],
    "memory_search|memory_get": ["checking the memory shelves", "retracing our steps", "looking up the old notes"],
    "cron": ["setting the clockwork", "tending the schedule", "putting time to work"],
    "sessions_list|sessions_send|sessions_history|sessions_spawn|sessions_yield|subagents|agents_list|transcripts": ["getting the crew in sync", "passing the baton", "checking in with the other minds"],
    "message": ["sending it down the line", "composing the signal", "putting words in motion"],
    "update_plan|get_goal|create_goal|update_goal": ["plotting the route", "turning the mess into a plan", "finding the next rung"],
    "music_generate|video_generate|tts": ["opening the little studio", "tuning the output", "setting the scene"],
    "nodes|gateway": ["checking the connection", "tapping the wire", "calling home"],
    "attach": ["bringing the file aboard", "checking the payload"],
    "session_status": ["taking the system's pulse", "checking the gauges"],
    "skill_workshop": ["at the workbench", "sharpening the toolkit"],
    "_default": ["working the problem", "turning the gears", "making a little progress", "on it; one thing at a time"],
  } as Record<string, string[]>,
};

export function paletteName(): string { return "terminal"; }
export function darkPalette(): Palette { return PALETTES[paletteName()]; }
export function detectLightTerminal(): boolean { return process.env.OC_LIGHT === "1"; }

export const OC_GLYPH_PACKS: Record<string, { spark: string; loader: string[] | null }> = {
  braille: { spark: "⠀⡀⡄⡆⡇⣇⣧⣿", loader: ["⠁⠃⠇⠏⠟⠿⠟⠏", "⠃⠇⠏⠟⠿⠟⠏⠁", "⠇⠏⠟⠿⠟⠏⠁⠃", "⠏⠟⠿⠟⠏⠁⠃⠇", "⠟⠿⠟⠏⠁⠃⠇⠏", "⠿⠟⠏⠁⠃⠇⠏⠟", "⠟⠏⠁⠃⠇⠏⠟⠿", "⠏⠁⠃⠇⠏⠟⠿⠟"] },
  blocks: { spark: "▁▂▃▄▅▆▇█", loader: null },
  minimal: { spark: "·······●", loader: ["····●···", "·····●··", "······●·", "·······●", "●·······", "·●······", "··●·····", "···●····"] },
  ascii: { spark: ".:-=+*#@", loader: ["[>       ]", "[=>      ]", "[==>     ]", "[===>    ]", "[====>   ]", "[=====>  ]", "[======> ]", "[=======>]"] },
};
export function ocGlyphPack() { return OC_GLYPH_PACKS[CFG.glyphPack] || OC_GLYPH_PACKS.braille; }
export function ocLoaderFrames(): string[] {
  const own = CFG.loaderFrames;
  if (Array.isArray(own) && own.length) return own;
  const pack = ocGlyphPack();
  if (Array.isArray(pack.loader)) return pack.loader;
  const bars = pack.spark || "▁▂▃▄▅▆▇█";
  return Array.from({ length: 8 }, (_, k) => Array.from({ length: 8 }, (_, i) => bars[Math.round((bars.length - 1) / 2 + (bars.length - 1) / 2 * Math.sin((i + k) * Math.PI / 4))]).join(""));
}

export const ocRand = (n: number) => Math.floor(Math.random() * n);
export function ocDur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + "s";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "m " + String(s % 60).padStart(2, "0") + "s";
  return Math.floor(m / 60) + "h " + String(m % 60).padStart(2, "0") + "m";
}
export function ocDurFine(ms: number): string { return ms < 60000 ? (ms / 1000).toFixed(1) + "s" : ocDur(ms); }
export function ocTokFmt(n: number): string { return n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n); }
export function ocUsd(x: number): string { return x < 0.01 ? "<$0.01" : "$" + (x < 10 ? x.toFixed(x < 0.1 ? 3 : 2) : x.toFixed(1)); }
export function ocAgo(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 60) return m + "m";
  const h = Math.round(m / 60);
  return h < 48 ? h + "h" : Math.round(h / 24) + "d";
}


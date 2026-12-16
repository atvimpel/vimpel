import { execSync, type ExecSyncOptionsWithStringEncoding } from "node:child_process";
import * as path from "node:path";
import { CFG, darkPalette, terminalInk } from "./theme.ts";
import { RAIL } from "./layout.ts";

// title icon: a right-pointing triangle (U+25B6)
export const OC_ICON = "\u25B6";

const cache: { bucket: number | null; text: string } = { bucket: null, text: "" };

const pick = (...xs: string[]) => xs[Math.floor(Math.random() * xs.length)];

// one tip per session, so it stays put while you work
const TIPS = [
  "esc interrupt · / commands · ctrl+c exit",
  "ctrl+t toggles reasoning",
  "/find <text> searches the transcript",
  "ctrl+g copies the last code block",
  "/effort sets how hard it thinks",
  "/ctx shows what's in the context window",
];
const SESSION_TIP = pick(...TIPS);

export function ocSessionTip(): string {
  return SESSION_TIP;
}

function gitState(): string {
  try {
    const opts: ExecSyncOptionsWithStringEncoding = { cwd: process.cwd(), stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" as const };
    const branch = execSync("git rev-parse --abbrev-ref HEAD", opts).trim();
    if (!branch) return "";
    const dirty = execSync("git status --porcelain", opts).trim().length > 0;
    return `${branch} ${dirty ? "●" : "✓"}`;
  } catch {
    return "";
  }
}

export function ocGreeting(now?: Date): string {
  const hour = (now ?? new Date()).getHours();
  const bucket = Math.floor(hour / 2) + (hour === 17 ? 100 : 0);
  if (cache.bucket === bucket) return cache.text;

  const user = CFG.username || process.env.USER || process.env.LOGNAME || process.env.USERNAME || "you";
  // options that ask something end in "?", the rest in "." after the name
  let greet: string;
  if (hour < 2) greet = pick("Still up?", "Late night", "Night owl");
  else if (hour < 4) greet = pick("Still up?", "Hey night owl");
  else if (hour < 6) greet = pick("Up early?", "Early start");
  else if (hour < 8) greet = pick("Good morning", "Rise and shine", "Morning");
  else if (hour < 12) greet = pick("Good morning", "How's the morning?", "Hey there");
  else if (hour < 14) greet = pick("Good afternoon", "Hello", "How's the day going?");
  else if (hour < 18) greet = pick("Good afternoon", "Hey there", "Welcome back");
  else if (hour < 22) greet = pick("Good evening", "How's the evening?", "Welcome back");
  else greet = pick("Good night", "Late evening");

  const d = now ?? new Date();
  const clock = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const git = gitState();

  const dir = path.basename(process.cwd());
  const asks = greet.endsWith("?");
  const base = greet.replace(/[?.]$/, "");
  const line = [`${base}, ${user}${asks ? "?" : "."}`, dir, git, clock].filter(Boolean).join(" · ");
  cache.bucket = bucket;
  cache.text = line;
  return cache.text;
}

export function ocGreeterBlock(now?: Date): string {
  const text = ocGreeting(now);
  const cut = text.indexOf(" · ");
  const greet = cut < 0 ? text : text.slice(0, cut);
  const meta = cut < 0 ? "" : text.slice(cut + 3);
  const accent = terminalInk(darkPalette().accent);
  // the greeting is a section on the rail: the brand is the start node, the greeting hangs off it
  const brand = `${accent(RAIL.nodeNow)} \x1b[1mvim\x1b[3mpel\x1b[23;22m \x1b[38;2;255;154;60m▌\x1b[39m${CFG.version ? ` \x1b[2m${CFG.version}\x1b[22m` : ""}`;
  const greetLine = `\x1b[1m${greet}\x1b[22m`;
  const metaLine = meta ? `\x1b[2m${meta}\x1b[22m` : "";
  const tip = `\x1b[2m${ocSessionTip()}\x1b[22m`;
  const lines = [` ${brand}`, ` ${RAIL.line}`, ` ${RAIL.branch} ${greetLine}`];
  if (metaLine) lines.push(` ${RAIL.line}  ${metaLine}`);
  lines.push(` ${RAIL.line}`, ` ${RAIL.line}  ${tip}`);
  return lines.join("\n");
}

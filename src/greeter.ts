import { execSync } from "node:child_process";
import { CFG, darkPalette, terminalInk } from "./theme.ts";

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
    const opts = { cwd: process.cwd(), stdio: ["ignore", "pipe", "ignore"] as const, encoding: "utf8" as const };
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

  const user = process.env.USER || process.env.LOGNAME || process.env.USERNAME || "you";
  let greet: string;
  if (hour < 2) greet = pick("Midnight oil", "Late night grind", "Still awake");
  else if (hour < 4) greet = pick("Deep night", "Ghost hour");
  else if (hour < 6) greet = pick("Early bird", "Pre-dawn productivity", "Dawn is coming");
  else if (hour < 8) greet = pick("Good morning", "Rise and shine", "First light");
  else if (hour < 10) greet = pick("Morning hustle", "Coffee mode", "Start your engines");
  else if (hour < 12) greet = pick("Late morning", "Peak focus");
  else if (hour < 14) greet = pick("High noon", "Mid-day break", "Good afternoon");
  else if (hour < 16) greet = pick("Afternoon slump", "Powering through", "Stay steady");
  else if (hour < 18) greet = pick("Winding down", "Golden hour coding", "Nearly there");
  else if (hour < 20) greet = pick("Good evening", "Twilight", "Dusk");
  else if (hour < 22) greet = pick("Night mode", "Relaxing time", "Stars are out");
  else greet = pick("Late evening", "Final tasks", "Get ready for bed");

  const d = now ?? new Date();
  const clock = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const git = gitState();

  const line = [`${greet}, ${user}`, CFG.brand, git, clock].filter(Boolean).join(" · ");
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
  const hints = ["/ commands", "/model", "/effort", "ctrl+o tools"].join("   ");
  const lines = [
    `  ${terminalInk(darkPalette().accent)(OC_ICON)} \x1b[1mvimpel\x1b[22m`,
    "",
    `  \x1b[1m${greet}\x1b[22m`,
    `  \x1b[2m${meta}\x1b[22m`,
    "",
    `  \x1b[2m${hints}\x1b[22m`,
  ];
  return lines.join("\n");
}

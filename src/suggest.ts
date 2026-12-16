import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Suggestion } from "./composer.ts";

export const SLASH: Suggestion[] = [
  { label: "new", value: "/new", description: "start a new chat" },
  { label: "btw", value: "/btw", description: "ask a separate question outside this chat" },
  { label: "cmd", value: "/cmd", description: "run a local shell command, output shown here" },
  { label: "stats", value: "/stats", description: "prompts and tokens per day, as a contribution grid" },
  { label: "again", value: "/again", description: "retry the last prompt, e.g. after an error" },
  { label: "history", value: "/history", description: "pick a past prompt to edit and resend" },
  { label: "incognito", value: "/incognito", description: "start a chat that isn't listed or kept in prompt history" },
  { label: "plan", value: "/plan", description: "show or fold the plan" },
  { label: "permissions", value: "/permissions", description: "manual or auto permission mode" },
  { label: "stop", value: "/stop", description: "stop the running reply" },
  { label: "cancel", value: "/cancel", description: "stop the running reply" },
  { label: "queue", value: "/queue", description: "clear queued messages" },
  { label: "sessions", value: "/sessions", description: "open a saved chat" },
  { label: "model", value: "/model", description: "pick the model for the next reply" },
  { label: "effort", value: "/effort", description: "set reasoning effort" },
  { label: "thinking", value: "/thinking", description: "show or hide reasoning" },
  { label: "tools", value: "/tools", description: "expand or collapse tool output" },
  { label: "copy", value: "/copy", description: "copy last code block" },
  { label: "copy-reply", value: "/copy-reply", description: "copy last reply" },
  { label: "ctx", value: "/ctx", description: "show context overlay" },
  { label: "usage", value: "/usage", description: "show the usage limits" },
  { label: "reset-limit", value: "/reset-limit", description: "zero the usage counters" },
  { label: "find", value: "/find", description: "search the transcript" },
  { label: "help", value: "/help", description: "show slash command help" },
  { label: "exit", value: "/exit", description: "quit" },
];

export function slashSuggest(token: string, start: number): Suggestion[] {
  if (start !== 0 || !token.startsWith("/")) return [];
  const q = token.slice(1).toLowerCase();
  return SLASH.filter((s) => s.label.startsWith(q));
}

const SKIP = new Set([".git", "node_modules", ".DS_Store"]);
const MAX_FILES = 200;

export function fileSuggest(token: string): Suggestion[] {
  const rest = token.slice(1);
  const slash = rest.lastIndexOf("/");
  const dirPart = slash >= 0 ? rest.slice(0, slash + 1) : "";
  const base = (slash >= 0 ? rest.slice(slash + 1) : rest).toLowerCase();

  let entries;
  try {
    entries = readdirSync(resolve(process.cwd(), dirPart), { withFileTypes: true });
  } catch {
    return [];
  }

  const out: Suggestion[] = [];
  for (const e of entries) {
    const name = e.name;
    const lower = name.toLowerCase();
    if (!lower.startsWith(base)) continue;
    if (name.startsWith(".") && !base.startsWith(".")) continue;
    if (SKIP.has(name) && !(base && lower.startsWith(base))) continue;
    const isDir = e.isDirectory();
    out.push({
      label: isDir ? name + "/" : name,
      value: "@" + dirPart + name + (isDir ? "/" : " "),
      description: isDir ? "folder" : "file",
    });
  }

  out.sort((a, b) => {
    if (a.description !== b.description) return a.description === "folder" ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
  return out.slice(0, MAX_FILES);
}

export function suggestFor(token: string, start: number): Suggestion[] {
  if (token.startsWith("@")) return fileSuggest(token);
  return slashSuggest(token, start);
}


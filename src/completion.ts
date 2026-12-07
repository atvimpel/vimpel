import { CombinedAutocompleteProvider } from "@earendil-works/pi-tui";

export const COMMANDS = [
  { name: "new", description: "start a new chat" },
  { name: "sessions", description: "open a saved chat" },
  { name: "model", description: "pick the model for the next reply" },
  { name: "effort", description: "set reasoning effort — Off / Low / Medium / High / Hypercode" },
  { name: "thinking", description: "show or hide reasoning (ctrl+t)" },
  { name: "tools", description: "expand or collapse tool output (ctrl+o)" },
  { name: "copy", description: "copy last code block (ctrl+g)" },
  { name: "copy-reply", description: "copy last reply (ctrl+y)" },
  { name: "ctx", description: "show context overlay (ctrl+r)" },
  { name: "find", description: "search the transcript — /find <text>" },
  { name: "help", description: "show this list" },
  { name: "exit", description: "quit (ctrl+c or ctrl+d also work)" },
  { name: "quit", description: "quit" },
];

export function suggestCommands(prefix: string): { name: string; description: string }[] {
  const q = prefix.replace(/^\/+/, "").toLowerCase();
  if (!q) return [...COMMANDS];
  const starts = COMMANDS.filter((c) => c.name.toLowerCase().startsWith(q));
  const contains = COMMANDS.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q));
  return [...starts, ...contains];
}

export function createCompletionProvider() {
  return new CombinedAutocompleteProvider(COMMANDS, process.cwd());
}



export const TOOL_VERBS: Record<string, string> = {
  web_search: "Searching",
  fetch_page: "Reading",
  read_file: "Reading",
  list_dir: "Listing",
  search_files: "Searching",
  write_file: "Writing",
  run_shell: "Running",
  run_python: "Running",
  nb_run: "Running",
  nb_write: "Writing",
  nb_list: "Reading",
  nb_delete: "Deleting",
  knowledge_search: "Searching",
  search_memory: "Recalling",
  remember: "Remembering",
  update_memory: "Updating",
  forget: "Forgetting",
  save_to_library: "Saving",
  list_library: "Browsing",
  read_library: "Reading",
  update_plan: "Planning",
  current_time: "Checking",
  rename_chat: "Renaming",
  ui_get: "Reading",
  ui_set_color: "Styling",
  ui_set_css: "Styling",
  ui_append_css: "Styling",
};

export const THINK_VERBS: string[] = [
  "Thinking",
  "Considering",
  "Working out",
  "Weighing up",
  "Figuring out",
  "Pondering",
  "Noodling",
  "Befuddling",
  "Wibbling",
  "Flibbertigibbeting",
  "Doodling",
  "Bumbling",
  "Tomfoolering",
  "Pilling",
  "Stanching",
  "Mewing",
  "Repasting",
  "Casting",
  "Liking",
  "Failing",
];

export function toolVerb(name: string): string {
  if (TOOL_VERBS[name]) return TOOL_VERBS[name];
  const plain = String(name || "").replace(/_/g, " ").trim();
  return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : "Working";
}

export function thinkVerb(): string {
  return THINK_VERBS[Math.floor(Math.random() * THINK_VERBS.length)] ?? "Thinking";
}

export function nextThinkVerb(prev?: string): string {
  const pool = THINK_VERBS.length > 1 ? THINK_VERBS.filter((v) => v !== prev) : THINK_VERBS;
  return pool[Math.floor(Math.random() * pool.length)] ?? "Thinking";
}


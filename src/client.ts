export type ChatEvent = { t: string; [k: string]: any };

export interface ChatRequest {
  sid: string;
  text: string;
  files?: unknown[];
  project?: string | null;
  folder?: string | null;
  mode?: string | null;
  settings?: Record<string, unknown> | null;
  temporary?: boolean;
  retry?: boolean;
}

export interface ModelGroup {
  backend: string;
  label: string;
  models: string[];
}

export interface ModelList {
  groups: ModelGroup[];
  backend: string;
  current: string;
  alias: string | null;
  custom: { id: string; alias: string; name?: string; backend: string; model: string }[];
}

export function modelLabelFromList(list: ModelList): string | null {
  const alias = typeof list.alias === "string" ? list.alias : null;
  if (alias) {
    const found = (list.custom ?? []).find((x) => x.alias === alias || x.id === alias);
    if (found) return found.name || `${found.backend}/${found.model}`;
  }
  const current = typeof list.current === "string" ? list.current : "";
  if (!current) return null;
  if (current.includes("/")) return current;
  const backend = typeof list.backend === "string" ? list.backend : "";
  return backend ? `${backend}/${current}` : current;
}

export interface SessionRow {
  id: string;
  title: string;
  updated: number;
  running?: boolean;
  pinned?: boolean;
  archived?: boolean;
}

export const BASE = process.env.OC_URL ?? "http://127.0.0.1:8800";

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`${path} failed: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} failed: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function* streamChat(
  req: ChatRequest,
  signal?: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const res = await fetch(`${BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });

  if (res.status === 202) {
    yield { t: "queued", ...(await res.json()) };
    return;
  }
  if (!res.ok || !res.body) {
    throw new Error(`chat failed: HTTP ${res.status}`);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;

    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield JSON.parse(line) as ChatEvent;
    }
  }
  if (buf.trim()) yield JSON.parse(buf) as ChatEvent;
}

export const listModels = () => getJson<ModelList>("/api/models");

export const listSessions = () => getJson<SessionRow[]>("/api/sessions");

export const loadSession = (sid: string) =>
  getJson<{ id?: string; title?: string; msgs: any[]; running?: boolean; plan?: unknown }>(`/api/session/${encodeURIComponent(sid)}`);

export const newSid = () => crypto.randomUUID();

// ---- effort / thinking_level — mirrors the web UI (index.html) ----
export interface ServerConfig {
  thinking_level?: number | null;
  auto?: boolean;
  [k: string]: unknown;
}

export const getConfig = () => getJson<ServerConfig>("/api/config");

export const postConfig = (patch: { thinking_level?: number; auto?: boolean }) =>
  postJson<unknown>("/api/config", patch);

export const postChatSettings = (sid: string, settings: Record<string, unknown>) =>
  postJson<unknown>("/api/chat-settings", { sid, settings });

// ---- stop: tell the server to end the reply, then wait until it has ----
export const postStop = (sid: string) =>
  postJson<{ stopping: boolean }>("/api/stop", { sid });

export async function waitForStop(sid: string, timeoutMs = 15000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const s = await loadSession(sid);
      if (!s.running) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}


import type { SelectItem } from "@earendil-works/pi-tui";

export type EffortLevel = 0 | 1 | 2 | 3 | 4 | 5;

export interface EffortDef {
  v: EffortLevel;
  name: string;
  sub: string;
  rec?: boolean;
  warn?: string;
}

export const EFFORTS: EffortDef[] = [
  { v: 1, name: "Low", sub: "quick answers, light thinking" },
  { v: 2, name: "Mid", sub: "balanced for most chats, easy does it", rec: true },
  { v: 3, name: "Intense", sub: "dig in, think harder" },
  { v: 4, name: "Extra", sub: "go deeper than you've ever gone", warn: "uses more of your budget" },
  { v: 5, name: "Hypercode", sub: "full send, uses more of your budget" },
];

export const EFFORT_NAMES = ["Low", "Mid", "Intense", "Extra", "Hypercode"] as const;
export const EFFORT_SUBS = [
  "quick answers, light thinking",
  "balanced for most chats, easy does it",
  "dig in, think harder",
  "go deeper than you've ever gone",
  "full send, uses more of your budget",
] as const;

export const EFFORT_REASONING: (string | null)[] = [null, "low", "medium", "high", "high", "max"];

export function clampEffort(v: unknown): EffortLevel {
  const n = Math.max(0, Math.min(5, Number(v) || 0));
  return n as EffortLevel;
}

function stopFor(level: unknown): EffortDef | undefined {
  const v = clampEffort(level);
  return EFFORTS.find((e) => e.v === v);
}

export function effortName(level: unknown): string {
  return stopFor(level)?.name ?? "Low";
}

export function effortSub(level: unknown): string {
  return stopFor(level)?.sub ?? "quick answers, light thinking";
}

export function effortReasoning(level: unknown): string | null {
  return EFFORT_REASONING[clampEffort(level)] ?? null;
}

export function effortSettings(level: unknown): { thinking_level: EffortLevel; reasoning_effort?: string } {
  const l = clampEffort(level);
  const r = effortReasoning(l);
  return r ? { thinking_level: l, reasoning_effort: r } : { thinking_level: l };
}

export function effortSummary(level: unknown): string {
  const l = clampEffort(level);
  const r = effortReasoning(l);
  return `${effortName(l)} · reasoning_effort=${r ?? "(omitted)"}`;
}

export function parseEffort(input: string): EffortLevel | null {
  const q = String(input ?? "").trim().toLowerCase();
  if (!q) return null;
  if (/^[1-5]$/.test(q)) return Number(q) as EffortLevel;
  const byName: Record<string, EffortLevel> = {
    low: 1,
    medium: 2, med: 2, mid: 2, balanced: 2,
    high: 3, intense: 3,
    extra: 4,
    hypercode: 5, hyper: 5, max: 5, maximum: 5,
  };
  return byName[q] ?? null;
}

export function effortPickerItems(): SelectItem[] {
  return EFFORTS.map((e) => {
    let desc = e.sub;
    if (e.rec) desc += " · Recommended";
    if (e.warn) desc += ` · ⚠ ${e.warn}`;
    return { value: String(e.v), label: e.name, description: desc };
  });
}


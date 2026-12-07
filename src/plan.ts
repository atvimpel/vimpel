import { truncateToWidth, type Component } from "@earendil-works/pi-tui";
import { hintLine, cyan, MARK_ON, MARK_OFF } from "./style.ts";

export interface PlanState {
  steps: string[];
  current: number;
  status: string;
  note: string;
}

export function normalizePlan(p: any): PlanState | null {
  if (!p || typeof p !== "object") return null;
  const raw = Array.isArray(p.steps) ? p.steps : typeof p.steps === "string" ? p.steps.split("\n") : [];
  const steps = raw.map((s: unknown) => String(s).trim()).filter(Boolean);
  if (!steps.length) return null;
  return {
    steps,
    current: Number.parseInt(String(p.current ?? 0), 10) || 0,
    status: String(p.status ?? ""),
    note: String(p.note ?? ""),
  };
}

function stepClass(plan: PlanState, i: number): "done" | "now" | "todo" {
  const n = plan.steps.length;
  const l = plan.status === "done" ? n : clampCur(plan.current, n);
  if (plan.status === "done" || i + 1 < l) return "done";
  if (i + 1 === l) return "now";
  return "todo";
}
function clampCur(c: number, n: number): number {
  return Math.max(0, Math.min(c, n));
}

const sgr = (open: number, close: number) => (s: string) => `\x1b[${open}m${s}\x1b[${close}m`;
const green = sgr(32, 39), red = sgr(31, 39);
const bold = sgr(1, 22), dim = sgr(2, 22);

const BASE = process.env.OC_URL || "http://127.0.0.1:8800";

export async function postPlan(
  sid: string,
  action: "next" | "finish" | "clear" | "edit",
  extra: { steps?: string[] } = {},
): Promise<{ plan: unknown }> {
  const r = await fetch(`${BASE}/api/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sid, action, ...extra }),
  });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as { plan: unknown };
}

export class PlanBar implements Component {
  private plan: PlanState | null = null;
  open = false;

  set(p: unknown) {
    this.plan = normalizePlan(p);
  }
  get(): PlanState | null {
    return this.plan;
  }
  toggle() {
    this.open = !this.open;
  }

  render(width: number): string[] {
    const p = this.plan;
    if (!p) return [];
    const n = p.steps.length;
    const done = p.status === "done";
    const blocked = p.status === "blocked";
    const l = done ? n : clampCur(p.current, n);

    const dot = done ? green("●") : blocked ? red("●") : l ? cyan("●") : dim("○");
    const label = done ? "Progress complete" : blocked ? "Progress blocked" : "Progress";
    const now = done ? "All steps done" : l ? p.steps[l - 1] : "Not started";
    const chev = this.open ? "▾" : "▸";
    const head = `${dot} ${dim(label)}  ${bold(now)}  ${dim(`${l}/${n}`)}  ${dim(chev)}`;

    const avail = Math.max(4, width - 4);
    let track = "";
    for (let c = 0; c < avail; c++) {
      const i = Math.min(n - 1, Math.floor((c * n) / avail));
      const cls = stepClass(p, i);
      track += cls === "done" ? green("━") : cls === "now" ? cyan("━") : dim("─");
    }

    if (!this.open) return [truncateToWidth(head, width)];
    const lines = [truncateToWidth(head, width), truncateToWidth(track, width)];

    p.steps.forEach((text, i) => {
      const cls = stepClass(p, i);
      const marker = cls === "now" ? MARK_ON : MARK_OFF;
      const badge = cls === "done" ? green("✓") : " ";
      const body = cls === "done" ? dim(text) : cls === "now" ? bold(cyan(text)) : text;
      const num = dim(String(i + 1).padStart(2) + ".");
      lines.push(truncateToWidth(`${marker}${badge} ${num} ${body}`, width));
    });
    if (p.note) lines.push(truncateToWidth(dim(`    ${p.note}`), width));
    lines.push(hintLine(["/plan next", "edit", "clear"], width));
    return lines;
  }

  invalidate() {}
}


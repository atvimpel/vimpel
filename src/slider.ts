import {
  truncateToWidth,
  type SelectItem,
} from "@earendil-works/pi-tui";
import type { Overlay } from "./composer.ts";
import { cyan, bold, dim } from "./style.ts";
import { RAIL } from "./layout.ts";

export type SlideMode = "full" | "fast";
export const MOTION: SlideMode = "full";

const HOT: [number, number, number][] = [[242, 54, 37], [255, 154, 60], [255, 209, 102]];
const SHIMMER_MS = 90;

// compass scale: fixed width, one column per stop position, never moves
const SCALE_W = 62;
// below this width the compass scale can't fit, so the slider becomes a plain list like the other pickers
const WIDE_MIN_W = SCALE_W + 2;
const STOPS = [1, 15, 29, 43, 57];

const rgb = (s: string, c: [number, number, number]) => `\x1b[38;2;${c[0]};${c[1]};${c[2]}m${s}\x1b[39m`;

export function hotAt(t: number): [number, number, number] {
  const n = HOT.length;
  const x = ((t % 1) + 1) % 1 * n;
  const i = Math.floor(x);
  const f = x - i;
  const a = HOT[i % n];
  const b = HOT[(i + 1) % n];
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ];
}

function shimmerLabel(label: string): string {
  const phase = (Date.now() / 900) % 1;
  const chars = Array.from(label);
  return bold(chars.map((ch, k) => rgb(ch, hotAt(phase - k * 0.06))).join(""));
}

function clamp01(p: unknown): number {
  const n = Number(p);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export function pctFromIndex(index: number, count: number): number {
  const n = Number(count) || 0;
  if (n <= 1) return 0;
  const idx = Math.max(0, Math.min(n - 1, Math.round(Number(index) || 0)));
  return idx / (n - 1);
}

export function indexFromPct(pct: number, count: number): number {
  const n = Number(count) || 0;
  if (n <= 1) return 0;
  const p = clamp01(pct);
  return Math.max(0, Math.min(n - 1, Math.round(p * (n - 1))));
}

export function detentTargetIndex(currentIndex: number, ptrPct: number, count: number): number {
  const n = Number(count) || 0;
  if (n <= 1) return 0;
  const p = clamp01(ptrPct);
  if (typeof currentIndex !== "number" || currentIndex < 0 || currentIndex >= n) {
    return indexFromPct(p, n);
  }
  const step = 1 / (n - 1);
  const forwardThreshold = 1 / 3;
  let idx = currentIndex;
  const curCenter = idx * step;
  if (p >= curCenter) {
    while (idx < n - 1 && p >= (idx + forwardThreshold) * step - 1e-9) {
      idx += 1;
    }
  } else {
    while (idx > 0 && p <= (idx - forwardThreshold) * step + 1e-9) {
      idx -= 1;
    }
  }
  return idx;
}

export class EffortSlider implements Overlay {
  private labels: string[];
  private subs: string[];
  private values: number[];
  private count: number;
  private official: number;
  private ptr: number;
  private detent: number;
  private level: number;
  private redraw?: () => void;
  private timer: ReturnType<typeof setInterval> | null = null;

  onPick?: (value: number) => void;
  onClose?: () => void;

  constructor(opts: {
    items: SelectItem[];
    current: number;
    onPick: (value: number) => void;
    onClose: () => void;
    redraw?: () => void;
  }) {
    this.labels = opts.items.map((i) => i.label);
    this.subs = opts.items.map((i) => i.description ?? "");
    this.values = opts.items.map((i) => Number(i.value));
    this.count = this.labels.length;
    const at = this.values.indexOf(opts.current);
    this.official = at >= 0 ? at : 0;
    this.ptr = pctFromIndex(this.official, this.count);
    this.detent = this.official;
    this.level = this.official;
    this.onPick = opts.onPick;
    this.onClose = opts.onClose;
    this.redraw = opts.redraw;
    this.syncShimmer();
  }

  private isHot(i: number): boolean {
    return /hyper/i.test(this.labels[i] ?? "");
  }

  private syncShimmer(): void {
    const want = this.isHot(this.level) && !!this.redraw;
    if (want && !this.timer) {
      this.timer = setInterval(() => this.redraw?.(), SHIMMER_MS);
      (this.timer as any).unref?.();
    } else if (!want && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  private track(): void {
    let nowIndex: number;
    if (MOTION === "fast") {
      nowIndex = this.detent >= 0 && this.detent < this.count
        ? detentTargetIndex(this.detent, this.ptr, this.count)
        : indexFromPct(this.ptr, this.count);
      if (detentTargetIndex(nowIndex, this.ptr, this.count) === nowIndex) {
        this.detent = nowIndex;
      } else if (this.ptr < pctFromIndex(nowIndex, this.count)) {
        this.detent = Math.max(0, nowIndex - 1);
      } else {
        this.detent = Math.min(this.count - 1, nowIndex + 1);
      }
    } else {
      nowIndex = indexFromPct(this.ptr, this.count);
    }
    this.level = nowIndex;
    this.syncShimmer();
  }

  private release(): number {
    if (MOTION === "fast") {
      const base = this.detent >= 0 && this.detent < this.count ? this.detent : this.official;
      return detentTargetIndex(base, this.ptr, this.count);
    }
    return indexFromPct(this.ptr, this.count);
  }

  handleInput(data: string) {
    if (data === "\x1b") { this.stop(); this.onClose?.(); return; }
    if (data === "\r" || data === "\n") {
      const value = this.values[this.release()];
      this.stop();
      this.onPick?.(value);
      return;
    }
    if (data === "\x1b[D" || data === "h" || data === "\x1b[A" || data === "k") { this.snapTo(this.level - 1); return; }
    if (data === "\x1b[C" || data === "l" || data === "\x1b[B" || data === "j") { this.snapTo(this.level + 1); return; }
  }

  private snapTo(i: number): void {
    const n = Math.max(0, Math.min(this.count - 1, i));
    this.level = n;
    this.ptr = pctFromIndex(n, this.count);
    this.detent = n;
    this.syncShimmer();
  }

  render(width: number): string[] {
    if (width < WIDE_MIN_W) return this.renderList(width);
    const level = this.level;
    const out: string[] = [];
    out.push(truncateToWidth(` ${RAIL.start} ${dim("effort")}`, width));
    out.push(truncateToWidth(this.levelAbove(), width));
    out.push(truncateToWidth(this.ruleRow(), width));
    out.push(truncateToWidth(this.labelRow(), width));
    out.push(truncateToWidth(` ${RAIL.line}  ${dim(this.subs[level] ?? "")}`, width));
    out.push(truncateToWidth(` ${RAIL.last} ${dim("←→ step · enter set · esc close")}`, width));
    return out;
  }

  // narrow terminals: a stock list, one row per level, with a tick on the saved level
  private renderList(width: number): string[] {
    const out: string[] = [];
    out.push(truncateToWidth(` ${RAIL.start} ${dim(`effort  ${this.level + 1}/${this.count}`)}`, width));
    this.labels.forEach((name, i) => {
      const sel = i === this.level;
      const lead = sel ? cyan(RAIL.node + "─") : dim(RAIL.branch);
      const glyph = sel ? cyan(RAIL.nodeNow) : dim(RAIL.nodeOpen);
      const tick = i === this.official ? cyan(" ✓") : "";
      out.push(truncateToWidth(` ${lead} ${glyph} ${this.styleLabel(name, i)}${tick}`, width));
    });
    out.push(truncateToWidth(` ${RAIL.line}  ${dim(this.subs[this.level] ?? "")}`, width));
    out.push(truncateToWidth(` ${RAIL.last} ${dim("↑↓ step · enter set · esc close")}`, width));
    return out;
  }

  // "current" word, centred over the needle
  private levelAbove(): string {
    const word = "current";
    const start = Math.max(0, STOPS[this.level] - Math.floor(word.length / 2));
    return " ".repeat(start) + word;
  }

  private ruleRow(): string {
    const first = STOPS[0];
    const last = STOPS[STOPS.length - 1];
    const needle = STOPS[this.level];
    let s = "";
    // the track is a row of nodes: the current level is the filled one, the rest hollow
    for (let c = 0; c < SCALE_W; c++) {
      if (c === needle) s += cyan(RAIL.nodeNow);
      else if (STOPS.includes(c)) s += dim(RAIL.nodeOpen);
      else if (c >= first && c <= last) s += dim("─");
      else s += " ";
    }
    return s;
  }

  private labelRow(): string {
    let s = "";
    let col = 0;
    this.labels.forEach((name, i) => {
      const start = STOPS[i] - Math.floor(name.length / 2);
      s += " ".repeat(Math.max(0, start - col)) + this.styleLabel(name, i);
      col = start + name.length;
    });
    return s;
  }

  private styleLabel(text: string, i: number): string {
    if (i === this.level) return this.isHot(i) ? shimmerLabel(text) : bold(cyan(text));
    return i < this.level ? cyan(text) : dim(text);
  }
}

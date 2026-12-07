import {
  truncateToWidth,
  visibleWidth,
  type SelectItem,
} from "@earendil-works/pi-tui";
import type { Overlay } from "./composer.ts";
import { titleLine, hintLine, cyan, bold, dim } from "./style.ts";

export type SlideMode = "full" | "fast";
export const MOTION: SlideMode = "full";

const HOT: [number, number, number][] = [[242, 54, 37], [255, 154, 60], [255, 209, 102]];
const SHIMMER_MS = 90;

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
    if (data === "\x1b[D" || data === "h") { this.snapTo(this.level - 1); return; }
    if (data === "\x1b[C" || data === "l") { this.snapTo(this.level + 1); return; }
  }

  private snapTo(i: number): void {
    const n = Math.max(0, Math.min(this.count - 1, i));
    this.level = n;
    this.ptr = pctFromIndex(n, this.count);
    this.detent = n;
    this.syncShimmer();
  }

  render(width: number): string[] {
    const level = this.level;
    const out: string[] = [];

    out.push(titleLine("effort", this.labels[level] ?? "", width));

    const full = this.labels;
    const short = ["off", "low", "med", "high", "max"];
    const names = this.stopRow(full, width) ? full : short;
    out.push(truncateToWidth(this.stopRow(names, width) ?? this.stopRow(short, width)!, width));

    out.push(truncateToWidth(dim(this.subs[level] ?? ""), width));

    out.push(hintLine(["←→ step", "enter set", "esc close"], width));
    return out;
  }

  private stopRow(names: string[], width: number): string | null {
    const parts: string[] = [];
    names.forEach((label, i) => {
      const on = i === this.level;
      const past = i < this.level;
      let text: string;
      if (on) {
        const word = this.isHot(i) ? shimmerLabel(label) : bold(cyan(label));
        text = bold(cyan("● ")) + word;
      } else {
        text = past ? cyan(label) : dim(label);
      }
      parts.push(text);
      if (i < names.length - 1) parts.push(i < this.level ? cyan(" ━━ ") : dim(" ── "));
    });
    const line = parts.join("");
    return visibleWidth(line) <= width ? line : null;
  }
}


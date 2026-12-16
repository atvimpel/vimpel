// the /ctx overlay: a section on the rail with a usage bar and one row per fact
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Overlay } from "./composer.ts";
import { RAIL, railRow } from "./layout.ts";
import { darkPalette, terminalInk } from "./theme.ts";

export interface ContextFacts {
  pct: number;          // context used, 0..100
  tokens: number;       // tokens in the window now
  window: number;       // window size
  outTokens?: number;   // output tokens this session
  cost?: number | null; // session cost in dollars
  model?: string | null;
  effort: string;       // effort summary, e.g. "Intense · reasoning_effort=medium"
  history?: string;     // sparkline of recent context use
}

const BAR_W = 30;
const ok = terminalInk(darkPalette().accent);
const warn = terminalInk("38;5;214");
const bad = terminalInk(darkPalette().error);
const dim = (s: string) => `\x1b[2m${s}\x1b[22m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[22m`;

const k = (n: number) => (n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n));

export class ContextOverlay implements Overlay {
  constructor(private facts: ContextFacts, private onClose: () => void) {}

  private tone(pct: number) {
    return pct >= 90 ? bad : pct >= 70 ? warn : ok;
  }

  private bar(pct: number): string {
    const p = Math.max(0, Math.min(100, pct));
    const filled = Math.round((p / 100) * BAR_W);
    const tone = this.tone(p);
    return tone("█".repeat(filled)) + dim("░".repeat(BAR_W - filled));
  }

  render(width: number): string[] {
    const f = this.facts;
    const w = Math.max(10, width);
    const out: string[] = [];
    const cut = (s: string) => truncateToWidth(s, w);

    // title: the section starts on the rail, the percentage sits at the right edge
    const title = bold("context");
    const pct = this.tone(f.pct)(`${Math.round(f.pct)}%`);
    const gap = Math.max(1, w - 4 - visibleWidth(title) - visibleWidth(pct));
    out.push(cut(` ${RAIL.start} ${title}${" ".repeat(gap)}${pct}`));

    // the usage bar hangs under the title on the rail
    out.push(cut(railRow(RAIL.line, this.bar(f.pct))));

    const rows: [string, string][] = [];
    const used = f.window ? `${k(f.tokens)} of ${k(f.window)}` : k(f.tokens);
    rows.push(["tokens", used]);
    if (f.outTokens != null) rows.push(["output", k(f.outTokens)]);
    if (f.model) rows.push(["model", f.model]);
    rows.push(["effort", f.effort]);
    if (f.cost != null) rows.push(["cost", `$${f.cost.toFixed(2)}`]);
    if (f.history) rows.push(["history", f.history]);

    const labelW = Math.max(...rows.map(([l]) => l.length));
    rows.forEach(([label, value], i) => {
      const lead = RAIL.branch; // the rail keeps running to the composer, no closing corner
      out.push(cut(railRow(lead, `${dim(label.padEnd(labelW))}  ${value}`)));
    });

    out.push(cut(railRow(RAIL.branch, dim("esc close"))));
    return out;
  }

  handleInput(data: string) {
    if (data === "\x1b") this.onClose();
  }
}

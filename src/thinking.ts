import { visibleWidth, type Component } from "@earendil-works/pi-tui";

const dim = (s: string) => `\x1b[2m${s}\x1b[22m`;
const RAIL = "│ ";

function wrap(par: string, w: number): string[] {
  const words = par.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = "";
  for (const word of words) {
    let rest = word;
    while (visibleWidth(rest) > w) {
      if (line) { out.push(line); line = ""; }
      out.push(rest.slice(0, w));
      rest = rest.slice(w);
    }
    if (!line) line = rest;
    else if (visibleWidth(line) + 1 + visibleWidth(rest) <= w) line += " " + rest;
    else { out.push(line); line = rest; }
  }
  if (line) out.push(line);
  return out;
}

export class ThinkingBlock implements Component {
  private text = "";
  private visible = false;
  // paragraph-by-paragraph: earlier paragraphs are wrapped once and kept, only the
  // one being written gets re-wrapped. keeps a long reasoning stream linear.
  private width = -1;
  private prev: string[] = [];
  private wrapped: string[][] = [];
  private lines: string[] = [];
  private linesOf = "";

  set(visible: boolean, text: string) {
    if (this.visible === visible && this.text === text) return;
    this.visible = visible;
    this.text = text;
  }

  render(width: number): string[] {
    const body = this.text.trim();
    if (!this.visible || !body) return [];
    if (width !== this.width) { this.width = width; this.prev = []; this.wrapped = []; }
    if (this.linesOf === body && this.lines.length) return this.lines;

    const w = Math.max(8, width - visibleWidth(RAIL));
    const paras = body.split(/\n\s*\n|\n/).map((p) => p.trim()).filter(Boolean);
    for (let i = 0; i < paras.length; i++) {
      if (this.prev[i] === paras[i] && this.wrapped[i]) continue;
      this.prev[i] = paras[i];
      this.wrapped[i] = wrap(paras[i], w);
    }
    this.prev.length = paras.length;
    this.wrapped.length = paras.length;

    const lines: string[] = [dim("thinking")];
    paras.forEach((_, i) => {
      if (i > 0) lines.push(dim("│"));
      for (const l of this.wrapped[i]) lines.push(dim(RAIL) + dim(l));
    });
    this.lines = lines;
    this.linesOf = body;
    return lines;
  }

  invalidate() { this.linesOf = ""; }
}


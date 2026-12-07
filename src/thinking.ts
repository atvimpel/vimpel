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

  set(visible: boolean, text: string) {
    this.visible = visible;
    this.text = text;
  }

  render(width: number): string[] {
    const body = this.text.trim();
    if (!this.visible || !body) return [];
    const w = Math.max(8, width - visibleWidth(RAIL));

    const paras = body.split(/\n\s*\n|\n/).map((p) => p.trim()).filter(Boolean);
    const lines: string[] = [];
    lines.push(dim("thinking"));
    paras.forEach((p, i) => {
      if (i > 0) lines.push(dim("│"));
      for (const l of wrap(p, w)) lines.push(dim(RAIL) + dim(l));
    });
    return lines;
  }

  invalidate() {}
}


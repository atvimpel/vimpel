// one set of shapes for the whole TUI: the timeline rail.
// every component that draws a line above the composer reads its glyphs from here,
// so changing a shape here changes it everywhere.

export const RAIL_GUTTER = " ";
export const RAIL = {
  start: "┊",      // the top of a section (plan, effort, picker title)
  node: "●",       // done / ok
  nodeOpen: "○",   // upcoming / not selected
  nodeNow: "◉",    // the current step or selected row
  running: "◌",    // a tool call in flight
  fail: "✗",       // a failed tool call
  branch: "├─",    // a sibling below
  last: "└─",      // the final child (only used where the turn truly ends)
  line: "│",       // the rail itself
  heavy: "┃",      // the composer's left edge
  foot: "┗━",      // the composer's status line hangs off this
  result: "⎿",     // a tool result, hung under its call
  frames: ["◌", "◎", "◉", "●", "◉", "◎"], // spinner: the rail growing and settling
} as const;

export type RailKind = "line" | "branch" | "last";

// the continuous rail: col 1 of every line in a turn, so the line never drops out
export const RAIL_COL = " " + RAIL.line + " ";
// children of a section hang one step in from the rail
export const RAIL_CHILD = RAIL_COL + "  ";

// a section row: lead glyph at col 1, then the text
export function railRow(lead: string, text: string): string {
  return " " + lead + " " + text;
}

// a blank separator between sections, so the rail keeps running through it
export function railGap(): string {
  return RAIL_COL.trimEnd();
}

// one line on the rail. `kind` picks the lead glyph; the text is printed after it
export function rail(text: string, kind: RailKind = "line"): string {
  const lead = kind === "branch" ? RAIL.branch : kind === "last" ? RAIL.last : RAIL.line;
  return ` ${lead} ${text}`;
}

// a node row: filled when done, hollow when upcoming, current when it's the one in hand
export function node(state: "done" | "now" | "todo"): string {
  return state === "done" ? RAIL.node : state === "now" ? RAIL.nodeNow : RAIL.nodeOpen;
}

// the spinner frame for a given tick. the caller counts ticks; this only picks the shape
export function spinnerFrame(tick: number): string {
  const f = RAIL.frames;
  return f[((tick % f.length) + f.length) % f.length];
}

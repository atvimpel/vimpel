import {
  truncateToWidth,
  visibleWidth,
  type SelectItem,
  type TUI,
} from "@earendil-works/pi-tui";
import { menuTone, type Overlay } from "./composer.ts";
import { titleLine, hintLine, cyan, dim } from "./style.ts";

const ROWS = 5;

let openCount = 0;
export function pickerOpen(): boolean { return openCount > 0; }

const oneLine = (s: string | undefined): string | undefined =>
  s === undefined ? undefined : s.replace(/\s+/g, " ").trim();
const clean = (items: SelectItem[]): SelectItem[] =>
  items.map((i) => ({ ...i, label: oneLine(i.label) ?? "", description: oneLine(i.description) }));

const red = (s: string) => `\x1b[31m${s}\x1b[39m`;
const band = (s: string) => `\x1b[48;5;236m${s}\x1b[49m`;

const fill = (s: string, width: number) => s + " ".repeat(Math.max(0, width - visibleWidth(s)));

export class Picker implements Overlay {
  onPick?: (item: SelectItem) => void;
  onClose?: () => void;

  private title: string;
  private items: SelectItem[];
  loading = false;
  error = "";
  private filter = "";
  private index = 0;
  private lastArrow = 0;
  private streak = 0;

  constructor(title: string, items: SelectItem[]) {
    this.title = title;
    this.items = clean(items);
  }

  setItems(items: SelectItem[]) {
    this.items = clean(items);
    this.loading = false;
    this.index = 0;
  }

  private matches(): SelectItem[] {
    const q = this.filter.toLowerCase();
    if (!q) return this.items;
    return this.items.filter((i) =>
      i.label.toLowerCase().includes(q) || (i.description ?? "").toLowerCase().includes(q));
  }

  private arrowStep(): number {
    const now = Date.now();
    this.streak = now - this.lastArrow < 120 ? Math.min(this.streak + 1, 12) : 0;
    this.lastArrow = now;
    return 1 + Math.floor(this.streak / 3);
  }

  handleInput(data: string) {
    const list = this.matches();
    const n = list.length;
    if (data === "\x1b") { this.onClose?.(); return; }
    if (data === "\r" || data === "\n" || data === "\t") {
      const it = list[Math.min(this.index, n - 1)];
      if (it) this.onPick?.(it);
      return;
    }
    if (data === "\x1b[A") { if (n) this.index = (((this.index - this.arrowStep()) % n) + n) % n; return; }
    if (data === "\x1b[B") { if (n) this.index = (this.index + this.arrowStep()) % n; return; }
    if (data === "\x7f" || data === "\b") {
      this.filter = this.filter.slice(0, -1);
      this.index = 0;
      return;
    }
    if (data === "\x15") { this.filter = ""; this.index = 0; return; }
    if (data.length === 1 && data >= " " && data <= "~") {
      this.filter += data;
      this.index = 0;
    }
  }

  render(width: number): string[] {
    const w = Math.max(1, width);
    const list = this.matches();
    const n = list.length;
    const sel = n ? Math.min(this.index, n - 1) : 0;
    const out: string[] = [];

    out.push(titleLine(this.title, n ? `${sel + 1}/${n}` : "", w));

    out.push(this.filter
      ? truncateToWidth(cyan("/ ") + this.filter + cyan("▏"), w)
      : dim("/ type to filter"));

    const status = this.error ? red(this.error)
      : this.loading ? dim("loading…")
      : !n ? dim("no matches") : "";
    if (status) out.push(truncateToWidth(status, w));

    const start = Math.max(0, Math.min(sel - Math.floor(ROWS / 2), n - ROWS));
    const end = Math.min(n, start + ROWS);
    const labelW = n ? Math.min(24, Math.max(...list.slice(start, end).map((i) => visibleWidth(i.label)))) : 0;

    // vertical compass: the rule runs above and below the window, each row is a stop,
    // and the needle marks the selected one
    if (n) out.push(dim("│"));
    for (let i = start; i < end; i++) {
      const it = list[i];
      const d = Math.abs(i - sel);
      const axis = menuTone(d, d === 0 ? "▶─" : "┼─");
      const labelText = truncateToWidth(it.label, labelW);
      const label = menuTone(d, labelText);
      const pad = " ".repeat(Math.max(0, labelW - visibleWidth(labelText)));
      const descW = Math.max(0, w - 3 - labelW - 2);
      const desc = it.description ? dim(truncateToWidth(it.description, descW)) : "";
      out.push(truncateToWidth(axis + " " + label + pad + (desc ? "  " + desc : ""), w));
    }
    if (n) out.push(dim("│"));

    out.push(hintLine(["↑↓ move", "enter pick", "esc close"], w));
    return out;
  }
}

export function openPicker(opts: {
  tui: TUI;
  title: string;
  items?: SelectItem[];
  above: { setOverlay(o: Overlay | null): void };
  onPick: (item: SelectItem) => void;
  onClose: () => void;
}) {
  const picker = new Picker(opts.title, opts.items ?? []);
  picker.loading = opts.items === undefined;
  let open = true;
  openCount++;

  const close = () => {
    if (!open) return;
    open = false;
    openCount--;
    opts.above.setOverlay(null);
    opts.onClose();
    opts.tui.requestRender(true);
  };

  picker.onPick = (item) => {
    close();
    opts.onPick(item);
  };
  picker.onClose = close;

  opts.above.setOverlay(picker);
  opts.tui.requestRender(true);

  return {
    setItems(items: SelectItem[]) {
      if (!open) return;
      picker.setItems(items);
      opts.tui.requestRender();
    },
    fail(text: string) {
      if (!open) return;
      picker.loading = false;
      picker.error = text;
      opts.tui.requestRender();
    },
    close,
  };
}


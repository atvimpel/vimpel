import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export const cyan = (s: string) => `\x1b[36m${s}\x1b[39m`;
export const bold = (s: string) => `\x1b[1m${s}\x1b[22m`;
export const dim = (s: string) => `\x1b[2m${s}\x1b[22m`;

export const MARK_ON = cyan(">") + " ";
export const MARK_OFF = "  ";

export function titleLine(title: string, right: string, width: number): string {
  const gap = Math.max(1, width - visibleWidth(title) - visibleWidth(right));
  return truncateToWidth(bold(title) + " ".repeat(gap) + dim(right), width);
}

export function hintLine(pairs: string[], width: number): string {
  return truncateToWidth(dim(pairs.join(" · ")), width);
}


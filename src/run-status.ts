// live run status line, shown above composer during runs

import type { Component } from "@earendil-works/pi-tui";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { toolVerb } from "./verbs.ts";

const ASCII = process.env.TERM === "dumb" || process.env.VIMPEL_ASCII === "1";
const SPINNER_FRAMES = ASCII ? ["-", "\\", "|", "/"] : ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const sgr = (open: number, close: number) => (s: string) => process.env.NO_COLOR ? s : `\x1b[${open}m${s}\x1b[${close}m`;
const dim = sgr(2, 22);
const cyan = sgr(36, 39);

export class RunStatusLine implements Component {
  private startTime = 0;
  private verb = "Thinking";
  private tokens = 0;
  private running = false;

  start(verb = "Thinking") {
    this.startTime = Date.now();
    this.verb = verb;
    this.tokens = 0;
    this.running = true;
  }

  stop() {
    this.running = false;
  }

  setVerb(verb: string) {
    this.verb = verb;
  }

  setTokens(count: number) {
    this.tokens = count;
  }

  setToolName(name: string) {
    this.verb = toolVerb(name);
  }

  invalidate() {}

  render(width: number): string[] {
    const rule = dim((ASCII ? "-" : "─").repeat(width));
    if (!this.running) return [rule];

    const spinner = SPINNER_FRAMES[Math.floor((Date.now() - this.startTime) / 90) % SPINNER_FRAMES.length];
    
    const elapsed = Math.floor((Date.now() - this.startTime) / 1000);
    const mins = Math.floor(elapsed / 60);
    const secs = elapsed % 60;
    const elapsedText = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
    
    const tokensText = this.tokens > 0 ? ` · ${ASCII ? "v" : "↓"} ${this.tokens} tokens` : "";
    const line = `${cyan(spinner)} ${this.verb}${ASCII ? "..." : "…"} ${dim(`(${elapsedText}${tokensText} · esc to interrupt)`)}`;
    
    return [
      rule,
      truncateToWidth(line, width),
    ];
  }
}

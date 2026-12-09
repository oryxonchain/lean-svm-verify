import { createInterface } from "node:readline/promises";

export const CLI_VERSION = "0.3.1";

export function isColorEnabled(): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0") return true;
  return Boolean(process.stdout.isTTY);
}

export function isInteractive(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY && !process.env.CI);
}

function wrap(code: string, s: string): string {
  return isColorEnabled() ? `\x1b[${code}m${s}\x1b[0m` : s;
}

export const c = {
  bold: (s: string) => wrap("1", s),
  dim: (s: string) => wrap("90", s),
  green: (s: string) => wrap("32", s),
  greenBold: (s: string) => wrap("1;32", s),
  cyan: (s: string) => wrap("36", s),
  cyanBold: (s: string) => wrap("1;36", s),
  amber: (s: string) => wrap("33", s),
  amberBold: (s: string) => wrap("1;33", s),
  red: (s: string) => wrap("31", s),
  redBold: (s: string) => wrap("1;31", s),
  white: (s: string) => wrap("37", s),
  bgGreen: (s: string) => (isColorEnabled() ? `\x1b[30;42m ${s} \x1b[0m` : `[${s}]`),
  bgRed: (s: string) => (isColorEnabled() ? `\x1b[97;41m ${s} \x1b[0m` : `[${s}]`),
  bgAmber: (s: string) => (isColorEnabled() ? `\x1b[30;43m ${s} \x1b[0m` : `[${s}]`),
  bgCyan: (s: string) => (isColorEnabled() ? `\x1b[30;46m ${s} \x1b[0m` : `[${s}]`),
};

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(1)}s`;
  const mins = Math.floor(secs / 60);
  const rem = Math.round(secs % 60);
  return `${mins}m ${rem}s`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${bytes.toLocaleString("en-US")} B (${(bytes / 1024).toFixed(1)} KB)`;
}

export function banner(subtitle?: string): void {
  const title = `${c.bold("lean-svm-verify")} ${c.dim(`v${CLI_VERSION}`)}`;
  const sub = subtitle ? `  ${c.dim(subtitle)}` : "";
  console.log("");
  console.log(`${c.green("◆")} ${title}${sub}`);
  console.log(c.dim("│"));
}

export function section(title: string): void {
  console.log(`${c.dim("├")} ${c.bold(title)}`);
}

export function kvCard(rows: Array<[string, string]>): void {
  const maxKey = rows.reduce((m, [k]) => Math.max(m, k.length), 0);
  for (const [key, val] of rows) {
    const pad = " ".repeat(Math.max(1, maxKey - key.length + 2));
    console.log(`${c.dim("│")}  ${c.dim(key)}${pad}${val}`);
  }
}

export function railLine(text: string): void {
  console.log(`${c.dim("│")}  ${text}`);
}

export function railEnd(summary: string): void {
  console.log(`${c.dim("└")} ${summary}`);
  console.log("");
}

export function statusLine(status: "pass" | "warn" | "fail", name: string, detail: string, hint?: string): void {
  const icon =
    status === "pass"
      ? c.green("✓")
      : status === "warn"
      ? c.amber("!")
      : c.red("✗");
  const label =
    status === "pass"
      ? c.bold(name)
      : status === "warn"
      ? c.amberBold(name)
      : c.redBold(name);
  console.log(`${c.dim("│")}  ${icon} ${label}  ${c.dim(detail)}`);
  if (hint) {
    console.log(`${c.dim("│")}    ${c.cyan("fix:")} ${hint}`);
  }
}

export function printError(message: string, hint?: string): void {
  console.error("");
  console.error(`${c.red("✗")} ${c.redBold("Error")}  ${message}`);
  if (hint) {
    console.error(`  ${c.cyan("next:")} ${hint}`);
  }
  console.error("");
}

export function renderProgressBar(current: number, total: number, width = 22): string {
  const ratio = total <= 0 ? 1 : Math.min(1, Math.max(0, current / total));
  const filled = Math.round(ratio * width);
  const empty = width - filled;
  const pct = Math.round(ratio * 100);
  const bar = c.green("█".repeat(filled)) + c.dim("░".repeat(empty));
  return `[${bar}] ${c.bold(`${current}/${total}`)} ${c.dim(`${pct}%`)}`;
}

export interface Spinner {
  update(text: string): void;
  succeed(text: string): void;
  fail(text: string): void;
  stop(): void;
}

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export function startSpinner(initialText: string, silent = false): Spinner {
  if (silent) {
    return { update() {}, succeed() {}, fail() {}, stop() {} };
  }
  const start = Date.now();
  let text = initialText;
  let frame = 0;
  const tty = Boolean(process.stdout.isTTY);

  if (!tty) {
    console.log(`${c.dim("│")}  ${c.dim("...")} ${text}`);
    return {
      update(next: string) {
        text = next;
        console.log(`${c.dim("│")}  ${c.dim("...")} ${text}`);
      },
      succeed(doneText: string) {
        console.log(`${c.dim("│")}  ${c.green("✓")} ${doneText} ${c.dim(`(${formatDuration(Date.now() - start)})`)}`);
      },
      fail(errText: string) {
        console.log(`${c.dim("│")}  ${c.red("✗")} ${errText} ${c.dim(`(${formatDuration(Date.now() - start)})`)}`);
      },
      stop() {},
    };
  }

  const render = () => {
    const elapsed = formatDuration(Date.now() - start);
    const glyph = c.cyan(FRAMES[frame % FRAMES.length]);
    process.stdout.write(`\r\x1b[2K${c.dim("│")}  ${glyph} ${text} ${c.dim(elapsed)}`);
    frame++;
  };

  render();
  const timer = setInterval(render, 80);
  timer.unref();

  const clear = () => {
    clearInterval(timer);
    process.stdout.write("\r\x1b[2K");
  };

  return {
    update(next: string) {
      text = next;
    },
    succeed(doneText: string) {
      clear();
      console.log(`${c.dim("│")}  ${c.green("✓")} ${doneText} ${c.dim(`(${formatDuration(Date.now() - start)})`)}`);
    },
    fail(errText: string) {
      clear();
      console.log(`${c.dim("│")}  ${c.red("✗")} ${errText} ${c.dim(`(${formatDuration(Date.now() - start)})`)}`);
    },
    stop() {
      clear();
    },
  };
}

export async function promptText(question: string, defaultVal?: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const defHint = defaultVal ? ` ${c.dim(`[${defaultVal}]`)}` : "";
    const ans = (await rl.question(`${c.dim("│")}  ${c.cyan("?")} ${c.bold(question)}${defHint}: `)).trim();
    return ans || defaultVal || "";
  } finally {
    rl.close();
  }
}

export async function promptConfirm(question: string, defaultYes = true): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const hint = defaultYes ? c.dim("[Y/n]") : c.dim("[y/N]");
    const ans = (await rl.question(`${c.dim("│")}  ${c.cyan("?")} ${c.bold(question)} ${hint}: `)).trim().toLowerCase();
    if (!ans) return defaultYes;
    return ans === "y" || ans === "yes";
  } finally {
    rl.close();
  }
}

// Everything the CLI draws: the banner, the checklist, yes/no questions and a spinner.
import readline from "node:readline";
import { stripVTControlCharacters, styleText } from "node:util";

export interface Item {
  name: string;
  about: string;
}
type Format = Parameters<typeof styleText>[0];

const { stdin, stdout } = process;
const BAR = "│";
const BANNER = `
███╗   ██╗███████╗████████╗ █████╗  ██████╗██╗  ██╗
████╗  ██║██╔════╝╚══██╔══╝██╔══██╗██╔════╝██║ ██╔╝
██╔██╗ ██║███████╗   ██║   ███████║██║     █████╔╝
██║╚██╗██║╚════██║   ██║   ██╔══██║██║     ██╔═██╗
██║ ╚████║███████║   ██║   ██║  ██║╚██████╗██║  ██╗
╚═╝  ╚═══╝╚══════╝   ╚═╝   ╚═╝  ╚═╝ ╚═════╝╚═╝  ╚═╝`.slice(1).split("\n");
const GREYS = [250, 248, 245, 243, 241, 239]; // light to dark, one per line

export const interactive = (): boolean => Boolean(stdin.isTTY && stdout.isTTY);
const width = (): number => (stdout.columns || 80) - 1;
const clip = (text: string, size: number): string => (text.length > size ? text.slice(0, Math.max(0, size - 1)) + "…" : text);

/** Color text, unless the output isn't a terminal or NO_COLOR is set. */
export const paint = (format: Format, text: string): string => styleText(format, text, { stream: stdout });

export function banner(): void {
  if (!interactive() || width() < BANNER[0]!.length) return;
  const color = stdout.hasColors(256) && paint("red", "x") !== "x";
  console.log("\n" + BANNER.map((line, i) => (color ? `\x1b[38;5;${GREYS[i]}m${line}\x1b[0m` : line)).join("\n") + "\n");
}

const say = (mark: string, text: string): void => console.log(text ? `${mark}  ${text}` : mark);
export const intro = (text: string): void => { say(paint("dim", "┌"), text); gap(); };
export const gap = (): void => say(paint("dim", BAR), "");
export const line = (text: string): void => say(paint("dim", BAR), text);
export const step = (text: string): void => say(paint("green", "◇"), text);
export const outro = (text: string): void => { gap(); say(paint("dim", "└"), text); };

/** Redraw a block of lines in place each time a key is pressed, until `onKey` returns a result. */
function prompt<T>(draw: () => string[], onKey: (key: readline.Key) => T | undefined, end: (result: T) => string[]): Promise<T> {
  let drawn = 0;
  function show(lines: string[]): void {
    if (drawn) readline.moveCursor(stdout, 0, -drawn);
    readline.cursorTo(stdout, 0);
    readline.clearScreenDown(stdout);
    stdout.write(lines.join("\n") + "\n");
    // After the window gets narrower, an old line can take up several rows.
    drawn = lines.reduce((rows, text) => rows + Math.max(1, Math.ceil(stripVTControlCharacters(text).length / (stdout.columns || 80))), 0);
  }
  return new Promise((resolve) => {
    const redraw = (): void => show(draw());
    function press(_: string | undefined, key: readline.Key): void {
      const result = onKey(key);
      if (result === undefined) return redraw();
      stdin.off("keypress", press);
      stdout.off("resize", redraw);
      stdin.setRawMode(false);
      stdin.pause();
      show(end(result));
      stdout.write("\x1b[?25h");
      resolve(result);
    }
    readline.emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("keypress", press);
    stdout.on("resize", redraw);
    stdout.write("\x1b[?25l");
    redraw();
  });
}

const isCancel = (key: readline.Key): boolean => key.name === "escape" || key.name === "q" || Boolean(key.ctrl && key.name === "c");

/** Split text into exactly `rows` lines, so the block below the list never changes height. */
function wrap(text: string, size: number, rows: number): string[] {
  const lines = [""];
  for (const word of text.split(" ")) {
    const last = lines.at(-1)!;
    if (last && last.length + 1 + word.length > size) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  if (lines.length > rows) lines.splice(rows - 1, lines.length, clip(lines.slice(rows - 1).join(" "), size));
  return Array.from({ length: rows }, (_, i) => clip(lines[i] ?? "", size));
}

interface Checklist {
  question: string;
  items: Item[];
  /** Names that start ticked. */
  chosen: Iterable<string>;
  /** Every name the ticked ones bring along, each with the reason ("" if ticked). */
  close: (names: Iterable<string>) => Map<string, string>;
}

/** Resolves to the ticked names, or null if cancelled. */
export async function pick({ question, items, chosen, close }: Checklist): Promise<string[] | null> {
  const picked = new Set(chosen);
  const pad = Math.max(...items.map((item) => item.name.length)) + 2;
  const bar = paint("cyan", BAR);
  let cursor = 0, top = 0, note = "";

  function draw(): string[] {
    const size = width() - 3;
    const rows = Math.max(3, Math.min(items.length, (stdout.rows || 24) - 9));
    top = Math.min(Math.max(top, cursor - rows + 1), cursor);
    const all = close(picked);
    const list = items.slice(top, top + rows).map((item, i) => {
      const here = top + i === cursor;
      const reason = picked.has(item.name) ? "" : all.get(item.name) ?? "";
      const box = picked.has(item.name) ? paint("green", "◼") : reason ? paint("yellow", "◼") : paint("dim", "◻");
      const name = item.name.padEnd(pad);
      const about = clip(reason || item.about, size - 4 - pad);
      return `${bar}  ${here ? paint("cyan", "❯") : " "} ${box} ${here ? paint("cyan", name) : name}${paint(reason ? "yellow" : "dim", about)}`;
    });
    const hidden = items.length - rows;
    return [
      `${paint("cyan", "◆")}  ${paint("bold", clip(question, size))}`,
      ...list,
      bar,
      ...wrap(items[cursor]!.about, size, 2).map((text) => `${bar}  ${text}`),
      bar,
      `${bar}  ${paint("dim", clip("↑↓ move · space select · a all · enter ok · esc cancel", size))}`,
      `${paint("cyan", "└")}  ${note ? paint("yellow", clip(note, size)) : `${all.size} of ${items.length} selected${hidden > 0 ? paint("dim", ` · ${hidden} more, scroll to see`) : ""}`}`,
    ];
  }

  const result = await prompt<string[] | "cancel">(draw, (key) => {
    note = "";
    const name = items[cursor]!.name;
    if (isCancel(key)) return "cancel";
    if (key.name === "up" || key.name === "k") cursor = (cursor + items.length - 1) % items.length;
    else if (key.name === "down" || key.name === "j") cursor = (cursor + 1) % items.length;
    else if (key.name === "space") picked.has(name) ? picked.delete(name) : picked.add(name);
    else if (key.name === "a") {
      const full = picked.size === items.length;
      items.forEach((item) => (full ? picked.delete(item.name) : picked.add(item.name)));
    } else if (key.name === "return" || key.name === "enter") {
      if (picked.size) return [...picked];
      note = "Select at least one skill, or press esc to cancel";
    }
    return undefined;
  }, (result) => (result === "cancel"
    ? [`${paint("red", "■")}  ${question}`]
    : [`${paint("green", "◇")}  ${question}`, `${paint("dim", BAR)}  ${paint("dim", clip(result.join(", "), width() - 3))}`, paint("dim", BAR)]));
  return result === "cancel" ? null : result;
}

/** A yes/no question. Enter means yes. */
export async function confirm(question: string): Promise<boolean> {
  let yes = true;
  const option = (label: string, on: boolean): string => (on ? `${paint("green", "●")} ${label}` : paint("dim", `○ ${label}`));
  return prompt(
    () => [`${paint("cyan", "◆")}  ${paint("bold", question)}`, `${paint("cyan", BAR)}  ${option("Yes", yes)}  ${option("No", !yes)}`],
    (key) => {
      if (isCancel(key) || key.name === "n") return false;
      if (key.name === "y") return true;
      if (key.name === "return" || key.name === "enter") return yes;
      if (["left", "right", "up", "down", "tab", "h", "l"].includes(key.name ?? "")) yes = !yes;
      return undefined;
    },
    (result) => [`${paint("green", "◇")}  ${question}`, `${paint("dim", BAR)}  ${paint("dim", result ? "Yes" : "No")}`, paint("dim", BAR)],
  );
}

/** Show a spinner while something runs. */
export async function wait<T>(text: string, work: Promise<T>): Promise<T> {
  if (!interactive()) return work;
  const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
  let i = 0;
  const spin = (): boolean => stdout.write(`\r${paint("cyan", frames[i++ % frames.length]!)}  ${text}`);
  spin();
  const timer = setInterval(spin, 80);
  try {
    return await work;
  } finally {
    clearInterval(timer);
    readline.cursorTo(stdout, 0);
    readline.clearLine(stdout, 0);
  }
}

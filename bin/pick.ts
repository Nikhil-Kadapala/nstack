// A checklist in the terminal. Needed items (see `close`) are ticked for you.
import readline from "node:readline";

export interface Item {
  name: string;
  about: string;
}

const clip = (text: string, width: number): string => (text.length > width ? text.slice(0, Math.max(0, width - 1)) + "…" : text);

/**
 * `chosen` names start ticked. `close` returns every name needed, each with who needs it
 * ("" if picked). Resolves to the picked names, or null if cancelled.
 */
export function pick(
  title: string,
  items: Item[],
  chosen: Iterable<string>,
  close: (names: Iterable<string>) => Map<string, string>,
): Promise<string[] | null> {
  const { stdin, stdout } = process;
  const picked = new Set(chosen);
  const pad = Math.max(...items.map((item) => item.name.length)) + 2;
  let cursor = 0, top = 0, drawn = 0, note = "";

  function draw(): void {
    const width = stdout.columns || 80;
    const rows = Math.max(3, Math.min(items.length, (stdout.rows || 24) - 5));
    top = Math.min(Math.max(top, cursor - rows + 1), cursor);
    const all = close(picked);
    const lines = [title, "\x1b[2m" + clip("  up/down move, space select, a all or none, enter install, esc cancel", width - 1) + "\x1b[0m"];
    items.slice(top, top + rows).forEach((item, i) => {
      const here = top + i === cursor;
      const neededBy = all.get(item.name);
      const box = picked.has(item.name) ? "[x]" : neededBy ? "[+]" : "[ ]";
      const about = neededBy && !picked.has(item.name) ? `needed by ${neededBy}` : item.about;
      const text = clip(`${here ? ">" : " "} ${box} ${item.name.padEnd(pad)}${about}`, width - 1);
      lines.push(here ? `\x1b[36m${text}\x1b[0m` : text);
    });
    lines.push(clip(note || `  ${all.size} of ${items.length} selected`, width - 1));
    if (drawn) readline.moveCursor(stdout, 0, -drawn);
    readline.cursorTo(stdout, 0);
    readline.clearScreenDown(stdout);
    stdout.write(lines.join("\n") + "\n");
    drawn = lines.length;
  }

  return new Promise((resolve) => {
    function finish(result: string[] | null): void {
      stdin.off("keypress", onKey);
      stdout.off("resize", draw);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\x1b[?25h");
      resolve(result);
    }
    function onKey(_: string | undefined, key: readline.Key): void {
      note = "";
      const name = items[cursor]!.name;
      if (key.name === "escape" || key.name === "q" || (key.ctrl && key.name === "c")) return finish(null);
      if (key.name === "up" || key.name === "k") cursor = (cursor + items.length - 1) % items.length;
      else if (key.name === "down" || key.name === "j") cursor = (cursor + 1) % items.length;
      else if (key.name === "space") picked.has(name) ? picked.delete(name) : picked.add(name);
      else if (key.name === "a") {
        const full = picked.size === items.length;
        items.forEach((item) => (full ? picked.delete(item.name) : picked.add(item.name)));
      } else if (key.name === "return" || key.name === "enter") {
        if (picked.size) return finish([...picked]);
        note = "  Select at least one skill, or press esc to cancel";
      }
      draw();
    }
    readline.emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("keypress", onKey);
    stdout.on("resize", draw);
    stdout.write("\x1b[?25l");
    draw();
  });
}

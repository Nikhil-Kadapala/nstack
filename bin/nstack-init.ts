#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { pick, type Item } from "./pick.ts";

interface Skill extends Item {
  requires: string[];
}
interface NewFile {
  content: Buffer;
  mode: number;
}
/** What an earlier run installed: path -> hash, and link -> target. */
interface Installed {
  files: Record<string, string>;
  links: Record<string, string>;
}
interface HookGroup {
  hooks?: { type: string; command?: string; timeout?: number }[];
  [key: string]: unknown;
}
type Hooks = Record<string, HookGroup[]>;
type Settings = { hooks?: Hooks; [key: string]: unknown };

const HELP = `Choose skills from nstack and build a plugin with them in the git repo you run it from.

    nstack-init                  choose from a list; run again to change or refresh
    nstack-init --skills a,b     skip the list and take exactly these; "all" takes every skill
    nstack-init --force          also replace files you edited or that were already there
    nstack-init --remove         take out everything nstack-init added

The list starts with context-save, context-restore and plan-eng-review ticked.

It creates:
    .agents/                       the plugin: its manifest, skills and hooks
    .claude/skills/nstack          a link to .agents, where Claude Code finds the plugin
    .codex/skills                  a link to .agents/skills
    .codex/hooks.json              the context-save hook for Codex, merged with what's there
    AGENTS.md, CLAUDE.md           a marked section that points agents to all this
    .agents/docs/index.md          the start of the repo's own docs

The hook comes with the context-save skill. A skill that calls others lists them in its
SKILL.md under metadata.requires, and they are added too.
The docs come with the agent-docs skill. They belong to the repo: nstack-init creates the
index if there isn't one, and never changes or deletes it after that.
Nothing is written until every check passes. Your other skills, hooks and instructions are kept.
`;

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const JUNK = new Set([".DS_Store", "__pycache__"]);
const DEFAULTS = ["context-save", "context-restore", "plan-eng-review"]; // ticked on the first run
const PLUGIN_LINK = ".claude/skills/nstack"; // Claude Code loads a folder here that has a plugin manifest
const OLD_RECORD = ".agents/.init-skills.json"; // the name before the command was renamed
const RECORD = ".agents/.nstack-init.json"; // what we installed, so a refresh can spot your edits
const HOOK_SKILL = "context-save";
const HOOK_SCRIPT = "context_usage_hook.py";
const DOCS_SKILL = "agent-docs";
const DOCS_INDEX = ".agents/docs/index.md";
const INSTRUCTIONS = ["AGENTS.md", "CLAUDE.md"];
const IMPORT = "@AGENTS.md"; // how CLAUDE.md includes AGENTS.md
const START = "<!-- nstack:start (nstack-init replaces this section; write your own notes outside it) -->";
const SECTION = /<!-- nstack:start\b[^\n]*-->[\s\S]*?<!-- nstack:end -->/;
const HOOK_EVENTS = ["Stop", "PostToolUse"];
const CODEX_HOOKS = ".codex/hooks.json";
// Claude Code gets the hook from the plugin. Older versions put it in this file, so it's still cleaned.
const HOOK_CONFIGS = [".claude/settings.json", CODEX_HOOKS];

class Stop extends Error {}
function stop(reason: string): never {
  throw new Stop(`${reason}\nNothing was changed.`);
}

const digest = (content: Buffer): string => createHash("sha256").update(content).digest("hex");
const toJson = (value: unknown): string => JSON.stringify(value, null, 2) + "\n";
const lstat = (file: string): fs.Stats | undefined => fs.lstatSync(file, { throwIfNoEntry: false });
const isOurs = (link: string, to: string): boolean => Boolean(lstat(link)?.isSymbolicLink()) && fs.readlinkSync(link) === to;

function readSkills(): Skill[] {
  const folder = path.join(SOURCE, "skills");
  return fs.readdirSync(folder).sort().flatMap((name) => {
    const file = path.join(folder, name, "SKILL.md");
    if (!fs.existsSync(file)) return [];
    const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(file, "utf8"))?.[1] ?? "";
    const about = /^description:[ \t]*(?:[|>][+-]?[ \t]*\n)?(.*(?:\n[ \t]+.*)*)/m.exec(header)?.[1] ?? "";
    const requires = /^metadata:[ \t]*\n(?:[ \t]+.*\n)*?[ \t]+requires:[ \t]*(.*)/m.exec(header)?.[1] ?? "";
    return [{ name, about: about.replace(/\s+/g, " ").trim(), requires: requires.split(/[\s,"']+/).filter(Boolean) }];
  });
}

/** Every skill needed for these names, each with the skill that needs it ("" if picked). */
function withRequired(skills: Skill[], names: Iterable<string>): Map<string, string> {
  const all = new Map([...names].map((name): [string, string] => [name, ""]));
  for (const name of all.keys()) { // a Map also visits keys added during the loop
    const skill = skills.find((item) => item.name === name);
    if (!skill) stop(`there is no skill called ${name}. Available: ${skills.map((item) => item.name).join(", ")}`);
    for (const needed of skill.requires) if (!all.has(needed)) all.set(needed, name);
  }
  return all;
}

function walk(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => !JUNK.has(entry.name)).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}

/** Everything to install: path in the target repo -> { content, mode }. */
function newFiles(names: string[]): Map<string, NewFile> {
  const sources = names.flatMap((name) => walk(path.join(SOURCE, "skills", name)));
  if (names.includes(HOOK_SKILL)) sources.push(...[HOOK_SCRIPT, "hooks.json"].map((name) => path.join(SOURCE, "hooks", name)));
  const files = new Map(sources.map((file): [string, NewFile] => [
    path.posix.join(".agents", path.relative(SOURCE, file).split(path.sep).join("/")),
    { content: fs.readFileSync(file), mode: fs.statSync(file).mode & 0o777 },
  ]));
  // Codex reads this manifest too, and names the skills nstack:<skill>.
  files.set(".agents/.claude-plugin/plugin.json", { content: fs.readFileSync(path.join(SOURCE, ".claude-plugin/plugin.json")), mode: 0o644 });
  return files;
}

function codexHooks(): Hooks {
  // "[ ! -f ] ||": python3 exits 2 on a missing file, which agents treat as "block".
  const command = `f="$(git rev-parse --show-toplevel)/.agents/hooks/${HOOK_SCRIPT}"; [ ! -f "$f" ] || python3 "$f" codex`;
  return Object.fromEntries(HOOK_EVENTS.map((event) => [event, [{ hooks: [{ type: "command", command, timeout: 10 }] }]]));
}

/** The new contents of a settings file, or null if nothing would be left in it. */
function mergedHooks(file: string, add: Hooks): Settings | null {
  const config: Settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const hooks: Hooks = {};
  for (const [event, groups] of Object.entries(config.hooks ?? {})) {
    hooks[event] = groups.flatMap((group) => {
      if (!group.hooks?.length) return [group];
      const kept = group.hooks.filter((hook) => !hook.command?.includes(HOOK_SCRIPT));
      return kept.length ? [{ ...group, hooks: kept }] : [];
    });
  }
  for (const [event, groups] of Object.entries(add)) hooks[event] = [...(hooks[event] ?? []), ...groups];
  const left = Object.entries(hooks).filter(([, groups]) => groups.length);
  const merged: Settings = { ...config, hooks: Object.fromEntries(left) };
  if (!left.length) delete merged.hooks;
  return Object.keys(merged).length ? merged : null;
}

const template = (name: string): string => fs.readFileSync(path.join(SOURCE, "templates", name), "utf8");

/** The index for the instruction files. A line that starts with {{skill}} needs that skill. */
function instructions(names: string[]): string {
  return template("AGENTS.md").split("\n").flatMap((line) => {
    const [, skill, text] = /^\{\{(.+?)\}\}(.*)$/.exec(line) ?? [];
    return skill === undefined ? [line] : names.includes(skill) ? [text ?? ""] : [];
  }).join("\n").trim();
}

/** The new contents of AGENTS.md and CLAUDE.md, or null for a file that would be left empty. */
function newInstructions(root: string, names: string[]): Map<string, string | null> {
  const found = INSTRUCTIONS.map((name) => {
    const file = path.join(root, name);
    // One file is often a link to the other. Writing the real one covers both.
    if (lstat(file)?.isSymbolicLink()) {
      if (INSTRUCTIONS.includes(path.relative(root, path.resolve(root, fs.readlinkSync(file))))) return null;
      stop(`${name} is a symlink, which isn't supported.`);
    }
    if (lstat(file) && !lstat(file)?.isFile()) stop(`${name} is in the way of a file.`);
    const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    const section = SECTION.exec(text)?.[0] ?? "";
    const own = text.replace(section, "");
    if (own.includes("<!-- nstack:")) stop(`${name} has a damaged nstack section. Fix or delete its nstack:start and nstack:end lines.`);
    return { name, text, section, own };
  });
  const agentsHasMore = Boolean(found[0]?.own.trim());
  return new Map(found.flatMap((file): [string, string | null][] => {
    if (!file) return [];
    const { name, text, section, own } = file;
    let body = names.length ? instructions(names) : "";
    if (body && name === "CLAUDE.md" && found[0]) {
      if (/(^|\s)@(\.\/)?AGENTS\.md\b/m.test(own)) body = "";
      // Don't pull someone's AGENTS.md into a CLAUDE.md that left it out; repeat the index there instead.
      else if (section.includes(IMPORT) || !own.trim() || !agentsHasMore) body = IMPORT;
    }
    const added = body && `${START}\n${body}\n<!-- nstack:end -->`;
    let next: string;
    if (section && added) next = text.replace(section, () => added);
    else if (section) next = own.replace(/\n\n$/, "\n");
    else if (added) next = own.trim() ? `${own}${own.endsWith("\n") ? "" : "\n"}\n${added}\n` : `${added}\n`;
    else next = text;
    return next === text ? [] : [[name, next.trim() ? next : null]];
  }));
}

/** Codex gets the whole skills folder, or each skill if .codex/skills is already a real one. */
function wantedLinks(root: string, names: string[]): Map<string, string> {
  const codex = ".codex/skills";
  const links = lstat(path.join(root, codex))?.isDirectory()
    ? names.map((name): [string, string] => [`${codex}/${name}`, `../../.agents/skills/${name}`])
    : [[codex, "../.agents/skills"] as [string, string]];
  return new Map([[PLUGIN_LINK, "../../.agents"], ...links]);
}

/** Delete a file or link, then any folders that leaves empty. */
function remove(root: string, name: string): void {
  fs.unlinkSync(path.join(root, name));
  for (let folder = path.posix.dirname(name); folder !== "."; folder = path.posix.dirname(folder)) {
    if (fs.readdirSync(path.join(root, folder)).length) break;
    fs.rmdirSync(path.join(root, folder));
  }
}

function apply(root: string, names: string[], old: Installed, force = false): void {
  const at = (name: string): string => path.join(root, name);
  const files = names.length ? newFiles(names) : new Map<string, NewFile>();
  const links = names.length ? wantedLinks(root, names) : new Map<string, string>();
  const docs = names.includes(DOCS_SKILL) ? [DOCS_INDEX] : [];

  // Writing through someone else's link could change files outside this repo.
  const folders = new Set<string>();
  for (const name of [...files.keys(), ...Object.keys(old.files), RECORD, ...HOOK_CONFIGS, ...docs]) {
    for (let folder = path.posix.dirname(name); folder !== "."; folder = path.posix.dirname(folder)) folders.add(folder);
  }
  for (const name of [...folders, ...HOOK_CONFIGS, ...docs]) {
    if (lstat(at(name))?.isSymbolicLink()) stop(`${name} is a symlink, which isn't supported.`);
  }
  for (const name of folders) {
    const found = lstat(at(name));
    if (found && !found.isDirectory()) stop(`${name} is in the way of a folder.`);
  }
  // A link here would send the plugin's own link somewhere else. An older version made one, which is fine to replace.
  const skillsFolder = path.posix.dirname(PLUGIN_LINK);
  const linked = links.size > 0 && lstat(at(skillsFolder))?.isSymbolicLink();
  const replaceable = linked && isOurs(at(skillsFolder), "../.agents/skills");
  if (linked && !replaceable) stop(`${skillsFolder} is a symlink, which isn't supported.`);
  if (replaceable && !(skillsFolder in old.links) && !force) {
    stop(`${skillsFolder} is already a link to .agents/skills.\nUse --force to replace it with a folder that holds the plugin.`);
  }
  for (const [link, to] of links) if (!(replaceable && link === PLUGIN_LINK) && lstat(at(link)) && !isOurs(at(link), to)) stop(`${link} already exists and isn't ours.`);

  // Conflicts: files we would replace or delete that aren't exactly what we installed.
  const conflicts = [...new Set([...Object.keys(old.files), ...files.keys()])].sort().filter((name) => {
    const found = lstat(at(name));
    if (!found) return false;
    if (!found.isFile()) stop(`${name} is in the way of a file.`);
    const content = fs.readFileSync(at(name));
    return digest(content) !== old.files[name] && !files.get(name)?.content.equals(content);
  });
  if (conflicts.length && !force) {
    stop(`these files were edited here, or were here before:\n  ${conflicts.join("\n  ")}\nUse --force to replace or delete them.`);
  }

  const settings = HOOK_CONFIGS.map((name): [string, Settings | null] => {
    try {
      return [name, mergedHooks(at(name), name === CODEX_HOOKS && names.includes(HOOK_SKILL) ? codexHooks() : {})];
    } catch (error) {
      return stop(`can't read ${name} (${(error as Error).message}).`);
    }
  });

  const texts = newInstructions(root, names);

  for (const [name, { content, mode }] of files) {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), content);
    fs.chmodSync(at(name), mode);
  }
  for (const name of Object.keys(old.files)) if (!files.has(name) && lstat(at(name))) remove(root, name);
  for (const [link, to] of Object.entries(old.links)) if (!links.has(link) && isOurs(at(link), to)) remove(root, link);
  if (replaceable && lstat(at(skillsFolder))?.isSymbolicLink()) fs.unlinkSync(at(skillsFolder));
  for (const [link, to] of links) {
    if (lstat(at(link))) continue;
    fs.mkdirSync(path.dirname(at(link)), { recursive: true });
    fs.symlinkSync(to, at(link));
  }
  for (const [name, config] of settings) {
    const now = fs.existsSync(at(name)) ? fs.readFileSync(at(name), "utf8") : null;
    if (!config) {
      if (now !== null) remove(root, name);
    } else if (now === null || JSON.stringify(JSON.parse(now)) !== JSON.stringify(config)) {
      fs.mkdirSync(path.dirname(at(name)), { recursive: true });
      fs.writeFileSync(at(name), toJson(config));
    }
  }
  for (const [name, text] of texts) {
    if (text === null) fs.unlinkSync(at(name));
    else fs.writeFileSync(at(name), text);
  }
  for (const name of docs) {
    if (lstat(at(name))) continue;
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), template("docs-index.md").replace("{{title}}", () => JSON.stringify(`${path.basename(root)} agent docs`)));
  }
  if (names.length) {
    const hashes = Object.fromEntries([...files].map(([name, { content }]) => [name, digest(content)]));
    fs.writeFileSync(at(RECORD), toJson({ files: hashes, links: Object.fromEntries(links) }));
  } else if (lstat(at(RECORD))) {
    remove(root, RECORD);
  }
}

async function main(): Promise<void> {
  const { values: options } = parseArgs({ options: {
    skills: { type: "string" }, force: { type: "boolean" }, remove: { type: "boolean" }, help: { type: "boolean", short: "h" },
  } });
  if (options.help) return console.log(HELP);

  let root: string;
  try {
    root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    stop("run this inside a git repo (or run `git init` first).");
  }
  root = fs.realpathSync(root.replace(/\n$/, ""));
  if (root === fs.realpathSync(SOURCE)) stop("this is the skills repo itself; run it in another repo.");

  const record = [RECORD, OLD_RECORD].find((name) => fs.existsSync(path.join(root, name)));
  const installed = record !== undefined;
  const saved = installed ? fs.readFileSync(path.join(root, record)) : undefined;
  const old: Installed = saved ? JSON.parse(saved.toString()) : { files: {}, links: {} };
  if (saved && record === OLD_RECORD) old.files[OLD_RECORD] = digest(saved); // so it's deleted like our other files
  if (options.remove) {
    if (!installed) stop("there is nothing to remove here.");
    apply(root, [], old, options.force);
    console.log(`Removed the skills from ${root}`);
    if (fs.existsSync(path.join(root, DOCS_INDEX))) console.log("Kept .agents/docs, because the docs belong to this repo");
    return;
  }

  const skills = readSkills();
  const everything = skills.map((skill) => skill.name);
  let picked: string[] | null;
  if (options.skills !== undefined) {
    picked = options.skills === "all" ? everything : options.skills.split(",").map((name) => name.trim()).filter(Boolean);
    if (!picked.length) stop("--skills needs at least one name.");
  } else if (process.stdin.isTTY && process.stdout.isTTY) {
    const before = installed ? everything.filter((name) => `.agents/skills/${name}/SKILL.md` in old.files) : DEFAULTS;
    picked = await pick(`Skills for ${root}`, skills, before, (names) => withRequired(skills, names));
    if (!picked) stop("cancelled.");
  } else {
    stop("there is no terminal to show the list in. Use --skills a,b or --skills all.");
  }

  const all = withRequired(skills, picked);
  const names = [...all.keys()].sort();
  apply(root, names, old, options.force);

  console.log(`${installed ? "Updated" : "Built"} the nstack plugin in ${root} with ${names.length} skill${names.length === 1 ? "" : "s"}`);
  for (const name of names) console.log(`  ${name}${all.get(name) ? ` (needed by ${all.get(name)})` : ""}`);
  if (names.includes(DOCS_SKILL) && !fs.existsSync(path.join(root, ".agents/docs/architecture.md"))) {
    console.log("Next: ask your agent to use the agent-docs skill to write .agents/docs/architecture.md");
  }
  console.log("Claude Code: start it in the repo's top folder and accept the trust prompt; /plugin then shows nstack");
  console.log(names.includes(HOOK_SKILL)
    ? "Codex: trust the project, then open /hooks once and trust the context-save hook, or it won't run"
    : "The context-save hook is off, because it needs the context-save skill");
}

main().catch((error: NodeJS.ErrnoException) => {
  if (!(error instanceof Stop) && !error.code?.startsWith("ERR_PARSE_ARGS")) throw error;
  console.error(`nstack-init: ${error.message}`);
  process.exitCode = 1;
});

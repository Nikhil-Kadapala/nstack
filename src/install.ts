// Puts skills into a repo as a plugin, and takes them out again. Nothing here prints anything.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Item } from "./ui.ts";

export interface Skill extends Item {
  requires: string[];
}
interface NewFile {
  content: Buffer;
  mode: number;
}
/** What an earlier run installed: path -> hash, and link -> target. */
export interface Installed {
  files: Record<string, string>;
  links: Record<string, string>;
}
interface Config {
  skills?: string[];
  [key: string]: unknown;
}
interface HookGroup {
  hooks?: { type: string; command?: string; timeout?: number }[];
  [key: string]: unknown;
}
type Hooks = Record<string, HookGroup[]>;
type Settings = { hooks?: Hooks; [key: string]: unknown };

export const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const JUNK = new Set([".DS_Store", "__pycache__"]);
const PLUGIN_LINK = ".claude/skills/nstack"; // Claude Code loads a folder here that has a plugin manifest
const RECORD = ".agents/.nstack.json"; // what we installed, so a refresh can spot your edits
export const CONFIG = "nstack.json"; // the skills this repo wants, for the user to commit
const OLD_RECORDS = [".agents/.nstack-init.json", ".agents/.init-skills.json"]; // from when the command had other names
export const HOOK_SKILL = "context-save";
const HOOK_SCRIPT = "context_usage_hook.py";
export const DOCS_SKILL = "agent-docs";
export const DOCS_INDEX = ".agents/docs/index.md";
const INSTRUCTIONS = ["AGENTS.md", "CLAUDE.md"];
const IMPORT = "@AGENTS.md"; // how CLAUDE.md includes AGENTS.md
const START = "<!-- nstack:start (nstack replaces this section; write your own notes outside it) -->";
const SECTION = /<!-- nstack:start\b[^\n]*-->[\s\S]*?<!-- nstack:end -->/;
const HOOK_EVENTS = ["Stop", "PostToolUse"];
const CODEX_HOOKS = ".codex/hooks.json";
// Claude Code gets the hook from the plugin. Older versions put it in this file, so it's still cleaned.
const HOOK_CONFIGS = [".claude/settings.json", CODEX_HOOKS];

export class Stop extends Error {}
export function stop(reason: string): never {
  throw new Stop(`${reason}\nNothing was changed.`);
}

const digest = (content: Buffer): string => createHash("sha256").update(content).digest("hex");
const toJson = (value: unknown): string => JSON.stringify(value, null, 2) + "\n";
const lstat = (file: string): fs.Stats | undefined => fs.lstatSync(file, { throwIfNoEntry: false });
const isOurs = (link: string, to: string): boolean => Boolean(lstat(link)?.isSymbolicLink()) && fs.readlinkSync(link) === to;

export function readSkills(): Skill[] {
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

function find(skills: Skill[], name: string): Skill {
  return skills.find((item) => item.name === name) ?? stop(`there is no skill called ${name}. Available: ${skills.map((item) => item.name).join(", ")}`);
}

/** These skills and every skill they need, each with the reason ("" if it was named). */
export function withRequired(skills: Skill[], names: Iterable<string>): Map<string, string> {
  const all = new Map([...names].map((name): [string, string] => [name, ""]));
  // A Map also visits keys added during the loop.
  for (const name of all.keys()) for (const needed of find(skills, name).requires) if (!all.has(needed)) all.set(needed, `needed by ${name}`);
  return all;
}

/** These skills and every skill that needs them, each with the reason ("" if it was named). */
export function withDependents(skills: Skill[], names: Iterable<string>): Map<string, string> {
  const all = new Map([...names].map((name): [string, string] => [name, ""]));
  for (const name of all.keys()) for (const skill of skills) if (skill.requires.includes(name) && !all.has(skill.name)) all.set(skill.name, `needs ${name}`);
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

/** The repo's config file, or {} if it has none. */
function readConfig(root: string): Config {
  const file = path.join(root, CONFIG);
  const found = lstat(file);
  if (!found) return {};
  if (!found.isFile()) stop(`${CONFIG} isn't a regular file, which isn't supported.`);
  let config: unknown;
  try {
    config = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    stop(`can't read ${CONFIG} (${(error as Error).message}).`);
  }
  const { skills = [] } = (config ?? {}) as { skills?: unknown };
  if (typeof config !== "object" || !config || Array.isArray(config) || !Array.isArray(skills) || !skills.every((name) => typeof name === "string")) {
    stop(`${CONFIG} should look like {"skills": ["okf"]}.`);
  }
  return config as Config;
}

/** The new contents of the config file: null to delete it, undefined if it's already right. */
function newConfig(root: string, names: string[]): string | null | undefined {
  const { skills, ...rest } = readConfig(root);
  const wanted = [...new Set(names)].sort();
  // An empty list that's already there is the user's choice, so it stays.
  if (!wanted.length) return !skills?.length ? undefined : Object.keys(rest).length ? toJson(rest) : null;
  if (skills && [...new Set(skills)].sort().join("\n") === wanted.join("\n")) return undefined;
  return toJson({ ...rest, skills: wanted });
}

/**
 * Make the repo hold exactly these skills. With none, everything we added is taken out.
 * `unknown` are skills the config lists that this version of nstack doesn't have. They stay listed.
 */
export function apply(root: string, names: string[], old: Installed, force = false, unknown: string[] = []): void {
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
  const config = newConfig(root, [...names, ...unknown]);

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
  if (config === null) fs.unlinkSync(at(CONFIG));
  else if (config !== undefined) fs.writeFileSync(at(CONFIG), config);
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

export interface Repo {
  root: string;
  old: Installed;
  /** Skills installed now, or null if nstack hasn't been set up here. */
  names: string[] | null;
  /** Skills the config lists, or else the installed ones. Null if there are neither. */
  wanted: string[] | null;
  hasConfig: boolean;
}

/** The git repo around the current folder, or null if there isn't one. */
export function openRepo(): Repo | null {
  let root: string;
  try {
    root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
  root = fs.realpathSync(root.replace(/\n$/, ""));
  const { skills } = readConfig(root);
  const config = { wanted: skills ? [...new Set(skills)].sort() : null, hasConfig: Boolean(skills) };
  const record = [RECORD, ...OLD_RECORDS].find((name) => fs.existsSync(path.join(root, name)));
  if (!record) return { root, old: { files: {}, links: {} }, names: null, ...config };
  const saved = fs.readFileSync(path.join(root, record));
  const old = JSON.parse(saved.toString()) as Installed;
  if (record !== RECORD) old.files[record] = digest(saved); // so it's deleted like our other files
  const names = Object.keys(old.files).flatMap((name) => /^\.agents\/skills\/([^/]+)\/SKILL\.md$/.exec(name)?.[1] ?? []).sort();
  return { root, old, names, ...config, wanted: config.wanted ?? names };
}

/** What installing these skills again would change: skill names, and paths of other files. */
export function outdated({ root, old }: Repo, names: string[], unknown: string[]): string[] {
  const files = names.length ? newFiles(names) : new Map<string, NewFile>();
  const changed = [...new Set([...files.keys(), ...Object.keys(old.files)])].filter((name) => {
    const file = files.get(name);
    return !file || digest(file.content) !== old.files[name];
  });
  changed.push(...newInstructions(root, names).keys());
  if (newConfig(root, [...names, ...unknown]) !== undefined) changed.push(CONFIG);
  return [...new Set(changed.map((name) => /^\.agents\/skills\/([^/]+)\//.exec(name)?.[1] ?? name))].sort();
}

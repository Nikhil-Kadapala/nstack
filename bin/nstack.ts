#!/usr/bin/env node
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import {
  apply, CONFIG, DOCS_INDEX, DOCS_SKILL, HOOK_SKILL, openRepo, outdated, readSkills, SOURCE, Stop, stop, withDependents, withRequired, type Repo, type Skill,
} from "../src/install.ts";
import { banner, confirm, gap, interactive, intro, line, outro, paint, pick, step, wait } from "../src/ui.ts";

const DEFAULTS = ["context-save", "context-restore", "plan-eng-review"]; // ticked on the first run
const { version } = JSON.parse(fs.readFileSync(path.join(SOURCE, "package.json"), "utf8")) as { version: string };

const HELP = `Choose skills from nstack and keep them in a git repo as a plugin.

  nstack init      choose the skills this repo needs
  nstack add       add skills this repo doesn't have yet
  nstack remove    remove skills from this repo
  nstack update    get the latest nstack, then refresh this repo's skills

init, add and remove show a list. Name the skills to skip it: nstack add okf grilling

  --all            every skill in the list, without showing it
  --force          also replace or delete files that you edited, or that were already there
  -y, --yes        answer yes to every question; init takes the skills that are already ticked
  -v, --version
  -h, --help

The skills you choose are saved in ${CONFIG}. Commit it, and \`nstack init --yes\` installs the
same ones in another copy of the repo.

Skills that others need are added with them, and removed only together with the skills that
need them. Nothing is written until every check passes. Your other files are kept.
`;

interface Options {
  all?: boolean;
  force?: boolean;
  yes?: boolean;
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

function targetRepo(): Repo {
  const repo = openRepo() ?? stop("run this inside a git repo (or run `git init` first).");
  if (repo.root === fs.realpathSync(SOURCE)) stop("this is the nstack repo itself; run it in another repo.");
  return repo;
}

type Question = Omit<Parameters<typeof pick>[0], "chosen"> & { chosen?: string[] };

/** The skills named on the command line, or else the ones ticked in a list. */
async function choose(named: string[], options: Options, list: Question): Promise<string[]> {
  if (options.all && named.length) stop("use either --all or skill names, not both.");
  if (options.all) return list.items.map((item) => item.name);
  if (named.length) return named;
  if (options.yes && list.chosen) return list.chosen;
  if (!interactive()) stop(`there is no terminal to show the list in. Name the skills, or use --all${list.chosen ? " or --yes" : ""}.`);
  return await pick({ ...list, chosen: list.chosen ?? [] }) ?? stop("cancelled.");
}

/** The skills this repo wants, split by whether we can install them. */
function split(repo: Repo, skills: Skill[]): { known: string[]; unknown: string[] } {
  const has = (name: string): boolean => skills.some((skill) => skill.name === name);
  const wanted = repo.wanted ?? [];
  // A skill we installed before has since left nstack, so it's dropped. Any other may come from a newer nstack.
  return { known: wanted.filter(has), unknown: wanted.filter((name) => !has(name) && !repo.names?.includes(name)) };
}

/** Show what changed, like a diff. `reasons` says why a skill you didn't pick is there. */
function report(repo: Repo, after: string[], reasons: Map<string, string>, unknown: string[]): void {
  const before = repo.names ?? [];
  step(`${paint("bold", path.basename(repo.root))} now has ${plural(after.length, "skill")}`);
  for (const name of [...new Set([...before, ...after])].sort()) {
    const [mark, color] = !after.includes(name) ? ["-", "red"] as const : !before.includes(name) ? ["+", "green"] as const : [" ", "dim"] as const;
    const reason = mark !== " " && reasons.get(name);
    line(paint(color, `${mark} ${name}`) + (reason ? paint("dim", ` (${reason})`) : ""));
  }
  if (unknown.length) {
    gap();
    step(paint("yellow", `${CONFIG} lists skills this version of nstack doesn't have: ${unknown.join(", ")}`));
    line("Run `nstack update` to get them, or `nstack remove` with their names to take them off the list");
  }
}

function nextSteps(repo: Repo, after: string[]): void {
  const isNew = (name: string): boolean => after.includes(name) && !repo.names?.includes(name);
  const steps: string[] = [];
  if (!repo.names) steps.push("Claude Code: start it in the repo's top folder and accept the trust prompt");
  if (isNew(HOOK_SKILL)) {
    steps.push("Codex: trust the project, then trust the context-save hook in /hooks");
    steps.push("Codex: let it write to ~/.nstack/contexts, so saved work outlives a worktree (see the README)");
  }
  if (isNew(DOCS_SKILL) && !fs.existsSync(path.join(repo.root, ".agents/docs/architecture.md"))) {
    steps.push("Ask your agent to use the agent-docs skill to write .agents/docs/architecture.md");
  }
  if (!repo.hasConfig) steps.push(`Commit ${CONFIG}, so other copies of this repo start with the same skills`);
  if (steps.length) {
    gap();
    step("Next");
    steps.forEach(line);
  } else if (repo.names) {
    gap();
    line(paint("dim", "Restart your agent to load the change"));
  }
}

async function init(named: string[], options: Options): Promise<void> {
  const repo = targetRepo();
  const skills = readSkills();
  const { known, unknown } = split(repo, skills);
  const picked = await choose(named, options, {
    question: "Which skills does this repo need?", items: skills, chosen: repo.wanted ? known : DEFAULTS, close: (names) => withRequired(skills, names),
  });
  const all = withRequired(skills, picked);
  const after = [...all.keys()].sort();
  apply(repo.root, after, repo.old, options.force, unknown);
  report(repo, after, all, unknown);
  if (after.length) nextSteps(repo, after);
  outro("Done");
}

async function add(named: string[], options: Options): Promise<void> {
  const repo = targetRepo();
  if (!repo.names) stop("this repo has no nstack skills yet. Run `nstack init` first.");
  const current = repo.wanted ?? [];
  const skills = readSkills();
  const { known, unknown } = split(repo, skills);
  const missing = skills.filter((skill) => !current.includes(skill.name));
  if (!missing.length) return outro("This repo already has every skill.");
  const added = (names: Iterable<string>): Map<string, string> => {
    const all = withRequired(skills, names);
    for (const name of current) all.delete(name);
    return all;
  };
  const picked = await choose(named, options, { question: "Which skills do you want to add?", items: missing, close: added });
  const all = added(picked);
  if (!all.size) return outro("This repo already has those skills.");
  const after = [...withRequired(skills, [...known, ...all.keys()]).keys()].sort();
  apply(repo.root, after, repo.old, options.force, unknown);
  report(repo, after, all, unknown);
  nextSteps(repo, after);
  outro("Done");
}

async function remove(named: string[], options: Options): Promise<void> {
  const repo = targetRepo();
  if (!repo.names) stop(`this repo has no nstack skills to remove.${repo.wanted?.length ? ` To install the ones in ${CONFIG}, run \`nstack init\`.` : ""}`);
  const current = [...new Set([...repo.wanted ?? [], ...repo.names])].sort(); // a skill can be off the list but still here
  const skills = readSkills();
  // A skill that has since left nstack can still be removed.
  const here = current.map((name) => skills.find((skill) => skill.name === name) ?? { name, about: "Not in this version of nstack", requires: [] });
  const picked = await choose(named, options, { question: "Which skills do you want to remove?", items: here, close: (names) => withDependents(here, names) });
  const absent = picked.filter((name) => !current.includes(name));
  if (absent.length) stop(`this repo doesn't have ${absent.join(", ")}. It has: ${current.join(", ")}`);
  const gone = withDependents(here, picked);
  if (named.length && gone.size > picked.length && interactive() && !options.yes) {
    for (const [name, reason] of gone) if (reason) line(`${name} ${paint("dim", `(${reason})`)}`);
    if (!await confirm("These would be removed too. Go ahead?")) stop("cancelled.");
  }
  const { known, unknown } = split(repo, skills);
  const after = known.filter((name) => !gone.has(name));
  const kept = unknown.filter((name) => !gone.has(name));
  apply(repo.root, after, repo.old, options.force, kept);
  report(repo, after, gone, kept);
  if (after.length) nextSteps(repo, after);
  else {
    gap();
    line("Everything nstack added is gone.");
    if (fs.existsSync(path.join(repo.root, DOCS_INDEX))) line("Kept .agents/docs, because the docs belong to this repo.");
  }
  outro("Done");
}

/** Bring this repo's skills up to the version of nstack that is running. */
async function refresh(options: Options): Promise<void> {
  const repo = openRepo();
  if (!repo?.wanted || repo.root === fs.realpathSync(SOURCE)) return outro("Done");
  const skills = readSkills();
  const { known, unknown } = split(repo, skills);
  if (!repo.names && known.length) return outro(`The skills in ${CONFIG} aren't installed here yet. Run \`nstack init\`.`);
  const after = [...withRequired(skills, known).keys()].sort();
  const changes = outdated(repo, after, unknown);
  const name = paint("bold", path.basename(repo.root));
  if (!changes.length) {
    step(`The skills in ${name} are up to date`);
    return outro("Done");
  }
  step(`${name} is out of date:`);
  for (const change of changes) line(change);
  gap();
  if (!options.yes && !interactive()) return outro("Run `nstack update --yes` to refresh them.");
  if (!options.yes && !await confirm("Refresh them?")) return outro("Left them as they are.");
  apply(repo.root, after, repo.old, options.force, unknown);
  report(repo, after, new Map(), unknown);
  outro("Done. Restart your agent to load the change.");
}

/** nstack runs from a git clone, so an update is a pull. */
async function update(options: Options): Promise<void> {
  const run = promisify(execFile);
  const git = async (...args: string[]): Promise<string> => (await run("git", ["-C", SOURCE, ...args])).stdout.trim();
  const orStop = (reason: string) => (error: Error & { stderr?: string }): never => stop(`${reason}\n${(error.stderr ?? error.message).trim()}`);
  if (!fs.existsSync(path.join(SOURCE, ".git"))) stop(`${SOURCE} isn't a git clone, so it can't update itself.`);
  const upstream = await git("rev-parse", "--abbrev-ref", "@{upstream}").catch(orStop("the nstack repo's current branch doesn't follow a branch on GitHub."));
  await wait("Checking for updates", git("fetch", "--quiet")).catch(orStop("couldn't check for updates."));
  const [ahead, behind] = (await git("rev-list", "--left-right", "--count", "HEAD...@{upstream}")).split(/\s+/).map(Number) as [number, number];
  const commit = await git("rev-parse", "--short", "HEAD");
  if (!behind) {
    step(`nstack ${version} (${commit}) is up to date`);
    if (ahead) line(paint("dim", `It has ${plural(ahead, "commit")} that ${ahead === 1 ? "isn't" : "aren't"} on ${upstream} yet`));
    gap();
    return refresh(options);
  }
  if (ahead) stop(`${SOURCE} and ${upstream} both have new commits. Merge them yourself first.`);

  step(`nstack has ${plural(behind, "new commit")}`);
  const log = (await git("log", "--format=%h %s", "--max-count=10", "HEAD..@{upstream}")).split("\n");
  for (const entry of log) line(`${paint("yellow", entry.slice(0, entry.indexOf(" ")))}${entry.slice(entry.indexOf(" "))}`);
  if (behind > log.length) line(paint("dim", `and ${behind - log.length} more`));
  gap();
  if (!options.yes && !interactive()) return outro("Run `nstack update --yes` to install them.");
  if (!options.yes && !await confirm("Install them?")) return outro("Nothing was changed.");
  await git("merge", "--ff-only", "--quiet", "@{upstream}").catch(orStop("couldn't install the update."));
  step(`Updated nstack from ${commit} to ${await git("rev-parse", "--short", "HEAD")}`);
  gap();
  // This process still has the old code loaded, so the new version does the rest.
  const flags = [...(options.yes ? ["--yes"] : []), ...(options.force ? ["--force"] : [])];
  process.exitCode = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "refresh", ...flags], { stdio: "inherit" }).status ?? 1;
}

async function main(): Promise<void> {
  const { values, positionals: [command, ...named] } = parseArgs({ allowPositionals: true, options: {
    all: { type: "boolean" }, force: { type: "boolean" }, yes: { type: "boolean", short: "y" },
    version: { type: "boolean", short: "v" }, help: { type: "boolean", short: "h" },
  } });
  if (values.version) return console.log(version);
  if (values.help || !command) {
    banner();
    return console.log(HELP);
  }
  if (command === "refresh") return refresh(values); // the second half of `update`, not for typing
  const commands: Record<string, () => Promise<void>> = {
    init: () => init(named, values), add: () => add(named, values), remove: () => remove(named, values), update: () => update(values),
  };
  const start = Object.hasOwn(commands, command) ? commands[command]! : stop(`there is no command called ${command}. Use init, add, remove or update.`);
  if (command === "update" && (named.length || values.all)) stop("update doesn't take skill names; it refreshes every skill in the repo.");
  banner();
  intro(paint("bold", `nstack ${command}`));
  await start();
}

main().catch((error: NodeJS.ErrnoException) => {
  if (!(error instanceof Stop) && !error.code?.startsWith("ERR_PARSE_ARGS")) throw error;
  console.error(`${paint("red", "nstack:")} ${error.message}`);
  process.exitCode = 1;
});

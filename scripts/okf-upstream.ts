// Compare skills/okf with the official OKF repo, or copy its latest files here.
//   npm run okf:check     list what changed since our copy; exits 1 if anything did
//   npm run okf:update    copy the new files, for you to review with git diff
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

interface Pin {
  repo: string;
  commit: string;
  okf_version: string;
  /** Path in the official repo -> git hash of the version ours is based on. */
  files: Record<string, string>;
}

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../skills/okf");
const PIN = path.join(SKILL, "upstream.json");
const OFFICIAL = "skills/okf-generate/";

/** Where we keep an unchanged copy, or null for a file we only watch. */
function copyOf(name: string): string | null {
  if (name === "LICENSE.md") return path.join(SKILL, name);
  return /^skills\/okf-generate\/(references|scripts)\//.test(name) ? path.join(SKILL, name.slice(OFFICIAL.length)) : null;
}

async function get(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response;
}

const pin = JSON.parse(fs.readFileSync(PIN, "utf8")) as Pin;
const api = `https://api.github.com/repos/${pin.repo}`;
const { sha: commit } = await (await get(`${api}/commits/main`)).json() as { sha: string };
const { tree, truncated } = await (await get(`${api}/git/trees/${commit}?recursive=1`)).json() as
  { tree: { path: string; type: string; sha: string }[]; truncated: boolean };
if (truncated) throw new Error("GitHub returned an incomplete file list");
const latest = Object.fromEntries(tree
  .filter((file) => file.type === "blob" && (["SPEC.md", "LICENSE.md"].includes(file.path) || file.path.startsWith(OFFICIAL)))
  .map((file) => [file.path, file.sha]));
const changed = [...new Set([...Object.keys(pin.files), ...Object.keys(latest)])].sort().filter((name) => pin.files[name] !== latest[name]);

if (!changed.length) {
  console.log(`Up to date with OKF ${pin.okf_version}.`);
} else {
  console.log(`Changed in the official repo since ${pin.commit.slice(0, 7)}:`);
  for (const name of changed) console.log(`  ${name}${latest[name] ? "" : " (deleted)"}`);
  console.log(`https://github.com/${pin.repo}/compare/${pin.commit}...${commit}`);
  if (process.argv[2] !== "update") {
    console.log("Run `npm run okf:update` to copy the new files.");
    process.exitCode = 1;
  } else {
    // Download and check everything first, so a failure leaves our copy as it was.
    const files = new Map<string, Buffer>();
    for (const name of changed.filter((name) => latest[name])) {
      const content = Buffer.from(await (await get(`https://raw.githubusercontent.com/${pin.repo}/${commit}/${name}`)).arrayBuffer());
      const hash = createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
      if (hash !== latest[name]) throw new Error(`${name} doesn't match its git hash`);
      files.set(name, content);
    }
    const version = files.has("SPEC.md") ? /^\*\*Version (\S+)\*\*$/m.exec(files.get("SPEC.md")!.toString())?.[1] : pin.okf_version;
    if (!version) throw new Error("can't find the version in SPEC.md");
    for (const name of changed) {
      const copy = copyOf(name);
      const content = files.get(name);
      if (!copy) continue;
      if (content) {
        fs.mkdirSync(path.dirname(copy), { recursive: true });
        fs.writeFileSync(copy, content);
      } else {
        fs.rmSync(copy, { force: true });
      }
    }
    fs.writeFileSync(PIN, JSON.stringify({ ...pin, commit, okf_version: version, files: latest }, null, 2) + "\n");
    console.log("Copied. Now review `git diff`, then update skills/okf/SKILL.md by hand if SPEC.md or the official SKILL.md changed.");
    if (version !== pin.okf_version) console.log(`OKF went from ${pin.okf_version} to ${version}: \`npm test\` lists our files that still name the old version.`);
  }
}

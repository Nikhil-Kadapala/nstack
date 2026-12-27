"""Run: python3 -m unittest discover -s tests"""
import hashlib
import json
import os
import pty
import re
import select
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent


def files(root):
    return {str(p.relative_to(root)): os.readlink(p) if p.is_symlink() else p.read_bytes()
            for p in root.rglob("*") if ".git" not in p.relative_to(root).parts and (p.is_symlink() or p.is_file())}


class CliTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve() / "my project"
        self.root.mkdir()
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)

    def nstack(self, *arguments, cwd=None, ok=True, cli=REPO):
        done = subprocess.run(["node", str(cli / "bin/nstack.ts"), *arguments],
                              cwd=cwd or self.root, capture_output=True, text=True)
        self.assertEqual(done.returncode == 0, ok, done.stdout + done.stderr)
        self.assertNotIn("    at ", done.stderr)  # a stack trace
        self.assertNotIn("\x1b", done.stdout + done.stderr)  # colors are only for a terminal
        return done.stdout + done.stderr

    def init(self, *arguments, **options):
        if not [name for name in arguments if name != "--force"]:
            arguments += ("--all",)
        return self.nstack("init", *arguments, **options)

    def remove_all(self, *arguments, **options):
        return self.nstack("remove", "--all", *arguments, **options)

    def write(self, relative, text):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def test_installs_every_skill_from_a_subfolder(self):
        (self.root / "src").mkdir()
        self.init(cwd=self.root / "src")
        for skill in (REPO / "skills").glob("*/SKILL.md"):
            self.assertTrue((self.root / ".agents" / skill.relative_to(REPO)).is_file())
            for folder in (".claude/skills/nstack", ".codex"):
                self.assertTrue((self.root / folder / skill.relative_to(REPO)).is_file())
        manifest = json.loads((self.root / ".claude/skills/nstack/.claude-plugin/plugin.json").read_text())
        self.assertEqual(manifest["name"], "nstack")
        self.assertFalse((self.root / ".claude/settings.json").exists())  # the plugin has the hook
        self.assertTrue(os.access(self.root / ".agents/skills/context-save/scripts/context-store.sh", os.R_OK))

    def test_rerun_changes_nothing_and_remove_restores(self):
        self.write(".agents/skills/mine/SKILL.md", "mine")
        self.write(".codex/hooks.json", json.dumps(
            {"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "other"}]}]}}, indent=2) + "\n")
        before = files(self.root)
        self.init()
        installed = files(self.root)
        self.assertEqual(len(json.loads(installed[".codex/hooks.json"])["hooks"]["Stop"]), 2)
        self.init()
        self.assertEqual(files(self.root), installed)
        self.remove_all()
        self.assertEqual(files(self.root).keys() - before.keys(), {".agents/docs/index.md"})  # docs are the repo's
        self.assertFalse((self.root / ".claude").exists())

    def test_edits_and_existing_files_need_force(self):
        existing = self.write(".agents/skills/grilling/SKILL.md", "theirs")
        before = files(self.root)
        self.assertIn("grilling/SKILL.md", self.init(ok=False))
        self.assertEqual(files(self.root), before)
        self.init("--force")
        self.assertNotEqual(existing.read_text(), "theirs")
        existing.write_text("edited")
        self.init(ok=False)
        self.remove_all(ok=False)
        self.assertEqual(existing.read_text(), "edited")

    def test_refresh_drops_files_gone_from_the_source(self):
        self.init()
        record = self.root / ".agents/.nstack.json"
        gone = self.write(".agents/skills/gone/SKILL.md", "old")
        state = json.loads(record.read_text())
        state["files"][".agents/skills/gone/SKILL.md"] = hashlib.sha256(b"old").hexdigest()
        record.write_text(json.dumps(state))
        self.init()
        self.assertFalse(gone.parent.exists())

    def test_existing_skills_folder_and_settings_are_kept(self):
        self.write(".claude/skills/mine/SKILL.md", "mine")
        self.write(".claude/settings.json", json.dumps({"model": "x", "hooks": {"Stop": [
            {"matcher": "", "hooks": [{"type": "command", "command": "other"}]}]}}, indent=2) + "\n")
        before = files(self.root)
        self.init()
        self.init()
        self.assertTrue((self.root / ".claude/skills/nstack/skills/grilling/SKILL.md").is_file())
        settings = json.loads((self.root / ".claude/settings.json").read_text())
        self.assertEqual((settings["model"], len(settings["hooks"]["Stop"])), ("x", 1))
        self.remove_all()
        (self.root / ".agents/docs/index.md").unlink()
        self.assertEqual(files(self.root), before)

    def text(self, name):
        return (self.root / name).read_text()

    def test_instructions_in_a_new_repo(self):
        self.init("context-restore")
        self.assertIn("`context-save`", self.text("AGENTS.md"))
        self.assertNotIn("grilling", self.text("AGENTS.md"))
        self.assertNotIn(".agents/docs", self.text("AGENTS.md"))
        self.assertFalse((self.root / ".agents/docs").exists())
        self.assertIn("\n@AGENTS.md\n", self.text("CLAUDE.md"))
        self.init()
        for skill in (REPO / "skills").glob("*/SKILL.md"):
            self.assertIn(f"- `{skill.parent.name}`: ", self.text("AGENTS.md"))
        self.assertNotIn("{{", self.text("AGENTS.md") + self.text(".agents/docs/index.md"))
        self.assertIn(".agents/docs/index.md", self.text("AGENTS.md"))
        for name in ("AGENTS.md", "CLAUDE.md"):  # notes added later survive a refresh and a removal
            self.write(name, self.text(name) + "\nMy notes\n")
        before = files(self.root)
        self.init()
        self.assertEqual(files(self.root), before)
        self.remove_all()
        self.assertEqual((self.text("AGENTS.md").strip(), self.text("CLAUDE.md").strip()), ("My notes", "My notes"))

    def test_existing_instructions_are_kept(self):
        cases = {
            "both differ": ("Codex rules\n", "Claude rules", "`grilling`"),
            "imports": ("Rules\n", "@AGENTS.md\n", None),
            "only claude": (None, "Claude rules\n", "\n@AGENTS.md\n"),
            "only agents": ("Rules\n\n", None, "\n@AGENTS.md\n"),
        }
        for case, (agents, claude, expected) in cases.items():
            with self.subTest(case):
                for name, text in (("AGENTS.md", agents), ("CLAUDE.md", claude)):
                    (self.root / name).unlink(missing_ok=True)
                    if text:
                        self.write(name, text)
                self.init()
                once = files(self.root)
                self.init()
                self.assertEqual(files(self.root), once)
                self.assertTrue(self.text("AGENTS.md").startswith(agents or "<!-- nstack:start"))
                if expected:
                    self.assertTrue(self.text("CLAUDE.md").startswith(claude or "<!-- nstack:start"))
                    self.assertIn(expected, self.text("CLAUDE.md"))
                else:
                    self.assertEqual(self.text("CLAUDE.md"), claude)
                self.remove_all()
                for name, text in (("AGENTS.md", agents), ("CLAUDE.md", claude)):
                    path = self.root / name
                    self.assertEqual(path.read_text().rstrip() if path.exists() else None, text and text.rstrip())

    def test_linked_and_damaged_instructions(self):
        self.write("CLAUDE.md", "Rules\n")
        (self.root / "AGENTS.md").symlink_to("CLAUDE.md")
        self.init()
        self.assertTrue((self.root / "AGENTS.md").is_symlink())
        self.assertIn("`grilling`", self.text("CLAUDE.md"))
        self.assertNotIn("@AGENTS.md", self.text("CLAUDE.md"))
        self.write("CLAUDE.md", self.text("CLAUDE.md").replace("<!-- nstack:end -->", ""))
        before = files(self.root)
        self.assertIn("damaged", self.init(ok=False))
        self.assertEqual(files(self.root), before)
        (self.root / "AGENTS.md").unlink()
        (self.root / "AGENTS.md").symlink_to("../elsewhere.md")
        self.assertIn("symlink", self.init("--force", ok=False))

    def test_docs_are_never_replaced(self):
        self.init()
        for name in ("index.md", "architecture.md"):
            self.write(f".agents/docs/{name}", "mine")
        self.init("--force")
        self.init("grilling")
        self.assertIn("Kept .agents/docs", self.remove_all("--force"))
        self.assertEqual(self.text(".agents/docs/index.md") + self.text(".agents/docs/architecture.md"), "minemine")

    def test_refuses_without_changing_anything(self):
        def refuses(text, *arguments):
            before = files(self.root)
            self.assertIn(text, self.init(*arguments, ok=False))
            self.assertEqual(files(self.root), before)

        self.write(".codex/hooks.json", "not json")
        refuses("hooks.json")
        (self.root / ".codex/hooks.json").unlink()
        (self.root / ".claude").mkdir()
        (self.root / ".claude/skills").symlink_to("../elsewhere")
        refuses(".claude/skills", "--force")
        (self.root / ".claude/skills").unlink()
        self.write(".agents/skills/mine/SKILL.md", "mine")
        (self.root / ".claude/skills").symlink_to("../.agents/skills")
        refuses("--force")
        (self.root / ".claude/skills").unlink()
        self.write(".agents/.claude-plugin/plugin.json", "their plugin")
        refuses(".claude-plugin/plugin.json")
        self.assertIn("no nstack skills to remove", self.remove_all(ok=False))
        self.assertIn("nstack init", self.nstack("add", "okf", ok=False))
        self.assertIn("no command called", self.nstack("instal", ok=False))
        self.assertIn("not both", self.init("okf", "--all", ok=False))
        self.init(cwd=REPO, ok=False)
        self.init(cwd=self.root.parent, ok=False)

    def test_hook_commands(self):
        self.init()
        script = self.root / ".agents/hooks/context_usage_hook.py"
        for agent, name in (("claude", ".agents/hooks/hooks.json"), ("codex", ".codex/hooks.json")):
            command = json.loads((self.root / name).read_text())["hooks"]["Stop"][0]["hooks"][0]["command"]

            def run():
                done = subprocess.run(["sh", "-c", command], cwd=self.root, capture_output=True, text=True, input="{}",
                                      env={**os.environ, "CLAUDE_PLUGIN_ROOT": str(self.root / ".claude/skills/nstack"), "CONTEXT_SAVE_DEBUG": "1"})
                self.assertEqual((done.returncode, done.stdout), (0, ""))
                return done.stderr
            self.assertIn("ignoring event", run())
            script.rename(script.with_suffix(".off"))
            self.assertEqual(run(), "")  # a missing script must not block the agent
            script.with_suffix(".off").rename(script)

    def downgrade(self):
        """Turn an install into what the version before the rename made."""
        record = json.loads(self.text(".agents/.nstack.json"))
        (self.root / ".agents/.nstack.json").unlink()
        (self.root / ".claude/skills/nstack").unlink()
        (self.root / ".claude/skills").rmdir()
        (self.root / ".claude/skills").symlink_to("../.agents/skills")
        record["links"] = {f".{agent}/skills": "../.agents/skills" for agent in ("claude", "codex")}
        for agent in ("claude", "codex"):
            self.write(f".{agent}-plugin/plugin.json", "old")
            record["files"][f".{agent}-plugin/plugin.json"] = hashlib.sha256(b"old").hexdigest()
        self.write(".agents/.init-skills.json", json.dumps(record))
        self.write(".claude/settings.json", json.dumps({"model": "x", "hooks": {"Stop": [
            {"hooks": [{"type": "command", "command": "python3 .agents/hooks/context_usage_hook.py claude"}]}]}}))

    def test_replaces_installs_from_before_the_renames(self):
        self.write(".claude/settings.json", json.dumps({"model": "x"}, indent=2) + "\n")
        before = files(self.root)
        self.init()
        new = files(self.root)
        (self.root / ".agents/.nstack.json").rename(self.root / ".agents/.nstack-init.json")
        self.init()
        self.assertEqual(files(self.root), new)
        self.downgrade()
        self.init()
        self.assertEqual(files(self.root), new)
        self.downgrade()
        self.remove_all()
        self.assertEqual({k: v for k, v in files(self.root).items() if not k.startswith(".agents/docs/")}, before)

    def test_force_replaces_a_skills_link(self):
        self.write(".agents/skills/mine/SKILL.md", "mine")
        (self.root / ".claude").mkdir()
        (self.root / ".claude/skills").symlink_to("../.agents/skills")
        self.init("--force")
        self.assertEqual(os.readlink(self.root / ".claude/skills/nstack"), "../../.agents")
        self.assertEqual(self.text(".claude/skills/nstack/skills/mine/SKILL.md"), "mine")
        self.assertFalse((self.root / ".agents/skills/nstack").exists())

    def skills(self):
        return sorted(p.name for p in (self.root / ".agents/skills").iterdir())

    def test_chosen_skills_bring_what_they_need(self):
        self.assertIn("grilling (needed by grill-with-docs)", self.init("grill-with-docs"))
        self.assertEqual(self.skills(), ["agent-docs", "domain-modeling", "grill-with-docs", "grilling"])
        self.assertFalse((self.root / ".codex/hooks.json").exists())  # no context-save, no hook
        self.assertFalse((self.root / ".agents/hooks").exists())
        self.init("context-restore")
        self.assertEqual(self.skills(), ["context-restore", "context-save"])
        self.assertTrue((self.root / ".codex/hooks.json").exists())
        self.init("grilling")
        self.assertEqual(self.skills(), ["grilling"])
        self.assertFalse((self.root / ".codex/hooks.json").exists())
        self.assertIn("no skill called nope", self.init("nope", ok=False))
        self.assertEqual(self.skills(), ["grilling"])

    def test_add_and_remove(self):
        self.init("okf")
        self.assertIn("+ agent-docs (needed by domain-modeling)", self.nstack("add", "domain-modeling"))
        self.assertEqual(self.skills(), ["agent-docs", "domain-modeling", "okf"])
        self.assertIn("already has", self.nstack("add", "okf"))
        self.assertIn("no skill called nope", self.nstack("add", "nope", ok=False))
        self.assertIn("doesn't have grilling", self.nstack("remove", "grilling", ok=False))
        self.assertIn("- domain-modeling (needs agent-docs)", self.nstack("remove", "agent-docs"))
        self.assertEqual(self.skills(), ["okf"])
        self.assertNotIn("agent-docs", self.text("AGENTS.md"))
        self.nstack("add", "--all")
        self.assertIn("already has every skill", self.nstack("add"))
        self.write(".agents/skills/okf/SKILL.md", "edited")
        self.assertIn("okf/SKILL.md", self.nstack("remove", "okf", ok=False))
        self.assertIn("okf/SKILL.md", self.nstack("remove", "grilling", ok=False))
        self.assertIn("grilling", self.skills())

    def config(self):
        return json.loads(self.text("nstack.json"))

    def test_config_remembers_the_skills(self):
        self.assertIn("Commit nstack.json", self.nstack("init", "--yes"))
        defaults = ["context-restore", "context-save", "plan-eng-review"]
        self.assertEqual(self.config(), {"skills": defaults})
        self.assertNotIn("Commit nstack.json", self.nstack("add", "domain-modeling"))
        self.nstack("remove", "plan-eng-review")
        chosen = ["agent-docs", "context-restore", "context-save", "domain-modeling"]
        self.assertEqual(self.config()["skills"], chosen)

        # Another copy of the repo that has the config but none of the installed files.
        agents = self.text("AGENTS.md")
        copy = self.root.parent / "copy"
        subprocess.run(["git", "init", "-q", str(copy)], check=True)
        for name in ("nstack.json", "AGENTS.md", "CLAUDE.md"):
            shutil.copy(self.root / name, copy / name)
        self.assertIn("--yes", self.nstack("init", cwd=copy, ok=False))
        self.assertIn("nstack init", self.nstack("add", "okf", cwd=copy, ok=False))
        self.assertIn("nstack init", self.nstack("remove", "agent-docs", cwd=copy, ok=False))
        self.nstack("init", "--yes", cwd=copy)
        self.assertEqual({k: v for k, v in files(copy).items() if "docs/index" not in k},
                         {k: v for k, v in files(self.root).items() if "docs/index" not in k})
        self.assertEqual((copy / "AGENTS.md").read_text(), agents)

    def test_config_from_someone_else(self):
        """The config wins over what is installed, and nothing in it is lost."""
        self.init("okf", "grilling")
        config = json.dumps({"skills": ["okf", "codebase-design", "from-the-future"], "other": 1})
        self.write("nstack.json", config)
        self.nstack("refresh", "--yes")
        self.assertEqual(self.skills(), ["codebase-design", "okf"])
        self.assertEqual(self.text("nstack.json"), config)  # already right, so not rewritten
        self.assertIn("doesn't have: from-the-future", self.nstack("add", "grilling"))
        self.assertEqual(self.config(), {"other": 1, "skills": ["codebase-design", "from-the-future", "grilling", "okf"]})
        self.assertNotIn("doesn't have", self.nstack("remove", "from-the-future"))
        self.remove_all()
        self.assertEqual(self.config(), {"other": 1})

        for bad in ("{", "[]", "null", '{"skills": "okf"}', '{"skills": [1]}'):
            self.write("nstack.json", bad)
            before = files(self.root)
            self.assertIn("nstack.json", self.init(ok=False))
            self.assertEqual(files(self.root), before)
        (self.root / "nstack.json").unlink()
        outside = self.write("../outside.json", '{"skills": ["okf"]}')
        (self.root / "nstack.json").symlink_to(outside)
        self.init(ok=False)
        self.assertEqual(outside.read_text(), '{"skills": ["okf"]}')

    def test_config_that_leaves_nothing_to_install(self):
        """An empty list is a choice too, and so is one with only skills we don't have."""
        for names in ([], ["from-the-future"]):
            with self.subTest(names=names):
                config = json.dumps({"skills": names})
                self.write("nstack.json", config)
                before = files(self.root)
                self.assertEqual("from-the-future" in self.nstack("init", "--yes"), bool(names))
                self.assertEqual(files(self.root), before)

                self.init("okf")
                self.write("nstack.json", config)
                self.assertIn("okf", self.nstack("refresh"))
                self.assertIn("okf", self.skills())
                self.assertIn("- okf", self.nstack("refresh", "--yes"))
                self.assertEqual(files(self.root), before)
                done = self.nstack("refresh")
                self.assertIn("up to date", done)
                self.assertNotIn("nstack init", done)

                # Still installed, but no longer listed: "remove" can take it out by name.
                self.init("okf")
                self.write("nstack.json", config)
                self.nstack("remove", "okf")
                self.assertEqual(files(self.root), before)
        (self.root / "nstack.json").unlink()

    def test_install_from_before_the_config_gets_one(self):
        self.init("okf")
        (self.root / "nstack.json").unlink()
        self.assertIn("nstack.json", self.nstack("refresh"))
        self.assertFalse((self.root / "nstack.json").exists())
        self.nstack("refresh", "--yes")
        self.assertEqual(self.config(), {"skills": ["okf"]})
        self.assertIn("up to date", self.nstack("refresh"))

    def test_update(self):
        cli, remote, other = (self.root.parent / name for name in ("cli", "remote.git", "other"))

        def git(folder, *arguments):
            subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@t", *arguments], check=True, capture_output=True)
        shutil.copytree(REPO, cli, ignore=shutil.ignore_patterns(".git", ".context", "node_modules", "tests"))
        git(cli, "init", "-q", "-b", "main")
        git(cli, "add", ".")
        git(cli, "commit", "-qm", "first")
        self.assertIn("doesn't follow a branch", self.nstack("update", cli=cli, ok=False))
        subprocess.run(["git", "clone", "-q", "--bare", str(cli), str(remote)], check=True)
        git(cli, "remote", "add", "origin", str(remote))
        git(cli, "fetch", "-q")
        git(cli, "branch", "-q", "-u", "origin/main")
        self.nstack("init", "okf", "grilling", cli=cli)
        done = self.nstack("update", cli=cli)
        self.assertIn(") is up to date", done)
        self.assertIn("are up to date", done)

        # A new version changes one skill, drops another, and changes the CLI itself.
        subprocess.run(["git", "clone", "-q", str(remote), str(other)], check=True)
        with (other / "skills/okf/SKILL.md").open("a") as file:
            file.write("New advice\n")
        shutil.rmtree(other / "skills/grilling")
        script = other / "bin/nstack.ts"
        script.write_text(script.read_text().replace("is out of date", "NEW CODE is out of date"))
        git(other, "commit", "-qam", "feat: better okf")
        git(other, "push", "-q")
        before = files(self.root)
        done = self.nstack("update", cli=cli)
        self.assertIn("feat: better okf", done)
        self.assertIn("--yes", done)
        self.assertEqual(files(self.root), before)
        self.assertNotIn("New advice", (cli / "skills/okf/SKILL.md").read_text())
        done = self.nstack("update", "--yes", cli=cli)
        self.assertIn("NEW CODE", done)
        self.assertIn("- grilling", done)
        self.assertIn("New advice", self.text(".agents/skills/okf/SKILL.md"))
        self.assertEqual(self.skills(), ["okf"])
        self.assertEqual(self.config(), {"skills": ["okf"]})

        # Local work in the clone is never overwritten.
        with (other / "skills/okf/SKILL.md").open("a") as file:
            file.write("More\n")
        git(other, "commit", "-qam", "more")
        git(other, "push", "-q")
        with (cli / "skills/okf/SKILL.md").open("a") as file:
            file.write("Mine\n")
        self.assertIn("couldn't install", self.nstack("update", "--yes", cli=cli, ok=False))
        self.assertIn("Mine", (cli / "skills/okf/SKILL.md").read_text())
        git(cli, "commit", "-qam", "mine")
        self.assertIn("both have new commits", self.nstack("update", "--yes", cli=cli, ok=False))
        # It also works outside a git repo, where there are no skills to refresh.
        git(cli, "reset", "-q", "--hard", "HEAD~1")
        self.assertIn("Updated nstack", self.nstack("update", "--yes", cli=cli, cwd=self.root.parent))

    def test_skills_that_are_called_exist_and_are_required(self):
        for file in (REPO / "skills").glob("*/SKILL.md"):
            _, header, body = file.read_text().split("---", 2)
            required = set(re.findall(r"^  requires: (.*)", header, re.M)[0].split()) if "  requires:" in header else set()
            called = {name for line in body.splitlines() if "Skill tool" in line for name in re.findall(r'"([a-z]+(?:-[a-z]+)*)"', line)}
            self.assertLessEqual(called, required, file)
            for name in required:
                self.assertTrue((REPO / "skills" / name / "SKILL.md").is_file(), name)

    def choose(self, *keys, command="init"):
        """Run the checklist in a real terminal, pressing each key after the screen settles."""
        master, slave = pty.openpty()
        process = subprocess.Popen(["node", str(REPO / "bin/nstack.ts"), command], cwd=self.root,
                                   stdin=slave, stdout=slave, stderr=slave, close_fds=True)
        output = b""

        def settle(until=None):
            nonlocal output
            deadline = time.time() + 10
            while time.time() < deadline:
                ready = select.select([master], [], [], 0.15)[0]
                if ready:
                    try:
                        chunk = os.read(master, 65536)
                    except OSError:
                        return
                    if not chunk:
                        return
                    output += chunk
                elif until is None or until in output:
                    return
        settle(b"selected")
        for key in keys:
            os.write(master, key.encode())
            settle()
        code = process.wait(10)
        settle()
        os.close(slave)  # closing it earlier can drop the last output
        os.close(master)
        return code, output.decode()

    def test_checklist(self):
        names = sorted(p.parent.name for p in (REPO / "skills").glob("*/SKILL.md"))
        down = "\x1b[B"
        self.assertEqual(self.choose("\r")[0], 0)
        self.assertEqual(self.skills(), ["context-restore", "context-save", "plan-eng-review"])  # ticked at first
        self.remove_all()
        code, screen = self.choose("a", "a", "\r", *[down] * names.index("grill-with-docs"), " ", "\r")
        self.assertEqual(code, 0, screen)
        self.assertIn("Select at least one", screen)
        self.assertIn("needed by grill-with-docs", screen)
        self.assertEqual(self.skills(), ["agent-docs", "domain-modeling", "grill-with-docs", "grilling"])
        before = files(self.root)
        for cancel in ("\x1b", "\x03"):
            code, screen = self.choose("a", cancel)
            self.assertEqual((code, files(self.root)), (1, before))
            self.assertTrue(screen.rstrip().endswith("Nothing was changed."))
            self.assertIn("\x1b[?25h", screen)  # the cursor comes back
        self.assertEqual(self.choose("\r")[0], 0)  # starts from what is installed
        self.assertEqual(files(self.root), before)
        self.assertEqual(self.choose("a", "\r")[0], 0)
        self.assertEqual(self.skills(), names)

        # "remove" lists what is here, "add" lists the rest.
        code, screen = self.choose(*[down] * names.index("grilling"), " ", "\r", command="remove")
        self.assertEqual(code, 0, screen)
        self.assertIn("needs grilling", screen)
        self.assertEqual(self.skills(), [n for n in names if n not in ("grill-with-docs", "grilling", "improve-codebase-architecture")])
        code, screen = self.choose(down, " ", "\r", command="add")
        self.assertEqual(code, 0, screen)
        self.assertIn("0 of 3 selected", screen)
        self.assertNotIn("okf  ", screen.split("now has")[0])
        self.assertIn("grilling", self.skills())
        code, screen = self.choose("a", "\r", command="remove")
        self.assertEqual((code, (self.root / "AGENTS.md").exists(), (self.root / ".claude").exists()), (0, False, False), screen)

    def test_manifests_agree(self):
        portable = json.loads((REPO / "plugin.json").read_text())
        portable.pop("$schema")
        self.assertEqual(portable, json.loads((REPO / ".claude-plugin/plugin.json").read_text()))


if __name__ == "__main__":
    unittest.main()

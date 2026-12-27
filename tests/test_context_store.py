"""Run: python3 -m unittest discover -s tests"""
import os
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

STORE = Path(__file__).resolve().parent.parent / "skills/context-save/scripts/context-store.sh"
COLUMNS = ("number", "date", "title", "branch", "status", "path", "task")


def draft(title, status="in-progress", **fields):
    header = "".join(f"{key}: {value}\n" for key, value in {"status": status, **fields}.items())
    return f"---\n{header}files_modified: []\n---\n\n## Working on: {title}\n\n### Summary\n\n$HOME `x` 'y'\n"


class ContextStoreTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.home = self.root / "home"
        self.home.mkdir()
        self.env = {"HOME": str(self.home), "PATH": os.environ["PATH"], "GIT_CONFIG_NOSYSTEM": "1"}
        self.contexts = self.home / ".nstack/contexts"
        self.repo = self.root / "my repo"
        self.git(self.root, "init", "-q", "-b", "main", str(self.repo))
        self.git(self.repo, "commit", "-q", "--allow-empty", "-m", "first")
        self.remote("https://github.com/Owner/Repo.git")

    def git(self, folder, *arguments):
        subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@t", *arguments],
                       check=True, capture_output=True, env=self.env)

    def remote(self, url):
        subprocess.run(["git", "-C", str(self.repo), "remote", "remove", "origin"], capture_output=True, env=self.env)
        if url:
            self.git(self.repo, "remote", "add", "origin", url)

    def worktree(self, name, *arguments):
        self.git(self.repo, "worktree", "add", "-q", str(self.root / name), *arguments)
        return self.root / name

    def run_store(self, folder, *arguments, text="", code=0):
        done = subprocess.run(["bash", str(STORE), *arguments], cwd=folder, input=text, capture_output=True, text=True, env=self.env)
        self.assertEqual(done.returncode, code, done.stdout + done.stderr)
        return done.stdout

    def save(self, folder, text):
        return dict(line.split("=", 1) for line in self.run_store(folder, "save", text=text).splitlines())

    def rows(self, folder, *arguments):
        out = self.run_store(folder, "list", *arguments)
        return [] if out == "NO_CHECKPOINTS\n" else [dict(zip(COLUMNS, line.split("\t"), strict=True)) for line in out.splitlines()]

    def titles(self, folder, *arguments):
        return [row["title"] for row in self.rows(folder, *arguments)]

    def block_home(self):
        # A file in the way fails for every user, including root, which ignores permissions.
        (self.home / ".nstack").write_text("")

    def test_save_survives_worktree_removal(self):
        tree = self.worktree("a", "-b", "feat/auth")
        saved = self.save(tree, draft("Auth refactor"))
        path = Path(saved["FILE"])
        self.assertEqual((saved["STORE"], saved["BRANCH"]), ("home", "feat/auth"))
        self.assertEqual(path.parent, self.contexts / "owner/repo/feat-auth")
        self.assertEqual((path.stat().st_mode & 0o777, self.contexts.stat().st_mode & 0o777), (0o600, 0o700))
        self.assertFalse((tree / ".context").exists())
        self.git(self.repo, "worktree", "remove", str(tree))

        fresh = self.worktree("b", "-b", "other")
        self.assertEqual(self.rows(fresh, "--open"), [])
        row, = self.rows(fresh, "--open", "--all")
        self.assertEqual((row["title"], row["branch"], row["path"], row["task"]),
                         ("auth-refactor", "feat/auth", str(path), saved["TASK"]))

    def test_script_owns_its_fields_and_keeps_the_rest(self):
        saved = self.save(self.repo, draft("Fix it", schema=9, branch="wrong", timestamp="wrong", worktree="wrong"))
        text = Path(saved["FILE"]).read_text()
        header, body = text.split("---\n", 2)[1:]
        self.assertRegex(header, rf"^schema: 2\ntask: {saved['TASK']}\nbranch: main\ntimestamp: 20\S+\nstatus: in-progress\nfiles_modified: \[\]\n$")
        self.assertEqual(body, draft("Fix it").split("---\n", 2)[2])

    def test_text_without_a_header_is_still_saved(self):
        saved = self.save(self.repo, "just notes\n")
        self.assertRegex(Path(saved["FILE"]).read_text(), r"^---\n(\w+: .*\n)+status: in-progress\n---\n\njust notes\n$")
        self.assertEqual(self.titles(self.repo, "--open"), ["untitled"])
        self.run_store(self.repo, "save", text=" \n", code=2)

    def test_finishing_a_task_on_another_branch_closes_it(self):
        one, two = self.worktree("a", "-b", "a"), self.worktree("b", "-b", "b")
        saved = self.save(one, draft("Auth"))
        other = self.save(one, draft("Auth"))
        self.assertNotEqual(saved["TASK"], other["TASK"])
        self.rename(saved, "20200101-000000-auth.md")
        self.save(two, draft("Auth", "completed", task=saved["TASK"]))
        for folder in (one, two):
            self.assertEqual([row["task"] for row in self.rows(folder, "--open", "--all")], [other["TASK"]])
        self.assertEqual([row["task"] for row in self.rows(one, "--open")], [other["TASK"]])

    def rename(self, saved, name):
        Path(saved["FILE"]).rename(Path(saved["FILE"]).with_name(name))

    def old_save(self, folder, name, branch, task="auth"):
        path = folder / ".context/checkpoints" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(draft("Auth", schema=1, task=task, branch=branch))
        return path

    def test_old_saves_are_listed_copied_once_and_can_be_finished(self):
        tree = self.worktree("a", "-b", "feat/a")
        old = self.old_save(tree, "20250101-000000-auth.md", "feat/a")
        self.old_save(self.repo, "20250101-000000-auth.md", "main")
        self.assertEqual({row["task"] for row in self.rows(self.repo, "--open", "--all")}, {"feat/a:auth", "main:auth"})
        self.assertEqual(self.save(self.repo, draft("New"))["COPIED"], "2")
        self.assertNotIn("COPIED", self.save(self.repo, draft("Newer")))
        self.assertEqual((self.contexts / "owner/repo/feat-a" / old.name).read_text(), old.read_text())
        self.assertTrue(old.exists())
        self.assertEqual(len(self.rows(self.repo, "--all")), 4)
        self.save(self.repo, draft("Auth", "completed", task="feat/a:auth"))
        self.assertNotIn("feat/a:auth", {row["task"] for row in self.rows(tree, "--open", "--all")})

    def test_the_home_copy_is_listed_and_outlives_the_original(self):
        # Named to sort after the home folder, as ~/gitrepos does.
        tree, other = self.worktree("z", "--detach"), self.worktree("y", "--detach")
        old = self.old_save(tree, "20250101-000000-auth.md", "none")
        self.assertEqual(self.rows(tree)[0]["path"], str(old))
        self.save(self.repo, draft("New"))
        copy = str(self.contexts / "owner/repo/detached-z" / old.name)
        self.assertEqual([row["path"] for row in self.rows(tree, "--open")], [copy])
        old.unlink()
        self.assertEqual([row["path"] for row in self.rows(tree, "--open")], [copy])
        self.assertEqual(self.rows(other), [])

    def test_falls_back_to_the_worktree_then_copies_home(self):
        self.block_home()
        tree = self.worktree("a", "-b", "a")
        saved = self.save(tree, draft("Blocked"))
        self.assertEqual((saved["STORE"], Path(saved["FILE"]).parent), ("worktree", tree / ".context/checkpoints"))
        self.assertIn("lost if the worktree is removed", saved["WARNING"])
        self.assertEqual(self.titles(tree, "--open"), ["blocked"])
        (self.home / ".nstack").unlink()
        self.assertEqual(self.save(self.repo, draft("Later"))["COPIED"], "1")
        self.git(self.repo, "worktree", "remove", "--force", str(tree))
        self.assertEqual(sorted(self.titles(self.repo, "--open", "--all")), ["blocked", "later"])

    def test_fails_loudly_when_nothing_is_writable(self):
        self.block_home()
        (self.repo / ".context").write_text("")
        self.run_store(self.repo, "save", text=draft("Lost"), code=1)

    def test_detached_worktrees_stay_apart(self):
        one, two = self.worktree("one", "--detach"), self.worktree("two", "--detach")
        self.save(one, draft("First"))
        self.save(two, draft("Second"))
        self.assertEqual((self.titles(one), self.titles(two)), (["first"], ["second"]))
        self.assertEqual(len(self.rows(one, "--all")), 2)

    def test_repo_folder_comes_from_the_remote(self):
        for url, folder in {
            "git@github.com:Owner/Repo.git": "owner/repo",
            "https://user:s3cret@github.com/Owner/Repo/": "owner/repo",
            "ssh://git@host.example:2222/Owner/Repo.git": "owner/repo",
            "https://gitlab.com/group/sub/proj.git": "group/sub/proj",
            "https://example.com/../../../etc/x": "etc/x",
        }.items():
            with self.subTest(url):
                self.remote(url)
                self.assertEqual(Path(self.save(self.repo, draft("x"))["FILE"]).parent, self.contexts / folder / "main")

    def test_no_remote_then_one(self):
        self.remote(None)
        tree = self.worktree("a", "-b", "a")
        first, second = (Path(self.save(folder, draft("x"))["FILE"]).parent.parent for folder in (self.repo, tree))
        self.assertEqual(first, second)
        self.assertRegex(first.name, r"^my-repo-\d+$")
        self.remote("git@github.com:o/r.git")
        self.assertEqual(self.titles(self.repo), ["x"])

    def test_outside_git(self):
        folder = self.root / "plain"
        folder.mkdir()
        self.assertEqual(self.save(folder, draft("Notes"))["STORE"], "home")
        self.assertEqual(self.titles(folder, "--open"), ["notes"])

    def test_parallel_saves_never_share_a_file(self):
        with ThreadPoolExecutor(8) as pool:
            saved = list(pool.map(lambda n: self.save(self.repo, draft("Same", note=n)), range(16)))
        self.assertEqual(len({one["FILE"] for one in saved}), 16)
        self.assertEqual(len({Path(one["FILE"]).read_text() for one in saved}), 16)


if __name__ == "__main__":
    unittest.main()

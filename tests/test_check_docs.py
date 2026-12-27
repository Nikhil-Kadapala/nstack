"""Run: python3 -m unittest discover -s tests"""
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRIPT = REPO / "skills/agent-docs/scripts/check-docs.py"
HEADER = "---\ntype: ADR\ntitle: T\ndescription: D\n{}---\n\n# T\n"


class CheckDocsTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)

    def write(self, name, text):
        path = self.root / ".agents/docs" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def index(self, *links):
        self.write("index.md", '---\nokf_version: "0.3"\n---\n\n' + "".join(f"* [T]({link}) - D\n" for link in links))

    def check(self):
        done = subprocess.run([sys.executable, str(SCRIPT)], cwd=self.root, capture_output=True, text=True)
        self.assertEqual(done.stderr, "")
        self.assertEqual(done.returncode == 0, done.stdout == "OK\n")
        return done.stdout.splitlines()

    def test_good_docs(self):
        (self.root / "README.md").write_text("hi")
        self.index("adr/0001-a.md", "/adr/0002-b.md", "../../README.md", "https://example.com/x")
        self.write("adr/0001-a.md", HEADER.format("status: deprecated\nsuperseded_by: 0002-b.md\n"))
        self.write("adr/0002-b.md", HEADER.format("") + "[old](0001-a.md#t) `[no](x.md)`\n\n```md\n[no](y.md)\n```\n")
        self.assertEqual(self.check(), ["OK"])

    def test_problems(self):
        self.assertEqual(self.check(), ["index.md: missing"])
        self.index("gone.md", "a.md", "b.md")
        self.write("a.md", "no header")
        self.write("b.md", HEADER.format("status: old\nsuperseded_by: z.md\n").replace("title: T", "title: T: more"))
        self.write("c.md", HEADER.format(""))
        self.assertEqual(self.check(), [
            "a.md: no type in the header", "a.md: no title in the header", "a.md: no description in the header",
            "b.md: quote the value of title", "b.md: unknown status old",
            "b.md: has superseded_by, but its status isn't deprecated", "b.md: superseded_by points to a missing file, z.md",
            "index.md: broken link, gone.md", "c.md: not listed in index.md"])

    def test_starter_index_and_examples_pass(self):
        self.write("index.md", (REPO / "templates/docs-index.md").read_text().replace("{{title}}", '"x: y"'))
        self.assertEqual(self.check(), ["OK"])
        example = re.search(r"## index\.md\n\n```md\n(.*?)```", (SCRIPT.parent.parent / "FORMAT.md").read_text(), re.S)[1]
        self.write("index.md", example)
        for name in re.findall(r"\]\((.*?)\)", example):
            self.write(name, HEADER.format(""))
        self.assertEqual(self.check(), ["OK"])


if __name__ == "__main__":
    unittest.main()

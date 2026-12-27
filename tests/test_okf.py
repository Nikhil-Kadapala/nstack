"""Run: python3 -m unittest discover -s tests"""
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OKF = REPO / "skills/okf"
PIN = json.loads((OKF / "upstream.json").read_text())


class OkfTest(unittest.TestCase):
    def test_official_files_are_unchanged(self):
        ours = {p.relative_to(OKF).as_posix() for folder in ("references", "scripts") for p in (OKF / folder).glob("*.*")} | {"LICENSE.md"}
        official = {name.removeprefix("skills/okf-generate/"): sha for name, sha in PIN["files"].items()
                    if name not in ("SPEC.md", "skills/okf-generate/SKILL.md")}
        self.assertEqual(ours, set(official))
        for name, sha in official.items():
            content = (OKF / name).read_bytes()
            self.assertEqual(hashlib.sha1(b"blob %d\0" % len(content) + content).hexdigest(), sha, name)

    def test_every_file_names_the_same_version(self):
        for name in ("skills/okf/SKILL.md", "skills/agent-docs/FORMAT.md", "templates/docs-index.md"):
            found = set(re.findall(r'(?:OKF\)?|okf_version:|to) "?(\d+\.\d+)', (REPO / name).read_text()))
            self.assertEqual(found, {PIN["okf_version"]}, name)

    @unittest.skipUnless(importlib.util.find_spec("yaml"), "needs PyYAML")
    def test_agent_docs_are_valid_okf(self):
        text = (REPO / "skills/agent-docs/FORMAT.md").read_text()
        index = re.search(r"## index\.md\n\n```md\n(.*?)```", text, re.S)[1]
        header = re.search(r"## Header\n.*?```yaml\n(.*?)```", text, re.S)[1]
        with tempfile.TemporaryDirectory() as folder:
            bundle = Path(folder) / "docs"
            for name in re.findall(r"\]\((?!\.\.)(.*?)\)", index):
                (bundle / name).parent.mkdir(parents=True, exist_ok=True)
                (bundle / name).write_text(header)
            old = bundle / "adr/0001-event-sourced-orders.md"
            old.write_text(header.replace("type: Architecture", "type: ADR\nstatus: deprecated\nsuperseded_by: 0002-postgres-write-model.md"))
            for root in (index, (REPO / "templates/docs-index.md").read_text().replace("{{title}}", '"x"')):
                (bundle / "index.md").write_text(root)
                done = subprocess.run([sys.executable, "-B", str(OKF / "scripts/validate.py"), str(bundle), "--json"], capture_output=True, text=True)
                found = json.loads(done.stdout)
                self.assertEqual([f for f in found["findings"] if "../../docs/api.md" not in f["message"]], [])
                self.assertEqual((found["files_checked"], found["errors"]), (5, 0))


if __name__ == "__main__":
    unittest.main()

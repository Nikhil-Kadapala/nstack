"""Run: python3 -m unittest discover -s tests"""
import subprocess
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent


class RepoTest(unittest.TestCase):
    def test_no_saved_work_is_committed(self):
        done = subprocess.run(["git", "ls-files", "--", ".context"], cwd=REPO, capture_output=True, text=True, check=True)
        self.assertEqual(done.stdout, "", "This repo is public. Unstage saved work with: git rm -r --cached .context")

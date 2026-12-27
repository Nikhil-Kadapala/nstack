"""Run: python3 -m unittest discover -s tests"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HOOK = Path(__file__).resolve().parent.parent / "hooks/context_usage_hook.py"


def claude(tokens, **extra):
    return {"type": "assistant", "message": {"model": "m", "usage": {
        "input_tokens": 1, "cache_read_input_tokens": tokens - 1}}, **extra}


def codex(tokens, window=475_000):
    return {"type": "event_msg", "payload": {"type": "token_count", "info": {
        "last_token_usage": {"total_tokens": tokens}, "model_context_window": window}}}


class HookTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.project = self.root / "project"
        self.project.mkdir()
        self.env = {"HOME": str(self.root), "PATH": os.environ["PATH"]}

    def run_hook(self, tool, records, event="Stop", env=None, raw=None, **fields):
        transcript = self.root / "transcript.jsonl"
        if tool == "codex":
            records = [{"type": "session_meta", "payload": {"source": "cli"}}, *records]
        transcript.write_text("".join(json.dumps(r) + "\n" for r in records) + (raw or ""))
        return self.invoke(tool, {"session_id": "s", "transcript_path": str(transcript),
                                  "cwd": str(self.project), "hook_event_name": event, **fields}, env)

    def invoke(self, tool, payload, env=None):
        done = subprocess.run([sys.executable, str(HOOK), tool],
                              input=payload if isinstance(payload, str) else json.dumps(payload),
                              capture_output=True, text=True, env={**self.env, **(env or {})})
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        return json.loads(done.stdout) if done.stdout else None

    def test_claude_prompts_once_per_level(self):
        fired = [bool(self.run_hook("claude", [claude(t)]))
                 for t in (139_000, 141_000, 150_000, 189_000, 191_000, 189_500, 192_000, 300_000)]
        self.assertEqual(fired, [False, True, False, False, True, False, False, True])

    def test_rearms_after_compaction(self):
        self.assertTrue(self.run_hook("claude", [claude(330_000)]))
        self.assertIsNone(self.run_hook("claude", [claude(330_000), {"subtype": "compact_boundary"}]))
        self.assertIsNone(self.run_hook("claude", [claude(40_000)]))
        self.assertTrue(self.run_hook("claude", [claude(141_000)]))

    def test_output_shapes(self):
        stop = self.run_hook("claude", [claude(150_000)])
        skill = HOOK.parent.parent / "skills/context-save/SKILL.md"
        self.assertTrue(skill.is_file())
        self.assertIn(str(skill), stop["hookSpecificOutput"]["additionalContext"])
        tool = self.run_hook("codex", [codex(400_000)], event="PostToolUse")
        self.assertEqual(tool["hookSpecificOutput"]["hookEventName"], "PostToolUse")
        self.assertEqual(self.run_hook("codex", [codex(400_000)], session_id="t")["decision"], "block")

    def test_codex_uses_window_and_configured_limit(self):
        self.assertIsNone(self.run_hook("codex", [codex(290_000)]))
        self.assertTrue(self.run_hook("codex", [codex(300_000)]))
        (self.root / ".codex").mkdir()
        (self.root / ".codex/config.toml").write_text("model_auto_compact_token_limit = 100_000\n")
        self.assertTrue(self.run_hook("codex", [codex(71_000)], session_id="t"))

    def test_codex_ignores_usage_before_compaction_and_subagents(self):
        self.assertIsNone(self.run_hook("codex", [codex(400_000), {"type": "compacted", "payload": {}}]))
        self.assertIsNone(self.run_hook("codex", [
            {"type": "session_meta", "payload": {}}, codex(400_000)], agent_id="a"))

    def test_claude_window_sources(self):
        self.assertIsNone(self.run_hook("claude", [claude(300_000)],
                                        env={"CLAUDE_CODE_AUTO_COMPACT_WINDOW": "1M"}))
        (self.root / ".claude").mkdir()
        (self.root / ".claude/settings.json").write_text(
            json.dumps({"modelSettings": {"m": {"autoCompactWindow": 500_000}}}))
        self.assertIsNone(self.run_hook("claude", [claude(300_000)]))
        self.assertTrue(self.run_hook("claude", [claude(320_000)]))

    def test_skips(self):
        big = [claude(190_000)]
        self.assertIsNone(self.run_hook("claude", big, stop_hook_active=True))
        self.assertIsNone(self.run_hook("claude", big, agent_id="a", event="PostToolUse"))
        self.assertIsNone(self.run_hook("claude", big, permission_mode="plan"))
        self.assertIsNone(self.run_hook("claude", big, cwd=str(self.root)))
        self.assertIsNone(self.run_hook("claude", big, env={"CONTEXT_SAVE_HOOK": "off"}))
        self.assertIsNone(self.run_hook("claude", [claude(190_000, isSidechain=True)]))
        self.assertTrue(self.run_hook("claude", big))  # none of the skips used up the prompt

    def test_bad_input_is_silent(self):
        self.assertIsNone(self.invoke("claude", "not json"))
        self.assertIsNone(self.invoke("codex", {"hook_event_name": "Stop", "transcript_path": None}))
        self.assertIsNone(self.run_hook("claude", []))
        self.assertTrue(self.run_hook("claude", [claude(150_000)], raw='{"type":"assis'))

    def test_parallel_tool_calls_prompt_once(self):
        self.run_hook("claude", [claude(1_000)])
        (self.root / "transcript.jsonl").write_text(json.dumps(claude(150_000)) + "\n")
        payload = {"session_id": "s", "transcript_path": str(self.root / "transcript.jsonl"),
                   "cwd": str(self.project), "hook_event_name": "PostToolUse"}
        with ThreadPoolExecutor(12) as pool:
            results = list(pool.map(lambda _: self.invoke("claude", payload), range(12)))
        self.assertEqual(sum(r is not None for r in results), 1)


if __name__ == "__main__":
    unittest.main()

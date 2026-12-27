#!/usr/bin/env python3
"""Ask the running agent to save its context before compaction can lose it.

Registered for Stop and PostToolUse in Claude Code and Codex. PostToolUse matters
because a long task can compact before the agent ever stops.

    context_usage_hook.py claude|codex  < hook-input.json

It prompts at 70% of the compaction point, then again after every further 25%.
It repeats because the compaction point is an estimate, and because a save at 70%
does not cover what follows. In Claude Code, usage read at Stop can be one reply behind,
because the last reply may not be in the transcript yet. Any failure exits 0 with no output, so it can never
block the agent.

Environment:
    CONTEXT_SAVE_HOOK=off          disable
    CONTEXT_SAVE_COMPACT_AT=N      compaction point in tokens, instead of estimating
    CONTEXT_SAVE_DEBUG=1           explain each decision on stderr
"""
import json
import os
import re
import sys
import time
from pathlib import Path

FIRST, STEP = 0.70, 0.25
# Claude Code picks its own window per model and does not tell hooks. 200K is the
# smallest default, so an unknown window prompts early instead of too late.
CLAUDE_DEFAULT_POINT = 200_000
# Compaction runs a little before the window is full: 367K of 400K in Claude's docs.
FILL = 0.90
TAIL_BYTES = 8 * 1024 * 1024
SKILL = Path(__file__).resolve().parent.parent / "skills/context-save/SKILL.md"


def debug(message):
    if os.environ.get("CONTEXT_SAVE_DEBUG"):
        print(f"context-save hook: {message}", file=sys.stderr)


def state_dir():
    base = os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state"
    return Path(base) / "context-save"


def parse_tokens(value):
    match = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*([kKmM]?)\s*", str(value or ""))
    if not match:
        return None
    return int(float(match[1]) * {"": 1, "k": 1_000, "m": 1_000_000}[match[2].lower()]) or None


def newest_first(path):
    """Parsed JSONL records from the end of the transcript, newest first."""
    with open(path, "rb") as handle:
        size = handle.seek(0, os.SEEK_END)
        handle.seek(max(0, size - TAIL_BYTES))
        lines = handle.read().splitlines()
    for line in reversed(lines):
        try:
            record = json.loads(line)
        except ValueError:
            continue  # cut off by the tail read, or still being written
        if isinstance(record, dict):
            yield record


# Each reader returns (tokens in context, compaction point), or None if unknown.
# Usage recorded before a compaction is stale, so reaching one also means unknown.

def read_claude(event):
    for record in newest_first(event["transcript_path"]):
        if record.get("subtype") == "compact_boundary":
            return None
        if record.get("type") != "assistant" or record.get("isSidechain"):
            continue
        message = record.get("message") or {}
        usage = message.get("usage") or {}
        tokens = sum(
            usage.get(key) or 0
            for key in ("input_tokens", "cache_read_input_tokens",
                        "cache_creation_input_tokens", "output_tokens")
        )
        if tokens:
            return tokens, claude_point(event, message.get("model"))
    return None


def claude_point(event, model):
    window = parse_tokens(os.environ.get("CLAUDE_CODE_AUTO_COMPACT_WINDOW"))
    cwd = Path(event.get("cwd") or ".")
    for path in (cwd / ".claude/settings.local.json", cwd / ".claude/settings.json",
                 Path.home() / ".claude/settings.json"):
        if window:
            break
        try:
            settings = json.loads(path.read_text())
        except (OSError, ValueError):
            continue
        per_model = (settings.get("modelSettings") or {}).get(model) or {}
        window = parse_tokens(per_model.get("autoCompactWindow") or settings.get("autoCompactWindow"))
    size = parse_tokens((event.get("context_window") or {}).get("context_window_size"))
    if window:
        point = min(window, size or window) * FILL
    else:
        point = min(CLAUDE_DEFAULT_POINT, (size or CLAUDE_DEFAULT_POINT * 2) * FILL)
    percent = parse_tokens(os.environ.get("CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"))
    if percent and percent < 100:
        point = min(point, (window or CLAUDE_DEFAULT_POINT) * percent / 100)
    return point


def read_codex(event):
    path = event["transcript_path"]
    with open(path, "rb") as handle:
        meta = json.loads(handle.readline()).get("payload") or {}
    source = meta.get("source")
    if isinstance(source, dict) and "subagent" in source:
        return None
    for record in newest_first(path):
        if record.get("type") == "compacted":
            return None
        payload = record.get("payload") or {}
        info = payload.get("info") if payload.get("type") == "token_count" else None
        if not info:
            continue
        tokens = (info.get("last_token_usage") or {}).get("total_tokens")
        window = info.get("model_context_window")
        if tokens and window:
            return tokens, min(window * FILL, codex_limit() or window)
    return None


def codex_limit():
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    try:
        text = (home / "config.toml").read_text()
    except OSError:
        return None
    match = re.search(r"^model_auto_compact_token_limit\s*=\s*([\d_]+)", text, re.M)
    return int(match[1].replace("_", "")) if match else None


def claim(session, tokens, point):
    """True once per level per session. Safe when parallel tool calls race."""
    directory = state_dir()
    directory.mkdir(parents=True, exist_ok=True)
    name = re.sub(r"[^A-Za-z0-9_-]", "_", session)
    first, step = point * FIRST, point * STEP
    claimed = {int(p.suffix[1:]): p for p in directory.glob(f"{name}.*") if p.suffix[1:].isdigit()}
    # A drop of a whole step means the conversation was compacted: start over.
    if claimed and tokens < first + step * (max(claimed) - 1):
        for path in claimed.values():
            path.unlink(missing_ok=True)
        claimed = {}
    if tokens < first:
        return False
    level = int((tokens - first) // step)
    if claimed and level <= max(claimed):
        return False
    try:
        os.close(os.open(directory / f"{name}.{level}", os.O_CREAT | os.O_EXCL | os.O_WRONLY))
    except FileExistsError:
        return False
    for path in directory.iterdir():
        try:
            if time.time() - path.stat().st_mtime > 30 * 86400:
                path.unlink()
        except OSError:
            pass
    return True


def prompt(event_name, tokens, cwd):
    after = (
        "Then end your turn without starting new work."
        if event_name == "Stop"
        else "Then continue what you were doing."
    )
    return (
        f"This conversation is at about {round(tokens / 1000)}K tokens and may be compacted soon. "
        f"Save the working context now: read {SKILL} and follow its Save steps for the project at "
        f"{cwd}. If you already saved or restored this task, reuse its `task` value. {after}"
    )


def main():
    tool = sys.argv[1]
    event = json.load(sys.stdin)
    name = event.get("hook_event_name")
    cwd = event.get("cwd") or os.getcwd()
    if os.environ.get("CONTEXT_SAVE_HOOK") == "off":
        return debug("disabled")
    if name not in ("Stop", "PostToolUse"):
        return debug(f"ignoring event {name}")
    if event.get("stop_hook_active") or event.get("agent_id"):
        return debug("a hook continuation or a subagent")
    if event.get("permission_mode") == "plan":
        return debug("plan mode cannot write files")
    if Path(cwd).resolve() == Path.home().resolve():
        return debug("home directory is not a project")

    reading = {"claude": read_claude, "codex": read_codex}[tool](event)
    if not reading:
        return debug("usage unknown")
    tokens, point = reading
    point = parse_tokens(os.environ.get("CONTEXT_SAVE_COMPACT_AT")) or point
    fire = claim(f"{tool}-{event['session_id']}", tokens, point)
    debug(f"{tokens} tokens, compaction point {point:.0f}, prompt={fire}")
    if not fire:
        return
    text = prompt(name, tokens, cwd)
    if name == "Stop" and tool == "codex":
        output = {"decision": "block", "reason": text}
    else:
        output = {"hookSpecificOutput": {"hookEventName": name, "additionalContext": text}}
    print(json.dumps(output))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # a broken hook must never interrupt the agent
        debug(f"{type(error).__name__}: {error}")

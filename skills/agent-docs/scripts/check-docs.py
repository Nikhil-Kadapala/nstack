#!/usr/bin/env python3
"""Check the headers, links and index of .agents/docs. Prints OK, or one problem per line."""
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote


def header(text):
    """The top-level `key: value` pairs of a YAML header, or None if there isn't one."""
    match = re.match(r"---\r?\n(.*?)^---\s*$", text, re.S | re.M)
    return match and dict(re.findall(r"^([\w-]+):[ \t]*(.*?)[ \t\r]*$", match[1], re.M))


def resolve(docs, file, target):
    """The file a link points to, or None for a web address or a link within the page."""
    target = unquote(target.split("#")[0])
    if not target or re.match(r"[a-zA-Z][\w+.-]*:", target):
        return None
    return (docs / target.lstrip("/") if target.startswith("/") else file.parent / target).resolve()


def problems(docs):
    index = docs / "index.md"
    if not index.is_file():
        yield "index.md: missing"
        return
    linked = set()
    for file in sorted(docs.rglob("*.md")):
        name = file.relative_to(docs).as_posix()
        if any(part.startswith(".") for part in Path(name).parts):
            continue
        text = file.read_text(encoding="utf-8")
        fields = header(text)
        for key, value in (fields or {}).items():
            if value[:1] not in ("'", '"', "[", "{") and re.search(r":\s| #|:$", value):
                yield f"{name}: quote the value of {key}"
        if file == index:
            if "okf_version" not in (fields or {}):
                yield f"{name}: no okf_version in the header"
        elif file.name not in ("index.md", "log.md"):
            for key in ("type", "title", "description"):
                if not (fields or {}).get(key, "").strip("'\""):
                    yield f"{name}: no {key} in the header"
            status = (fields or {}).get("status", "stable").strip("'\"")
            if status not in ("draft", "stable", "deprecated"):
                yield f"{name}: unknown status {status}"
            replacement = (fields or {}).get("superseded_by", "").strip("'\"")
            if replacement:
                if status != "deprecated":
                    yield f"{name}: has superseded_by, but its status isn't deprecated"
                target = resolve(docs, file, replacement)
                if target and not target.is_file():
                    yield f"{name}: superseded_by points to a missing file, {replacement}"
        prose = re.sub(r"^[ \t]*(```|~~~).*?^[ \t]*\1[^\n]*$|`[^`\n]*`", "", text, flags=re.S | re.M)
        for link in re.findall(r"\]\(<?([^)\s>]+)", prose):
            target = resolve(docs, file, link)
            if target and not target.exists():
                yield f"{name}: broken link, {link}"
            if file == index:
                linked.add(target)
    for file in sorted(docs.rglob("*.md")):
        name = file.relative_to(docs)
        if file.name not in ("index.md", "log.md") and file not in linked and not any(p.startswith(".") for p in name.parts):
            yield f"{name.as_posix()}: not listed in index.md"


def main():
    root = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    if root.returncode:
        sys.exit("run this inside a git repo")
    found = list(problems(Path(root.stdout.rstrip("\n")).resolve() / ".agents/docs"))
    print("\n".join(found) or "OK")
    sys.exit(bool(found))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Check standalone comment density on added lines (modeled on FlClash's gate)."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

CHECKABLE_SUFFIXES = {".py", ".js", ".vue", ".sh", ".yml", ".yaml"}
MAX_DENSITY = float(os.environ.get("COMMENT_DENSITY_MAX", "5"))
MIN_LINES = int(os.environ.get("COMMENT_DENSITY_MIN_LINES", "20"))
GIT_BIN = shutil.which("git")

COMMENT_RE = re.compile(r"^\s*(#|//|/\*|\*(?:\s|/|$)|<!--)")
IGNORE_RE = re.compile(
    r"(noqa:|type:\s*ignore|ruff:|pragma:|pylint:|eslint-|prettier-ignore|"
    r"Copyright|SPDX-|Licensed under|GENERATED|^#!)"
)


def _git_root(path: Path) -> Path | None:
    if GIT_BIN is None:
        return None
    try:
        out = subprocess.check_output(  # noqa: S603
            [GIT_BIN, "-C", str(path.parent), "rev-parse", "--show-toplevel"],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        return Path(out) if out else None
    except subprocess.CalledProcessError:
        return None


def _added_lines(path: Path, repo: Path) -> list[str]:
    if GIT_BIN is None:
        return []
    try:
        rel = path.resolve().relative_to(repo.resolve()).as_posix()
    except ValueError:
        return []

    tracked = (
        subprocess.run(  # noqa: S603
            [GIT_BIN, "-C", str(repo), "ls-files", "--error-unmatch", rel],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        ).returncode
        == 0
    )
    if tracked:
        diff = subprocess.check_output(  # noqa: S603
            [GIT_BIN, "-C", str(repo), "diff", "HEAD", "-U0", "--", rel],
            stderr=subprocess.DEVNULL,
            text=True,
            errors="ignore",
        )
        return [
            line[1:]
            for line in diff.splitlines()
            if line.startswith("+") and not line.startswith("+++")
        ]
    return path.read_text(encoding="utf-8", errors="ignore").splitlines()


def _evaluate(path: Path) -> str | None:
    if not path.is_file() or path.suffix not in CHECKABLE_SUFFIXES:
        return None
    repo = _git_root(path)
    if repo is None:
        return None

    added = _added_lines(path, repo)
    if len(added) < MIN_LINES:
        return None

    hits = [
        line.strip()
        for line in added
        if COMMENT_RE.match(line) and not IGNORE_RE.search(line.strip())
    ]
    if not hits:
        return None

    density = len(hits) * 100.0 / len(added)
    if density <= MAX_DENSITY:
        return None

    rel = path.resolve().relative_to(repo.resolve()).as_posix()
    preview = "\n".join(f"  {h}" for h in hits[:10])
    return f"{rel}: {len(hits)}/{len(added)} added lines are standalone comments ({density:.1f}%)\n{preview}"


def main() -> int:
    if len(sys.argv) > 1:
        mode = "argv"
        targets = [Path(arg) for arg in sys.argv[1:]]
    else:
        mode = "hook"
        raw = sys.stdin.read().strip()
        targets = []
        if raw:
            try:
                payload = json.loads(raw)
                fp = (
                    payload.get("tool_input", {}).get("file_path")
                    or payload.get("tool_response", {}).get("filePath")
                )
                if fp:
                    targets.append(Path(fp))
            except json.JSONDecodeError:
                pass

    findings = [msg for t in targets if (msg := _evaluate(t)) is not None]
    if not findings:
        return 0

    sys.stderr.write(
        f"Comment density exceeds {MAX_DENSITY:g}% cap:\n\n"
        + "\n\n".join(findings)
        + "\n\nKeep only non-obvious constraints; remove comments that restate the code.\n"
        "Set COMMENT_DENSITY_MAX to override when genuinely needed.\n"
    )
    return 1 if mode == "argv" else 2


if __name__ == "__main__":
    raise SystemExit(main())

import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MACHINE_PATH_RE = re.compile(r"(/Users/[A-Za-z0-9._-]+/|/home/[A-Za-z0-9._-]+/|[A-Za-z]:\\Users\\)")
MD_LINK_RE = re.compile(r"\[[^\]]+\]\(([^)#]+)(?:#[^)]+)?\)")
SELF_REL = "tests/lint/test_repo_hygiene.py"


def _tracked_text_files() -> list[Path]:
    git = shutil.which("git")
    assert git is not None, "git executable not found"
    out = subprocess.check_output(  # noqa: S603
        [git, "-C", str(ROOT), "ls-files", "-z"],
        text=False,
    )
    paths: list[Path] = []
    for raw in out.split(b"\0"):
        if not raw:
            continue
        rel = raw.decode("utf-8")
        if rel == SELF_REL:
            continue
        path = ROOT / rel
        if path.is_file() and path.suffix in {
            ".py", ".js", ".vue", ".css", ".html", ".md", ".yml", ".yaml", ".toml", ".sh", ".json",
        }:
            paths.append(path)
    return paths


def test_no_machine_local_paths() -> None:
    hits: list[str] = []
    for path in _tracked_text_files():
        text = path.read_text(encoding="utf-8", errors="ignore")
        for lineno, line in enumerate(text.splitlines(), start=1):
            if MACHINE_PATH_RE.search(line):
                hits.append(f"{path.relative_to(ROOT).as_posix()}:{lineno}")
    assert not hits, "Machine-local absolute paths found:\n" + "\n".join(hits)


def test_agent_doc_links_resolve() -> None:
    doc_files = [ROOT / "AGENTS.md", *sorted((ROOT / ".agents").rglob("*.md"))]
    broken: list[str] = []
    for doc in doc_files:
        text = doc.read_text(encoding="utf-8")
        for match in MD_LINK_RE.finditer(text):
            target = match.group(1).strip()
            if target.startswith(("http://", "https://", "mailto:")):
                continue
            resolved = (doc.parent / target).resolve()
            if not resolved.exists():
                broken.append(f"{doc.relative_to(ROOT).as_posix()} -> {target}")
    assert not broken, "Broken relative links in agent docs:\n" + "\n".join(broken)


def test_requirements_export_exists() -> None:
    req = ROOT / "backend" / "requirements.txt"
    assert req.is_file() and req.stat().st_size > 0

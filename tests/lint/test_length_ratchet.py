from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RATCHET_FILE = Path(__file__).resolve().with_name("length_ratchets.txt")
DEFAULT_MAX_LINES = 500
SOURCE_ROOTS = ("backend/app", "frontend/src")
SOURCE_SUFFIXES = {".py", ".vue", ".js"}


def _load_ratchets() -> dict[str, int]:
    ratchets: dict[str, int] = {}
    for raw in RATCHET_FILE.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        rel_path, limit = line.rsplit(None, 1)
        ratchets[rel_path] = int(limit)
    return ratchets


def _line_count(path: Path) -> int:
    return len(path.read_text(encoding="utf-8").splitlines())


def test_source_file_length_ratchet() -> None:
    ratchets = _load_ratchets()
    seen: set[str] = set()
    over_limit: list[str] = []
    stale_entries: list[str] = []

    for base in SOURCE_ROOTS:
        for path in sorted((ROOT / base).rglob("*")):
            if not path.is_file() or path.suffix not in SOURCE_SUFFIXES:
                continue
            rel = path.relative_to(ROOT).as_posix()
            seen.add(rel)
            lines = _line_count(path)
            limit = ratchets.get(rel, DEFAULT_MAX_LINES)
            if lines > limit:
                over_limit.append(f"{rel}: {lines} lines (cap {limit})")
            elif rel in ratchets and lines <= DEFAULT_MAX_LINES:
                stale_entries.append(
                    f"{rel}: now {lines} lines (<= {DEFAULT_MAX_LINES}); remove from length_ratchets.txt"
                )

    for rel in sorted(ratchets):
        if rel not in seen:
            stale_entries.append(f"{rel}: file missing; remove from length_ratchets.txt")

    assert not over_limit, (
        "Source files grew past their length cap (split instead of inflating):\n"
        + "\n".join(over_limit)
    )
    assert not stale_entries, (
        "Length ratchet file has stale entries:\n" + "\n".join(stale_entries)
    )

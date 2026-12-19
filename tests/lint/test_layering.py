import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
APP_DIR = ROOT / "backend" / "app"

FORBIDDEN_INTERNAL_IMPORTS: dict[str, set[str]] = {
    "version.py": {"api", "api_deps", "auth_webauthn", "builder", "db", "identity_profile", "main", "manage", "models", "oidc", "parsers", "routers", "security", "source_migration", "syncer"},
    "models.py": {"api", "api_deps", "auth_webauthn", "builder", "db", "identity_profile", "main", "manage", "oidc", "parsers", "routers", "security", "source_migration", "syncer"},
    "security.py": {"api", "api_deps", "auth_webauthn", "builder", "db", "identity_profile", "main", "manage", "models", "oidc", "parsers", "routers", "source_migration", "syncer"},
    "identity_profile.py": {"api", "api_deps", "auth_webauthn", "builder", "db", "main", "manage", "oidc", "parsers", "routers", "source_migration", "syncer"},
    "auth_webauthn.py": {"api", "api_deps", "builder", "db", "main", "manage", "oidc", "parsers", "routers", "source_migration", "syncer"},
    "builder.py": {"api", "api_deps", "db", "main", "manage", "oidc", "ping_worker", "routers", "syncer"},
    "oidc.py": {"api", "api_deps", "db", "main", "manage", "ping_worker", "routers", "syncer"},
    "source_migration.py": {"api", "api_deps", "builder", "builders", "main", "manage", "oidc", "ping_worker", "routers", "syncer"},
    "db.py": {"api", "api_deps", "builder", "builders", "main", "manage", "oidc", "ping_worker", "routers", "syncer"},
    "ping_worker.py": {"api", "api_deps", "builder", "builders", "main", "manage", "oidc", "routers", "syncer"},
    "syncer.py": {"api", "api_deps", "main", "manage", "routers"},
    "api_deps.py": {"api", "main", "manage", "routers"},
}


def _imported_app_roots(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    rel = path.relative_to(APP_DIR)
    package_parts = list(rel.parts[:-1])
    imported: set[str] = set()

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                parts = alias.name.split(".")
                if parts[0] == "app" and len(parts) > 1:
                    imported.add(parts[1])
        elif isinstance(node, ast.ImportFrom):
            if node.level > 0:
                base_len = len(package_parts) - (node.level - 1)
                if base_len < 0:
                    continue
                prefix = package_parts[:base_len]
                module_parts = node.module.split(".") if node.module else []
                resolved = prefix + module_parts
                if resolved:
                    imported.add(resolved[0])
                elif node.names:
                    for alias in node.names:
                        imported.add(alias.name.split(".")[0])
            elif node.module:
                parts = node.module.split(".")
                if parts[0] == "app" and len(parts) > 1:
                    imported.add(parts[1])
    return imported


def test_backend_layer_direction() -> None:
    violations: list[str] = []

    for filename, forbidden in sorted(FORBIDDEN_INTERNAL_IMPORTS.items()):
        path = APP_DIR / filename
        assert path.exists(), f"Missing layered module: {path}"
        hits = sorted(_imported_app_roots(path) & forbidden)
        if hits:
            violations.append(f"backend/app/{filename} must not import {hits}")

    for path in sorted((APP_DIR / "parsers").glob("*.py")):
        hits = sorted(_imported_app_roots(path) - {"parsers"})
        if hits:
            rel = path.relative_to(ROOT).as_posix()
            violations.append(f"{rel} must stay self-contained under parsers/, found {hits}")

    for path in sorted((APP_DIR / "builders").glob("*.py")):
        hits = sorted(_imported_app_roots(path) - {"builders"})
        if hits:
            rel = path.relative_to(ROOT).as_posix()
            violations.append(f"{rel} must stay self-contained under builders/, found {hits}")

    assert not violations, "Backend layering violations:\n" + "\n".join(violations)

import asyncio
import os
import re
from datetime import UTC, datetime
from urllib.parse import urlsplit

import httpx

OIDC_SCOPES = "openid profile email groups client_groups"
GITHUB_SCOPES = "read:user user:email read:org"
ALIASES = {
    "display_name": ("display_name", "name", "nickname", "real_name", "profile_data.realName"),
    "username": ("preferred_username", "username", "login", "account", "profile_data.account"),
    "email": ("email", "mail", "email_address"),
    "avatar": ("picture", "avatar_url", "avatar", "photo_url", "profile_data.avatar"),
}
FIELDS = {
    "oidc": "sub given_name family_name middle_name locale zoneinfo email_verified groups client_groups "
            "auth_time amr profile website birthdate phone_number phone_number_verified gender updated_at "
            "department organization company job_title",
    "github": "id login name avatar_url html_url company blog location email bio twitter_username hireable "
              "public_repos public_gists followers following created_at updated_at type site_admin pronouns "
              "owned_private_repos total_private_repos private_gists collaborators two_factor_authentication",
}


def enabled():
    return os.getenv("IDENTITY_PROFILE_SYNC", "").lower() == "true"


def field_value(data, path):
    for part in path.split("."):
        if isinstance(data, list) and part.isdecimal() and len(part) <= 4 and int(part) < len(data):
            data = data[int(part)]
            continue
        if not isinstance(data, dict):
            return None
        data = data.get(part)
    if isinstance(data, str):
        return data.strip()[:2048] or None
    if isinstance(data, (int, bool)):
        return data
    if isinstance(data, list):
        return [value[:255] for value in data if isinstance(value, str)]
    return None


def trusted_image(value, origin):
    try:
        parsed = urlsplit(value)
        return (parsed.scheme == "https" and parsed.netloc.lower() == origin.lower()
                and not parsed.username and "\\" not in value and not parsed.fragment)
    except ValueError:
        return False


def snapshot(provider, issuer, data, scopes=None):
    origin = "avatars.githubusercontent.com" if provider == "github" else urlsplit(issuer).netloc
    paths = dict(ALIASES)
    if provider == "oidc":
        for entry in os.getenv("OIDC_PROFILE_MAPPING", "").split(","):
            name, _, path = entry.strip().partition("=")
            if name in paths and re.fullmatch(r"[\w.-]{1,100}", path) and not re.search(
                "token|secret|password|credential|authorization|private|key|cookie", path, re.I
            ):
                paths[name] = (path, *paths[name])
    fields = dict.fromkeys(FIELDS[provider].split())
    for candidates in paths.values():
        fields.update(dict.fromkeys(candidates))
    raw = {}
    for field in fields:
        value = field_value(data, field)
        if value is None or (field in paths["avatar"] and
                             (not isinstance(value, str) or not trusted_image(value, origin))):
            continue
        raw[field] = value
    sources = {name: next((field for field in options if isinstance(raw.get(field), str)), None)
               for name, options in paths.items()}
    return {"fields": raw, "sources": sources, "scopes": scopes, "synced_at": datetime.now(UTC).isoformat(),
            "requested": (OIDC_SCOPES if provider == "oidc" else GITHUB_SCOPES).split()}


async def github_extras(client, headers, profile):
    resources = {
        "emails": ("user/emails", "user:email", ("email", "verified", "primary", "visibility")),
        "organizations": ("user/memberships/orgs", "read:org", ("organization.login", "role", "state")),
        "teams": ("user/teams", "read:org", ("organization.login", "name", "slug", "description")),
        "social_accounts": ("user/social_accounts", "read:user", ("provider", "url")),
    }

    async def fetch(name, path, required, keys):
        scopes = profile["scopes"]
        if scopes is not None and required not in scopes and not (
            (required.startswith("read:org") and {"admin:org", "write:org"}.intersection(scopes))
            or (required != "read:org" and "user" in scopes)
        ):
            return name, "not_granted"
        items = []
        try:
            for page in range(1, 101):
                response = await client.get(f"https://api.github.com/{path}", headers=headers,
                                            params={"page": page, "per_page": 100}, follow_redirects=False)
                response.raise_for_status()
                rows = response.json()
                if not isinstance(rows, list):
                    return name, "failed"
                items.extend({key: field_value(row, key) for key in keys} for row in rows)
                if "next" not in response.links:
                    return name, items
            return name, "truncated"
        except (httpx.HTTPError, ValueError, TypeError):
            return name, "failed"

    profile["extra"] = dict(await asyncio.gather(*(fetch(name, *args) for name, args in resources.items())))

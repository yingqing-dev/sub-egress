#!/usr/bin/env bash
set -euo pipefail
umask 077
edition=""
dest="${HOME}/.local/bin"
source_dir=""
rollback=false
while [ "$#" -gt 0 ]; do
  case "$1" in
    --edition) edition="$2"; shift 2 ;;
    --dir) dest="$2"; shift 2 ;;
    --from) source_dir="$2"; shift 2 ;;
    --rollback) rollback=true; shift ;;
    *) echo "Usage: install.sh [--edition cli|full] [--dir DIR] [--from DIR] [--rollback]" >&2; exit 2 ;;
  esac
done
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) platform=darwin-arm64 ;;
  Linux-x86_64) platform=linux-x64 ;;
  *) echo "Unsupported platform" >&2; exit 6 ;;
esac
mkdir -p "$dest"
dest="$(cd "$dest" && pwd -P)"
target="$dest/sub-egress"
backup="$target.previous"
if [ -L "$backup" ]; then echo "Refusing symlink backup" >&2; exit 5; fi
if [ -e "$target" ] && [ ! -f "$target" ] && [ ! -L "$target" ]; then exit 5; fi
if [ -f "$target" ] && [ ! -L "$target" ] && [ -z "$edition" ] && ! "$rollback"; then
  echo "Choose --edition cli or --edition full to replace $target" >&2
  exit 2
fi
edition="${edition:-cli}"
case "$edition" in cli|full) ;; *) exit 2 ;; esac
stage="$(mktemp -d "$dest/.sub-egress.XXXXXXXX")"
trap 'rm -f "$stage/new" "$stage/manifest" "$stage/old"; rmdir "$stage"' EXIT
if "$rollback"; then
  test -f "$backup"
  cp "$backup" "$stage/new"
else
  asset="sub-egress-$edition-$platform"
  if [ -n "$source_dir" ]; then
    cp "$source_dir/$asset.json" "$stage/manifest"
    cp "$source_dir/$asset" "$stage/new"
  else
    url="https://github.com/yingqing-dev/sub-egress/releases/latest/download"
    curl -fsSL --proto '=https' "$url/$asset.json" -o "$stage/manifest"
    curl -fsSL --proto '=https' "$url/$asset" -o "$stage/new"
  fi
  expected="$(sed -nE 's/.*"sha256": *"([0-9a-f]{64})".*/\1/p' "$stage/manifest")"
  version="$(sed -nE 's/.*"version": *"([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' "$stage/manifest")"
  test -n "$version"
  if command -v sha256sum >/dev/null; then digest="$(sha256sum "$stage/new")"; else digest="$(shasum -a 256 "$stage/new")"; fi
  if [ "${digest%% *}" != "$expected" ]; then echo "SHA-256 mismatch" >&2; exit 5; fi
  chmod 755 "$stage/new"
  info="$("$stage/new" version)"
  [[ "$info" == *"\"edition\":\"$edition\""* && "$info" == *"\"version\":\"$version\""* ]] || exit 5
fi
if [ -f "$target" ] && [ ! -L "$target" ]; then
  if [ "$edition" = cli ]; then echo "Replacing $target with the CLI edition removes its local server entry point." >&2; fi
  if [ -d /proc/self ]; then
    for executable in /proc/[0-9]*/exe; do
      if [ "$executable" -ef "$target" ]; then
        echo "Stop the service at $target before replacing it" >&2
        exit 7
      fi
    done
  elif /usr/sbin/lsof -t "$target" >/dev/null; then
    echo "Stop the service at $target before replacing it" >&2; exit 7
  fi
  cp -p "$target" "$stage/old"
  mv -f "$stage/old" "$backup"
fi
mv -f "$stage/new" "$target"
legacy_bun_bin="${HOME}/.bun/bin/sub-egress"
if [ "$legacy_bun_bin" != "$target" ] && { [ -L "$legacy_bun_bin" ] || [ -f "$legacy_bun_bin" ]; }; then
  rm -f "$legacy_bun_bin"
  echo "Removed stale entry $legacy_bun_bin" >&2
fi
if ! "$rollback"; then
  if ! "$target" version || ! "$target" skill install; then
    mv "$target" "$stage/new"
    if [ -f "$backup" ]; then mv "$backup" "$target"; fi
    exit 5
  fi
fi
echo "Installed $target"
found_paths="$(which -a sub-egress 2>/dev/null || true)"
found_count="$(printf '%s\n' "$found_paths" | sed '/^$/d' | wc -l | tr -d ' ')"
if [ "$found_count" -gt 1 ]; then
  echo "WARNING: multiple sub-egress entries found in PATH:" >&2
  printf '%s\n' "$found_paths" >&2
elif [ "$found_count" -eq 1 ] && [ "$found_paths" != "$target" ]; then
  echo "WARNING: PATH currently resolves to $found_paths instead of $target" >&2
fi

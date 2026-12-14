#!/bin/sh
# Install a pinned BujoLite preview on Linux ARM64.
set -eu

fail() { echo "bujo: $*" >&2; exit 1; }
[ "$(uname -s)-$(uname -m)" = Linux-aarch64 ] || fail "Requires Linux aarch64."
ref=${1-2c8422018e57a8c987aa25a77244187c1d4cc058}
case "$ref" in *[!0-9a-f]*|'') fail "Expected a full preview commit SHA." ;; esac
[ "${#ref}" = 40 ] && [ "$#" -le 1 ] || fail "Usage: sh install-devterm.sh [40-character commit SHA]"

bin="$HOME/.local/bin"
mkdir -p "$bin"
dest="$bin/bujo"
[ ! -L "$dest" ] && { [ ! -e "$dest" ] || [ -f "$dest" ]; } || fail "Refusing to replace $dest"
tmp=$(mktemp -d "$bin/.bujo.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM

repo=wjianbo/bujolite-cli
asset=bujo-linux-arm64
curl -fsSL --proto '=https' "https://api.github.com/repos/$repo/releases/tags/preview-$ref" -o "$tmp/release.json"
digest=$(python3 - "$tmp/release.json" "$asset" <<'PY'
import json, re, sys
with open(sys.argv[1]) as f:
    assets = json.load(f)["assets"]
for asset in assets:
    if asset["name"] == sys.argv[2]:
        digest = asset.get("digest") or ""
        if re.fullmatch(r"sha256:[a-f0-9]{64}", digest):
            print(digest[7:])
            break
else:
    sys.exit("Missing ARM64 release asset or SHA-256 digest")
PY
)
curl -fSL --proto '=https' "https://github.com/$repo/releases/download/preview-$ref/$asset" -o "$tmp/bujo"
(cd "$tmp" && printf '%s  bujo\n' "$digest" | sha256sum -c -)
LC_ALL=C grep -aFq 'bujolite-yearly-v1' "$tmp/bujo" || fail "Missing Yearly Log support."
chmod 755 "$tmp/bujo"
if [ -f "$dest" ]; then
    if cmp -s "$dest" "$tmp/bujo"; then
        echo "Already installed: $ref"
        exit 0
    fi
    backup=$(mktemp "$dest.bak.XXXXXXXX")
    cp -p "$dest" "$backup"
    echo "Backup: $backup"
fi
mv "$tmp/bujo" "$dest"
echo "Installed $ref at $dest"

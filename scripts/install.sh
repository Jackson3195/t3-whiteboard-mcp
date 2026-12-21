#!/bin/bash
# Run from a fresh release extraction, never from the active installation.
set -euo pipefail

die() { echo "$*" >&2; exit 1; }
mode=${1:-}
case "$mode" in install|upgrade) ;; *) die "Use bash scripts/install.sh install or upgrade" ;; esac
src=$(cd "$(dirname "$0")/.." && pwd -P)
projects="$HOME/Projects"
target="$projects/t3-whiteboard-mcp"
label=local.t3-whiteboards.helper
domain="gui/$(id -u)"
agent="$HOME/Library/LaunchAgents/$label.plist"
[ "$(uname)" = Darwin ] || die "Use a Mac with T3 Code open."
[ -f "$src/package-lock.json" ] && [ ! -e "$src/.git" ] && [ ! -e "$src/node_modules" ] ||
  die "Run this script from a freshly extracted release ZIP."
[ ! -L "$target" ] && [ ! -L "$agent" ] || die "Check the installation paths. A symbolic link is in use."
if [ "$mode" = install ]; then
  [ ! -e "$target" ] && [ ! -e "$agent" ] || die "Whiteboard files already exist. See UPGRADE.md."
  if launchctl print "$domain/$label" >/dev/null 2>&1; then die "The helper is already loaded."; fi
else
  [ -f "$target/server/connector.mjs" ] && [ ! -e "$target/.git" ] && [ -f "$agent" ] ||
    die "Expected a ZIP installation. A Git checkout or custom installation must be upgraded separately."
  [ "$(plutil -extract ProgramArguments.0 raw -o - "$agent")" -ef "$target/.build/whiteboard-helper" ] ||
    die "The installed helper belongs to a different folder."
fi

mkdir -p "$projects" "$(dirname "$agent")"
work=$(mktemp -d "$projects/.whiteboard.XXXXXXXX")
echo "Staging in $work"
trap 'rm -rf "$work/new"; rmdir "$work"' EXIT
cp -R "$src" "$work/new"
(
  cd "$work/new"
  npm ci --include=dev
  npm run setup
)
trap - EXIT

# Keep the working installation running until the replacement builds.
# On failure retain the new files for inspection and restore the old pair.
restore() {
  trap - EXIT
  set +e
  if [ -e "$work/starting" ]; then
    launchctl bootout "$domain/$label" 2>/dev/null
    mv "$agent" "$work/failed.plist"
  fi
  if [ ! -d "$work/new" ] && [ -d "$target" ]; then mv "$target" "$work/failed"; fi
  if [ "$mode" = upgrade ]; then
    if [ -d "$work/previous" ]; then mv "$work/previous" "$target"; fi
    install -m 644 "$work/previous.plist" "$agent" && launchctl bootstrap "$domain" "$agent"
  fi
  echo "Activation failed. Check the helper and the files in $work." >&2
  exit 1
}
if [ "$mode" = upgrade ]; then
  cp "$agent" "$work/previous.plist"
  launchctl bootout "$domain/$label"
  trap restore EXIT
  mv "$target" "$work/previous"
else
  trap restore EXIT
fi
mv "$work/new" "$target"
cd "$target"
# Recreate absolute paths now that the staged build is in its final location.
node scripts/setup.mjs
install -m 644 ".build/$label.plist" "$agent"
touch "$work/starting"
launchctl bootstrap "$domain" "$agent"
node scripts/probe.mjs
trap - EXIT
rm "$work/starting"
if [ "$mode" = upgrade ]; then
  echo "Previous installation saved in $work"
else
  rmdir "$work"
fi
echo "Installed Whiteboard $(node -p 'require("./package.json").version')"
echo "MCP command: $(node -p 'process.execPath')"
echo "MCP argument: $target/server/connector.mjs"

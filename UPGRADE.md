# Upgrade Whiteboard for T3 Code on macOS

Use this for an existing ZIP installation in `~/Projects/t3-whiteboard-mcp` with its login helper. For a first install, see [INSTALL.md](INSTALL.md). If the folder is a Git checkout, keep it separate and follow [the developer setup](README.md#run-the-local-server) after updating your checkout. The installer refuses to move a Git checkout.

## Before upgrading

1. **Save every open board in every conversation** on this Mac. Pause agent writes and keep T3 Code open. The helper briefly disconnects all tabs when switching builds.
2. Pick a saved board and note its conversation, revision and a recognizable shape. Leave `~/.t3-whiteboards` in place. This private directory contains drawings, history and media. The installer backs up the app and its launch configuration, separately from your board data.
3. Check [the prerequisites](INSTALL.md#1-prepare-the-mac). Use the same Node installation and build settings you used before. For production, export your approved `TLDRAW_LICENSE_KEY` again.

## Install the new release

Sign in to GitHub with an account that has access to [this private repository](https://github.com/Jackson3195/t3-whiteboard-mcp). Open the [latest release](https://github.com/Jackson3195/t3-whiteboard-mcp/releases/latest) and download both **t3-whiteboard-mcp-macos.zip** and **t3-whiteboard-mcp-macos.zip.sha256** from the same release. Skip GitHub’s automatic source archives. Keep the two exact filenames in Downloads. Move older downloads aside first. If Safari automatically unzips the file, disable “Open safe files after downloading” and download it again.

Run the entire block in Terminal. The installer builds a fresh copy while the current helper runs. It then unloads the helper, moves the existing installation into a backup folder and switches builds at the same path. If activation fails it attempts to restore the previous files and helper.

```sh
(
  set -e
  cd "$HOME/Downloads"
  shasum -a 256 -c t3-whiteboard-mcp-macos.zip.sha256
  stage=$(mktemp -d)
  trap 'rm -rf "$stage"' EXIT
  unzip -q t3-whiteboard-mcp-macos.zip -d "$stage"
  bash "$stage/t3-whiteboard-mcp/scripts/install.sh" upgrade
)
```

Expect `OK`, `pong`, a backup path, the installed version and two MCP paths. Save the backup path. If a step fails, stop and read the error. A failure before the switch leaves the running version in place.

## Verify the upgrade

- Compare the printed version with the release. Multiple releases can share an app version. Check the release tag and checksum to identify the exact build.
- If the Node command or connector path changed, repeat [Connect T3 Code](INSTALL.md#4-connect-t3-code). Otherwise keep the existing registration and optional skill link.
- Reload saved sidebar tabs once to load the new viewer. Reopen the known board from its original conversation if needed. Check the revision, shape and revision history. Save a small edit and reopen the board. For newly added MCP tools use a fresh provider session.
- On v0.14 or later ask the agent to check `board_list`. The reloaded tab should have `outdated: false` and `activitySubscribed: true`. If activity reports `OUTDATED_VIEWER`, save first and use the browser tab's reload button. The board toolbar's Reload action only refreshes the saved drawing. Older tabs cannot show the new upgrade prompt.
- If activation failed, run `cd "$HOME/Projects/t3-whiteboard-mcp" && npm run probe` and check the installed version with `node -p 'require("./package.json").version'`. If the previous version is already back and works, keep it in place.

Each upgrade keeps a full backup, including dependencies. To locate backups, use `ls -lat "$HOME/Projects"` and look for hidden folders starting with `.whiteboard.`. Once you have verified the new installation and no longer need rollback, move just the corresponding backup folder to the Trash. Keep `~/.t3-whiteboards` intact.

## Roll back a successful upgrade

Save all boards first. Replace the example backup path with the exact folder printed by the installer. Keep the previous Node executable available. The commands preserve the newer files alongside the backup and leave board data in place. Check release notes for data compatibility before downgrading.

```sh
(
  set -e
  backup="$HOME/Projects/.whiteboard.REPLACE_ME"
  target="$HOME/Projects/t3-whiteboard-mcp"
  agent="$HOME/Library/LaunchAgents/local.t3-whiteboards.helper.plist"
  domain="gui/$(id -u)"
  test -d "$backup/previous" && test -f "$backup/previous.plist" ||
    { echo "Set backup to the folder printed by your last successful upgrade."; exit 1; }
  test ! -e "$backup/newer" && test ! -e "$target/.git" && test ! -L "$target" ||
    { echo "Check the backup and installation paths before rolling back."; exit 1; }
  launchctl bootout "$domain/local.t3-whiteboards.helper"
  mv "$target" "$backup/newer"
  mv "$backup/previous" "$target"
  install -m 644 "$backup/previous.plist" "$agent"
  launchctl bootstrap "$domain" "$agent"
  cd "$target"
  npm run probe
)
```

Restore the previous MCP registration if its paths changed. Reload saved tabs and repeat the checks above.

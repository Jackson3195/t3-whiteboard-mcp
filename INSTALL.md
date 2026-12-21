# Install Whiteboard for T3 Code on macOS

Each teammate installs Whiteboard once under their own macOS account. You can then ask T3 Code to open an editable tldraw board in the right sidebar. The install leaves T3 Code itself unchanged.

**Boards are local to each Mac and conversation.** Installing the same package on two Macs gives each person a separate workspace. To share a picture of a board, export a PNG. Live collaboration across Macs is outside this version.

## 1. Prepare the Mac

- Install and open the T3 Code desktop app. Use a **local** T3 Code environment on this Mac.
- Install [Node.js](https://nodejs.org/en/download) with npm. Use Node 22.18 or newer on the 22.x line, or 24.2 or newer. Node 22.24.0 was used to test this guide.
- For fitted diagrams without an open panel, install Chrome or Brave in /Applications, or install Chromium in step 3. The server measures text on a temporary offline page.
- Open Terminal under your usual login. Run these checks.

```sh
node --version
npm --version
xcrun --find swiftc
```

If Swift is missing, run `xcode-select --install`, finish the Apple installer and repeat the checks. You need network access for the initial npm download.

## 2. Download a release

Sign in to GitHub with an account that has access to [this private repository](https://github.com/Jackson3195/t3-whiteboard-mcp). Open the [latest release](https://github.com/Jackson3195/t3-whiteboard-mcp/releases/latest) and download both **t3-whiteboard-mcp-macos.zip** and **t3-whiteboard-mcp-macos.zip.sha256** from the same release. Skip GitHub’s automatic source archives. Keep the two exact filenames in Downloads. Move older downloads aside first. If Safari automatically unzips the file, disable “Open safe files after downloading” and download it again.

The ZIP contains source and a locked dependency list. The installer builds the editor and Swift helper on your Mac. The default build is for local development. For a production deployment, review [tldraw licensing](https://tldraw.dev/pricing) and set the approved `TLDRAW_LICENSE_KEY` in your shell before installing. The editor embeds that key.

## 3. Install and start the helper

For a first installation, keep T3 Code open and paste the entire block into Terminal. If Whiteboard is already installed, follow [the upgrade guide](UPGRADE.md) instead. This installer leaves an existing project or helper in place and stops if either path is occupied.

```sh
(
  set -e
  cd "$HOME/Downloads"
  shasum -a 256 -c t3-whiteboard-mcp-macos.zip.sha256
  stage=$(mktemp -d)
  trap 'rm -rf "$stage"' EXIT
  unzip -q t3-whiteboard-mcp-macos.zip -d "$stage"
  bash "$stage/t3-whiteboard-mcp/scripts/install.sh" install
)
```

Expect a checksum ending in `OK`, `Verified com.t3tools.t3code`, `pong` with a process ID, an installed version and two MCP paths. Setup prints the verification twice as it checks the staged and installed paths. Stop on an error. Keep `~/Projects/t3-whiteboard-mcp` in place. The per-user LaunchAgent in `~/Library/LaunchAgents` starts the service with T3 Code and stops it when you quit. If you need offline diagram measurement and have neither Chrome nor Brave, run the following.

```sh
cd "$HOME/Projects/t3-whiteboard-mcp" && ./node_modules/.bin/playwright-core install chromium
```

## 4. Connect T3 Code

Paste this request into a local T3 Code conversation with permission to configure MCP servers.

> Register and enable an environment-wide local stdio MCP server named `whiteboards` using T3 Code's MCP server tools. Read the Node executable from ProgramArguments index 1 in `~/Library/LaunchAgents/local.t3-whiteboards.helper.plist`. Use that absolute path as the command. Use the expanded absolute path to `~/Projects/t3-whiteboard-mcp/server/connector.mjs` as the only argument. Leave environment overrides empty. Check the saved registration and tell me if I need to start a fresh session.

To check the values yourself, run these commands in the project folder. The first line of output is the **command** and the second is the **single argument**.

```sh
cd "$HOME/Projects/t3-whiteboard-mcp" &&
plutil -extract ProgramArguments.1 raw -o - "$HOME/Library/LaunchAgents/local.t3-whiteboards.helper.plist" &&
printf '%s\n' "$PWD/server/connector.mjs"
```

Use `connector.mjs` for MCP. The helper manages `server.mjs`. T3 Code supplies `T3CODE_THREAD_ID` automatically. Hardcoding it would mix boards from separate conversations.

## 5. Verify the whole installation

Start a fresh conversation in T3 Code and ask the following.

> Open my whiteboard in the right sidebar. Draw two editable stickies labelled “Plan” and “Build” in a frame named “Setup test”.

Edit a sticky, click **Save**, close the board tab, then ask to reopen the board **in that same conversation**. The saved edit should return. A new conversation starts with its own boards.

## Optional drawing skill for Codex

The bundled skill adds diagram recipes, frame sizing and layout guidance. Create a symbolic link so the skill can find the project's dependencies.

```sh
cd "$HOME/Projects/t3-whiteboard-mcp" &&
skills="${CODEX_HOME:-$HOME/.codex}/skills" &&
mkdir -p "$skills" &&
if [ -e "$skills/whiteboard-drawing" ] || [ -L "$skills/whiteboard-drawing" ]; then
  echo "Existing skill left in place"
  ls -ld "$skills/whiteboard-drawing"
else
  ln -s "$PWD/skills/whiteboard-drawing" "$skills/whiteboard-drawing"
fi
```

Check that the link points to the installed folder. Start a fresh Codex session. Try “Use $whiteboard-drawing to make a sequence diagram with implementation stickies.”

The offline text-fitting helper and browser tests detect Brave. Otherwise install Chromium as in step 3.

## Troubleshooting

Run project commands from `~/Projects/t3-whiteboard-mcp`.

| Symptom | What to check |
| --- | --- |
| Checksum fails | Stop. Download the ZIP and checksum together into a clean folder and retry. |
| Setup cannot verify T3 Code | Open the installed desktop app. This build checks the bundle identifier `com.t3tools.t3code`. |
| Bootstrap fails or the probe times out | Keep T3 Code open. Run `launchctl print "gui/$(id -u)/local.t3-whiteboards.helper"` and `tail -n 40 .build/helper.log`. If already loaded, try `npm run probe` before reinstalling. |
| Probe works but tools are missing | Check the local environment's enabled `whiteboards` registration against step 4. Start a fresh provider session. |
| Missing thread ID | Use the connector through T3 Code. Running it directly in Terminal lacks conversation context. |
| A restored tab has no session or the link expired | Reopen from the original conversation once. The sidebar remembers the last saved board in the same browser profile for 30 days from the last connection. Old versions, cleared storage, a different profile or a port change need a fresh launch. |
| Node was upgraded or the project moved | Rebuild and reload the agent, then repeat step 4 using the new paths. |
| Node warns about experimental SQLite | Node 22 can emit this warning. Use the probe and save test to check operation. |

## Updating

Follow [UPGRADE.md](UPGRADE.md) to preserve the installed paths and keep a rollback copy.

## Uninstalling

Save open boards. Ask T3 Code to remove the environment-wide `whiteboards` MCP server. Unload the helper, remove the installed LaunchAgent and unlink the optional skill.

```sh
launchctl bootout "gui/$(id -u)/local.t3-whiteboards.helper" &&
rm "$HOME/Library/LaunchAgents/local.t3-whiteboards.helper.plist"
skill="${CODEX_HOME:-$HOME/.codex}/skills/whiteboard-drawing"
if [ -L "$skill" ] && [ "$skill" -ef "$HOME/Projects/t3-whiteboard-mcp/skills/whiteboard-drawing" ]; then
  unlink "$skill"
fi
```

You can now remove the project folder. Saved drawings, history and media remain in `~/.t3-whiteboards/`. Keep that directory private. Leave it in place to retain your work.

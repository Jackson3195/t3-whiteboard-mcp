# Install Whiteboard for T3 Code on macOS

Each teammate installs Whiteboard once under their own macOS account. You can then ask T3 Code to open an editable tldraw board in the right sidebar. The install leaves T3 Code itself unchanged.

**Boards are local to each Mac and conversation.** Installing the same package on two Macs gives each person a separate workspace. To share a picture of a board, export a PNG. Live collaboration across Macs is outside this version.

## 1. Prepare the Mac

- Install and open the T3 Code desktop app. Use a **local** T3 Code environment on this Mac.
- Install [Node.js](https://nodejs.org/en/download) with npm. Use Node 22.18 or newer on the 22.x line, or 24.2 or newer. Node 22.24.0 was used to test this guide.
- For fitted diagrams without an open panel, install Chrome or Brave in /Applications, or run `npx playwright-core install chromium` after `npm ci`. The server measures text on a temporary offline page.
- Open Terminal under your usual login. Run these checks.

```sh
node --version
npm --version
xcrun --find swiftc
```

If Swift is missing, run `xcode-select --install`, finish the Apple installer and repeat the checks. You need network access for the initial npm download.

## 2. Unpack and build

Unzip `t3-whiteboard-mcp-macos.zip` once. Move the extracted `t3-whiteboard-mcp` folder into `~/Projects`, creating that directory if necessary. Keep the folder there. The helper and MCP registration use absolute paths. If you already installed Whiteboard, follow **Updating** below.

**Choose the build for your use.** The default build is for local development. For a production team deployment, confirm coverage with the team owner and review [tldraw licensing](https://tldraw.dev/pricing) and [license keys](https://tldraw.dev/sdk-features/license-key). Have the team's approved key in the `TLDRAW_LICENSE_KEY` environment variable before building. The build embeds the key in the editor. Setting `NODE_ENV=production` explicitly makes a missing key a build error.

```sh
cd "$HOME/Projects/t3-whiteboard-mcp" &&
npm ci --include=dev &&
npm run setup
```

Look for `Verified com.t3tools.t3code` and `Created` followed by a path ending in `.plist`. Setup compiles the editor and the Swift helper, then generates a configuration for this Mac. Stop if a command fails.

## 3. Start the helper at login

Keep T3 Code open. From the same project folder, run this block once. It installs a per-user LaunchAgent. The helper starts the whiteboard service when T3 Code runs and stops it when you quit the app.

```sh
agent="$HOME/Library/LaunchAgents/local.t3-whiteboards.helper.plist"
mkdir -p "$HOME/Library/LaunchAgents" &&
install -m 644 .build/local.t3-whiteboards.helper.plist "$agent" &&
launchctl bootstrap "gui/$(id -u)" "$agent" &&
npm run probe
```

Success looks like `pong 12345`. The number is the server process ID and will vary. This confirms that the service is running. Next, give T3 Code access to it.

## 4. Connect T3 Code

Paste this request into a local T3 Code conversation with permission to configure MCP servers.

> Register and enable an environment-wide local stdio MCP server named `whiteboards` using T3 Code's MCP server tools. Read the Node executable from ProgramArguments index 1 in `~/Library/LaunchAgents/local.t3-whiteboards.helper.plist`. Use that absolute path as the command. Use the expanded absolute path to `~/Projects/t3-whiteboard-mcp/server/connector.mjs` as the only argument. Leave environment overrides empty. Check the saved registration and tell me if I need to start a fresh session.

To check the values yourself, run these commands in the project folder. The first line of output is the **command** and the second is the **single argument**.

```sh
plutil -extract ProgramArguments.1 raw -o - "$HOME/Library/LaunchAgents/local.t3-whiteboards.helper.plist"
printf '%s\n' "$PWD/server/connector.mjs"
```

Use `connector.mjs` for MCP. The helper manages `server.mjs`. T3 Code supplies `T3CODE_THREAD_ID` automatically. Hardcoding it would mix boards from separate conversations.

## 5. Verify the whole installation

Start a fresh conversation in T3 Code and ask the following.

> Open my whiteboard in the right sidebar. Draw two editable stickies labelled “Plan” and “Build” in a frame named “Setup test”.

Edit a sticky, click **Save**, close the board tab, then ask to reopen the board **in that same conversation**. The saved edit should return. A new conversation starts with its own boards.

## Optional drawing skill for Codex

The bundled skill adds diagram recipes, frame sizing and layout guidance. From the project folder, create a symbolic link so the skill can find the project's dependencies.

```sh
skills="${CODEX_HOME:-$HOME/.codex}/skills"
mkdir -p "$skills" &&
ln -s "$PWD/skills/whiteboard-drawing" "$skills/"
```

If a skill with that name exists, check its destination with `ls -l "$skills/whiteboard-drawing"` before changing it. Start a fresh Codex session. Try “Use $whiteboard-drawing to make a sequence diagram with implementation stickies.”

Only the offline text-fitting helper and browser tests need a Chromium browser. They detect Brave in Applications. Otherwise, install the matching browser from the project folder with `./node_modules/.bin/playwright-core install chromium`.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Setup cannot verify T3 Code | Open the installed desktop app. This build checks the bundle identifier `com.t3tools.t3code`. |
| Bootstrap fails or the probe times out | Keep T3 Code open. Run `launchctl print "gui/$(id -u)/local.t3-whiteboards.helper"` and `tail -n 40 .build/helper.log`. If already loaded, try `npm run probe` before reinstalling. |
| Probe works but tools are missing | Check the local environment's enabled `whiteboards` registration against step 4. Start a fresh provider session. |
| Missing thread ID | Use the connector through T3 Code. Running it directly in Terminal lacks conversation context. |
| A restored tab has no session or the link expired | Reopen from the original conversation once. The sidebar remembers the last saved board in the same browser profile for 30 days from the last connection. Old versions, cleared storage, a different profile or a port change need a fresh launch. |
| Node was upgraded or the project moved | Rebuild and reload the agent, then repeat step 4 using the new paths. |
| Node warns about experimental SQLite | Node 22 can emit this warning. Use the probe and save test to check operation. |

## Updating

**Save every open board on this Mac first.** Stopping the helper disconnects all whiteboard tabs for your account. Unload the helper before changing files.

```sh
launchctl bootout "gui/$(id -u)/local.t3-whiteboards.helper"
```

Move the old source folder aside, put the new folder in its place and repeat steps 2–5. Use the same build environment, including the key for production. On the first upgrade from the tab-only version, reopen boards from their original chats once. Future service restarts normally reconnect open tabs automatically. If you keep the same folder path, the skill link continues to work.

## Uninstalling

Save open boards and unload the helper using the command above. Ask T3 Code to remove the environment-wide `whiteboards` MCP server. Remove the installed LaunchAgent and, if applicable, the symbolic link created by this guide.

```sh
rm "$HOME/Library/LaunchAgents/local.t3-whiteboards.helper.plist"
skill="${CODEX_HOME:-$HOME/.codex}/skills/whiteboard-drawing"
if [ -L "$skill" ] && [ "$(readlink "$skill")" = "$HOME/Projects/t3-whiteboard-mcp/skills/whiteboard-drawing" ]; then
  unlink "$skill"
fi
```

You can now remove the project folder. Saved drawings, history and media remain in `~/.t3-whiteboards/`. Keep that directory private. Leave it in place to retain your work.

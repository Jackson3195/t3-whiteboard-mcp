# Build plan

## 1. Tie the server to T3 Code on macOS

Use a small Swift helper managed by a per-user LaunchAgent. Observe running applications through AppKit and match the T3 Code desktop bundle identifier, `com.t3tools.t3code`. Verify that identifier during setup.

The helper checks the current app state when it starts and reconciles it again on launch, termination and wake. It remains idle between events. Only the helper stays resident when T3 Code is closed.

| Event | Expected result |
| --- | --- |
| First desktop app launch, even before opening a chat | Start one Node.js server and wait for its local socket to be ready. |
| Open another window, switch threads or cancel Quit | Keep the same server. |
| Close the last window while the app is running | Keep the server running. |
| Desktop process exits or crashes | Stop accepting writes, finish pending transactions, close the socket and exit. |
| Server crashes while the app is open | Restart with bounded backoff and reconnect clients. |
| T3 Code updates or quickly relaunches | Reconcile the live app state and prevent duplicate servers. |

Track the owned process and use a single-instance lock. An unexpected helper exit must not leave a detached server. The connector can wait briefly for startup but cannot start the server independently.

## 2. Connect each conversation

Register a local stdio connector with T3 Code. The connector binds the connection to `T3CODE_THREAD_ID` from its process environment. Forward MCP messages to the shared server over a private Unix domain socket. Keep each MCP session independent.

- Resolve the thread on the server from the connection. Never accept a thread override in a board tool.
- Fail clearly if the thread identifier is missing. Verify delivery with Codex and Claude Code separately.
- Persist board names, document snapshots and revisions in SQLite under `~/.t3-whiteboards/`. Store binary assets separately. Create storage lazily.
- Namespace boards by thread and board ID. New threads start empty. Treat forked conversations as independent until an explicit copy operation is supported.
- Commit before acknowledging saves. Reject stale revisions so a chat command cannot overwrite a newer drawing.

**Acceptance test** — Use two simultaneous connections with identical board names and different thread IDs. Confirm isolation, connector reconnection, persistence across a server restart and rejection of missing IDs.

## 3. Embed the editor

Prototype a single tldraw board as an MCP App in T3 Code. Bundle the editor, fonts and icons locally. Verify editor licensing, sandbox compatibility, offline rendering, fullscreen mode and the host's save approval behaviour before expanding the tool set.

Start with `board_open`, `board_read` and `board_update`. Make saved and pending changes visible. If the host prompts on each write, batch manual changes behind an explicit Save action. Reopen from the latest stored revision after the agent session reconnects.

Then add named boards, selection-aware commands, undo, revision history and export. Keep camera and selection state separate from the saved drawing.

## 4. Package and verify

- Provide install, status, repair and uninstall commands. Uninstall should preserve board data unless the user explicitly requests removal.
- Test normal quit, force quit, rapid restart, missing thread ID, stale socket, concurrent edits and offline startup.
- Verify no server or listening socket remains after T3 Code exits, even if the optional T3 background service is running.

## Integration references

- [T3 Code desktop lifecycle](https://github.com/pingdotgg/t3code/blob/main/apps/desktop/src/app/DesktopLifecycle.ts)
- [Thread IDs for Codex stdio MCP servers](https://github.com/pingdotgg/t3code/commit/06eda8e36eb41d799bc4aec163148b596e4e4bbb)
- [T3 Code support for MCP Apps](https://github.com/pingdotgg/t3code/blob/main/docs/user/html-renders.md)
- [tldraw document and session snapshots](https://tldraw.dev/examples/snapshots)
- [tldraw SDK licensing](https://tldraw.dev/sdk-features/license-key)

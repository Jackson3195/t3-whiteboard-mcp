# T3 Whiteboard MCP

A local whiteboard for each T3 Code conversation. Save board documents through MCP and return to the same revision after restarting T3 Code.

**This is a local development prototype for macOS.** Ask T3 Code to “open my whiteboard” to open the tldraw editor in a browser tab in the side panel. Ask for an inline whiteboard to embed the editor in chat. Both views share the same saved revisions. The LaunchAgent runs one shared server while the desktop app is open. Each conversation has its own boards.

[Latest macOS release](https://github.com/Jackson3195/t3-whiteboard-mcp/releases/latest) · [Install](INSTALL.md) · [Upgrade or roll back](UPGRADE.md)

## Releases

Each push to `main` starts [Release macOS ZIP](https://github.com/Jackson3195/t3-whiteboard-mcp/actions/workflows/release.yml). The workflow builds the extracted source ZIP on macOS and runs the installer, server, browser and diagram tests. After they pass, a separate job publishes the tested ZIP and its SHA-256 checksum as a private GitHub Release on the pushed commit. Run the interactive desktop lifecycle tests locally with `npm test`.

Release tags use the package version and workflow run number, for example `v0.13.0-build.1`. Pushing again creates a distinct release even when the app version stays the same. Rerunning a failed workflow retries that build. To recreate the package from a checked-out commit, run `bash .github/scripts/package-macos.sh`. The output goes to `dist/`. A release leaves existing Mac installations untouched until you upgrade.

## Draw and save

- Open the board title menu to create a named board or switch boards. A forked conversation starts empty.
- Draw, select, duplicate, delete and undo in the editor. **Save** sends a single revision-checked update, including new media. The side panel saves directly to the local service. The inline view uses [T3 Code approval for writes and downloads](https://github.com/pingdotgg/t3code/blob/main/docs/user/html-renders.md). Save before leaving the view.
- Select several shapes or a single frame, then choose **Layout** to arrange them. Use **⌘Z** to undo the arrangement or **Save** to keep it.
- To edit, move or delete shapes through chat, select them, save, then describe the change. For example, “Turn the selected sticky green and change its text to Done.” The side panel shares selection IDs and pending status via `board_list`. The inline editor sends MCP model context.
- The side panel applies new saved revisions while the board is clean. If you have unsaved changes, it offers **New version · Reload** instead. Save conflicts do not merge automatically. Copy or export pending work before confirming a discard. The inline view always requires a reload to see newer revisions.
- Open **Revision history** to load an older drawing. Saving it creates another revision. Camera, selection and undo state stay local to the editor.
- Export downloads a PNG of the selection or the current page through the browser or inline host. Use the expand icon when the host offers fullscreen.

The editor reads the latest revision whenever it opens. An empty object represents a blank canvas. Nonempty documents use [tldraw document snapshots](https://tldraw.dev/examples/snapshots). Arbitrary JSON saved with Phase 2 remains readable through MCP, but the editor cannot display it as a drawing.

## Run the local server

Use a logged-in macOS desktop session with T3 Code, the Xcode Command Line Tools and Node.js 22.18+ on the 22.x line or 24.2 and later.

From this checkout, build the Swift helper and generate the per-user LaunchAgent configuration.

```sh
npm ci
npm run setup
```

The editor build embeds the SDK, English UI, fonts and icons in `dist/editor.html`. No asset server is required. Rebuild with `npm run build:editor` after editing the UI and open a fresh board view.

**Licensing** — The default build without a key is for local development only. A production build requires a [valid tldraw license](https://tldraw.dev/sdk-features/license-key) for its host. Supply `TLDRAW_LICENSE_KEY` at build time. The client bundle includes this value. The build fails if `NODE_ENV=production` is requested without a key.

Setup verifies the installed app's bundle ID (`com.t3tools.t3code`) with AppKit. It writes a plist under `.build/` with absolute paths to this checkout and the current Node executable. Rerun setup if either path changes.

To try it for the current login session, load the generated agent. Open T3 Code before running the probe. No chat is required.

```sh
launchctl bootstrap "gui/$(id -u)" "$PWD/.build/local.t3-whiteboards.helper.plist"
npm run probe
```

The probe prints `pong` and the server PID. Closing the last window or cancelling Quit keeps that PID. After quitting T3 Code, the probe should time out without starting a server. Reopening the app should produce a new PID. The helper logs readiness, exits and retries to `.build/helper.log`.

Unload the agent before rebuilding or switching to login startup.

```sh
launchctl bootout "gui/$(id -u)/local.t3-whiteboards.helper"
```

For startup at each login, keep the checkout in place and load a copy from your LaunchAgents directory.

```sh
mkdir -p "$HOME/Library/LaunchAgents"
agent="$HOME/Library/LaunchAgents/local.t3-whiteboards.helper.plist"
install -m 644 .build/local.t3-whiteboards.helper.plist "$agent"
launchctl bootstrap "gui/$(id -u)" "$agent"
```

To disable login startup, unload the agent as above and remove the copied plist.

## Connect T3 Code

Register a local stdio MCP server named `whiteboards` in T3 Code. Use the first line printed below for the command and the second as its only argument.

```sh
node -p 'process.execPath'
printf '%s\n' "$PWD/server/connector.mjs"
```

Leave the environment overrides empty. T3 Code supplies `T3CODE_THREAD_ID` for each conversation. A fixed value would route unrelated conversations to the same boards. Restart the provider session if the tools have not appeared after registration. Update the registration if the checkout or Node executable moves.

The connector exits with an error on stderr if the ID is missing. It binds the ID once on a private socket and restores the MCP handshake after a server restart. The server rejects extra tool arguments, including thread overrides. Like the rest of the local workspace, the socket trusts programs running under your macOS account.

## Drawing skill for Codex

The [whiteboard-drawing skill](skills/whiteboard-drawing/SKILL.md) teaches Codex how to batch editable shapes, align sticky notes to sequence phases, work with frames and open the right sidebar. It uses the connected `whiteboards` server. To install it for your account, run these commands once from the checkout.

```sh
skills="${CODEX_HOME:-$HOME/.codex}/skills"
mkdir -p "$skills"
ln -s "$PWD/skills/whiteboard-drawing" "$skills/"
```

Keep the checkout in place so changes to the skill are picked up. Try “Use $whiteboard-drawing to draw the checkout sequence in a frame and add a row of implementation stickies per phase.” Codex can also select the skill automatically for whiteboard requests.

## Use the board tools

Ask the agent to open the board with ID `main` and name `Sketch`. Opening the same ID again preserves its contents and name.

| Tool | Operation |
| --- | --- |
| `board_open` | Prepare a side-panel tab. Supply an optional `boardId` and initial `name`. The default ID is `default`. |
| `board_open_inline` | Open the same editor in chat on hosts supporting MCP Apps. |
| `board_list` | List IDs, names, current revisions and any connected side panels in this conversation. |
| `board_activity` | Show, finish or clear a temporary agent highlight in connected tabs for this conversation and board. |
| `board_read` | Read the latest snapshot by `boardId`, or pass a specific `revision`. Use `compact: true` for IDs, positions and labels. |
| `board_diagram` | Fit flowcharts, steps, comparisons or a sequence with aligned notes inside a new frame or patch an existing flow in one revision. |
| `board_draw` | Append editable text, boxes, arrows, sticky grids and sequence diagrams in one revision. |
| `board_inspect` | Report saved frame layout issues and measurement coverage. |
| `board_repair` | Plan, preview or apply fit and spacing for explicit frame IDs. |
| `board_layout` | Arrange selected shapes or fit a frame around its arranged contents. Set `dryRun: true` to inspect the proposed changes. |
| `board_edit` | Patch saved shapes by ID in one revision. Change labels, colors, sizes, box dimensions, dashes and unbound arrow endpoints. |
| `board_delete` | Remove explicitly listed shapes and their outgoing bindings in one revision. |
| `frame_list` | List saved frames with names, colours, local bounds, rotation, containing page, parent and direct child IDs. Optionally filter by `pageId`. |
| `frame_create` | Create a named frame from a rectangle or wrap existing shapes by ID. Returns the new `frameId` and revision. |
| `frame_update` | Change a frame's `name`, `color`, `w` or `h`. Resizing can clip contents without scaling them. |
| `frame_focus` | Switch to a frame's page and zoom a single live side panel to the frame without saving. |
| `frame_remove` | Unwrap a frame, leaving its contents in the original parent. Clipped portions become visible. |
| `board_history` | List 50 revisions at a time. Use `before` for older entries. |
| `board_move` | Move saved shapes by `dx` and `dy` with `boardId`, `shapeIds` and `expectedRevision`. |
| `board_update` | Save a complete current tldraw document or `{}` as `snapshot` with `boardId`, optional `name` and `expectedRevision`. Use 0 to create or the exact last revision to update. |
| `board_asset_put` | Store base64 `data` on an existing `boardId`. Use the returned `assetId` in the snapshot. |
| `board_asset_read` | Retrieve base64 data by `boardId` and `assetId`. |

Writes commit before the server returns a new revision. After a conflict or lost reply, read the latest board and merge changes before retrying. The connector never replays an interrupted save.

The first open or save creates `~/.t3-whiteboards/boards.sqlite`. It keeps the current document and full revisions, including the last saved revision of existing Phase 2 boards. Binary files live separately under `~/.t3-whiteboards/assets/`, scoped to the thread and board. Snapshots are limited to 4 MiB of JSON and each asset to 3 MiB before base64 encoding. Node 22 may print an experimental SQLite warning to stderr.

The installed desktop host accepts a 5 MiB app and 256 KiB messages from the iframe. The editor compresses larger documents, limits individual imports to 150 KiB, and reduces PNG resolution if needed. A save that still exceeds the message limit stays pending. The direct MCP storage limits above are larger.

### Batch placement and previews in v0.16

Inside one existing page frame, pass relative boxes, notes grids and code blocks together. Reference a saved sibling ID or an earlier item's one-based position. Each grid counts as one item regardless of its number of stickies. Items reserve space in order. The entire batch fits and saves in one revision. A bad last item leaves the board untouched. Use absolute coordinates for a separate batch with connectors.

```json
{
  "boardId": "default", "expectedRevision": 8,
  "items": [
    {"type":"code","language":"typescript","code":"const tries = 3","relative":{"anchor":"shape:policy","side":"rightOf"}},
    {"type":"box","w":340,"h":90,"text":"When retries run out","relative":{"anchor":"@1","side":"below"}},
    {"type":"notes","rows":[["Log the last error","Tell the owner"]],"relative":{"anchor":"@2","side":"below"}}
  ]
}
```

Set `preview:true` on `board_draw`, `board_edit` or `board_move` for a visual proposal in a current side panel. Choose `panelId` if several tabs show that board. Use up to 100 unbound standard rectangles, notes or code blocks in one existing unrotated top-level frame. Omit reflow, new frames and dryRun. The overlay shows added cards in green and edits or moves in purple, with an amber outline for frame growth. It illustrates content and location. Native card styling can differ. Dismiss discards the proposal. **Apply locally** creates one undoable change. Only Save commits it. A draft, newer revision, page change or disconnect invalidates the preview. No agent approval token exists. Reload older tabs before previewing.

Use `board_repair` on an explicit selection spanning several independent columns. Horizontal positions stay fixed. Slightly offset frames can share a moving stack when their left edges span at most 24 units and overlap covers at least 90% of the narrower frame. Wider gaps remain. Ambiguous stacks or new intersections block the entire request. `board_inspect` reports side gaps below 80 units as `column-gap`. Review them manually.

### Incremental compact reads

With a complete cached compact board or frame at revision 8, request `board_read` with `{"boardId":"default","sinceRevision":8}`. Optionally supply the same `frameId` and pin the target with `revision`. No other filters or paging apply. Always use the returned target revision for the next read.

- `mode:"delta"` gives net changes for pages, shapes and bindings. For each present collection remove IDs in `remove` and replace or insert `upsert` rows by ID. Missing collections are unchanged. A child leaving the frame counts as removed. The frame itself is separate from its descendants. A scoped delta includes `frame` when its record changes, and a full scoped refresh always includes it.
- `mode:"full"` replaces the compact cache if the base is unavailable or the delta would be larger. `mode:"refresh"` asks you to read again, for example if the frame disappeared or the response would exceed 1 MiB. Page large reads with a pinned revision.
- `compactOnly:true` applies to every mode. Stacking order, fill, assets, rich formatting and other omitted fields require a full snapshot. `unrepresented` flags changed records whose compact rows stayed identical, with up to 50 IDs. Never use a compact cache to replace a document.

Run `npm run benchmark:placement` after building to compare three paths on disposable boards. See [benchmark instructions](review/PERFORMANCE.md) for authored trials.

### Board maintenance

Start with `board_inspect` to check top-level frame spacing and direct children on a saved page. Pass `pageId` on a multi-page board or supply `frameIds` to narrow the check. The report lists up to 100 issues, a total `issueCount`, and `unmeasured` with up to 50 skipped IDs. It checks at most 500 frames and 5,000 direct children. Rectangle overlaps are geometric candidates. Text clipping is an estimate for unscaled sans rectangles and stickies. Loose content, connectors, nested frames, rotations and unsupported styles can have incomplete coverage. A zero issue count only covers the checks performed. During a local draft or busy gesture, inspection uses the saved labels and can measure them offline.

Use `board_repair` on an explicit stack of page frames. The default mode returns a plan without saving. Plan and preview responses include `dryRun:true` and the proposed `moves`.

```json
{"boardId":"default","expectedRevision":8,"frameIds":["shape:extension","shape:payloads"],"mode":"preview"}
```

- `preview` displays the dashed amber destinations in a current live viewer. Choose `panelId` when several tabs show that board. Use **Show offscreen** to bring proposals outside the viewport into view. **Dismiss** leaves the document alone. **Apply locally** creates one undoable local edit. Click **Save** to persist it. A page change, draft, disconnect or newer revision invalidates the preview.
- `apply` commits the computed changes directly in one revision. Use it only when the user wants the change saved. Repeating a completed repair with the current revision leaves the revision unchanged.
- Repair grows frames to the right and down around overflowing content and pushes aligned lower frames down to restore 160 units of space. It preserves child coordinates and larger gaps. It refuses ambiguous stacks, negative insets, locked targets, external bindings and obstructions. Complex geometry can require a synced viewer. Repair does not rewrite labels or separate overlapping children.

Place boxes, code blocks or notes grids inside an existing top-level frame with `board_draw`. The anchor identifies the frame. Omit x and y. The server searches in the requested direction with 40 units of clearance, skips occupied slots and fits the frame. Choose `rightOf`, `leftOf`, `above` or `below`. Lower frames move only with explicit `reflow:true`.

```json
{"boardId":"default","expectedRevision":8,"items":[{"type":"code","language":"typescript","code":"const retries = 3","relative":{"anchor":"shape:policy","side":"rightOf"}}]}
```

Use `board_edit` to replace a unique literal substring in a code block. Missing, empty and ambiguous search strings fail. The replacement can be empty. Omit `code` when using `replace`. Highlights follow identifiable lines through insertion, removal and reordering. Supply explicit one-based `highlightLines` on ambiguous edits or an empty array to clear them. The editor keeps typing enabled, removes uncertain marks and shows a notice. Explicit overrides win. New blocks reject out-of-range marks and deduplicate repeated numbers. Changing only settings such as language or filename preserves legacy marks. Both full and incremental code edits check for sibling collisions on growth. Arrows bound to the edited block follow its edges.

```json
{"boardId":"default","expectedRevision":9,"changes":[{"shapeId":"shape:source","replace":{"find":"retries = 3","replacement":"retries = 4"}}]}
```

The crosshair in the live viewer toggles **Follow agent**. It starts off. Active work can focus the current page's target, and manual camera movement or changing page ends following. Follow waits for the target revision. Saves and completion flashes do not refocus the canvas. Automatic zoom and same-page frame focus keep Follow enabled. Activity chips name the affected frames when available. An explicitly declared task takes precedence over automatic feedback.

Run `npm run benchmark:edit` after building the editor for a disposable four-path measurement. See [performance notes](review/PERFORMANCE.md).

### Vertical frame spacing in v0.14

For new frames, omit both `x` and `y` in `board_diagram`, the `frame` object of `board_draw`, or a page-level `frame_create` call. The frame starts 160 canvas pixels below existing page content. This leaves space for the title when zoomed out. Explicit coordinates and layout gaps still take precedence.

To fix an existing stack, select the frame headings and choose **Layout → Space frames vertically**. This moves lower frames down only where their horizontal spans overlap. It keeps left edges, sizes, contents and larger gaps intact. Include all frames in the affected stack. Unselected frames stay put. Undo with ⌘Z or click Save.

For MCP, use `board_layout` with `mode: "space-frames"`, the current revision, board ID and at least two unrotated page frame IDs in `shapeIds`. Preview with `dryRun: true`. An explicit `gap` sets the minimum. Applying it again to a spaced stack leaves the revision unchanged.

### Placement, fitting and reflow

For a new diagram or page frame, use `relative` on `board_diagram` or `frame_create`, or inside `board_draw.frame`. Give the anchor frame ID and one of `above`, `below`, `leftOf` or `rightOf`. The new frame uses the anchor's page, aligns its left or top edge and leaves 160 vertical or 80 horizontal units. Leave out both coordinates. Occupied destinations are refused.

```json
{"boardId":"default","expectedRevision":8,"frame":"Validate","relative":{"anchor":"shape:compose","side":"below"},"diagram":{"steps":["Check fields","Save"]}}
```

- Use `board_draw` with `fit:true` to measure additions, check for existing children in the way, and grow the frame to the right and down with 40 units of padding. Fit blocks saves on preflight warnings. Keep left and top insets nonnegative. Overflowing boxes and stickies trigger fitting automatically when added to an existing frame or a new box, sticky or code batch. Use `fit:false` for intentional clipping. Code blocks always expand their frame.
- Growth leaves other frames in place by default. If that would crowd a spaced stack, the save fails. Existing gaps under 160 units may shrink until frame bodies touch. To allow lower frames to move, preview with `reflow:true,dryRun:true` on `frame_update`, a framed `board_draw`, a flow patch or a `board_edit` growing at most one code frame. Inspect `frameBounds`, `moves` and `issues` (under `plans` for code edits). Resolve issues before applying without `dryRun`. The entire change uses one revision. A locked neighbour or a cascade into a separate column blocks the save.
- Automatic placement and reflow target unrotated page frames. Checks include page obstacles for relative placement, manual framed drawings and growth. Distant text and arrows can be excluded from saved geometry. Nearby complex obstacles may require a connected viewer. Growth checks newly occupied space. For nested or rotated frames regular resizing works without automatic neighbour checks. Keep nested frames inside their parent. Explicit page coordinates can leave a smaller gap. All three creation tools check for overlap. Only use `allowOverlap:true` on `frame_create` to place an empty frame intentionally over existing work at explicit page coordinates. Manual moves and editor gestures do not trigger reflow.

### Agent Presence and focused reads in v0.14

A current `board_read` targeting a frame, shape IDs or a selection highlights **Reviewing section** for 12 seconds. Another targeted read renews the timer. Shape and selection results must contain 1–64 shapes. Broad reads, search alone and reads pinned to a revision stay quiet. A successful tracked write replaces an inferred marker with **Updated** for about 2 seconds. Explicit activity takes priority, including during intermediate writes.

Use `board_list` to check each panel's `activitySubscribed`, `activityVisible` (when reported), `editorBuild` and `outdated`. The build ID identifies the loaded editor bundle. A different or unknown build is marked outdated. `board_activity.sent` counts sends, even if the viewer hid activity. A zero count includes a reason and recovery action. A labelled read with zero recipients includes `activityDelivery`. `OUTDATED_VIEWER` means a pre-presence tab reconnected. Save edits, then use the browser tab's reload control. An in-editor board refresh only reads data. Starting with v0.14, a reconnected viewer can offer **Reload tab** when it detects a different build. A draft disables the button.

Save and reload existing whiteboard tabs once to load the updated viewer. A colored outline shows which part of the current page an agent is working on. Use **Hide activity** in the header to hide all markers. When a target is off screen, **Jump to agent** moves the camera if the board is saved and idle. The camera otherwise stays under your control. The inline viewer has no live activity channel.

For a multi-step task, announce the target with the first `board_read`. For example, read a complete flow with a short public label.

```json
{"boardId":"default","frameId":"shape:loginFrame","view":"graph","activity":"Adding a retry branch"}
```

- `view: "graph"` requires a frame ID and excludes other filters and pagination. For flat flows it returns `nodes` keyed by a unique saved key or fallback shape ID, and `edges` as `[from, to, label, arrowId]`. Parallel arrows retain distinct IDs. Optional `locked` and `annotations` identify locked elements and non-flow children. Flow patches treat unrotated code and sticky annotations as fixed obstacles. Use individual shape tools to edit them. Standalone text or rotated annotations return `patchable: false`. For unbound edges, nested frames or unsupported shapes, omit `view` to inspect the underlying geometry. Always use the saved revision when patching.
- For search use `{"boardId":"default","view":"preview","search":"auth.ts","limit":10}`. Each hit includes an ID, parent, type, matched field and up to 72 characters. Search matches frame names, filenames, node keys and labels or source text without regard to case. Use `nextOffset` with `offset` for additional hits and `shapeIds` on a normal read for full content. Omitting `view` preserves the previous read format.
- `activity` on a read needs a current frame or up to 64 shape IDs. Only share a brief user-facing task description. Keep private reasoning, source and credentials out of labels. For a known area without a read, send `board_activity` with `state: "working"`, `label` and either `shapeIds` (including a frame ID) or a page rectangle.

```json
{"boardId":"default","state":"working","label":"Laying out payment checks","zone":{"pageId":"page:page","x":500,"y":80,"w":600,"h":400}}
```

Send `{"boardId":"default","state":"finish"}` on success or `state: "clear"` on cancellation to `board_activity` from the same MCP connection. A declaration survives writes and retries. Renew before 30 seconds for longer tasks. The newest task per connection and board replaces the previous target. Automatic reviews never evict an explicit task. Each connection can hold eight active boards and the viewer displays the four most recent markers on its page. The optional agent name is a display label. Independent MCP sessions on the same thread can mark different targets. Other threads cannot subscribe. A fresh tab can receive unexpired work. Disconnecting the agent or restarting the server clears its declarations.

Standalone draws, diagram changes, edits, moves, layouts and frame creates or updates can briefly show **Updated** after a save when a target frame or up to 64 IDs are available. No highlight is saved in the document, added to Undo or included in PNG exports. Activity cannot bypass draft or revision checks.

### Edit an existing flow in v0.12

Use the frame ID from the creation receipt or `frame_list`. A filtered `board_read` with `frameId` returns the node keys, shape IDs and arrow bindings. Add a branch to that same frame with one `board_diagram` call. Substitute the saved revision and frame ID.

```json
{
  "boardId": "default", "expectedRevision": 2, "frameId": "shape:loginFrame",
  "patch": {
    "addNodes": {"lock": "Lock account"},
    "addEdges": [["failure", "lock", "Three attempts"]]
  }
}
```

- Node references accept a saved `nodeKey` or a direct child shape ID. Use IDs for older flows and copied nodes with ambiguous keys. Use `relabel: {"validate":"Account verified?"}` to refit a card. The default small sans font is required for refitting.
- `removeEdges` takes arrow IDs. `removeNodes` takes node references and also deletes incident arrows and their bindings. Preview a patch with top-level `dryRun: true` for counts and proposed bounds. Submit it again without the flag to save. An identical addition or relabel with the current revision returns `unchanged: true`. Locked nodes still reject repeated additions. A stale revision always fails.
- Patches preserve unrelated cards, styles, IDs and existing frame dimensions unless growth is needed. New cards extend the flow. Longer labels can grow their cards and reroute obstructed connectors. The planner refuses a blocked route instead of moving unrelated content. Use `board_layout` only when you intend to rearrange the whole selection.
- Use unrotated rectangles, diamonds and fully bound arc arrows within one frame. A steps frame with these shapes also works. Move separate text annotations outside the frame before patching. Locked targets, arrows bound to annotations, links across the boundary and unsaved work can block a patch. The resulting flow may contain up to 499 cards, annotations and arrows combined.

### Editable source code in v0.12

Click **Insert code block** in the whiteboard toolbar, paste the source and choose its language. Double-click an existing block to edit. Escape finishes editing. Click **Save** to persist. **Copy** uses the browser clipboard when available. Reload already-open tabs after saving to load the new renderer.

For MCP, send a `board_draw` item with raw source, preserving indentation and newlines. A surrounding frame grows to the right and bottom as needed. Syntax colors are rendered offline by Prism. Code is displayed as text and never executed.

```json
{"type":"code","x":40,"y":40,"language":"typescript","filename":"notification.ts","lineNumbers":true,"highlightLines":[2],"code":"export interface Notification {\n  id: string;\n}"}
```

Use `board_read` with `type: "code"` for source and settings. Pass `shapeId` and the changed fields to `board_edit`. Line highlights start at 1. Supported languages are `typescript`, `javascript`, `python`, `sql`, `json`, `go`, `rust`, `bash`, `yaml` and `plaintext` (the MCP default). Split snippets over 32,000 UTF-16 units or 100,000 px on either axis. Blocks use a native rectangle with a monospace rich-text fallback. Code blocks ignore other shape styles. Ordinary text shapes are left unchanged.

### Flowcharts and checks in v0.11

Use `board_diagram` for a branching flow. The server measures labels, sizes rectangles and diamonds, routes bound arrows, and fits the frame to the result. The following request creates a new board in a single revision.

```json
{
  "boardId": "login", "expectedRevision": 0, "frame": "Authentication",
  "diagram": {
    "nodes": {
      "login": "Enter credentials",
      "validate": {"shape":"diamond", "text":"Valid?"},
      "success": "Open dashboard",
      "failure": "Show error"
    },
    "edges": [
      ["login","validate"], ["validate","success","Yes"],
      ["validate","failure","No"], ["failure","login","Retry"]
    ]
  }
}
```

- Direction defaults to `down` and also accepts `right`. Node declaration order is immaterial. Edge order guides branch order and the entry into a closed cycle. Use two distinct node keys per edge. Parallel edges and return paths are supported. Keep edge labels brief (120 characters maximum). Spacing accounts for branch label widths. Try `right` for wordy branches. Long diamond questions may receive line breaks at spaces to fit the sloping sides.
- The router uses native straight or circular arrows. It checks card clearance and separates parallel paths and labels. Very dense graphs can still have edge crossings. If no safe route is found, `ROUTE_BLOCKED` leaves the revision unchanged. Change direction or split the drawing. Moving a card keeps arrows attached. Routing is calculated at creation time.
- To check manual geometry, add `dryRun:true` to `board_draw`. No revision is written. `warnings` lists detected issues and `examples` maps batch warnings to the first affected zero-based shape indexes in the expanded batch. Checks include stacked connectors and use estimated label rectangles and authored paths. They can give conservative warnings. Page placement checks also report frame conflicts in `issues`. Check existing children with `fit:true`. Manual sequence lifelines are unsupported. Use `board_diagram` for sequences. Correct warnings and omit dryRun to save.
- Manual `notes` items have a default `height` of 200 px. On a possible overflow, the dry run returns `suggestedNoteHeights` by zero-based generated shape index. Apply the largest suggested height for each grid and extend its frame if needed. The default row spacing is the height plus 24 px. An explicit `rowHeight` still controls spacing. Rerun the check before saving.
- `frame_focus` reserves space for the title and measures the available canvas around editor controls before centering the frame. Camera zoom limits still apply to very large diagrams. Reload previously open panels once after saving to pick up the new focus and page measurement code.
- Run `npm run test:diagram` for [release verification](review/verification/README.md) and `npm run benchmark:flow` for a disposable browser test timed through rendered geometry checks.

### Fitted diagrams in v0.10

Use `board_diagram` for a new framed drawing. The server measures text in one batch, builds native shapes and saves once. The receipt gives the revision, frame ID, page ID, bounds and total shape count including the frame. Use a filtered `board_read` with that frame ID if individual IDs are needed. Use `frame_focus` separately to show it.

```json
{
  "boardId": "orders", "expectedRevision": 0, "frame": "Order lookup",
  "diagram": {
    "participants": ["App", "API"], "workstreams": ["Mobile", "Backend"],
    "phases": [
      {"name": "Load", "messages": [["App","API","GET /orders"],["API","App","Orders",true]], "notes": ["Render results","Fetch orders"]},
      {"name": "Retry", "messages": [["App","API","Retry request"]], "notes": [null,"Deduplicate requests"]}
    ]
  }
}
```

- For a linear process use `diagram: {steps: ["Open", "Review", "Save"], direction: "down"}`. Choose `right` for a horizontal chain. For comparisons use `diagram: {columns: [{heading: "Evidence"}, {heading: "Decision"}], rows: [["Tests passed", "Ship"]], arrows: true}`. Optional fields include title, subtitle, column color and width. Step and comparison connectors follow moved cards.
- A sequence takes two to twelve participants. Each message names two distinct participants and a single-line label. Add true for replies. Each phase can supply one note of up to 180 characters per workstream. Null keeps a slot empty. Omit workstreams and notes for a plain sequence. Message arrows and lifelines keep their time positions.
- Revision zero creates a missing board. For existing boards pass the current revision and specify a page on multi-page boards. The origin defaults to (0, 0) on empty pages. On occupied pages the next diagram starts 160 px below stored bounds for unrotated boxes, frames, media and notes. For more complex objects a clean panel measures the page. Without a current panel supply an explicit x and y. The caller owns clearance at explicit positions. Each diagram can contain 500 shapes including the frame. Invalid requests and revision conflicts leave no partial drawing.
- A connected panel measures the bundled sans font. Without one, a temporary offline Chromium page uses the same code. Install Brave, Chrome or Playwright Chromium for headless drawing. A busy panel can reject a measurement. Unsaved drafts block writes, including during measurement.
- For manually positioned content, `board_draw` accepts either an existing `frameId` or a new `frame: {name, w, h}` with optional `x` and `y`. Coordinates inside are frame-local. Give boxes unique `key` strings and include `{type: "connector", from: "a", to: "b", text: "Yes"}` in the same batch. Optional `bend` sets curvature. Manual geometry, diamond labels, arrow routing and obstacle clearance remain the caller's responsibility. The original `arrow` item remains unbound.
- Run `npm run test:diagram` for the [release checks](review/verification/README.md). Run `npm run benchmark` to measure the live MCP paths on disposable boards.

### Faster agent workflows in v0.9

- **Edit a selection.** `board_list` returns the selection count and IDs from clean, synced side panels. Up to ten selected shapes include a short label (120 characters), type, color and parent information when available. Use these IDs directly for simple edits. For more detail, call `board_read` with `{"boardId":"default","scope":"selection"}`. Specify `panelId` if several tabs show this board. More than 500 selected shapes sets `selectionOverflow` and withholds all IDs. Refresh older tabs after saving to enable the new selection details.
- **Find shapes.** Try `{"boardId":"default","type":"note","search":"deploy","limit":10}` with `board_read`. Combine case-insensitive label search, tldraw `type`, `pageId`, `frameId` (all descendants) and either `shapeIds` or live selection. Filters imply compact output with related bindings, a total and an optional `nextOffset`. Pass that value as `offset` for the next page (maximum 500 shapes). Pin the returned `revision` for consistent pagination on saved content. Selection requires the current board and cannot be combined with a revision.
- **Draw on a new board.** `board_draw` with `expectedRevision: 0` creates a missing board and its contents in a single save without opening a view. An existing ID returns a conflict. Set `summary: true` when you only need the revision, shape count and authored bounds. These bounds use saved dimensions and arrow endpoints in parent coordinates. Auto-sized text, label overflow and rendered sticky heights need live measurement. Keep the default ID response if you will wrap or edit the shapes.
- **Protect pending edits.** A connected side panel reporting unsaved changes blocks agent writes on that board, including layout previews and asset uploads. The panel can still save its own draft. Offline and inline drafts are outside the server's live panel registry. Save them before asking an agent to edit. Only a complete, valid current tldraw document or an explicit blank `{}` can replace a snapshot. Earlier revisions remain readable.
- **Recover from errors.** Tool failures include a readable message and structured `error`, `message` and `action`. A `REVISION_CONFLICT` includes `expectedRevision` and `currentRevision`. Check affected shapes before retrying. For `UNSAVED_CHANGES`, let the user save first.

Run `npm run build:editor` and `npm run benchmark` with the same browser setup as the editor tests. The [benchmark](review/PERFORMANCE.md) uses temporary boards and measures MCP calls, structured JSON bytes and browser rendering. It excludes model reasoning and T3 docking.

### Automatic layouts

Layout runs on request. Select a frame by its heading to arrange its direct children and resize it with 40 px of padding. Select individual shapes to arrange just those shapes, keeping their parent unchanged. Select whole groups to move them as units. Include the arrows between the selected shapes.

| Layout | MCP mode | Behavior |
| --- | --- | --- |
| Grid | `grid` | Align columns and rows using the largest item in each. Choose the column count or leave it on Auto. |
| Single row or column | `row`, `column` | Place items in one horizontal or vertical line. |
| Space frames vertically | `space-frames` | Open tight gaps among selected page frames while keeping their original columns. |
| Align existing rows | `rows` | Preserve headings and rows with top edges within 12 px. Order cells left to right, align columns and grow rectangular boxes to the tallest cell in each row. |
| Flow right or down | `flow-right`, `flow-down` | Follow directed arrows from sources to destinations and center branching layers. Retry loops are supported. Back edges do not affect layer order. |

For example, ask “Arrange my selected stickies in three columns” or “Align the rows in the Review frame and fit it around the text.” A preview for a frame looks like this.

```json
{
  "boardId": "main",
  "expectedRevision": 4,
  "frameId": "shape:review",
  "mode": "rows",
  "gap": 48,
  "padding": 40,
  "dryRun": true
}
```

`board_layout` requires `boardId` and `expectedRevision` even for previews. Use either a `frameId` or 1–500 sibling `shapeIds`. The ID list determines item order for rows, columns and grids. Frame contents use stacking order. `columns` applies only to grids. The default gap is 32 px, increasing to 96 px with connectors and 160 px above frames. The preview returns the proposed updates and content bounds. Omit `dryRun` to apply the layout in one revision. Existing IDs, text, styles and bindings survive the move.

A clean side panel measures text, including extra height needed for upright labeled boxes and notes. Specify `panelId` if several panels show the same board. Without a panel, the server uses saved dimensions for upright notes, geometric shapes, images, videos and frames. Standalone text, rotated shapes and groups need a panel. Check the returned `measurement` field for `panel` or `saved`.

Include loose arrows and their targets in the layout. Each endpoint needs a unique nearest selected shape within 24 px. Start with straight, unrotated arrows. Layout separates parallel connections, tries other attachment points and curves around intervening cards when needed. When arranging a frame, it includes the new paths in the frame size. You can run layout again on these curves. Fully bound arrows follow their targets through tldraw.

The router checks selected cards. Unselected objects, arrow labels and crossings between different connections can still need manual adjustment. Ambiguous endpoints, partially bound connectors and manually bent loose arrows stop the layout. If no clear line or circular arc fits, increase the gap or bind the endpoints in the editor. Keep sequence diagrams in a frame and move the frame as one item to preserve lifelines.

### Edit or delete saved shapes

Use `board_list` for the saved revision and `board_read` with `compact: true` for IDs and bindings. Both tools below require a board ID and the current saved revision. They work without a panel and reject writes when a connected panel reports unsaved changes on that board. A batch can address 1–500 distinct shapes. A stale revision, invalid change, unknown ID, locked shape or locked ancestor fails the whole batch.

For example, pass the following to `board_edit` with the actual IDs and revision from your board.

```json
{
  "boardId": "main",
  "expectedRevision": 3,
  "changes": [
    { "shapeId": "shape:note", "text": "Authentication implemented", "color": "green" },
    { "shapeId": "shape:box", "w": 260, "h": 100 },
    { "shapeId": "shape:arrow", "text": "Saved", "dashed": true, "x2": 480, "y2": 220 }
  ]
}
```

- Supply only changed fields. `text` replaces the entire rich-text label with plain text on notes, text, geometric shapes and arrows. Use an empty string to clear a label or delete a standalone text shape with `board_delete`.
- Use native tldraw `color` and `size` styles on shapes that support them. `size` takes `s`, `m`, `l` or `xl`. Use `w` and `h` on geometric shapes and `dashed` on geometric shapes or arrows. Keep labels short enough to fit. The server does not measure fonts.
- Supply both coordinates of an unbound arrow start (`x1`, `y1`) or end (`x2`, `y2`) in the parent's coordinate system. Compact reads return arrow-local vectors. Detach a bound endpoint in the editor before redirecting it. Label and style changes preserve bindings.
- Use `board_move` for position and `frame_update` for frame properties.

To delete an obsolete sticky, pass `{"boardId":"main","expectedRevision":4,"shapeIds":["shape:obsolete"]}` to `board_delete`, using the actual revision returned by the last write. Both tools return the affected `shapeIds` and new `revision`. Deletion also returns removed `bindingIds`.

Deleting an arrow preserves its targets. Deleting a target with a surviving bound arrow requires detaching the arrow first or explicitly including it in the deletion. List a container and every descendant to delete the entire set. Use `frame_remove` to keep the contents. Ungroup first if a deletion would leave fewer than two members in a surviving group. Earlier revisions and stored media remain available.

### Open a side panel

Use `board_open`, then check T3 Code's `preview_status`. If `existingPath` matches a tab you can control in this thread, call `preview_open({tabId, open:true})` without navigating. Otherwise perform both calls below.

1. Call `preview_open({target, reuseExistingTab:false, open:true})` with the returned single-use target. T3 Code may initially show a floating preview.
2. Call `preview_open({tabId, open:true})` with the tab ID from step 1. Omit the target and URL. This selects the registered tab in the right sidebar on T3 Code Beta 0.1.16. The preview's `visible` flag alone cannot confirm docking.

Leave that tab open. Use `board_list` to identify connected boards and check for pending changes before drawing. The tab receives saved changes over WebSocket. No extra open call is needed after drawing.

The local HTTP and WebSocket service remembers its IPv4 loopback port. A private, single-use launch ticket expires after two minutes. The editor strips it from the address bar and keeps the replacement credential in the tab and in the browser profile, keyed by the random panel path. A restored tab in that profile can resume its last saved board. Copying the clean address to another browser profile does not authorize access.

The service keeps the port, hashed resume credentials and their conversation and panel associations in `~/.t3-whiteboards/run/panel-sessions.sqlite`. Each successful connection renews access for 30 days. A running panel retries after a service restart, keeps unsaved edits in memory and checks for newer saved revisions. Interrupted writes are never replayed. Save before closing the tab or quitting T3 Code. Reopening restores saved data only.

Open from the original chat once after upgrading from the tab-only version, if the session expires, if browser storage is cleared or unavailable, or if the old port was taken. Recovery depends on T3 restoring the same browser profile and address. To revoke all panel sessions, save your work, unload the helper and remove only the panel session database before reloading the helper. Keep the board database and assets in place.

### Organise a board with native frames

Use **F** to draw a frame manually or **⌘ Option G** to frame a selection on macOS. Drag a heading to move the frame with its contents. Save before asking the agent to work on manual edits.

For example, ask to “Wrap my selected sticky notes in a green frame called Implementation plan and focus on it.” The agent can use the selection and revision from `board_list`, pass the selected IDs to `frame_create`, then pass the returned frame ID to `frame_focus`. Use the same `boardId` throughout. Frame tool calls default to the board named by ID `default`. Use IDs to distinguish frames with identical names.

| Task | Arguments |
| --- | --- |
| Create an empty frame | Supply `name`, `w`, `h` and optionally `color` and `pageId`. For a nested frame include `parentFrameId` and local `x` and `y`. |
| Wrap saved shapes | Supply `name` and 1–500 sibling `shapeIds`. The editor measures them. Padding defaults to 32 pixels. Omit the rectangle and parent arguments. |
| Draw inside a frame | Pass `frameId` to `board_draw`. All coordinates including arrow endpoints start at the frame's top left. Overflowing boxes, stickies and code can grow the frame. Use `fit:true` to fit a manual batch. |
| Move a frame | Pass its ID in `board_move.shapeIds`. Offsets follow the parent axes. Selecting a frame and its children together moves them once. |
| Focus, update or unwrap | Supply `frameId`. Include the current `expectedRevision` for all writes, including creation. |

Wrapping and focus require a connected side panel with no pending edits or active gestures. When several tabs show the board, pass the specific `panelId` from `board_list`. A reconnect assigns a new panel ID. A focus request waits briefly for a preceding save to arrive. Camera changes stay local to the target tab. Creating a frame at explicit coordinates, listing, updating, drawing and unwrapping work without a browser.

Wrap siblings on the same page or in the same frame. Select a group as a whole to preserve its members. Include bound arrows with their targets. The server rejects crossing bindings, unsafe changes to arrow order and arrows attached directly to a frame being removed. Locked shapes cannot be directly moved or reparented. An unselected locked child travels with its frame.

### Draw in one batch

Use the revision from `board_open` or `board_list` if you already know where to draw. Otherwise, use `board_read` with `compact: true` to locate existing content. Try these `board_draw` arguments on a new board.

```json
{
  "boardId": "default",
  "expectedRevision": 1,
  "items": [
    { "type": "text", "x": 0, "y": -64, "text": "Todo app", "size": "xl" },
    {
      "type": "sequence", "x": 0, "y": 0, "participants": ["App", "API"],
      "phases": [
        { "name": "Load", "messages": [
          { "from": "App", "to": "API", "text": "GET /tasks" },
          { "from": "API", "to": "App", "text": "Task list", "reply": true }
        ] }
      ]
    },
    { "type": "notes", "x": 880, "y": 76, "rows": [["Build the list", "Test loading"]],
      "colors": ["light-blue", "yellow"] }
  ]
}
```

Supply `pageId` for multi-page boards unless drawing inside a frame. Coordinates are page pixels by default. Boxes take `w` and `h`, arrows end at `x2` and `y2`, and sticky origins are 224 pixels apart unless you override `rowHeight`. Use short labels and distinct participants. A sequence has a 64-pixel header and each phase takes the greater of 224 pixels or 56 pixels per message plus 32 pixels.

The tool saves up to 500 shapes together and returns the revision, page ID and generated shape IDs. A failed batch saves nothing. On conflict, read the latest revision and check placement before retrying. Clean side panels update automatically. Use Reload for the inline editor after safeguarding any pending edits.

## Lifecycle and verification

- The Swift helper observes AppKit's running applications and wake notifications. It checks the live app list at startup and on changes, then sleeps between events.
- The helper and child share an exclusive file lock in `~/.t3-whiteboards/run/`. The directory is private to the user. The server acknowledges readiness after binding `server.sock` with mode `0600`.
- On app exit or loss of the helper's control socket, Node stops accepting requests, finishes work already in progress and closes clients. Startup and shutdown each have a five-second deadline.
- While T3 Code is running, crashes trigger retries starting at 250 ms and doubling up to eight seconds. Thirty seconds of healthy runtime resets the delay. The socket client can reconnect without replaying interrupted writes.

Run `npm test` in a macOS desktop session. The lifecycle tests use a disposable AppKit app. The MCP tests use temporary home directories and real stdio clients to check isolation, stale revisions, asset access, crash recovery and a lost reply after commit. They leave your T3 Code session and LaunchAgents alone.

Run `npm run test:editor` to exercise both the offline sandboxed iframe and the live side panel in Chromium. The side-panel test checks live revisions, refresh, pending edits, stale saves and single-use tickets. The test uses the real server and simulates the host bridge, including a refused save and fullscreen changes. It uses Brave on macOS when installed. Set `CHROMIUM_PATH` to the executable path for another Chromium browser, or install the Playwright browser with `npx playwright-core install chromium`.

See the [build plan](PLAN.md) for the remaining packaging and verification work.

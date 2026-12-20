# Native Frames for the whiteboard

**Status** — Implemented in MCP server 0.6.0. All three phases passed the server and browser suites. A disposable copy of the TODO board also passed a wrap, focus, reload and unwrap check across all 57 shapes. See the [usage guide](README.md#organise-a-board-with-native-frames).

Use tldraw 5.7.0 frames for named sections. Each shape stays in the existing document, with membership defined by `parentId`. No new container type or database migration is needed.

## Acceptance scenario

On a disposable copy of the TODO board, wrap the sequence diagram in **Task lifecycle** and the sticky grid in **Implementation plan**. Focus the camera on either frame. Drag a frame by its heading and confirm its contents move once. Edit a sticky and draw another inside the frame. Remove the boundary and confirm the contents keep their positions, IDs and relative order. Reload and check the saved result.

## 1. Discover, create and edit frames

| Tool | Planned behaviour |
| --- | --- |
| `frame_list` | List saved frames, optionally by page. Return revision, stable frame ID, name, colour, page, parent, local bounds, rotation and direct child IDs. Use IDs to distinguish duplicate names. |
| `board_read` | Include name, colour and rotation with the existing parent ID and dimensions in compact reads. |
| `frame_create` | Create an empty named rectangle with positive dimensions under a page or parent frame. Return the frame ID and new revision. Phase 3 adds wrapping. |
| `board_draw` | Accept an optional `frameId`. Use frame-local coordinates for every item, including both arrow endpoints. Reject conflicting page and frame targets. Preserve existing page-only calls. |
| `frame_update` | Rename, recolour or resize. Preserve child positions and sizes. Shrinking can clip content. Keep frame size fixed unless explicitly changed. |
| `board_move` | Move in parent coordinates. When both an ancestor and a descendant are selected, move only the ancestor. An unselected locked child travels with its parent and keeps its local position. |

Reuse document setup and validation in [server/draw.mjs](server/draw.mjs). Use native frame properties and allocate indexes among siblings of the target parent. Enable `FrameShapeUtil.configure({ showColors: true })` in the shared editor and check compatibility with the server's serialized schema.

For every document mutation, validate the thread, board, requested IDs, ancestry, locks and `expectedRevision`. Reject explicitly targeted locked shapes or shapes beneath a locked ancestor. Reject malformed hierarchies and unsupported snapshots. Commit one conditional update through the existing store. An error must leave the document and revision history unchanged.

## 2. Focus the side-panel camera

Add `frame_focus` for a saved frame in a connected side panel. Keep the camera local to that panel. Inline editing remains available. Focus never saves a document, marks it dirty or creates a revision.

1. Give each WebSocket its own `panelId`, current board and editor context in [server/panel.mjs](server/panel.mjs). Keep ticket authentication separate so two tabs sharing a resume credential cannot overwrite each other's state. Expose panel IDs through `board_list`. Target the only matching connection or require an explicit panel ID if several match. Never broadcast focus.
2. Await tool operations in [server/session.mjs](server/session.mjs) before formatting their results. Route server commands and acknowledgements by `command` and `requestId`, separately from editor RPC replies using `id` and revision notifications. Process acknowledgements outside the serialized tool queue. Match each reply to the issuing socket and request. Reject pending commands immediately on disconnect or shutdown, enforce a timeout and ignore late or duplicate replies.
3. Resolve the saved frame, page and revision on the server. The panel context has a 200 ms reporting delay. Use its revision only as a hint. If the clean editor is behind, join or trigger the existing synchronization in [editor/main.jsx](editor/main.jsx) within the command deadline. Recheck the actual board, revision, frame and local edit state after each wait. If the panel is ahead, report a stale target.
4. Decline focus during unsaved changes, active editing, a pointer gesture, unrelated loading or saving, or a zero-sized viewport. On success, switch to the containing page if necessary, use `zoomToBounds` on the frame's page bounds with a margin and acknowledge the applied command. Return a specific failure for missing, busy, stale, timed-out or disconnected panels.

## 3. Wrap shapes and remove frames

### Wrap existing shapes

Extend `frame_create` with a mode taking explicit sibling IDs and optional nonnegative padding, mutually exclusive with an explicit rectangle. Reject mixed parents, overlapping ancestor and descendant selections, and locked targets.

Use the clean live panel and the same synchronization checks as focus. After fonts are ready, measure each shape with `getShapeGeometry` and transform its vertices into the common parent's coordinates with `getShapeLocalTransform`. Return only finite bounds keyed by the requested IDs. Recheck local edits and revision before replying. This measurement never changes the editor or its undo history.

The server validates the exact ID set and measurements, computes the padded rectangle with positive minimum dimensions, and converts child positions to local offsets. Put the frame at the topmost selected sibling's stacking position. Preserve relative order within the selection. Commit against the original revision even if another writer saved during measurement.

### Remove a frame

Run `frame_remove` entirely on the server. Move direct children to the frame's actual parent, preserving their order at the frame's former stacking position with `getIndicesBetween` or `getIndicesAbove`. Rotate each child's offset by the frame rotation, add the frame position and compose rotations. Leave descendants' local coordinates intact. Reject locked children that would require reparenting. Delete only the empty frame.

Avoid tldraw's `removeFrame` helper here because it can place children in a different underlying frame. Removing the boundary can reveal previously clipped content.

### Arrow policy for the first release

Inspect incoming and outgoing bindings for the affected subtrees before wrapping or removing. Native tldraw may silently reparent or reorder bound arrows when ancestry changes.

- Allow unbound arrows. For internal bindings, require the arrow and all its bound targets to travel together. If both endpoints are selected but the connecting arrow is omitted, return the missing arrow ID so the caller can include it.
- Reject boundary-crossing bindings and any arrow bound directly to a frame being removed. Report the affected IDs without changing the drawing.
- Preserve binding IDs and endpoints. Verify the resulting arrow parent and sibling order against tldraw's binding rules. Reject cases that would cause an implicit rewrite on reload.

## Regression checklist

- Update the MCP tool discovery assertion in [test/mcp.test.mjs](test/mcp.test.mjs). Cover thread isolation, stale writes, concurrent edits during measurement, duplicate names, multiple pages, cycles, nested frames, locks and ancestor-plus-child movement. Confirm existing page drawing still works.
- Exercise immediate create then focus before the context debounce finishes. Test duplicate tabs sharing a resume credential, mismatched replies, shutdown with a pending command, timeout, disconnect, editing, pointer gestures and zero-sized viewports. Verify only the intended camera moves and no revision is created.
- In the bundled editor, compare wrap and remove with native geometry and reparenting for rotated and nested frames, multiline notes, degenerate arrow bounds, overlapping frames, clipped children and empty frames. Test internal, omitted, crossing and directly attached arrows. Check positions, rotations, sibling order, binding IDs and endpoints after live sync and reload.
- Run the server, lifecycle and browser suites. Check both colour schemes and the 5 MiB editor bundle limit. Document which operations need a live panel and refresh MCP tool discovery when shipping.

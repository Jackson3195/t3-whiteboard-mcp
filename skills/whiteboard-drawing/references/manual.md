# Manual drawing and editing

Use the connected `whiteboards` MCP. Keep the result editable in tldraw. For a board-only request, put the content on the board and keep the chat reply minimal.

For new flowcharts, steps, comparisons and sequences, follow the [fitted diagram guide](../SKILL.md). Use these details for manual layouts and existing content.

## Find the destination

- Check `board_list` for this conversation's saved boards and connected panels. Match an explicit board ID or name first, then the user's current board or selection. Resolve genuine ambiguity before writing. Pass the resolved `boardId` throughout. Omission often targets the separate `default` board.
- If a panel on that board or the inline context reports `unsaved: true`, ask the user to save before editing it. Preserve pending work. Avoid reloads and duplicate boards. For a synced selection, use `board_list` IDs and short summaries directly. If `selectionOverflow` is true, ask for a smaller selection. Never act on a truncated selection.
- Read only what you need. Use `board_read({boardId, scope:"selection", panelId})` for selection details, or filter by `shapeIds`, `frameId`, `pageId`, `type` or `search`. Filters imply compact. Follow `nextOffset` with `offset` when needed. Use unfiltered `compact:true` for whole-board placement and `frame_list` for frame structure.
- For a new board with content, use `board_draw` with `expectedRevision:0` to create and draw once. An existing ID will conflict. Use `board_open` for a named or empty board. Open a view only when requested.

## Compose a drawing

**Fit the frame to its contents.** Start with the final text at a readable size. Size labeled boxes first, place rows and connectors second, and determine the outer frame last. Preserve the user's full wording and font size unless asked to change them. Enlarging a frame alone cannot reveal a label clipped inside a rectangle.

- For multiline boxes, comparisons and dense text grids, follow [fit text and rows](fit-text.md). Run the bundled `scripts/fit-rows.mjs` helper before drawing. It measures the text offline and returns native drawing items and the required frame dimensions. Recompute after changing text or widths.
- Read [layout recipes](layouts.md) for sequence geometry, aligned phase notes, branching flows and example batches.

- Use `sequence` for messages over time, `notes` for a plan or matrix, and keyed `box` items with `connector` and `text` for flows or architecture. Match nearby styling. Give color one consistent meaning and keep labels meaningful without it.
- Reserve a clear rectangle in the destination parent's coordinates. Allow space for titles, arrow labels and expanding text. Compact text widths and note heights are unreliable. Prefer a vertical flow on a narrow panel. For a large system, separate concerns into named frames when useful.
- Send related items for one parent together in `board_draw({boardId, expectedRevision, items})`. Add `frameId` for frame-local coordinates or `pageId` on a multi-page canvas. Limit each batch to 500 **generated shapes**. Use `summary:true` unless you need the new IDs for wrapping or edits. Summary bounds exclude rendered text growth. To move existing work, use `board_move` with explicit `shapeIds` and parent-relative `dx` and `dy`. Reserve `board_update` for complete documents. Compact snapshots are rejected.
- Use the latest saved revision as `expectedRevision` and chain the returned revision into the next write. After a conflict or lost reply, check panel state and read back the saved result. Retry only missing work after resolving placement and ownership. If the outcome remains ambiguous, stop before duplicating work.

## Arrange existing shapes

- Use `board_layout` with `boardId`, `expectedRevision`, `mode` and **either** ordered sibling `shapeIds` or a `frameId`. The frame option arranges every direct child and resizes the frame with `padding` (default 40). A partial selection leaves its parent unchanged. Check for overflow and nearby unrelated content.
- For stickies use `grid` with optional `columns`, or `row` or `column`. For an existing comparison with headings, use `rows` to keep top edges within 12 px together and grow rectangles to matching heights. Use a clean panel for text fitting, standalone text and rotated shapes. A `saved` measurement only uses stored dimensions.
- For directed flows including retry loops use `flow-right` or `flow-down`. Include arrows and their targets. Start loose arrows straight with both tips within 24 px of their respective nodes. Layout separates parallel arrows and routes around selected cards. It can reroute its own curves. Check labels, crossings and unselected objects separately. Keep sequence diagrams intact. Never rearrange their messages or lifelines as a flow.
- Use `dryRun:true` to inspect a complex layout before applying it. Verify proposed bounds and connector positions. Apply once with the same revision and no dry run. For new text-heavy diagrams, measure first with the helper to avoid a clipped intermediate save.

## Edit or delete existing shapes

- Resolve the intended saved IDs from the selection or compact read. Use one `board_edit({boardId, expectedRevision, changes})` with one patch per shape, for example `{shapeId, text:"Done", color:"green"}`. Omit unchanged fields. Replacing text replaces the whole formatted label with plain text. Use `size` for native styles, `w,h` for geometric shapes and `dashed` for arrows or geometric shapes.
- Redirect an unbound arrow with `x1,y1` for its start or `x2,y2` for its end in parent coordinates. Compact `start` and `end` vectors are local to the arrow. Check `bindings` before changing endpoints or deleting connected shapes.
- Use `board_delete({boardId, expectedRevision, shapeIds})` only for requested removals. A container requires all descendants to be explicitly listed. Surviving groups need at least two members. Deleting an arrow removes its bindings and keeps its targets. If a surviving arrow blocks deletion, preserve it unless the user includes it in scope. Use `frame_remove` to unwrap.
- Both tools accept up to 500 distinct shape IDs per save. Check the returned IDs and revision. If the connected server lacks these tools, avoid replacing a whole document to simulate them.

## Work with frames

- **Wrap existing content** — In a clean connected panel, lay out the shapes in free space, draw them together, then pass their returned sibling `shapeIds` to `frame_create` with a name and `padding:40`. The editor measures the shapes. Omit rectangle and parent fields. For an existing selection, wrap the originals. Include whole groups and bound arrows with their targets only within the requested scope. Respect locks and rejected bindings.
- **Measured dimensions or no panel** — Compute the complete layout first. For a new page-level frame use `frame:{name,w,h}` on `board_draw` for automatic placement on v0.14+. When supplying explicit x and y, allow 160 px between stacked frames. For nesting, create a child with `frame_create` and draw into its `frameId`. Allow 40 px around the outermost content. The helper already includes that margin. Never use a sample frame size for different content without recalculating it.
- **Adjust** — Use `frame_update` for name, color or dimensions. Resizing keeps children at their current scale. Move a frame as one ID. Use `frame_remove` to unwrap and retain its contents.
- **Show** — `frame_focus({boardId, frameId, panelId})` changes the camera without saving. Focus and wrap need an idle, synced panel. Choose its `panelId` from `board_list` if several show the board. A failed focus does not undo a successful save.

## Open when requested

Use T3's right sidebar by default. For an explicit in-chat request or a host without preview tabs, use `board_open_inline`. A clean side panel follows saves automatically. An inline view needs a manual reload after remote changes.

1. Get the board's `board_open` result and check T3 `preview_status` before any preview action. Keep the single-use target private.
2. For a controllable tab matching `existingPath` in this conversation, call `preview_open({tabId, open:true})` without navigating.
3. Otherwise call `preview_open({target, reuseExistingTab:false, open:true})`, then **call `preview_open({tabId, open:true})` with the returned ID**. Omit the URL and target for this second call to dock the floating tab. Leave it open. A visible flag by itself cannot establish docking.

## Verify

Check the write result for the intended board, revision and generated IDs. For complex edits, verify membership and layout against the measured plan. Check label fit, separation between rows, arrow centers, and padding on all four sides including headings. Compact reads show stored geometry only. Distinguish saved content from a confirmed live view. For a partial success, say what was saved and which action remains.

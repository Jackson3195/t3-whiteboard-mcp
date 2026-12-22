---
name: whiteboard-drawing
description: Draw and organize editable code blocks, diagrams, flows, frames and sticky-note plans on a T3 Code tldraw whiteboard using the whiteboards MCP. Use for opening a board, automatic layout, fitting frames around text, fixing clipped labels, framing a selection or focusing a diagram. Skip for tldraw application development, Mermaid output and standalone images.
---

# Whiteboard drawing

Use the connected whiteboards MCP. For board-only requests keep chat minimal and leave views alone.

Check `board_list` for the intended board, revision and selection. Prefer an explicit destination, then the active board. Pass `boardId` throughout. Resolve ambiguity before writing. Wait for unsaved edits to be saved. Request a smaller selection on `selectionOverflow`. On conflict or a lost reply read the affected content before retrying. Never overwrite from a compact read.

## Live activity and targeted reads

On v0.13+, use `board_read` with `view:"graph"` and a frameId for flow edits. Edges are [from, to, label, arrowId]. When `patchable: false`, use individual shape tools for edits. For filenames, node keys or label snippets use `view:"preview"` with search. Fetch full shapes only as needed.

For longer work on an open board, add a short public `activity` label to the initial current frame or shapeIds read. Or send `board_activity` with boardId, state working, label and shapeIds (1–64) or zone {pageId,x,y,w,h}. Keep private reasoning and secrets out. Update the target when it changes and renew within 30 seconds. Finish with `board_activity` on the same board using state finish on success or clear on cancellation. For quick edits rely on automatic feedback. Leave the camera alone unless asked.

On v0.14 a targeted read without a revision highlights the section for 12 seconds. For longer work keep declaring and renewing activity. Check `board_list` for `activitySubscribed`, `activityVisible` and `outdated`. If sent is zero or a read returns `activityDelivery`, use its reason and action. For an outdated viewer ask the user to save drafts and reload the browser tab once. Never reload over a draft.

## Editing on v0.16+

- In one top-level frame, batch relative boxes, notes grids and code blocks in one `board_draw`. Each needs `relative:{"anchor":"shape:id","side":"rightOf"}` without x/y. Use `@1` for the first earlier item, `@2` for the second. Each grid reserves one area. Forward references, connectors and mixed coordinates require a different plan.
- For a user review, add `preview:true` to draw, edit or move for unbound standard cards inside one page frame. The user can Apply locally and Save. Never follow Dismiss with a write. For several frame stacks, use `board_repair` with explicit frame IDs.
- With a complete compact cache, `board_read` accepts `sinceRevision` and optionally the same frameId. Apply delta upserts and removals by ID, replace on full, reread on refresh. Check unrepresented for hidden changes. Never save the cache as a snapshot.
- Highlights follow unambiguous edits. Supply explicit lines if asked. On v0.15 changing line counts requires explicit lines.

## Editing and maintenance on v0.15+

- Check saved layout with `board_inspect`. Treat unmeasured shapes as unknown. For a specified aligned stack use `board_repair` with frameIds and expectedRevision. Default plan, mode preview for an on-canvas proposal, mode apply for one save. Never apply again after the user accepts locally.
- For one box, notes grid or code block use `board_draw` with item `relative:{"anchor":"shape:id","side":"rightOf"}` instead of x and y. The anchor must be in a page frame. Leave reflow off unless movement is intended.
- Patch flows around fixed code and stickies. For exact code changes send `board_edit` with `changes:[{"shapeId":"shape:id","replace":{"find":"old","replacement":"new"}}]`. Use unique literal context and check highlightLines on ambiguous replacements.

## Frame spacing

On v0.14+, omit both x and y to append new page frames in `board_diagram`, `board_draw.frame` or `frame_create`. For manual placement allow at least 160 canvas pixels above each frame for its title. To repair a stack, use `board_layout` with `mode:"space-frames"` and the affected unrotated page frame IDs in `shapeIds`. Include lower frames that need to move. Preview if other content is nearby.

Place beside a known page frame using `relative:{"anchor":"shape:id","side":"below"}` in `board_diagram`, `frame_create` or `board_draw.frame`. Other sides are above, leftOf and rightOf. Omit x and y. Use `fit:true` for manual framed batches. Preview growth near other frames with `dryRun:true`. When moving lower frames is intended, set `reflow:true` on frame_update, board_draw into a frame, a diagram patch or a code edit. Check moves and issues, then submit without dryRun. Keep unrelated columns fixed.

## Draw once

For new diagrams call `board_diagram` with `boardId`, `expectedRevision`, `frame` (name) and one `diagram` object. Use revision 0 only for a missing board. Add `pageId` on multi-page boards. Omit x and y to append below existing content. If complex shapes need a panel and none is open, use `board_read` and choose a clear x and y.

- Flowcharts use `{"nodes":{"a":"Enter","b":{"shape":"diamond","text":"Valid?"},"c":"Save"},"edges":[["a","b"],["b","c","Yes"],["b","a","Retry"]]}`. Use the entry edge first for a cycle. Keep branch labels short. The tool fits decisions and routes attached arrows. Try `"direction":"right"` for wordy branches or `ROUTE_BLOCKED`. Split dense graphs if necessary.
- Steps use `{"steps":["Open","Review","Save"]}`. Default direction is down. Use `"direction":"right"` for a horizontal chain.
- Comparisons use `{"columns":[{"heading":"Evidence"},{"heading":"Decision"}],"rows":[["Tests passed","Ship"]],"arrows":true}`. Optional title, subtitle and per-column width and color.
- Sequences use the following pattern. Messages use participant names, with a fourth value of true for replies. Omit workstreams and notes for a plain sequence. Use null to skip a sticky without shifting columns.

```json
{"boardId":"orders","expectedRevision":0,"frame":"Order lookup","diagram":{"participants":["App","API"],"workstreams":["Mobile","Backend"],"phases":[{"name":"Load","messages":[["App","API","GET /orders"],["API","App","Orders",true]],"notes":["Render results","Fetch orders"]}]}}
```

Preserve wording. The tool fits the frame around measured text and aligns phase notes. Keep each sticky within 180 characters and each save within 500 shapes including the frame. Check the returned revision, frameId, bounds and count.

## Extend a flow or show code

For an existing flow use `board_diagram` with the saved revision, `frameId` and `patch`, e.g. `{"addNodes":{"lock":"Lock account"},"addEdges":[["failure","lock","Three attempts"]]}`. Use `board_read` filtered by frame for nodeKey or shape IDs. Use IDs for legacy or ambiguous nodes. `relabel` maps references to new text. `removeEdges` takes arrow IDs. `removeNodes` also deletes incident arrows. Preview destructive changes with top-level `dryRun:true`. On blocked routes leave manual placements intact.

For source use a `board_draw` item like `{"type":"code","language":"typescript","x":40,"y":40,"code":"const id = 1;" }`. Preserve whitespace. Optional filename, lineNumbers and one-based highlightLines. Edit with `board_edit` using code. Use plaintext for unsupported languages.

## Other work

Use `board_draw` for manual layouts. Give boxes unique keys and add `{"type":"connector","from":"a","to":"b"}` in the same batch. For custom geometry check `dryRun:true` before saving. Warnings are estimates. Use zero-based shape indexes in `examples`. For clipped notes, set `height` to the largest `suggestedNoteHeights` value for that grid, allow room below and check again. Omit dryRun to save. Use `board_edit` for changes and `board_layout` for existing layouts. See [manual drawing and editing](references/manual.md) for selection, deletion, advanced layouts, frames, older servers and offline fitting.

## Show only when requested

Open the right sidebar by default. Call `board_open`, check `preview_status`, and follow the returned docking instructions. Keep the target private. Dock a matching controllable tab with `preview_open({tabId,open:true})`. For a new tab first use `preview_open({target,reuseExistingTab:false,open:true})`, then dock by tabId without a target. Leave it open. Use `board_open_inline` for explicit in-chat requests.

Focus a saved frame with `frame_focus` on an idle, synced panel. Supply panelId if multiple panels match. A focus failure leaves the save intact. Never draw again just to retry focus.

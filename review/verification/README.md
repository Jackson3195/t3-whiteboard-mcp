# How to verify drawing fixes

Run the release suites separately. They exercise real tldraw rendering in Chromium with disposable boards. The numbered checks use the shipping MCP tools. Hand-spaced controls still use the [experiment](../v010/lab.mjs). The editor, store, revision checks and focus command come from the existing app. Nothing connects to a live user board.

## Run from the project root

Use the same Node and Chromium setup as the existing editor tests. Build the editor after changing browser code. Set `CHROMIUM_PATH` if the local Brave or Playwright browser is unavailable.

```sh
npm run build:editor
node --test --test-concurrency=1 --test-name-pattern='^control' review/verification/v0*.mjs
node --test review/verification/v010.mjs
node --test review/verification/v011.mjs
node --test test/v012.test.mjs review/verification/v012.mjs
```

Each command is independent. A failing assertion exits nonzero. All suites must pass. Run `npm run test:diagram` to build the panel and run all three with the diagram server tests. The browser suites are outside the server test glob. To run a specific check, for example, use `node --test --test-name-pattern='10[.]4' review/verification/v010.mjs`. Failing browser cases save a screenshot in `.build/verification/` under the fixture name. Running the same fixture again removes that screenshot.

## What counts as fixed

1. Reproduce the specific failure on the old build. Check the assertion and screenshot. A missing browser, stale bundle, missing label, exception or timeout is not evidence of the intended failure.
2. Run the same case on the candidate with its original content, dimensions, node order and viewport. Do not apply the hand-spaced controls to the candidate. Keep the controls passing.
3. Require the relevant numbered checks and the release suite to pass without skipping, weakening or updating expected results to match the output. Keep the original v0.9 tests passing.
4. As each feature lands, replace the experimental call at the test boundary with its shipping MCP operation. Use the same measurements against its output. A passing spike alone does not verify a release. Confirm the panel result on a fresh build and after reload.

The [browser checks](render.mjs) wait for the saved revision, fonts and animation frames. They inspect text runs using DOM ranges and sample rendered SVG shafts at intervals of at most half a CSS pixel. Shape records alone can miss clipping, transformed paths and overlays. The fixtures check the requested wording, native shape types, frame membership, source font sizes, expected edges and binding targets. The tests fail if an implementation hides the problem by dropping a tested label or arrow. The tested sizes are specific to these fixtures.

## v0.10

| Case | Trigger | Required result |
| --- | --- | --- |
| 10.1 | A long sentence in a flow rectangle | Every rendered line stays inside the rectangle, both boxes stay separate and within the frame, and the edge still connects the original nodes. |
| 10.2 | Two consecutive phases, each with a 178-character note | Every line stays inside its own sticky. No note overlaps another shape. Both rows retain their original notes, aligned to their phase centers within one screen pixel. |
| 10.3a–b | “Mobile application” next to “API”, then “Backend services” | Headings stay separate and inside the frame. Each sits above its column. The short second heading isolates the overlap from the frame overflow. |
| 10.4 | Create a bound retry graph, move a source 65 board units, reload | All eight bindings retain their correct endpoints. The rendered arrow moves with the card and stays attached. Save stays disabled, selection reads succeed, the agent can move without a manual save and only the two intended revisions are written. |

The additional 10.5 case checks long comparison rows, equal heights, native bindings and text fit after reload.

The old stacking-order control deliberately disables normalization. It must reproduce an enabled Save button and an unsaved-edit rejection. It is a detector check, not a successful fix. If tldraw itself changes that behavior, reassess the control with evidence.

## v0.11

| Case | Trigger | Required result |
| --- | --- | --- |
| 11.1a–b | A→B→C with A→C, then a return across a three-way branch | Neither rendered shaft nor label hits an unrelated card. The route stays inside the frame. |
| 11.2a–b | Two edges with the same endpoints, then two nested returns | Parallel midpoints have clearance for the stroke widths. Label rectangles do not intersect. Every original edge and label remains. |
| 11.3 | Long question inside a diamond | Every corner of each rendered line stays within the sloping edges. An enclosing rectangular box is insufficient. |
| 11.4a–c | An arrow through a third card, valid cards of different widths, and a label-only collision | The checker warns on both real collisions and returns no warnings after moving the obstacle. Mixed widths work without an exception. The label-only test independently confirms the shaft is clear. |
| 11.5 | All 24 orderings of the same four login nodes, with edge order fixed | Canonical card geometry and connector endpoints and bends match across all permutations. Compare by logical node identity, excluding generated IDs and stacking indexes. |
| 11.6 | Focus the same 20-shape TODO frame at widths 600, 800, 1080 and 1440 px, height 760 px | All content remains within the visible canvas and clear of the measured palette, menus and toolbars. No manual zoom or corrective wheel events. The 600 px case is the unobstructed control. |
| 11.7 | Append below multiline text and a note | Measure the occupied area in the panel and preserve the original records. |
| 11.8 | Horizontal retry graph with a long label and a decision | Check every line, binding and route before and after reload. |
| 11.9 | A 177-character sticky | The default height triggers a warning. The suggested height fits all lines before and after reload. |
| 11.10 | Payment accepted and declined | Both labeled paths stay straight and clear. |
| 11.11 | Six vertical steps | The frame title stays on the canvas and clear of controls. |
| 11.12 | A long decision | The diamond wraps at word boundaries and preserves every word. |
| 11.13 | Eight-node graph with mixed card sizes | The rendered label clears the neighboring card after tldraw trims the ends. |

## Limits

The browser fixtures cover axis-aligned cards and the current tldraw SVG and text markup. They do not establish correctness for arbitrary rotations, custom shapes, every possible graph, device or screen size. The focus checks cover visibility rather than a minimum comfortable reading size. Numbered layout cases inspect both initial display and reload when initial assertions pass. The validator and node-order checks run directly on their respective outputs.

## v0.12

- 12.1 adds a branch and a return edge. Verify exact endpoints, fit, routes and a clean panel before and after reload.
- 12.2 refits a decision that would obstruct the existing Retry curve. Check all rendered lines, labels and paths after rerouting.
- 12.3 renders TypeScript with a literal script tag in a comment, checks token colors, highlighted lines, PNG download and exact clipboard source, then edits and reloads.
- 12.4 creates code from the toolbar and switches all supported languages before saving.
- 12.5 checks that Retry stays clear of every unrelated card in both flow directions and that the login step stays first.
- 12.6 tries the ellipse style on a code block and verifies that it still saves and reloads as a rectangular code block.
- The server suite checks dry runs, stable existing records, removal, old shape IDs, copied keys, locks, conflicts, drafts during measurement, cross-frame bindings and blocked fits.

## v0.13

Build the editor first. Run `node --test test/v013.test.mjs test/mcp.test.mjs` and `node --test --test-name-pattern=activity test/editor.browser.mjs`. These checks exercise the shipping implementations. They cover readable graph references, preview filters, selection of a keyed card, late join, disconnect, expiry, revision conflicts, draft protection, explicit jump and a 360 px toolbar. The original experimental code is separate from these release checks.

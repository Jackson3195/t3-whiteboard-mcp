# Getting from a prompt to an editable whiteboard faster

## v0.15 code replacements

After building the editor, run `npm run benchmark:edit`. The benchmark edits one line of a 101-line TypeScript block through the actual MCP handlers in a disposable board. It rotates four paths over 20 measured rounds after two warmups. Per-call samples and aggregate medians and p95 values are written to `.build/benchmark-edit/benchmark.json`. Verification checks the saved source, revision, rendered line and clean panel.

| Path | Calls | Mean input bytes | Median save | Median verified |
| --- | ---: | ---: | ---: | ---: |
| Full edit with known source | 1 | 4113 | 1.08 ms | 50.00 ms |
| Replace known substring | 1 | 169 | 1.10 ms | 51.30 ms |
| Read then full edit | 2 | 4176 | 1.41 ms | 49.96 ms |
| Read then replace | 2 | 232 | 1.34 ms | 50.17 ms |

The smaller edit saves about 96% of request bytes when both paths already have the necessary text. It saves a read when only the exact target substring is known. Input bytes exclude transport envelopes. The timings include no model generation, tool discovery or launch time. Browser checks wait for paint and do not establish an end-to-end speed gain.

## v0.12 editing measurements

`npm run benchmark:flow` now extends each login flow with a Lock account branch. It checks the original card records for changes and verifies all routes and labels in the panel. All 20 measured patches passed after one warmup. Each patch used one write and a known frame ID. Discovering an unknown node or frame can require an extra read.

| Prepared request | Bytes excluding board ID | Median save | p95 save | Median through browser checks | p95 through checks |
| --- | ---: | ---: | ---: | ---: | ---: |
| Create login flow | 310 | 6.09 ms | 11.61 ms | 108.61 ms | 127.52 ms |
| Add Lock account | 156 | 2.35 ms | 3.66 ms | 78.00 ms | 81.10 ms |

These are different operations. The timings exclude model reasoning, panel launch and T3 docking. The earlier version had no equivalent in-place patch operation.

## v0.11 flowchart measurements

Run `npm run build:editor` and `npm run benchmark:flow`. The [flow benchmark](flow-benchmark.mjs) uses 20 fresh disposable boards after one warmup. A prepared login request takes 310 UTF-8 JSON bytes excluding the board ID. Each trial makes a single revision, focuses the saved frame, reads the live DOM and checks text fit, bindings, paths and labels. A failed assertion stops the run.

The median time to save was 6.43 ms (p95 10.77 ms). Through the browser checks the median was 109.35 ms (p95 110.65 ms). The harness uses an in-process MCP session with a real Chromium panel. These measurements exclude model reasoning, panel launch and T3 docking. The v0.10 sequence benchmark below measures a different task.

## v0.10 measurements

The benchmark rotates four workflows over 20 measured rounds each after one warmup. Each lists boards, draws the same TODO sequence and notes, then focuses the frame. The time includes waiting for the four notes, a frame heading, the request label and two animation frames. Cleanup reads verify 20 saved children outside the timer. Write counts come from the saved revision change. Geometry and text fit are tested separately by `npm run test:diagram`.

| Workflow | Calls | Writes | Median input bytes | Median result bytes | Median display time | p95 display time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Draw then wrap | 4 | 2 | 1,612 | 1,263 | 55.95 ms | 71.25 ms |
| Explicit frame then draw | 4 | 2 | 1,070 | 770 | 52.41 ms | 67.57 ms |
| `board_draw` with `frame` | 3 | 1 | 999 | 624 | 38.87 ms | 54.89 ms |
| `board_diagram` | 3 | 1 | 556 | 597 | 52.79 ms | 67.23 ms |

Both single-write workflows include an already open panel. The manual one uses prepared coordinates and dimensions. Each manual draw requests a summary unless wrapping needs shape IDs. The fitted workflow takes 44% fewer input bytes and computes placement and text sizes. Its median display time was longer in this run. Display timings vary with animation frame scheduling. These results do not establish faster drawing or model reasoning.

The fitted write alone took 2.04 ms at the median and 2.82 ms at p95 with the panel. In 20 additional calls with a fresh offline Chromium process and a new board each time, the write took 388.32 ms at the median and 415.66 ms at p95. These calls include board creation and browser startup and shutdown. The `board_diagram` tool definition occupied 3,136 JSON bytes. Tool discovery, model authoring and T3 docking are outside the timed loop.

## v0.9 measurements

Run `npm run build:editor` followed by `npm run benchmark`. The harness starts an isolated local service, stdio client and Chromium panel. It stops on a failed tool call with no automatic retries. Sizes count JSON arguments and structured results once, excluding the duplicated text response and transport envelopes.

On a 500-box fixture, a filtered single-shape read returned 303 bytes and a draw summary returned 137 bytes. The unfiltered compact read and full list of created IDs used 88,598 and 15,069 bytes respectively. Filtering still reads the saved document on the server. The reduction is in the content the agent receives.

For the already open TODO panel, 20 measured trials using an explicit frame gave a median 21.2 ms to the first animation frame containing an in-viewport shape other than the frame, and 41.2 ms through the expected DOM markers and two animation frames. The latter checks the four stickies, frame heading and request label. These are local rendering indicators. They exclude model time and do not establish an end-to-end speedup or verify visual correctness.

## Original review and baseline before v0.9

The first change to test is letting the tool create a framed sequence diagram and its implementation notes in one write. Today the model has to reconstruct geometry the server already knows, then pass generated IDs through another request. Keep the existing shape tools for fine adjustments.

## Review conclusions

Claude Opus 5.5 and GPT-6.3 Astra independently reviewed the agent workflow, server and drawing tools. Their common recommendation was to pass the content and relationships once and let the program handle placement, IDs and sizing. The benchmark below is a separate measurement. Neither reviewer measured model inference.

| Request | Avoidable work today | Proposed behavior |
| --- | --- | --- |
| Framed TODO sequence and plan | Look up formulas, compute positions, send the same generated IDs back for wrapping | Send participants, messages, phase notes and a frame name together |
| Branching flow | Place every box and arrow tip, then infer which nodes the tips refer to | Send named nodes and edges, reuse the graph for future rearrangements |
| Edit one selected sticky | Sometimes read the entire board to identify the selection | Return a bounded selection summary with the current revision |
| Compare long paragraphs | Launch a browser, transfer the expanded geometry back through the model | Accept the rows once, fit their text and return final bounds |

### Protect drafts before reducing checks

Start with the draft and selection safeguards in section 2. Some callers currently depend on remote writes succeeding while a draft is open. The [live sync test](../test/editor.browser.mjs) explicitly covers this conflict. Distinguish agent writes from the panel's own saves, keep the conflict recovery test for races, and test a second tab becoming dirty mid-operation. A reported clean panel is an advisory signal. Retain the server's atomic revision check.

## What the timings establish

I ran [the benchmark](benchmark.mjs) on a Mac with Node 22.24.0 and Brave, using a disposable home, SQLite database, actual stdio connector, local server and a headless panel. The input was the [two-phase TODO example](../skills/whiteboard-drawing/references/layouts.md) with 20 shapes and a frame. Both strategies used the same clean, connected panel. Each trial began with an empty page and a saved board. Cleanup was outside the timed interval. There were 20 trials per strategy after warmup, alternating which strategy ran first.

| Measured stage | Draw then wrap, median / p95 | Fixed frame first, median / p95 |
| --- | ---: | ---: |
| List boards | 0.51 / 0.84 ms | 0.51 / 0.62 ms |
| Draw 20 shapes | 1.24 / 1.66 ms | 1.11 / 1.34 ms |
| Create frame | 14.66 / 26.22 ms | 0.96 / 1.26 ms |
| Focus | 13.99 / 25.01 ms | 17.81 / 34.90 ms |
| Start through focus acknowledgement | 31.20 / 52.29 ms | 20.40 / 37.34 ms |
| Start through DOM check and two animation frames | 57.92 / 86.15 ms | 41.06 / 71.70 ms |
| Total argument JSON per trial | 1,610 / 1,612 bytes | 1,053 / 1,055 bytes |

The DOM check requires a frame heading, four notes and a message label. It approximates readiness, without verifying individual pixels. Precomputed dimensions work for this example. Using guessed dimensions on variable text risks clipping. One cold connector and tools discovery took 62 ms. One page navigation to a mounted canvas took 510 ms in an already running browser. The offline text-fitting CLI launched a new browser each time, taking a median 570 ms across five runs for a two-row example. Its 432-byte input became 939 bytes of positions and shapes.

These are machine timings for prepared arguments. They exclude model inference, tool approval, network transit to the model and T3 tab docking. Calls can be chained within one agent action. Counting calls or JSON bytes alone cannot establish end-to-end speedup.

### What scales with the board

| Saved boxes | Draw result | Compact read | Full read | One text edit, median |
| ---: | ---: | ---: | ---: | ---: |
| 20 | 668 B | 3,584 B | 11,843 B | 0.60 ms |
| 100 | 3,069 B | 17,638 B | 55,296 B | 0.86 ms |
| 500 | 15,069 B | 88,598 B | 273,457 B | 2.62 ms |

These are serialized structured results once, for boxes labelled Task 0, Task 1 and so on, without a connected panel. The MCP [response helper](../server/session.mjs) also puts a string copy in text. The host may choose one representation. The full 18-tool catalog was about 20 KB, but deferred tool discovery can expose only a subset. Measure the actual instructions and results received by each provider before optimizing the catalog or removing compatibility fields.

## Recommended work in order

### 1. Put the routine drawing decisions in code

- Start with the existing [sequence renderer](../server/draw.mjs). It already calculates phase heights. Add optional workstream headings and notes on each phase. Use one calculation for participant positions, notes, row heights and total bounds. Handle missing cells without shifting column colors. Measure text that may wrap before finalizing row heights.
- Support a new enclosing frame and an optional focus request in the same operation. Use the existing page or parent frame rules. Choose free space deterministically when reliable bounds exist. Return a specific placement or measurement request if needed. Never silently overwrite or overlap an existing drawing to save a call.
- Stage all records, validate limits and commit once against the supplied revision. Return board ID, new revision, frame ID, count, bounds and focus status. Keep per-shape IDs available on demand. Report a focus failure separately so the agent can retry just the camera action.
- Keep the board check when context is missing or ambiguous. An explicit create-only revision of zero could avoid opening an empty board and issuing a tab credential for board-only work. Test two simultaneous creates, invalid input leaving no board, and lost responses. Confirm saved state before retrying a write.

[The benchmark](benchmark.mjs) expands a 629-byte example input including focus intent into exactly the same drawing items as the existing recipe. This is a proposed input format, not a deployed MCP tool. It omits positions, per-item styles supplied by defaults and the list of 20 generated IDs. Compared with the measured wrapping workflow it would require about 61% fewer argument bytes, or 40% fewer than the pre-sized frame route. With a board check, aim for two calls and one revision instead of four calls and two revisions. The example assumes a clear page and short labels. The proof covers item expansion only.

### 2. Make common edits cheap and safe

- For clear selections, use the IDs already provided by the panel and send a single edit. Add scoped reads by IDs or frame for requests requiring the current text. Include the page, revision, parent, locks, relevant bindings and effective sizes. Report pagination explicitly. Keep full snapshots for editor loading and history.
- [The panel](../editor/panel.js) truncates selected IDs at 500. Include total count and overflow status. Refuse an operation on the whole selection when the ID list is incomplete.
- In an isolated fixture reporting a dirty panel, draw, move and explicit frame creation each committed while edit, delete and layout rejected. A new commit can leave the local draft facing a revision conflict. Recheck pending edits for agent writes immediately before commit, including after awaited measurements. Preserve the editor's own Save path and the revision check.
- A compact result passed as a replacement snapshot was accepted in an isolated board. Further drawing failed because the current revision lacked a valid document. Reject that shape of input before saving. Preserve the earlier revisions, valid empty documents and supported migrations. Keep snapshot replacement out of routine drawing instructions.

### 3. Extend the idea to flows and comparison cards

- For a flow, accept short unique keys, labels and relationships. Reuse [layer placement](../shared/layout.mjs) and [routing](../shared/connectors.mjs) with explicit edge endpoints. Creating coordinates just to infer the same graph within 24 px is avoidable. Test branches, repeated labels, parallel links, skipped layers and cycles. Existing routing checks cards and separates parallel paths. It does not guarantee clearance for all arrow labels, bound curves or unrelated crossings.
- Opus moved a target 60 px and the loose arrow stayed behind. Layout could no longer infer the endpoint. For new flows, test native bindings against routing, frame wrapping, unwrapping and movement before enabling them by default. Leave sequence lifelines and existing hand-placed arrows alone. Today flow layout rejects cycles. Start with a clear error for unsupported loops, then test routing back to an earlier step.
- Opus reproduced clipped text after replacing a short box label. Let an edit request reflow and frame growth together. When the panel cannot measure, surface an explicit fit warning. Include a narrow-sidebar readability test as well as bounds checks. At 32% zoom an 18 px label appears about 6 px tall. A stacked plan or focused phase can be more legible than fitting the whole canvas.
- For a comparison table, accept the rows once. Reuse [the existing text measurement rules](../skills/whiteboard-drawing/scripts/fit-rows.mjs) inside a clean connected panel where possible. Keep the offline route for headless work. Preserve line breaks, columns, frame margins and explicit error handling when accurate measurement is unavailable.
- Keep the most common decisions and one example at the top of [the drawing skill](../skills/whiteboard-drawing/SKILL.md). Defer opening instructions, detailed arithmetic, recovery and editing recipes until applicable. For clients that support chaining, forward IDs programmatically today. Never ask the model to retype a large array if the tool runner can pass it directly.
- Opus reported that its Claude session lacked the optional Codex skill. Put a short route to the right tool, measurement constraints and the unsaved-work rule in MCP instructions and tool descriptions. Verify discovery from fresh Claude, Codex and Gemini sessions without a skill installed. Keep the raw shapes API available. Adding many specialist tools could increase discovery costs.

### Team setup

The [install guide](../INSTALL.md) covers a source build. The [setup script](../scripts/setup.mjs) generates a per-machine plist. Starting the agent, registering the connector and linking the optional Codex skill are separate. A repeatable setup and status check would help new teammates diagnose a missing helper, connector, panel or skill. This affects first use. Treat packaging as separate from the drawing speed work.

### 4. Measure the part the user experiences

Test the same prompts with each provider, controlling model settings, starting board and panel state. Include a new board, a framed TODO sequence with uneven phases, a branching flow, a long two-column comparison, a one-sticky edit on a 500-shape board, and a request against a dirty tab. Separate warm panel, cold sidebar and board-only trials.

Record elapsed time from user submission to first tool, first saved meaningful content and first correct visible result. Count model turns, input/output tokens where available, calls, retries, revisions and manual corrections. Report median and p95 separately per provider, with failures included. Use at least 20 trials per case as an initial baseline. Require correct board, no dropped text or unintended edits, no clipping on the fixtures, repeatable layout and intact history. Set the initial performance goal at 30% lower median prompt-to-correct-drawing time with no regression in correctness. This target remains unmeasured.

T3 controls sidebar docking. A new tab currently needs the status check and two reveals described by [the panel implementation](../server/panel.mjs). Keep opening separate from board-only work. Do not claim the sidebar is docked from a save acknowledgement. Reuse existing tabs when requested. Prioritize removing extra model decisions ahead of SQLite or rendering changes. Revisit full-snapshot sync and storage growth with larger, media-heavy documents.

## Reproduce

From the checkout with dependencies installed and the editor built, run `node review/benchmark.mjs`. The benchmark uses Brave if installed, otherwise Playwright Chromium or the executable specified by `CHROMIUM_PATH`. It creates an isolated server and removes its temporary data at exit. The benchmark does not touch the user's boards or restart the shared service.

## v0.16 placement benchmarks

Build the editor first. Run `npm run benchmark:placement` to rotate three paths on disposable boards in Chromium. Each gets two warm-ups and 20 measured attempts. The clock starts with the prepared task and ends after checking the saved revision count, existing records, exact new positions, visible labels and clean viewer. See `.build/placement/warm.json` for calls, bytes, timings, failures, median and p95. The absolute path knows geometry. Single relative draws rely on returned IDs. The batch uses earlier item references. These timings exclude model generation.

For authored trials, give a fresh agent this task and record its submission timestamp in ISO format. Alternate absolute and batch paths. Supply the same board details and the matching input schema.

> Return a JSON array of three box items in order. Place Check policy (240×95) right of Intake, Queue (240×85) below Check policy, and Send (180×85) right of Queue. Align leading edges. Leave 40 units between cards. Intake starts at (48,54) and measures 190×82. A reserved card at (292,44) measures 206×140. Skip it with 40 clearance. Use text, type, w and h plus the chosen positioning fields.

For absolute use x and y. For batch use relative with anchor seed for Intake, @1 or @2 for the preceding boxes and side rightOf or below. Pipe the response to `node review/placement-benchmark.mjs --agent batch MODEL REQUESTED_AT_ISO` or replace batch with absolute. The harness supplies the frame, revision and actual seed ID. Run `npm run benchmark:placement -- --summary` to group recorded attempts by model and path. Use a fresh output directory per experiment. The JSONL log retains invalid submissions and records the wall time from the supplied timestamp through fresh viewer setup and correctness checks. Percentiles use successes only. Always report failure counts alongside them. Run at least 20 independent attempts per path before making speed claims. This measures the chosen harness, including time to pipe the answer. T3 docking and native tool discovery are separate.

# v0.10 drawing experiments

**Recommendation** — Build automatic frames, native bindings and short semantic diagrams first. Measure labels before placing content. Keep general graph routing and automatic layout approval out of the first release until the failure cases below pass.

[Interactive comparison](evidence/whiteboard-trials.html) · [Paired measurements](evidence/results.json) · [Independent rerun](evidence/opus/rerun.json) · [Extra controls](evidence/controls.json)

Use the [v0.10 and v0.11 regression checks](../verification/README.md) to verify fixes against these failures. The exploratory runner alone can complete successfully while known bugs remain.

## What changed in the experiment

The prototype accepts diagram content in a local adapter. It prepares a document in memory and commits through the existing revision-checked MCP session. No new tool was registered. The adapter runs in the test process, so these experiments do not measure transfer of a full document through an agent. A production handler should keep staging inside the service, enforce all write guards, reject stale revisions and return a small receipt. Focus should remain optional and report its own failure without replaying a save.

All trials used disposable SQLite stores, the built v0.9 tldraw panel and headless Chromium. The runner completed each baseline and candidate pair in order. Opus 5.5 independently reran all 11 in sequence, inspected results, and authored an additional pair. Two of its extra untimed probes initially ran concurrently. We reran all three probe scripts sequentially. The experiments leave the installed app, skill, live database and v0.9 package untouched.

## Decisions by behavior

| # | Behavior | v0.9 baseline | Prototype and decision |
|---|---|---|---|
| 1 | Semantic input | Five explicitly placed shapes cost 301 bytes. | Three step labels cost 48 bytes with the same editable geometry. **Build** for short chains, integrating the bindings from 4. The chain alone still uses loose arrows. |
| 2 | Frame creation | Creating the rectangle and drawing inside it takes two revisions. | **Build.** One revision produced the same 880 × 160 frame with five children. A zero-length connector left no empty frame. A competing save rejected the staged commit. This tests a known layout, not arbitrary selection wrapping. |
| 3 | Automatic text fitting | The existing helper fits four multiline labels, including a long identifier, with two writes. | **Reuse** the helper internally. The smallest rendered margin was 20 px in both. One write, same fit. One cold browser launch took about 0.4 s on each route. Flow and sticky labels still need their own measurement. |
| 4 | Native bindings | Moving a destination down 110 board units detached its arrow. Flow layout could no longer infer its endpoint. | **Build.** Two bindings kept the endpoint attached through reload and layout preview. Rendered end gap after reload was 23 vs 134 screen pixels. A separate source move also succeeded. |
| 5 | Sequence with aligned notes | The agent supplies phase offsets, heading positions, sticky coordinates and frame dimensions. | **Build with measured text.** Both drawings had 20 matching shape types, positions and properties, a 1760 × 624 frame and sticky centers at 216 and 456. The first empty slot preserved the second column color. [Long headings](evidence/edges/seq-head.png) overlapped by about 46 screen pixels and [178-character notes](evidence/edges/seq-long.png) overflowed. Phase height must account for the tallest measured note. |
| 6 | Flowcharts | Manual rectangles and loose arrows can show a loop, but flow layout rejects cycles. | **Hold general routing.** A [login retry](evidence/6-after.png) worked with one diamond and eight bindings. Assigning each arrow just above its higher endpoint prevented an [unsolicited dirty state](evidence/6-initial.png). Skip edges, multiple returns, long text and node-order changes still fail. |
| 7 | Smart placement | A forced origin overlaps two cards. A careful read and manual placement avoid both. | **Limit to measured obstacles.** The control reproduced the same safe frame at (0, 210) with one write instead of two. Original cards stayed unchanged. The placement function handles unrotated boxes and frames only. It is separate from sequence generation. |
| 8 | Automatic focus | A distant append was [offscreen](evidence/8-unfocused.png). Manual focus brought six headings and notes into view, two under the palette at 1080 px. | **Prototype a panel command.** Simulated wheel input brought palette collisions to zero at 800, 1080 and 1440 px. At 600 px none were covered initially. This tested visibility of six items only. Implement usable-viewport bounds and a minimum readable zoom. Skip busy panels. |
| 9 | Layout validation | [A bad batch](evidence/9-before.png) saved a clipped label, overlapping cards and an unresolved arrow. | **Advisory only.** All three planted problems were flagged before saving. A clean control passed. An arrow through a third card got no warning, and mixed widths are unsupported. Text warnings currently use conservative dimensions. |
| 10 | Shorter guidance | The general skill and layout guide occupy 14,909 UTF-8 bytes. | **Add a shortcut** after the tool exists. [The candidate](quick-guide.md) uses 1,251 bytes for narrower coverage. Both fixtures retained 17 text labels. Keep the full guide for unsupported requests. File size is not an inference measurement. |
| 11 | Time to a correct drawing | The model-authored Orders pilot reached a validated board in 8.44 s. The scripted TODO median was 84.08 ms. | **Repeat before claiming speed.** Opus took 5.93 s in the second pilot. Scripted median was 83.69 ms. The strongest evidence is less input and one fewer write. |

## Performance and correctness

Both Opus submissions passed on the first try. The independent comparison of the two Orders inputs found the same frame bounds and every child position, type and property. The timer starts when the exercise is issued. It includes receiving the task, reading guides, authoring JSON, launching the harness, drawing, checking the saved content and applying the same camera correction. It excludes initial conversation startup, T3 docking and image capture. Authoring wall time includes tool round trips.

| Orders pilot | [Before](evidence/opus/before.json) | [After](evidence/opus/after.json) |
|---|---:|---:|
| Submitted JSON | 817 bytes | 393 bytes |
| Time through JSON submission | 6.888 s | 4.421 s |
| Local drawing and render time | 85.01 ms | 83.54 ms |
| Total through validation | 8.440 s | 5.926 s |
| First attempt | [Pass](evidence/opus/before.png) | [Pass](evidence/opus/after.png) |

The 30% wall-time reduction is one observation. Opus saw the same task twice, always baseline first, and the baseline resembled the existing recipe. The 50% time goal remains unproven. The 60% token reduction goal was not measured. UTF-8 bytes and token counts are different metrics. Repeat with new matched prompts in fresh contexts, counterbalance order and track retries, clipping, actual tokens, first visible content and first correct output.

The scripted benchmark uses a separate TODO fixture. Each route had one discarded warmup and ten recorded trials in fresh open panels. The timer runs from prepared input through focus, the revision marker, fonts and two animation frames. It excludes later assertions. The two runs used 862 and 444 bytes of logical content, excluding board ID, revision, routing and focus. Opus reproduced medians of 83.89 and 83.53 ms. Neither run establishes a meaningful renderer speedup.

The initial runner's request counts describe the proposed interface. A [separate instrumented control](controls.mjs) captured the actual drawing calls. v0.9 called frame_create, board_draw and frame_focus. The prototype issued board_update and frame_focus. A single external tool call remains a design goal. The add-only prototype does not exercise all production edit, lock, disconnect or multi-panel cases.

## Blocking examples

- [Skip edge through a card](evidence/edges/flow-skip.png) and [return path through another branch](evidence/edges/flow-wideBack.png). Check rendered paths against unrelated shapes.
- [Parallel labels](evidence/edges/flow-dup.png) and [two return labels](evidence/edges/flow-twoBack.png). Reserve separate lanes and measure label bounds. A path-only collision check missed a label touching the decision in the [baseline](evidence/6-before.png).
- [Long rectangle and diamond text](evidence/edges/flow-long.png). Use each shape's available interior. Preserve text and font size.
- [Reordered nodes](evidence/edges/flow-reordered.png). Specify an entry node for cycles or require stable ranking independent of object order.
- [Additional observations](evidence/edges/misc.log) include a missing warning, an oversized-note rejection, a stale write rejection, movement and viewport checks. The probe logs deliberately include negative results.

## Reproduce

Use the checkout's existing browser setup. Run from the root. The full replay takes about 30 seconds locally. Use a temporary output path to preserve the original measurements.

```sh
npm run build:editor
out=$(mktemp -d /tmp/whiteboard-trials.XXXXXX)
SPIKE_OUT="$out" node review/v010/run.mjs
node review/v010/controls.mjs
project="$PWD"
for case in flow misc note
do
  (cd "$out" && node "$project/review/v010/probes/$case.mjs")
done
```

For a new paired agent exercise, set PILOT_DIR to a fresh directory. Run `node review/v010/pilot.mjs start before`, then send the agent's answer via stdin to `node review/v010/pilot.mjs submit before`. Repeat using `after`. Use another fresh directory for a reversed order. The replay page is a record of this run. Its captions and pilot results are specific to the saved evidence.

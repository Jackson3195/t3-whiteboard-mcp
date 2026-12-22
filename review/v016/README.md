# Whiteboard v0.16 experiments

[Interactive playback](playback.html) · [Measured comparisons](evidence/results.json) · [Boundary cases](evidence/limits.json) · [Timed prompts and submissions](evidence/pilot.json) · [Independent Opus 5.6 High probes](evidence/opus)

**Decision** — prioritise atomic relative batches, followed by shared code highlight handling. Keep repair conservative and previews local. Limit incremental reads to callers with a compatible cache. Repeat the prompt pilot before setting a latency target.

The repeated P0 entry was counted once. These six experiments use disposable boards. No production tools, live service or installer were changed. The lab builds both sides from v0.15 commit `f40dbed`, connects an in-process MCP session to SQLite and a headless Chromium panel over WebSocket, and applies experimental code only to the second build. The screenshots use a fixed camera with tldraw chrome hidden. The fixtures supply the board, revision and relevant IDs. Setup, verification and negative controls are excluded from the task call counts.

## Results and release conditions

| Task | Released v0.15 | Prototype | Condition before release |
|---|---|---|---|
| Batch placement | Three relative draws and three revisions for code, a card and two stickies | One draw and one revision. Identical positions, 612 → 462 request bytes | Reject unknown, cyclic, ambiguous or cross-frame anchors before writing. Validate every expanded shape in one preflight. |
| Multi-column repair | Already fixes aligned columns. Offsets of 12 and 18 leave gaps of 34 and 18 after refusal. | Both gaps reach 160 in one revision. All x positions survive. | Preserve existing aligned layouts and wider gaps. Keep unrelated columns fixed. |
| Code highlights | Inserting a comment requires explicit line numbers 4 and 5 | Both statements stay marked through reload without line arithmetic | Share mapping between MCP and editor. Require explicit choices if a marked statement disappears or cannot be identified. |
| Change preview | Visual repair only. The editor rejects a preview flag on a shape edit. | Purple shows the move and rename, green the addition. Apply makes one local undoable change. | All previewed shapes must fit after Save and reload. Dismiss must revoke any pending approval. |
| Incremental read | 88,515 bytes for a compact read of the target revision | 595 bytes for the difference from a cached 500-shape base, including removed shapes and bindings | Specify compact-only coverage. Fall back on missing bases, hidden fields and large changes. |
| End-to-end pilot | 7.147 s with supplied geometry and absolute positioning | 5.566 s with relative anchors | One pair. Both correct on the first attempt. More trials needed. |

### 1. Batch placement

The proposed input for `board_draw` uses one-based references to earlier **items**. A notes grid reserves one rectangular area, regardless of the number of shapes it creates. A saved ID remains distinct from a local reference. The input order breaks ties between multiple placements on one side. The spike supports boxes, code and notes in one page frame. Mixed coordinates and connectors remain outside the contract.

```json
{
  "boardId": "default",
  "expectedRevision": 8,
  "items": [
    {"type":"code","language":"typescript","code":"const tries = 3","relative":{"anchor":"shape:policy","side":"rightOf"}},
    {"type":"box","w":340,"h":90,"text":"When retries run out","relative":{"anchor":"@1","side":"below"}},
    {"type":"notes","rows":[["Log the last error","Tell the owner"]],"relative":{"anchor":"@2","side":"below"}}
  ]
}
```

The first card skips an occupied slot. The frame grows to 1004 × 568. A forward reference, stale revision or clipped final item left the original document unchanged. The independent [five-card test](evidence/opus/s1-base.json) left three cards saved when a later single draw failed. Its [batch alternative](evidence/opus/s1-proto.json) rejected the whole request. That separate named-key design also allowed an alias to shadow a saved ID. Keep reference types distinct.

### 2. Repair

The revised experiment considers only pairs that need moving. It preserves v0.15 behaviour for equal left edges. For offsets it requires a left-edge range of at most 24 across the moving chain and overlap of at least 90% of the narrower width. These are trial values. A 25-unit offset, staircase drift, a nearby spanning header and a thin edge overlap were refused. The two lower frames can end at different heights because each column preserves its own spacing. The independent [wider experiment](evidence/opus/s2-proto.json) moved entire columns sideways. Leave that out until a user can opt in and preview the full affected set.

### 3. Highlights

The experiment uses the exact replacement interval to move unaffected line numbers. Repeated lines, blank lines, tabs, Unicode, insertion, deletion and appending below passed the narrow tests. Deleting a mark, changing its line count, or swapping two lines across a mark requires an explicit decision. One-line edits still preserve the line index. Whole-block edits and live typing need additional work.

Opus classified [27 server cases](evidence/opus/s3-base.json) against its proposed mapping policy. It found 14 unnecessary refusals and five silent mismatches, including two ambiguous identical-text cases. Its [separate prototype](evidence/opus/s3-proto.json) passed all 27, but [randomised probes](evidence/opus/s3-fuzz.json) still exposed ambiguity with duplicate lines. Typing above a marked line in the editor also left the old number marked. Include both entry points, CRLF, explicit overrides, invalid line numbers and duplicate marks in release tests.

### 4. Preview

The local spike is deliberately limited to moving and relabelling one standard unbound rectangle and adding one in the same frame. It checks fitted text and bounds before drawing overlays. The original card fades. Dismiss, Apply locally, one Undo and a remote revision invalidating the overlay were exercised. One control write simulates the remote update. The preview itself never saves. Overlay typography is illustrative. Test scaling, pan, disabled states and save/reload equivalence before extending to more shapes.

Opus tried [server-held plans](evidence/opus/s4-proto.json) separately. A dismissed plan could still be committed, bound arrows were missing from the summary, and successful Apply produced a stale warning. Prefer local acceptance followed by explicit Save. Do not add server-side Apply without cancellation, one-use plan IDs and revision checks.

### 5. Incremental reads

The spike compares two saved compact reads by ID for pages, shapes and bindings. With the base cached, applying upserts and removals reproduced the pinned target after a newer revision arrived. The test included a rename, two deletions, two removed bindings and a new card. It checks a future base, empty diff and unpinned read. The response describes net changes. Compact projections omit style and stacking data. A fill or z-order change alone can look empty. Never use this to synchronise a full tldraw document.

Median read cost was 2.23 ms against 1.57 ms for a full compact read over 20 samples. Compare to a targeted read when IDs are known. Opus [reconstructed 60 random updates](evidence/opus/s5.json) and found an all-shapes move produced a delta 92% as large as the compact read. Before release, flag omitted changes, remove departed records from filtered views, bound output and support full refresh when needed.

### 6. Timing

Three cards, two warm-ups and 20 samples per path. Each build alternates absolute and relative draws. Time starts immediately before the prepared draw operation and ends after the saved revision appears, fonts and animation frames settle, and rendered labels, positions and clean Save state are checked. A separate fixture is added each round, so board size increases. The individual timings include test harness overhead.

| Path | Writes | Request bytes¹ | Median save | Median verified | Verified p95 |
|---|---:|---:|---:|---:|---:|
| v0.15 relative | 3 | 657 | 22.41 ms | 73.59 ms | 86.48 ms |
| v0.15 absolute | 1 | 289 | 2.60 ms | 53.65 ms | 64.48 ms |
| Candidate relative | 1 | 400 | 2.35 ms | 55.40 ms | 61.40 ms |
| Candidate absolute | 1 | 288 | 2.40 ms | 54.37 ms | 62.37 ms |

¹ JSON argument bytes in the final sample, including generated IDs and revision numbers. The absolute paths already know all coordinates. They remain efficient when exact geometry is known.

The independent [stdio benchmark](evidence/opus/s6.json) used five cards and a different visibility check. With no viewer, five singles took 539.6 ms median, read then absolute placement took 108.6 ms and a batch took 107.8 ms. With a viewer, the corresponding medians to visible were 67.7, 21.1 and 20.8 ms. Keep these separate from the three-card checks above.

**Prompt pilot.** Two fresh Opus 5.6 High sessions each authored one JSON array. The clock starts at the orchestrator's requestedAt and ends at correctMs after a fresh staged build, panel startup, draw and checks. The earlier dispatchMs marker includes parent preparation and is excluded. Both submitted once. The intervals before the harness received their arrays were 5.634 and 4.050 s. The remaining times were 1.513 and 1.516 s. The absolute array took 191 bytes and the relative one 276. The prompts give different API-specific guidance. A shell harness supplied IDs, transport and validation. This excludes natural MCP discovery and real T3 docking. It cannot establish a general reduction in agent reasoning time.

For a release decision, use matched natural prompts with identical starting boards, alternate order, and collect at least 20 trials per arm per model. Separate existing viewers, cold starts and board-only tasks. Include failures, retries, tokens, turns, median and p95. Compare known geometry, unknown obstacles and a late blocked item. Require identical final geometry, intact unrelated work and zero partial saves.

## Verification and replay

Opus 5.6 High independently reproduced all six pairs and the original boundary suite. It found two aligned-frame regressions, a preview whose 60 × 60 card grew by 524 after Save, and a same-count line swap that retained a stale highlight. The revised local test suite checks these cases, including a distant spanning header and unequal aligned widths. The author reran the boundary suite and pairs 1–4 after the fixes. The recorded timings are from the original run. The independent Opus probes in the evidence folder use a different candidate and do not describe a shipped API.

From the repository root with dependencies installed and the baseline commit available, run the following in order. Set CHROMIUM_PATH when needed.

```sh
node review/v016/limits.mjs
node review/v016/run.mjs
```

Defaults write to ignored scratch storage. Supply an output directory to either command, followed by optional case numbers for the main runner. Generate the portable report from the recorded evidence with `node review/v016/playback.mjs`. The pilot needs fresh model sessions. For each arm use `node review/v016/pilot.mjs before start` or substitute `after`, then send the matching recorded prompt. Use an empty scratch directory for a new pair. Preserve failed attempts and the orchestrator request timestamps.

# Whiteboard v0.15 experiments

[Interactive comparison](playback.html) · [Per-call results](evidence/results.json) · [Benchmark samples](evidence/benchmark.json) · [Counterexamples](evidence/limits.json)

**Decision to make** — Which operations can replace a read, geometry calculation and write with one small request while preserving the user's work?

These are feasibility experiments. The test runner extracts v0.14.0 at `d54c29fe6f675bb440edbee82a258a012ea5928c` twice, instruments both editors for a repeatable camera, and adds the proposed handlers only to the second copy. Each case uses a fresh disposable board. A real in-process MCP session talks to SQLite and a WebSocket-connected Chromium editor. The T3 dock, production server, packaged ZIP and personal boards are outside the experiment.

## What changed

| # | Task | Released path | Experimental path | Decision |
|---|---|---|---|---|
| 1 | Inspect a page | Compact read returns 8 shapes, 1,596 bytes. The caller must diagnose them. | Four expected findings in 380 bytes. Same document and revision. | Prioritise a read-only report with explicit coverage. |
| 2 | Fit 2b and move 2c | Read bounds and request a resize with reflow. | One request instead of two. Both paths yield the same 255-unit height and 160-unit gap in one revision. | Require explicit scope and block cross-column growth before release. |
| 3 | Place a TypeScript example | Read siblings, calculate x, then draw. | A single right-of request skips an occupied slot, chooses x = 540, grows the frame and preserves all children. | Prioritise a single horizontal lane of measured rectangles. |
| 4 | Add a lockout branch | Flow patch fails in the presence of annotations. | One patch adds a card and bound arrow. The sampled SVG path hits neither the locked sticky nor code. | Test additional routes and labels before widening support. |
| 5 | Preview a move | The dry run gives y = 340 in JSON. | The same destination appears in amber. Dismiss, local Apply, one Undo, stale rejection and dirty protection exercised. | Keep Apply local until Save. Harden lifecycle and error reporting. |
| 6 | Arrange columns | Two column layouts place the second row at y = 520 and 340. | One call and one revision give the same four positions. Both gaps are 160. | Defer. v0.14 can already arrange each column. |
| 7 | Edit a code field | Read the block and send the entire replacement. | Exact-match replacement validates uniqueness, preserves the tested source and metadata, and uses one call. | Prioritise line-count-preserving changes. |
| 8 | Follow the agent | A targeted read offers a manual jump. | The chip names Delivery. Follow starts off, enabling it moves the camera, disabling it stops further jumps. Clear removes activity. | Test camera control in the full editor before release. |
| 9 | Append Delete to TODO | A phase patch fails schema validation. | One write adds 5 children, preserves 20 IDs and grows height by 224. An altered lane or a moved sticky blocks it. | Defer general editing. Existing untagged diagrams lack the required provenance. |
| 10 | Edit one line of a 101-line snippet | With full source in context, a single edit uses 4,113 request bytes. | With the exact target in context, a single replacement uses 158 bytes. Median verified time was about 50 ms either way. | Track calls and bytes separately from latency. |

Equivalent screenshots are expected for 1, 2, 3, 6 and 7. In these cases the improvement is in the work required to reach the result. The baselines assume known board, revision and relevant IDs. The chosen read-then-write examples apply when the agent lacks exact current geometry or source. An agent already holding those can sometimes perform a single v0.14 write.

## Counterexamples and release gates

Opus 5.6 High independently reproduced all ten original pairs. The review exposed a weak grid baseline, a camera jump after a user save, unsafe automatic repositioning, stale preview feedback and unnecessary code-edit refusals. The primary runner now uses the guarded prototype. The author reran the revised cases locally after the independent review. Opus did not review this final revision.

The [limits run](evidence/limits.json) exercises the original and guarded variants on fresh boards. These results qualify the primary cases.

| Counterexample | Original spike | Guarded spike |
|---|---|---|
| Wider frame grows across a column | Other column moves down 360 | Entire request refused |
| Side-by-side frames overlap 10 units | Second frame drops 340 | Ambiguous stack refused |
| Place a tall code block above another frame | Lower y changes from 400 to 708 automatically | No change unless reflow requested |
| Code edit with a sibling connector | Same-size replacement fails | Replacement succeeds |
| Insert above a highlighted line | Highlight stays at old index | Refused, same-line edit allowed |
| Pan away and save a local edit | Follow recentres on the agent | Follow turns off and the user's camera stays put |
| Change page during preview | One ghost remains | Overlay clears and explains why |

The main preview case also checks automatic dismissal on a newer saved revision. Inspect now separates unmeasured shapes from confirmed issues. The test inspector still requires a frame-only page. Preview, columns and repair still reject bound connectors. The repair prototype needs explicit frame scope before release.

- **Repair** — A 300-wide left frame with a card extending to x = 440 grows across the right frame at x = 380. The experimental repair moves that unrelated frame down 360 units and reports no remaining issues. Freeze original column membership, refuse the whole plan on a new horizontal intersection and verify no revision or position changes. A separate overlap-only fixture correctly reports an unresolved card collision without writing.
- **Code** — Adding a comment before a highlighted return moves the return to line 3 while the highlight stays at line 2. Reject newline changes in highlighted blocks until range mapping is defined. Test tabs, whitespace, Unicode and size limits before shipping.
- **Sequence** — A title-only edit saved in the editor still allowed an append. New frames keep the input spec and child fingerprints, adding 3,054 JSON bytes in the main fixture. A different child order, manual child edits or a wider message can invalidate the prefix. Do not infer identities on arbitrary existing boards.
- **Coverage** — Inspection is limited to a single page of unrotated frames. It approximates text height and reports unmeasured children. Arrow routing, arbitrary fonts, groups, transformations, loose content, bounding-box false positives and large pages need separate handling. No diagram-wide guarantee follows from a clean report.
- **Interaction** — The editor chrome is hidden for repeatable screenshots. The preview models frame destinations only. Follow uses existing activity leases and the current frame name. It does not track model thinking, infer completion, handle competing agents or show a full per-frame action history.

## Reproduce

From the repository root with development dependencies installed and the baseline commit available, run in order. Set `CHROMIUM_PATH` if needed. Output goes to ignored scratch storage by default.

```sh
node review/v015/run.mjs
node review/v015/benchmark.mjs
node review/v015/limits.mjs
```

Pass an output directory as the first argument. Additional numeric arguments to the first command select cases 1–9. Use a separate directory for partial runs. To regenerate the checked-in report, point all three runs at `review/v015/evidence` and run `node review/v015/playback.mjs`.

The timing experiment rotates four paths through 20 measured rounds after two warm-up rounds in one instrumented build. The v0.14 paths use the original board_read and board_edit handlers.

| Context | Full source write | Exact replacement |
|---|---|---|
| Required source already known | 1 call, 4,113 request bytes | 1 call, 158 request bytes |
| Full source fetched first | 2 calls, 4,176 request bytes | 2 calls, 221 request bytes |

Only an agent with the exact match and without the rest of the source can skip the read specifically because of this feature. The verified medians ranged from 49.90 to 49.92 ms. The experiment records JSON input and structured output bytes, excluding transport envelopes. Verification includes the panel revision, animation frames, changed DOM line, Save state and stored source. It excludes model time and tool discovery. No performance claim about agent reasoning follows from these numbers.

The registered spike dispatcher is for trusted fixtures only. It omits production schema design, compatibility, scaling limits and comprehensive validation. Setup calls, checks and extra failure probes are excluded from the task logs. The screenshot and JSON data come from synthetic examples.

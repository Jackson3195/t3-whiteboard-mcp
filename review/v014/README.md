# Whiteboard v0.14 experiments

[Compare all six screenshot pairs](playback.html) · [Layout measurements](evidence/results.json) · [Control results](evidence/controls.txt) · [Presence results](evidence/presence.json)

**Recommendation.** Prioritise agent presence and spacing. Warn before creating overlaps. Let the user or agent explicitly request reflow, and preview which neighbours it will move. Keep relative placement and content growth limited to the cases covered here until the editor can measure more shapes.

These are isolated experiments. The spacing changes use the local v0.14 draft. The extra frame operations and activity behaviour run only in temporary copies. No release, shared server restart or live board change is involved.

## Testing the implementation

The evidence above records the original experiments. To check the shipping MCP path against a built v0.14 checkout or extracted package, run these from the development checkout. Substitute the actual directory containing the candidate package. The upgrade cases build their own copies from Git history and the current sources.

```sh
node review/v014/release.mjs /path/to/built/t3-whiteboard-mcp
node review/v014/presence-upgrade.mjs --candidate
node review/v014/presence-upgrade.mjs --candidate --from-013
```

The release probe uses real tools to check fit, placement, atomic reflow, patching, obstacles, reload and marker expiry. The upgrade probe distinguishes v0.12 viewers that cannot subscribe from v0.13 viewers that remain subscribed with an older build. Both should appear outdated until a browser reload.

## Why the agent can appear idle

### Connected tab with zero recipients

A tab opened on v0.12 can reconnect to v0.13 after a server restart. It still receives edits and appears as a saved, current panel in `board_list`. The old editor never subscribes to activity. The missing subscription explains a separate failure from short marker duration or missing labels.

The upgrade probe kept a Chromium tab open across a real change of server versions in a temporary store. It confirmed that an edit arrived in the reconnected tab. Four `board_activity` calls targeting a frame, a zone, a box and the same box with a named agent each returned `sent: 0`. Reloading the same tab once changed all four to `sent: 1` and showed all four markers. A labelled `board_read` also showed a marker after reload. That tool returns no `sent` field on v0.13. Hiding activity in a current viewer still yielded `sent: 1` because the toggle affects rendering only.

**Recovery.** Save any edits, then reload the whiteboard browser tab once. The browser reload control fetches the new editor. Refreshing the board data inside the editor only fetches a snapshot. Docking the tab is unnecessary. Check the activity eye control and retry one targeted `board_activity` call. Its count measures sends to eligible sockets, not confirmed on-screen display.

**Release recommendation.** Expose subscription status in `board_list` and distinguish an older viewer from a missing or congested connection when reporting zero sends. Offer a safe reload prompt for an outdated editor. Never force a refresh over a draft.

### Subscribed tab with no task label

On v0.13 a plain read of a frame does not announce work. An agent can send a public label with a targeted `board_read` or use `board_activity` to start a 30-second task. If the agent skips that step, a supported edit can show only a brief “Updated” after saving. This reproduces one explanation for missing activity. The experiment cannot establish the state of a particular live tab.

We opened two frames and read **Validate** without an activity label. After a 900 ms pause, v0.13 showed nothing. The prototype outlined Validate and placed “Agent · Reviewing section” above the title. The user could hide and restore it. Both variants showed “Updated” after the edit and kept an explicit “Preparing delivery” task through further reads and writes. The marker never modified the saved snapshot.

**What the marker means.** The server saw the agent read that section. A read may be only a check. The server cannot infer what the model is thinking, or where a direct write will land before the request arrives. Keep “Reviewing section” distinct from an explicit editing task. For longer work the agent should declare a label, renew it within 30 seconds and finish or clear it.

- The prototype infers activity from a current frame read or a targeted shape or selection read returning 1–64 shapes. It gives explicit work priority.
- Without renewal the inferred marker expires after 12 seconds. A successful tracked edit replaces it with “Updated” for about 2.2 seconds.
- Broad reads, search alone and reads specifying any revision stay quiet, even if the requested revision is current. The panel must be connected to the same board and thread with activity enabled.
- Before shipping, decide whether to show verification reads and explicitly pinned current reads. Exercise multi-agent overlap, reconnects, long pauses and labels near the viewport edge.

## Layout comparisons

| Experiment | v0.13 | Candidate |
| --- | --- | --- |
| Vertical spacing | Column layout left 32 canvas units. At 25% zoom the next title overlapped the prior frame by 17 screen pixels. | A 160-unit gap gave the title 15 screen pixels of clearance. New automatic diagrams also went from 80 to 160 units apart. |
| Reflow on request | Growing a frame from 200 to 450 high produced a 42.4 px overlap. | The two frames below moved down 250 units each in the same save. The resulting body gap was 72.6 px. The adjacent column stayed fixed. |
| Collision preview | A dry run returned no warnings. The save put a second frame over the first. | The preview identified `frame-overlap`. The attempted save failed without changing the revision. |
| Relative placement | Given only the source ID, the agent fetched its position and calculated where to draw. | One call placed the frame below the source at the same (170, 385). All four directions passed, including refusal when occupied. |
| Grow to fit | A 480 × 200 frame clipped the newly added sticky and box. A separate preview warned `outside-frame`. | The same save grew it to 720 × 450, leaving 40 units at the right and bottom. Code blocks already expanded frames in v0.13. |

### Comparing successful workflows

The screenshots show the immediate effect of the requested edit. We also tried the closest successful alternatives. Counts include previews and exclude fixture setup and test assertions.

| Goal | Existing path | Candidate path |
| --- | --- | --- |
| Resize and repair the stack | Resize then move the lower frames, 2 calls and 2 revisions. The spacing draft can also resize then run `space-frames` with the same counts. | Preview then apply, 2 calls and 1 revision. All three paths gave the same final frame positions. |
| Add the sticky and box without clipping | Preview, expand the frame, then draw, 3 calls and 2 revisions. | Preview then apply, 2 calls and 1 revision. |
| Place below a known ID | List then draw, 2 calls and 216 request bytes. With known geometry this can be 1 call. | 1 call and 249 request bytes. This removes the lookup and arithmetic when geometry is unknown. |

These are local tool counts and request sizes. They exclude response sizes and model time. No end-to-end speedup was measured.

### Limits and safety checks

The frame prototype targets unrotated page frames and grows right and down. It stops on unsafe placement. It does not repair arbitrary old overlaps or move a second column through a wide intermediate frame. Unchanged narrow gaps can remain. Loose page text and arrows need a live panel to measure them. Unsupported children such as free text and connectors still need geometry support. Crowded boards, nested or rotated frames and very low zoom need more coverage.

Opus 5.5 independently reproduced all six comparisons and the 19 controls after the initial review. The layout JSON matched exactly. The presence screenshots matched byte for byte. A few layout PNGs differed slightly in file size with identical measured geometry. The revised controls cover locked neighbours, dirty panels, stale revisions, old gaps, nearby and distant obstacles, and cross-column movement.

## Reproduce locally

Use the project dependencies and a Chromium browser. Set `CHROMIUM_PATH` if necessary. Run from the repository root with the baseline commit available. The upgrade probe also requires v0.12 commit `6e31e39`.

```sh
node review/v014/presence-upgrade.mjs
node review/v014/presence.mjs .build/v014
node review/v014/controls.mjs
node review/v014/run.mjs .build/v014
```

The harness extracts v0.13 commit `0bb576683668798e8ef70438c60fc2ad88203ec1` and builds temporary editors. The presence test uses that release for both runs and adds the marker and label offset only to the second copy. The layout candidate uses the working tree and registers an experimental `spike_frame` tool in the temporary server. These staging hooks depend on the corresponding source versions.

Tests use isolated stores, in-process MCP requests and a real WebSocket panel in headless Chromium. Layout pairs use the same camera and viewport with toolbars hidden. Each pair checks frame geometry live and after reload. The presence pair keeps the editor controls visible. Fresh output goes to the specified directory. The playback uses the saved files under `evidence/`.

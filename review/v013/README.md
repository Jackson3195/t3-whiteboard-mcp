# v0.13 spike results

Tested against v0.12 commit `6e31e39`. All changes live under this review directory. The shipped editor, helper, MCP configuration, service and user boards remain unchanged. [Open the recorded browser states](playback.html). The people shown in the screenshots are simulated clients. These are Chromium tests of the real sidebar editor, outside the T3 desktop shell.

## Decision

Build temporary activity for the live sidebar, fix the keyed-selection disconnect, and add compact graph reads and search previews. Offer a manual jump. Keep following optional and experimental. Only show a working state when an agent actually declares a task. A tool server cannot see planning before the first call. Avoid announcing private deliberations or sending source text, tool arguments or prompts as activity.

### Why the timing matters

The [first experiment](evidence/initial.json) sent working and updated events around each of 20 code edits after a warmup. In a requestAnimationFrame callback we observed the working label in **0/20** edits and the completion in **20/20**. Opus independently reproduced the same counts. Sampling a visible DOM element approximates display opportunity, not whether a person noticed it. A separate explicit signal appeared in the DOM within a few milliseconds and remained through a simulated 900 ms planning interval. Waiting longer inside a write would slow the tool without telling the user about planning.

The [revised experiment](evidence/results.json) drops automatic working events. Over 20 edits per build the median prepared request to saved reply was 1.21 ms before and 1.16 ms with the prototype. Median time through observing the new source and revision in the DOM was 16.63 and 16.72 ms respectively. p95 was 19.38 and 19.99 ms. These small differences are within a single local run. No claim of a speedup. Tests use an in-process MCP session, local WebSocket and a Chromium tab. The second build runs after the first. Neither fixture includes model time or startup.

### Proposed interaction

1. If a saved frame or a few known shapes are needed for an edit, add a short public `activity` label to the existing `board_read`. The response stays identical. This saves a separate start call. Explicit announcements can also target an empty zone in page coordinates.
2. Keep the same task active through intermediate writes, no-ops, stale conflicts and retries. Change targets by starting a new task on the same session and board. One task belongs to one MCP connection and board. Display names are supplied labels, not authenticated identities.
3. Send `finish` after the last successful operation or `clear` on cancellation. Use the normal current-revision checks on all document writes. A short standalone supported write gets an automatic Updated flash with no extra call. No-op, failed and dry-run writes do not claim success.
4. A 30-second lease limits abandoned highlights. Refresh before expiry for longer work. Current work replays to a joining or restored panel with the remaining lifetime. Agent disconnect clears its task. A server restart drops the in-memory registry. No document writes or history entries occur for declarations.
5. The camera stays put by default. An off-screen target on the same page provides a direction and manual jump. The experimental follow control tracks the latest actor when enabled. Manual pointer or wheel activity cancels follow. Keep follow out of the first release until competing controls, hidden tabs and paused editing are resolved.

Example calls for a multi-step task on an existing frame, with actual IDs substituted by the caller.

```json
{"boardId":"default","frameId":"shape:login","activity":"Adding retry logic"}
```

Use that request with `board_read`, make the usual revision-checked edits, then send the following to `board_activity`.

```json
{"boardId":"default","state":"finish"}
```

For an empty area use `board_activity` directly.

```json
{"boardId":"default","state":"working","label":"Planning error handling","zone":{"pageId":"page:page","x":760,"y":60,"w":480,"h":340}}
```

### Findings and verification

Opus 5.5 verified the first version and ran independent probes. The following fixes were retested locally on the revised prototype.

| Observation | Revised result |
| --- | --- |
| v0.12 reported Session expired after selecting a keyed flow card | The strict panel context rejected nodeKey. Allowing it kept the panel connected and retained the selection. Fix this first in production. |
| At 360 and 490 px the first controls covered Undo, Redo and Delete | Moved controls to the header. Checked hit targets at both widths and clicked Undo, Redo, Delete, Undo on a real temporary edit at 360 px. |
| The first write claimed completion. No-op and conflict removed the label. | A named task survived two real edits, a conflict and a no-op. Both tabs showed Finished only after explicit completion. |
| A late tab or a reload missed active work | Verified initial open, join, reload and real-clock expiry after 29,998 ms. Remaining TTL is transmitted as a duration. |
| Multiple clients and board isolation | Two MCP sessions on the same board had distinct outlines. Session close removed only its marker. Other boards and threads saw none. |
| Non-interference | PNG bytes identical with and without activity. Camera, selection, undo availability, dirty draft and saved revision were unchanged. A draft still blocked MCP writes. |

**Boundaries.** Only the prototype side panel subscribes. The inline host has no push path. This demonstrates two independent connections sharing a thread, not cross-thread presence for actual delegated T3 workers. Do not broadcast across threads. Use explicit host-authorized collaboration if that becomes a requirement. The prototype shows up to four markers with an overflow count, reuses colours, and accepts up to 64 IDs. Coincident markers need better stacking. It does not switch pages. Automatic feedback covers targeted draw, diagram, move, edit, layout and frame update receipts. Untargeted summaries, deletes, bulk snapshots and off-page work can lack visible feedback. Under load the transport may drop a notification and the lease provides cleanup. A production design should negotiate subscription capability with older servers and cap per-session active boards.

## Other v0.13 decisions

The [editing spikes](editing/README.md) include eight passing record-level tests, fixture sizes and caveats. [Additional browser probes](render.mjs) checked these two risks.

- **Mixed frames.** The lockout branch cleared both the locked sticky and code block. Each live and reloaded check sampled 1,342 points on the rendered shaft and found zero hits or label overlaps with those obstacles. The 20 existing records outside the frame record stayed identical. The experiment still submits an 11,508-byte snapshot. The 176-byte patch is a proposed server interface. Validate dense frames, free text, rotations and actual server-side patching before releasing.
- **Text conversion.** A same-ID type swap reached the store as a geo but produced zero rendered code blocks until reload. A new ID rendered immediately and kept exact clipboard text live and after reload with camera adjustment. Limit any future replacement to isolated, unbound text and return an ID mapping. Whitespace already trimmed on original text creation cannot be recovered.

Prioritize semantic frame reads and filename/body search with previews. Prototype relative placement only for measured siblings. Require explicit approval of a preview before moving neighbouring cards. Defer sequence append until stable roles and provenance exist for generated elements.

## Timed agent pilot

A subagent performed four fresh five-node edits in compact, semantic, semantic, compact order. Each task removed one named edge and relabelled its destination. All four submitted correct patches first try. [Recorded trials](evidence/pilot.json) include response bytes and time from printing the task and read result through a verified save. Average structured input fell from 3,649 to 497.5 bytes (86.4%). Mean elapsed time was 4.11 s vs 3.92 s. Two trials per format with one agent, different labels and CLI startup are insufficient to claim a reasoning-time win. This experiment omits task discovery and visual verification. Repeat with fresh agents and counterbalanced prompts before making a latency claim.

## Reproduce

Use the project Node dependencies and Brave or set `CHROMIUM_PATH`. Run these commands from the project root. The staging script copies only the required editor and server files into a temporary build directory. It checks exact v0.12 integration points and removes the directory afterwards. Generated evidence defaults to `.build/v013`.

```sh
node review/v013/run.mjs
node review/v013/lifecycle.mjs
node review/v013/expiry.mjs
node --test review/v013/editing/spikes.test.mjs
node review/v013/render.mjs
```

For a fresh pilot use a checkout with no prior `.build/v013-pilot` results. Run `node review/v013/pilot.mjs start 1`, then `node review/v013/pilot.mjs submit 1 '<JSON patch>'` immediately after reading the returned task. Repeat for 2, 3 and 4. The CLI deliberately refuses to overwrite a recorded trial.

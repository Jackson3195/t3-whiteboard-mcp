# v0.13 editing spikes

Run `node --test review/v013/editing/spikes.test.mjs` from the checkout with the same Node and Chromium setup as the v0.12 diagram tests. The eight tests passed against v0.12 (`6e31e39`). Each uses a disposable SQLite store and the shipping in-process MCP session. Text metrics come from an offline Chromium page.

The proposed operations are functions in [prototypes.mjs](prototypes.mjs). Nothing here registers an MCP tool, modifies the shipping editor or uses a personal board. Each experimental writer stages a private snapshot, validates it and sends it to the existing `board_update`. This verifies saved records, geometry calculations and conflict handling. It does **not** verify pixels, editor undo, live conversion between shape types, agent reasoning time or a production tool interface.

## Before and after

Measured bytes are UTF-8 lengths of JSON arguments or structured results. They exclude the JSON-RPC envelope and the duplicate text fallback. The proposed read sizes are serialized projections of the same saved revision.

| Task | v0.12 baseline | Experimental result | Decision |
| --- | --- | --- | --- |
| Read login flow | Filtered frame read returns 2,965 B including shapes and bindings | 491 B (83.4% smaller) with node references and arrow IDs | Prioritize |
| Read 100-node chain | 68,337 B for 100 cards and 99 arrows | 7,236 B (89.4% smaller). All endpoints and labels retained | Prioritize |
| Add lockout branch with a sticky in its lane and code in the frame | Patch rejected even before placement | One saved revision. All 20 pre-existing records outside the frame record stayed identical. The new node, arrow and two bindings cleared both obstacles with a 200 px bend | Prototype in the editor next |
| Find code | File name missed. A body match on a 9 KB sample returns 10,357 B | File name found. Same body match with a 72-character preview returns 177 B (98.3% smaller) | Extend existing search with opt-in previews |
| Convert text to TypeScript | Language setting rejected on text | Isolated plain text kept its saved source, shape ID, position, parent and index | Verify a live panel and clipboard before release |
| Place a card to the right | Relative argument rejected. Immediate spot at x=280 occupied | Single-lane sweep chose x=520 with a 40 px gap. Frame width grew from 520 to 760 | Limit to measured siblings initially |
| Expand a 17-line label in a downwards chain | Patch blocked | Two explicitly movable neighbours shifted 279 and 207 px. Bindings stayed intact. A manual 5 px move was enough to block the proposal | Require preview and explicit permission |
| Append Delete phase to a TODO sequence | Phase patch rejected | One revision kept all 20 child IDs, added five children and grew the frame 224 px. A changed card position or lane width blocked the operation | Defer until per-element identities exist |

## What the experiments establish

- **Graph reads.** The compact form uses a node key only if it is unique. Copied and legacy cards fall back to IDs. Arrow tuples carry start, end, label and arrow ID so the caller can distinguish parallel edges. Tests used returned references to remove a retry edge and rename one copy. Refuse ambiguous binding data. These projections omit styles and positions. They cannot replace full snapshots. Direction metadata describes the original creation request and could be stale after a layout.
- **Mixed frames.** The test feeds measured code and sticky rectangles to the existing routing algorithm as read-only obstacles. It refuses bound annotations and direct annotation edits, preserves a locked sticky, and checks the saved route against both boxes. A stale save and a dirty-panel save both failed. The traced save was **one** `board_update` call with 11,508 B of input and 34 B of output. A hypothetical patch would be 176 B. Implement staging inside the server to avoid sending that entire snapshot. The 176 B path is **not** registered. Further gates should cover live auto-sized text, rotated content, actual rendered arrow labels, dense diagrams and nested frames.
- **Search and conversion.** Preview results require a second fetch for a complete source file. Page results and scope them to the active thread. The conversion experiment cannot recover whitespace already trimmed by `board_draw` on text creation. It uses `board_edit` to store indentation and trailing newlines before conversion.
- **Neighbour movement and sequence patches.** The chain requires an explicit map of permitted IDs and original positions. The sequence trial uses a second disposable reference render plan from the original request with one phase appended. It compares the pristine prefix before extending the lifelines. Existing boards generally lack that original request and provenance. Do not infer editable sequence roles from shape order on arbitrary boards.

Full assertions and emitted measurements are in [spikes.test.mjs](spikes.test.mjs).

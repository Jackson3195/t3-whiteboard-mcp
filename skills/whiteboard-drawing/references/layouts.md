# Layout recipes

For fitted flowcharts, steps, comparisons and sequences use `board_diagram` first. These recipes cover manual layouts. Each JSON example is an `items` array for one `board_draw`. Translate the whole layout to free space, including both ends of each arrow. Coordinates are relative to the page or the target frame's top left. The editor's style palette can overlap the upper-right corner at some zoom levels. Keep key labels away from that corner when planning a presentation.

## Sequence and phase-aligned work

Order participants along the request path. Use 2–12 unique names of up to 30 characters. Match them exactly in each message, with different sender and receiver. Use short verbs for requests and outcomes for replies. Keep phase names within 24 characters and messages within 60. Shorter labels are easier to read between adjacent lifelines. The renderer supplies violet phase labels, blue requests and dashed green replies.

For a sequence starting at (x, y) with P participants, the right edge is `x + 470 + 360 × (P − 1)`. The first phase starts at `top = y + 64`. Repeat these steps for each phase with N messages.

1. Compute `height = max(224, 56 × N + 32)`.
2. Set the row's top edge to `y = top + (height − 200) / 2` to center the stickies vertically. Leave about 64 px between the diagram and notes.
3. Advance `top` by this phase's height. The final top is the diagram bottom.

Use one notes grid with `rowHeight` equal to the phase height if all phases are equally tall. Otherwise send one notes item per phase in the same batch. For an existing sequence, find each phase box's center in the notes' parent coordinates, accounting for frame offsets and rotation. Set the note's top edge to `centerY − noteHeight / 2`. The fixed formulas here assume 200 px notes. For variable heights prefer `board_diagram`.

This example fits a 1760 × 624 frame. The two phases have different heights. The headings sit over fixed workstreams.

```json
[
  {"type":"sequence","x":40,"y":40,"participants":["App","API","Store"],"phases":[
    {"name":"Load","messages":[
      {"from":"App","to":"API","text":"GET /tasks"},
      {"from":"API","to":"App","text":"Task list","reply":true}
    ]},
    {"name":"Complete","messages":[
      {"from":"App","to":"API","text":"PATCH /tasks/42"},
      {"from":"API","to":"Store","text":"Set done"},
      {"from":"Store","to":"API","text":"Saved","reply":true},
      {"from":"API","to":"App","text":"Updated task","reply":true}
    ]}
  ]},
  {"type":"text","x":1296,"y":52,"text":"App","size":"l"},
  {"type":"text","x":1520,"y":52,"text":"API","size":"l"},
  {"type":"notes","x":1296,"y":116,"colors":["light-blue","yellow"],"rows":[["Show an empty list","Return an empty array"]]},
  {"type":"notes","x":1296,"y":356,"colors":["light-blue","yellow"],"rows":[["Roll back on error","Persist the done flag"]]}
]
```

Budget two shapes per participant, one per phase, one per message, one per sticky and one per separate heading. For a diagram without a plan, omit the notes and their headings and reduce the frame width.

## Sticky plans

Use `rows` as an array of nonempty arrays of strings. Each string makes one editable note. Keep to one action or decision per note, well below 180 characters. Manual notes default to 200 × 200 px. Run `board_draw` with `dryRun:true` for long notes. Set `height` to the largest value in `suggestedNoteHeights` for that grid, extend the frame and check again. Columns advance by 224 px. Rows advance by `rowHeight` (default height plus 24, minimum 200). Colors repeat by column. For phases down the y-axis, keep the same workstream in each column. Label rows if there is no adjacent phase label.

For gaps, use a separate `notes` item for each contiguous run. For a run starting in zero-based column k, set `x = gridX + 224 × k`. Each item restarts its color cycle, so supply the colors of the occupied columns in that run, starting with column k.

In this 728 × 504 frame, the second row skips the middle task. The test column stays green at x = 488.

```json
[
  {"type":"notes","x":40,"y":40,"colors":["light-blue","yellow","green"],"rows":[["Build the list","Fetch tasks","Test loading"]]},
  {"type":"notes","x":40,"y":264,"colors":["light-blue"],"rows":[["Add a local filter"]]},
  {"type":"notes","x":488,"y":264,"colors":["green"],"rows":[["Test filtering"]]}
]
```

## Flowcharts and architecture

Use `board_diagram` with nodes and edges for automatic routing. For a hand-positioned diagram use `board_draw` with `dryRun:true` to inspect clipping, overlap and connector warnings before committing. Place boxes on a grid with enough room for short labels between nodes. Use a question for a decision, label the branches, and give each outcome a distinct name. For architecture, group related components into layers and label arrows with what crosses each boundary. Keep the main path straight and secondary branches clear of unrelated boxes.

Give each box a unique `key` within this batch. A `connector` names the two keys in `from` and `to`. Its ends follow the boxes when they move. Add a numeric `bend` to curve the connector. For decisions, use `geo:"diamond"` with a short question and enough room inside its sloping sides. Check labels and routing manually. Elbow connectors are unsupported.

Use a loose `arrow` only for fixed endpoints. Set `x2,y2` in the same parent coordinates as `x,y`. Compact reads return the end as a local vector. A loose arrow stays in place when a box moves.

```json
[
  {"type":"text","x":40,"y":40,"text":"Saving a task","size":"xl"},
  {"type":"box","key":"submit","x":200,"y":128,"w":240,"h":80,"text":"Submit task"},
  {"type":"box","key":"valid","geo":"diamond","x":180,"y":272,"w":280,"h":156,"text":"Valid title?","color":"violet"},
  {"type":"box","key":"save","x":40,"y":536,"w":240,"h":80,"text":"Save task","color":"green"},
  {"type":"box","key":"error","x":360,"y":536,"w":240,"h":80,"text":"Show title error","color":"orange"},
  {"type":"connector","from":"submit","to":"valid"},
  {"type":"connector","from":"valid","to":"save","text":"Yes","color":"green"},
  {"type":"connector","from":"valid","to":"error","text":"No","color":"orange"}
]
```

The example fits a 640 × 656 frame. For longer labels, [measure the full text](fit-text.md) and adjust the box, branches and frame together. Text items auto-size and accept `s`, `m`, `l` or `xl`. Boxes and arrows accept optional text and color. Only loose arrows support `dashed:true`. Use tldraw color names such as `blue`, `light-blue`, `violet`, `green`, `orange`, `yellow` and `grey`.

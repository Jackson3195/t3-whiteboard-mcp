# Fit the layout around the text

A labeled box has its own clipping boundary. The enclosing frame has another. Size both, starting with the label. Avoid shrinking fonts, dropping lines or hiding a paragraph in a sticky to make it fit.

## Measure before drawing

For fitted rows, use the JSON below directly as the `diagram` in `board_diagram`. For an offline preview of manual dimensions, run [fit-rows.mjs](../scripts/fit-rows.mjs) with JSON on stdin. The script runs locally with the checkout's Playwright and bundled IBM Plex Sans. It reads no boards and makes no changes. Use Node.js 22.18+ on the 22.x line or 24.2 and later. Keep the installed skill symlinked to the checkout or invoke the script directly there so Node can resolve the project's dependencies.

```sh
node "${CODEX_HOME:-$HOME/.codex}/skills/whiteboard-drawing/scripts/fit-rows.mjs" <<'JSON'
{
  "title": "Schedule review",
  "subtitle": "Proposed changes and decisions",
  "columns": [
    {"heading":"Scenario", "width":480, "color":"black"},
    {"heading":"Decision", "width":360, "color":"green"}
  ],
  "arrows": true,
  "rows": [
    ["Workshop\nThe original invitation still shows the morning slot.\n\nThe team agreed to meet after lunch in the same room.", "Change the start time to 14:00 and resend the invite."],
    ["Team lunch", "Keep the current booking."]
  ]
}
JSON
```

- Supply one string per column in each row. For one box use `{"columns":[{}],"rows":[["Full label"]]}`. Use explicit line breaks where meaningful. Headings, title, subtitle, arrows, widths and colors are optional.
- Omit widths for natural sizing up to a comfortable reading width. For long paragraphs choose a wider column before measuring. For long titles use balanced line breaks if the title would dwarf the grid. A heading can widen its column.
- The result has `frame.w`, `frame.h` and `items`. These are frame-local coordinates with a 40 px inset. Each row takes the tallest padded label. Columns share edges across rows. Arrows point across the gap at row center.
- To draw in an empty frame, use the computed dimensions with `frame_create` at the desired page or parent position. Send the returned items unchanged to `board_draw` with the new frame ID and revision. To wrap after drawing instead, translate all items by the desired origin, including `x2,y2` for arrows. Then wrap just those IDs with 40 px padding. Use one approach per layout.
- The helper targets the default `board_draw` sans boxes. A manually styled or rotated drawing may need different measurements. If Chromium is unavailable, use a local browser via `CHROMIUM_PATH` if available. Otherwise use auto-sized text with deliberate line breaks and native frame wrapping in a clean panel. For headless estimates, allow a generous margin, count blank lines, and explicitly say when fit is unverified.

## Repair or extend a saved frame

1. Read the frame and children. Identify whether a label is clipped within its box, a row overlaps its neighbor, or the outer frame cuts off a shape. Treat `w:8` on auto-sized text as a placeholder. Use a full read for uncertain styles or an existing geo's `growY`, which adds to its stored height.
2. Recalculate the affected layout using the full labels. For a default box whose label changes, pass its new measured `h` with the text to `board_edit`. This replaces any previous automatic height adjustment. For a geometry-only repair, omit `text` so formatting survives.
3. Keep original IDs. Move later rows by their accumulated height changes with `board_move`. Adjust both endpoints of unbound arrows to follow the new centers. Preserve bound arrows. Keep the heading and subtitle on separate lines above the first row.
4. Use `frame_update` to enlarge an existing frame before extending past its right or bottom edge. For negative local coordinates, add left or top space by shifting the children and compensating with the frame position in parent axes, accounting for rotation. Check enclosing frames and nearby content. Avoid shrinking an existing frame unless requested.
5. Verify the layout. A single tall row must leave the same gap before the next row as a short one. A longer label in either column must move the next row down. Check the farthest right and bottom edges including any text outside the grid.

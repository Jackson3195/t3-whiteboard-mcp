import { offlineMeasure } from './measure-text.mjs';
import { z } from 'zod';
import { DefaultColorStyle } from '@tldraw/tlschema';

const label = z.string().trim().min(1).max(2000);
export const layout = z.strictObject({
  title: label.optional(),
  subtitle: label.optional(),
  columns: z.array(z.strictObject({
    heading: label.optional(),
    width: z.number().int().min(160).max(2400).optional(),
    color: z.enum(DefaultColorStyle.values).default('blue'),
  })).min(1).max(12),
  rows: z.array(z.array(label).min(1).max(12)).min(1).max(500),
  arrows: z.boolean().default(false),
});

export async function fitRows(input, batch = offlineMeasure, bound = false) {
  const spec = layout.parse(input);
  const { columns, rows, arrows, title, subtitle } = spec;
  if (rows.some(row => row.length !== columns.length)) throw new Error('Provide one cell per column in each row.');
  const headings = columns.filter(c => c.heading).length + Number(!!title) + Number(!!subtitle);
  if (headings + rows.length * (columns.length + (arrows ? columns.length - 1 : 0)) > 500) {
    throw new Error('Over 500 shapes. Split the rows into separate layouts.');
  }
  const requests = [];
  function request(text, size, width) {
    if (text) return requests.push({ text, size, width }) - 1;
  }
  const titles = [[title, 'l', request(title, 36)], [subtitle, 'm', request(subtitle, 24)]];
  const names = columns.map(c => request(c.heading, 24));
  const cells = rows.map(row => row.map((text, i) => request(text, 18, (columns[i].width ?? 560) - 48)));
  const metrics = await batch(requests);
  const pad = 40, gap = arrows ? 80 : 32, items = [];
  const widths = columns.map(({ width }, i) => {
    const natural = Math.max(...cells.map(row => metrics[row[i]].w));
    return Math.max(metrics[names[i]]?.w ?? 0, width ?? Math.max(240, Math.min(560, natural + 48)));
  });
  const gridWidth = widths.reduce((a, b) => a + b) + gap * (columns.length - 1);
  let y = pad, contentWidth = gridWidth;
  for (const [text, size, index] of titles) {
    if (!text) continue;
    const { w, h } = metrics[index];
    contentWidth = Math.max(contentWidth, w);
    items.push({ type: 'text', x: pad, y, text, size });
    y += h + 16;
  }
  let headingHeight = 0, x = pad;
  for (const [i, { heading }] of columns.entries()) {
    if (heading) {
      items.push({ type: 'text', x, y, text: heading, size: 'm', color: 'grey' });
      headingHeight = Math.max(headingHeight, metrics[names[i]].h);
    }
    x += widths[i] + gap;
  }
  if (headingHeight) y += headingHeight + 16;
  for (const [r, row] of rows.entries()) {
    const h = Math.max(...cells[r].map(index => metrics[index].h)) + 48;
    x = pad;
    for (const [i, text] of row.entries()) {
      const w = widths[i], key = r + '-' + i;
      items.push({ type: 'box', x, y, w, h, text, color: columns[i].color, ...(bound ? { key } : {}) });
      if (arrows && i + 1 < row.length) {
        const mid = y + h / 2;
        items.push(bound ? { type: 'connector', from: key, to: r + '-' + (i + 1) }
          : { type: 'arrow', x: x + w + 10, y: mid, x2: x + w + gap - 10, y2: mid });
      }
      x += w + gap;
    }
    y += h + 24;
  }
  return { frame: { w: contentWidth + 2 * pad, h: y - 24 + pad }, items };
}

import { label } from '../shared/selection.mjs';
import { z } from 'zod';
import { toRichText } from '@tldraw/tlschema';
import { codeOptions, codeSize, enclosingSize, languages, maxCode } from '../shared/code.mjs';

export const codeFields = {
  code: z.string().max(maxCode),
  language: z.enum(languages).default('plaintext'),
  filename: z.string().max(180).optional(),
  lineNumbers: z.boolean().default(true),
  highlightLines: z.array(z.int().positive().max(32001)).max(1000).default([]),
};
export const codeChanges = {
  code: codeFields.code.optional(), language: z.enum(languages).optional(), filename: codeFields.filename,
  lineNumbers: z.boolean().optional(), highlightLines: z.array(z.int().positive().max(32001)).max(1000).optional(),
};
export const settings = z.strictObject(codeFields).omit({code:true});

export function setCode(doc, shape, code, options, {preserveHighlights = false} = {}) {
  const meta = settings.parse(options);
  // Older releases allowed stale line numbers. A settings-only change
  // must preserve them without forcing an unrelated source repair.
  if (!preserveHighlights) {
    meta.highlightLines = [...new Set(meta.highlightLines)].sort((a,b)=>a-b);
    if (meta.highlightLines.at(-1) > code.split('\n').length) throw new Error('highlightLines exceeds the source line count.');
  }
  const { w, h } = codeSize(code, meta);
  if (w > 100000 || h > 100000) throw new Error('Split this code block into smaller snippets.');
  shape.meta.whiteboardCode = meta;
  Object.assign(shape.props, { font: 'mono', richText: toRichText(code), w, h, growY: 0 });
  const frame = doc.records[shape.parentId];
  if (frame?.type === 'frame') {
    if (shape.x < 0 || shape.y < 0 || shape.rotation) throw new Error('Place the code inside its frame without rotation.');
    const size = enclosingSize(frame, shape);
    if (size.w > 100000 || size.h > 100000) throw new Error('Code exceeds the frame size limit.');
    Object.assign(frame.props, size);
  }
}

export function validateCode(shape) {
  if (shape.meta?.whiteboardCode === undefined) return;
  if (!codeOptions(shape) || shape.props.geo !== 'rectangle') throw new Error('Invalid code block.');
  const opts = settings.parse(shape.meta.whiteboardCode);
  const code = label(shape);
  const {w,h} = codeSize(code,opts);
  if (code.length > maxCode || Math.max(w,h) > 100000 || !Object.hasOwn(shape.meta.whiteboardCode,'language')) {
    throw new Error('Invalid code block settings or size.');
  }
}

export const languages = ['typescript', 'javascript', 'python', 'sql', 'json', 'rust', 'go', 'bash', 'yaml', 'plaintext'];
export const maxCode = 32000;
export const lineHeight = 25;
export const fontSize = 16;
export const codeOptions = shape => shape?.type === 'geo' && shape.meta?.whiteboardCode || null;

// Use the same fixed metrics in the editor, SVG export and headless MCP.
// Tabs advance to the next four-column stop. Source stays untouched.
export function columns(text, start = 0) {
  let n = start;
  for (const char of text) {
    if (char === '\t') n += 4 - n % 4;
    else n += char.codePointAt(0) > 0xff ? 2 : 1;
  }
  return n;
}

export function codeSize(source, options) {
  const lines = source.split(/\r?\n/);
  const gutter = options.lineNumbers ? 30 + String(lines.length).length * 10 : 16;
  const width = lines.reduce((n, line) => Math.max(n, columns(line)), 0);
  return { gutter, w: Math.max(340, width * 10 + gutter + 24, columns(options.filename ?? '') * 10 + 240),
    h: 68 + lines.length * lineHeight };
}

export function enclosingSize(frame, child) {
  return { w: Math.max(frame.props.w, child.x + child.props.w + 40),
    h: Math.max(frame.props.h, child.y + child.props.h + 40) };
}

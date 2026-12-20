// Offline layout only. Never opens a board or writes to the MCP.
import { readFileSync } from 'node:fs';
import { fitRows } from '../../../server/fit-rows.mjs';
export { fitRows };

if (import.meta.main === undefined) {
  throw new Error('fit-rows.mjs requires Node.js 22.18+ on the 22.x line or Node.js 24.2 and later.');
}
if (import.meta.main) {
  const result = await fitRows(JSON.parse(readFileSync(0, 'utf8')));
  console.log(JSON.stringify(result));
}

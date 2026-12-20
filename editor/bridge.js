import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';

import { panelApp } from './panel.js';

export const inPanel = document.documentElement.hasAttribute('data-panel');
export const app = inPanel ? panelApp() : new App(
  { name: 'Whiteboard', version: '0.11.0' },
  { availableDisplayModes: ['inline', 'fullscreen'] },
  { autoResize: false }
);

export function unpack(result) {
  const text = result.content?.find((item) => item.type === 'text')?.text;
  if (result.isError) throw new Error(text || 'Request declined.');
  return result.structuredContent ?? JSON.parse(text);
}

export async function call(name, args) {
  return unpack(await app.callServerTool({ name, arguments: args }));
}

const prefix = 'https://assets.invalid/';
// Reserve space for the RPC envelope within the desktop host's 256 KiB cap.
const messageLimit = 250 * 1024;

function base64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function saveDocument(args) {
  if (inPanel) {
    if (new Blob([JSON.stringify(args)]).size > 8 * 1024 * 1024) throw new Error('Save exceeds the 8 MiB panel limit.');
    return call('board_update', args);
  }
  if (new Blob([JSON.stringify(args)]).size > messageLimit) {
    const stream = new Blob([JSON.stringify(args.snapshot)]).stream().pipeThrough(new CompressionStream('gzip'));
    args.snapshot = await base64(await new Response(stream).blob());
    if (new Blob([JSON.stringify(args)]).size > messageLimit) {
      throw new Error('Save exceeds the T3 message limit. Remove large media or split the drawing across boards.');
    }
  }
  return call('board_update', args);
}

export function boardAssets(boardId) {
  const staged = new Map();
  const urls = new Map();
  return {
    async upload(asset, file) {
      if (file.size > 3 * 1024 * 1024) throw new Error('The maximum asset size is 3 MiB.');
      const bytes = await file.arrayBuffer();
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      const assetId = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('');
      const data = await base64(file);
      staged.set(assetId, data);
      urls.set(assetId, data);
      return { src: prefix + assetId };
    },
    async resolve(asset) {
      const { src, mimeType } = asset.props;
      if (!src?.startsWith(prefix)) return src?.startsWith('data:') ? src : null;
      const assetId = src.slice(prefix.length);
      if (!urls.has(assetId)) {
        const { data } = await call('board_asset_read', { boardId, assetId });
        urls.set(assetId, data);
      }
      return `data:${mimeType};base64,${urls.get(assetId)}`;
    },
    pending(snapshot) {
      const ids = new Set();
      for (const record of Object.values(snapshot.store)) {
        if (record.typeName !== 'asset' || record.type === 'bookmark') continue;
        if (!record.props.src) throw new Error('Wait for media to finish loading before saving.');
        if (record.props.src.startsWith(prefix)) ids.add(record.props.src.slice(prefix.length));
      }
      return [...ids].filter((id) => staged.has(id)).map((assetId) => ({ assetId, data: staged.get(assetId) }));
    },
    committed(assets) {
      for (const { assetId } of assets) staged.delete(assetId);
    },
  };
}

export async function exportImage(editor, name) {
  const selected = editor.getSelectedShapeIds();
  const ids = selected.length ? selected : [...editor.getCurrentPageShapeIds()];
  if (!ids.length) throw new Error('Draw something before exporting.');
  if (inPanel) {
    const { blob } = await editor.toImage(ids, { format: 'png', background: true, padding: 24 });
    const link = document.createElement('a');
    link.download = name.replace(/[/\\]/g, '-') + '.png';
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    return;
  }
  let url;
  for (const scale of [1, 0.75, 0.5, 0.25]) {
    ({ url } = await editor.toImageDataUrl(ids, { format: 'png', background: true, padding: 24, scale }));
    if (url.length < messageLimit) break;
  }
  if (url.length >= messageLimit) throw new Error('Select a smaller area to export.');
  const filename = encodeURIComponent(name.replace(/[/\\]/g, '-')) + '.png';
  const result = await app.downloadFile({
    contents: [{ type: 'resource', resource: {
      uri: 'file:///' + filename, mimeType: 'image/png', blob: url.split(',')[1],
    } }],
  });
  if (result.isError) throw new Error('Export cancelled.');
}

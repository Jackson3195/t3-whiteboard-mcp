import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { measureText } from '../shared/measure-text.mjs';
import { problem } from './errors.mjs';

export async function offlineMeasure(requests) {
  const { chromium } = await import('playwright-core');
  const font = 'data:font/woff2;base64,' + readFileSync(
    new URL(import.meta.resolve('@tldraw/assets/fonts/IBMPlexSans-Medium.woff2')), 'base64');
  const executablePath = process.env.CHROMIUM_PATH || [
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(path => existsSync(path));
  const browser = await chromium.launch({ executablePath, timeout: 10000 }).catch(() => {
    throw problem('MEASUREMENT_UNAVAILABLE', 'Cannot start Chromium to measure text.',
      'Open a clean whiteboard panel, install Chrome or Brave, or set CHROMIUM_PATH for the server.');
  });
  try {
    const page = await browser.newPage({ offline: true });
    return await page.evaluate(measureText, { requests, font });
  } finally {
    await browser.close();
  }
}

export function measurer(panels, thread, { boardId, revision }, { savedOnly = false } = {}) {
  return async requests => {
    const live = panels?.active?.(thread).filter(p => p.boardId === boardId && (!savedOnly || !p.unsaved));
    if (live?.length) {
      try {
        const { value } = await panels.command(thread, live[0].panelId,
          { command: 'measureText', boardId, revision, requests });
        const dimension = z.int().positive().max(1e6);
        return z.array(z.object({ w: dimension, h: dimension })).length(requests.length).parse(value);
      } catch (error) {
        // Inspection has all of its inputs in the saved snapshot. Never
        // require the user to finish editing to obtain these metrics.
        if (savedOnly) return offlineMeasure(requests);
        if (error.message.startsWith('Panel busy.')) {
          throw problem('PANEL_BUSY', error.message,
            'Finish editing or dragging, then check the saved revision before retrying.', { boardId, revision });
        }
        // Tabs restored from v0.9 can still sync, but lack the new command.
        if (error.message !== 'Unknown panel command.') throw error;
      }
    }
    return offlineMeasure(requests);
  };
}

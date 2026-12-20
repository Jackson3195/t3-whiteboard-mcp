// Self-contained so an offline Playwright page and the panel use identical metrics.
export async function measureText({ requests, font }) {
  const family = 'WhiteboardMeasure';
  if (![...document.fonts].some(face => face.family === family)) {
    document.fonts.add(await new FontFace(family, 'url(' + font + ')').load());
  }
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;contain:strict';
  const probes = requests.map(({ text, size, width }) => {
    const probe = document.createElement('div');
    probe.style.cssText = 'white-space:pre-wrap;overflow-wrap:break-word;tab-size:2;width:max-content';
    probe.style.font = size + 'px/1.35 ' + family + ', sans-serif';
    if (width) probe.style.maxWidth = width + 'px';
    probe.textContent = text + (text.endsWith('\n') ? '\u200b' : '');
    root.append(probe);
    return probe;
  });
  document.body.append(root);
  try {
    return probes.map(el => ({ w: el.offsetWidth + 4, h: el.offsetHeight + 2 }));
  } finally {
    root.remove();
  }
}

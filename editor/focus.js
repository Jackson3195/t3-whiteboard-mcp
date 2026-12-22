// Store listeners can run after a programmatic camera change. Recognise
// the exact camera record written by the app, even when delivery is deferred.
const automatic = new WeakMap();
export function rememberCamera(editor) {
  automatic.set(editor, editor.getCamera());
}
export function isAutomaticCamera(editor) {
  return automatic.get(editor) === editor.getCamera();
}

// Find the largest usable zoom between measured pieces of editor chrome.
// For each pair of horizontal limits, merge the blocked vertical intervals.
export function focusFrame(editor, bounds) {
  const viewport = editor.getViewportScreenBounds();
  const controls = [...editor.getContainer().querySelectorAll(
    '.tlui-menu-zone,[data-testid="style.panel"],.tlui-toolbar,.tlui-main-toolbar__tools,.tlui-navigation-zone'
  )].filter(el => el.offsetWidth && el.offsetHeight).map(el => {
    const r = el.getBoundingClientRect();
    return { l: r.left - viewport.x, r: r.right - viewport.x, t: r.top - viewport.y, b: r.bottom - viewport.y };
  }).sort((a, b) => a.t - b.t);
  // Frame headings are drawn above the shape at a fixed screen size.
  const pad = 14, title = 30;
  let best;
  for (const l of [0, ...controls.map(c => c.r)]) {
    for (const r of [viewport.w, ...controls.map(c => c.l)]) {
      if (l < 0 || r > viewport.w || r - l <= 2 * pad) continue;
      let top = 0;
      function consider(bottom) {
        const z = Math.min((r - l - 2 * pad) / bounds.w, (bottom - top - 2 * pad - title) / bounds.h);
        if (z > 0 && (!best || z > best.z)) best = { x: (l + r) / 2, y: (top + title + bottom) / 2, z };
      }
      for (const c of controls) {
        if (c.r <= l || c.l >= r) continue;
        consider(Math.min(viewport.h, c.t));
        top = Math.max(top, c.b);
      }
      consider(viewport.h);
    }
  }
  if (!best) throw new Error('No clear area for the frame. Expand the panel.');
  const steps = editor.getCameraOptions().zoomSteps;
  const z = Math.max(steps[0] * editor.getBaseZoom(), Math.min(best.z, steps.at(-1) * editor.getBaseZoom()));
  editor.setCamera({ x: best.x / z - bounds.center.x, y: best.y / z - bounds.center.y, z });
  rememberCamera(editor);
}

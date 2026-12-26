import { ArtifactFrameLimits } from '@nevo/specflow-contracts/sessions';

/**
 * The script in front of the content of an HTML artifact: a constant, nothing of an artifact is ever put into it.
 * It is a convenience, not a protection. The first line covers the one case no header does: a page
 * opened directly over plain HTTP, where browsers send no `Sec-Fetch-Dest`; the content behind it is
 * then never parsed. The messages are those of `parseArtifactFrameMessage`.
 */
export const ARTIFACT_FRAME_SCRIPT = `(() => {
  if (self === top) { document.write('<plaintext hidden>'); stop(); return; }
  const root = document.documentElement;
  const post = (message) => parent.postMessage(message, '*');

  let start = {};
  try { start = JSON.parse(name) || {}; } catch {}
  const theme = (value) => { root.dataset.theme = root.style.colorScheme = value === 'dark' ? 'dark' : 'light'; };
  theme(start.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  root.dataset.view = start.view === 'inline' ? 'inline' : 'window';
  addEventListener('message', (event) => {
    if (event.source === parent && event.data?.type === 'theme') theme(event.data.theme);
  });

  let failed = false;
  const fail = (reason, detail) => {
    if (failed) return;
    failed = true;
    post({ type: 'error', reason, detail: String(detail).slice(0, 300) });
  };
  // Browsers report a delayed size notice as an error too, and a refused eval the content caught itself.
  addEventListener('error', (event) => { if (!/^ResizeObserver loop/.test(event.message)) fail('script', event.message); });
  addEventListener('unhandledrejection', (event) => fail('script', event.reason?.message ?? event.reason));
  addEventListener('securitypolicyviolation', (event) => {
    if (event.effectiveDirective.startsWith('script-src') && !/eval$/.test(event.blockedURI)) fail('blocked', event.blockedURI);
  });

  // Assigned, so content with a name of its own like this one takes it.
  window.artifact = {
    answer: (value) => {
      const text = String(value ?? '');
      const long = text.length > ${ArtifactFrameLimits.answer};
      if (long) fail('script', 'artifact.answer takes at most ${ArtifactFrameLimits.answer} characters');
      post({ type: 'answer', text: long ? '' : text });
    },
  };

  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open],:popover-open')) post({ type: 'escape' });
  });
  // A link, and in Chromium a form with an address, would replace the content with an error page.
  addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href],area[href]');
    if (!link || event.defaultPrevented) return;
    event.preventDefault();
    const target = link.getAttribute('href');
    if (!target.startsWith('#')) return;
    const before = location.href;
    location.hash = target;
    // The same section again is no navigation, so nothing would scroll.
    if (location.href === before) (document.querySelector(':target') ?? (/^#(top)?$/i.test(target) ? root : null))?.scrollIntoView();
  });
  addEventListener('submit', (event) => {
    const method = event.submitter?.getAttribute('formmethod') ?? event.target.getAttribute('method');
    if (method?.toLowerCase() !== 'dialog') event.preventDefault();
  });
  // Neither takes the focus from the page around the frame nor scrolls that page.
  for (const [type, method] of [[HTMLElement, 'focus'], [Element, 'scrollIntoView']]) {
    const native = type.prototype[method];
    type.prototype[method] = function (options) { if (document.hasFocus()) native.call(this, options); };
  }
  // Opened by a script, a dialog or a popover would take it in Firefox; closed by one, a dialog gives it back
  // to what opened it, in every browser. While inert there is nothing to focus.
  for (const [type, method, page] of [[HTMLDialogElement, 'show'], [HTMLDialogElement, 'showModal'], [HTMLDialogElement, 'close', root], [HTMLElement, 'showPopover'], [HTMLElement, 'togglePopover']]) {
    const native = type.prototype[method];
    type.prototype[method] = function (...options) {
      if (document.hasFocus()) return native.apply(this, options);
      const held = page ?? this;
      const { inert } = held;
      held.inert = true;
      try { return native.apply(this, options); } finally { held.inert = inert; }
    };
  }

  // Not through requestAnimationFrame: a frame outside the window gets none in Chromium.
  // Content sized by 100vh is always taller than its frame by the same amount, whatever the frame gets: after a
  // few such steps the frame keeps its height. One late report is for an animation that only looked like it.
  let last = '';
  let view = 0;
  let above = 0;
  let chased = 0;
  const size = (late) => {
    const height = document.body.scrollHeight;
    const extra = Math.max(0, height - innerHeight);
    const resized = view !== innerHeight;
    if (extra === 0 || extra !== above) chased = 0;
    else if (resized) chased += 1;
    view = innerHeight;
    above = extra;
    if (chased > 2 && late !== true && root.dataset.view === 'inline') {
      if (resized && chased === 3) setTimeout(size, 300, true);
      if (chased > 3) document.body.style.paddingBlock = 0;
      return;
    }
    const width = Math.ceil(Math.max(0, ...[...document.body.children].map((child) => child.getBoundingClientRect().width)));
    if (last !== (last = height + ' ' + width)) post({ type: 'size', height, width });
  };
  addEventListener('DOMContentLoaded', () => {
    new ResizeObserver(size).observe(document.body);
    for (const kind of ['click', 'keyup', 'transitionend']) addEventListener(kind, () => setTimeout(size));
    size();
  });
})();`;

// Chapter openers on Night: one large plane that leaves the page, and the chapter title set large
// in the open dark field beside it. Openers are used for selected chapters only.
import { col, h, page, span } from './kit.mjs';
import { edge, leftOf, plane, ribbonFill } from './planes.mjs';

const { width: W, height: H } = page;

function openerText({ number, title, lead, x, size = 168 }) {
  return `<p class="abs num" style="left:${x}px;top:300px;font-size:20px;line-height:28px;font-weight:500;color:var(--fog)">${String(number).padStart(2, '0')}</p>
<h1 class="abs" style="left:${x - 6}px;top:${336 + (168 - size)}px;width:${span(6)}px;font-size:${size}px;line-height:${size}px;white-space:nowrap;font-weight:600;letter-spacing:-.055em;color:var(--snow)">${h(title)}</h1>
<p class="abs lead" style="left:${x}px;top:560px;width:${span(4) + 40}px;color:var(--fog)">${h(lead)}</p>`;
}

/** The brand gradient as a plane on the left; the title on the right. */
export function chapterColour(kit, { number, title = 'Colour.', lead, pageNo }) {
  return `<section class="pg night">
${leftOf(392, ribbonFill(kit, { angle: 118, start: 10, middle: 78, end: 128 }), { height: H })}
${openerText({ number, title, lead, x: col(7) })}
<div class="pageno" style="left:auto;right:${page.margin}px">${pageNo ?? ''}</div>
</section>`;
}

/**
 * A plane that hangs from the top edge on the right, slanted on its left, with a Deep Blue plane
 * behind it; the title stands on the left in the dark field.
 */
export function chapterHanging(kit, { number, title, lead, pageNo, size }) {
  const base = 520;
  const foot = 900;
  const deep = 1040;

  return `<section class="pg night">
${plane(
  [
    [edge(deep, 0, H), 0],
    [W + 2, 0],
    [W + 2, H + 2],
    [edge(deep, H, H), H + 2],
  ],
  'var(--deep-blue)',
)}
${plane(
  [
    [edge(foot, 0, H) + 120, -2],
    [W + 2, -2],
    [W + 2, base],
    [edge(foot, base, H) + 120, base],
  ],
  ribbonFill(kit, { angle: 160, start: 0, middle: 80, end: 130 }),
)}
${openerText({ number, title, lead, x: col(1), size })}
<div class="pageno">${pageNo ?? ''}</div>
</section>`;
}

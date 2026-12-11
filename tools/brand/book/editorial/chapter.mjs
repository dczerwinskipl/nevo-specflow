// A chapter opener on Night: the brand gradient as one large plane that leaves the page at the
// top, left and bottom, and the chapter title set large in the open dark field beside it.
import { col, h, page, span } from './kit.mjs';
import { leftOf, ribbonFill } from './planes.mjs';

export function chapterColour(kit, { number }) {
  const { height } = page;

  return `<section class="pg night">
${leftOf(392, ribbonFill(kit, { angle: 118, start: 10, middle: 78, end: 128 }), { height })}
<p class="abs num" style="left:${col(7)}px;top:300px;font-size:20px;line-height:28px;font-weight:500;color:var(--fog)">${String(number).padStart(2, '0')}</p>
<h1 class="abs" style="left:${col(7) - 6}px;top:336px;width:${span(6)}px;font-size:168px;line-height:168px;font-weight:600;letter-spacing:-.055em;color:var(--snow)">Colour.</h1>
<p class="abs lead" style="left:${col(7)}px;top:560px;width:${span(4)}px;color:var(--fog)">${h('Two seeds, a gradient between them, and the grounds that carry the page.')}</p>
<p class="abs small" style="left:${col(7)}px;bottom:${page.inset}px;color:var(--fog)">Nevo SpecFlow · Brand guidelines</p>
</section>`;
}

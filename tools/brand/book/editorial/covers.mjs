// Three cover directions for the editorial book. Each uses the approved logo files intact.
import { clause, stateRail } from './devices.mjs';
import { col, h, page, span } from './kit.mjs';

const chapters = [
  'Identity',
  'Logo',
  'Colour',
  'Typography',
  'Visual language',
  'Diagrams',
  'Applications',
  'Voice and tone',
  'Quick reference',
];

const year = (brand) => brand.meta.date.slice(0, 4);

/** (a) Minimal: the approved stacked lockup, one line of type, and space. */
export function coverMinimal(kit) {
  const { brand, logo, logoWidth } = kit;
  const file = 'stacked-colour-on-light-accessible';
  const height = 236;
  const width = logoWidth(file, height);
  const top = (page.height - height) / 2 - 40;

  return `<section class="pg">
${logo(file, { height, className: 'abs', style: `left:${(page.width - width) / 2}px;top:${top}px` })}
<p class="abs" style="left:0;right:0;top:${top + height + 64}px;text-align:center;font-size:22px;line-height:28px;font-weight:500;letter-spacing:-.015em;color:var(--slate)">Brand guidelines</p>
<p class="abs small num" style="left:${page.margin}px;bottom:48px">Edition ${h(year(brand))}</p>
<p class="abs small" style="right:${page.margin}px;bottom:48px">${h(brand.identity.tagline.value)}</p>
</section>`;
}

/** (b) Editorial: a large typographic title on the grid, contents as a quiet second voice. */
export function coverEditorial(kit) {
  const { brand, logo } = kit;
  const list = chapters
    .map(
      (chapter, index) =>
        `<li style="display:flex;gap:20px;padding:9px 0 10px;border-top:1px solid var(--line)"><span class="num" style="width:22px;color:var(--slate)">${String(index + 1).padStart(2, '0')}</span><span>${h(chapter)}</span></li>`,
    )
    .join('');

  return `<section class="pg">
${logo('horizontal-colour-on-light-accessible', { height: 36, className: 'abs', style: `left:${col(1)}px;top:64px` })}
<p class="abs small num" style="left:${col(10)}px;top:72px">Edition ${h(year(brand))}</p>
<h1 class="abs" style="left:${col(1) - 6}px;top:352px;width:${span(9)}px;font-size:168px;line-height:150px;font-weight:600;letter-spacing:-.055em">Brand<br>guidelines</h1>
<p class="abs lead" style="left:${col(1)}px;bottom:64px;width:${span(6)}px;color:var(--slate)">${h(brand.identity.tagline.value)}</p>
<ol class="abs list" style="left:${col(10)}px;top:352px;width:${span(3)}px;font-size:14px;line-height:21px;list-style:none;margin:0;padding:0;border-bottom:1px solid var(--line)">${list}</ol>
</section>`;
}

/**
 * (c) Expressive: a full Nevo Blue page carrying the two candidate devices. The title hangs its
 * clause number in the margin; the chapters run along a state rail that leaves both page edges.
 * The only logo is the approved monochrome white lockup, the variant made for Nevo Blue.
 */
export function coverExpressive(kit) {
  const { brand, logo, hex } = kit;
  const white = hex('paper');
  const textX = col(3);
  const rail = stateRail({
    steps: chapters,
    current: 0,
    x: textX,
    y: 612,
    width: page.width - page.margin - 112 - textX,
    node: 14,
    label: 14,
    numbered: true,
    bleed: page.width,
    colours: {
      line: white,
      done: white,
      current: white,
      ground: hex('nevo-blue'),
      text: white,
      muted: white,
    },
  });

  return `<section class="pg" style="background:var(--blue);color:var(--paper)">
${logo('horizontal-mono-white', { height: 32, className: 'abs', style: `left:${col(1)}px;top:64px` })}
<p class="abs num" style="right:${page.margin}px;top:72px;font-size:15px;line-height:20px;font-weight:500">Edition ${h(year(brand))}</p>
${clause('00', { x: textX, top: 236, size: 120, colour: white, weight: 300, gap: 0.22 })}
<h1 class="abs" style="left:${textX - 5}px;top:224px;width:${span(9)}px;font-size:120px;line-height:116px;font-weight:600;letter-spacing:-.045em">Brand<br>guidelines</h1>
${rail}
<p class="abs" style="left:${textX}px;bottom:64px;width:${span(6)}px;font-size:20px;line-height:28px;font-weight:500;letter-spacing:-.01em">${h(brand.identity.tagline.value)}</p>
</section>`;
}

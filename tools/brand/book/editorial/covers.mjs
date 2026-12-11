// Three cover directions for the editorial book. Each uses the approved logo files intact.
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

/** (a) Minimal: the mark, one line of type, and space. */
export function coverMinimal(kit) {
  const { brand, logo } = kit;
  const markHeight = 216;
  const markWidth = (188 / 176) * markHeight;

  return `<section class="pg">
${logo('mark-colour', { height: markHeight, className: 'abs', style: `left:${(page.width - markWidth) / 2}px;top:${(page.height - markHeight) / 2 - 36}px` })}
<div class="abs" style="left:0;right:0;top:${(page.height + markHeight) / 2 + 28}px;text-align:center">
  <p style="font-size:22px;line-height:28px;font-weight:600;letter-spacing:-.015em">Nevo SpecFlow</p>
  <p style="font-size:22px;line-height:28px;font-weight:400;letter-spacing:-.015em;color:var(--slate)">Brand guidelines</p>
</div>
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
${logo('horizontal-colour-on-light', { height: 36, className: 'abs', style: `left:${col(1)}px;top:64px` })}
<p class="abs small num" style="left:${col(10)}px;top:72px">Edition ${h(year(brand))}</p>
<h1 class="abs" style="left:${col(1) - 6}px;top:352px;width:${span(9)}px;font-size:168px;line-height:150px;font-weight:600;letter-spacing:-.055em">Brand<br>guidelines</h1>
<p class="abs lead" style="left:${col(1)}px;bottom:64px;width:${span(6)}px;color:var(--slate)">${h(brand.identity.tagline.value)}</p>
<ol class="abs list" style="left:${col(10)}px;top:352px;width:${span(3)}px;font-size:14px;line-height:21px;list-style:none;margin:0;padding:0;border-bottom:1px solid var(--line)">${list}</ol>
</section>`;
}

/**
 * (c) Expressive: a Night page with the colour mark at a very large uniform scale, placed so the
 * page edge crops its lower-right corner (the mark itself is the whole, undistorted file), and one
 * Nevo Blue field below the title holding the line and edition.
 */
export function coverExpressive(kit) {
  const { brand, logo } = kit;
  const markHeight = 760;
  const markWidth = (188 / 176) * markHeight;
  const markLeft = page.width - markWidth + 70;
  const markTop = page.height - markHeight + 120;
  const field = { width: span(5) + page.margin, height: 168 };

  return `<section class="pg night">
${logo('mark-colour', { height: markHeight, className: 'abs', style: `left:${markLeft}px;top:${markTop}px` })}
${logo('horizontal-mono-white', { height: 32, className: 'abs', style: `left:${col(1)}px;top:64px` })}
<h1 class="abs" style="left:${col(1) - 5}px;top:288px;width:${span(6)}px;font-size:120px;line-height:112px;font-weight:600;letter-spacing:-.05em;color:var(--snow)">Brand<br>guidelines</h1>
<div class="abs" style="left:0;bottom:0;width:${field.width}px;height:${field.height}px;background:var(--blue)"></div>
<p class="abs" style="left:${col(1)}px;bottom:56px;width:${span(5)}px;font-size:20px;line-height:28px;font-weight:500;letter-spacing:-.01em;color:var(--paper)">${h(brand.identity.tagline.value)}</p>
<p class="abs num" style="left:${col(1)}px;top:${page.height - field.height + 32}px;font-size:13px;line-height:18px;font-weight:500;color:var(--paper);opacity:.8">Edition ${h(year(brand))}</p>
</section>`;
}

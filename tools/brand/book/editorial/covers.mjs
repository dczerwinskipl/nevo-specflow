// Covers in the "Refined Architectural Diagonal" direction: the editorial cover's type hierarchy
// (a large two-line title, the logo, one line of tagline) with large slanted planes that divide the
// page. Every logo is an approved file, intact, on a ground made for it.
import { col, h, page, span } from './kit.mjs';
import { edge, plane, ribbonFill, rightOf, runOver } from './planes.mjs';

const year = (brand) => brand.meta.date.slice(0, 4);
const { width: W, height: H } = page;

const title = ({ top, size = 168, lineHeight = 150, colour, x = col(1) - 6 }) =>
  `<h1 class="abs" style="left:${x}px;top:${top}px;width:${span(8)}px;font-size:${size}px;line-height:${lineHeight}px;font-weight:600;letter-spacing:-.055em${colour ? `;color:${colour}` : ''}">Brand<br>guidelines</h1>`;

const tagline = (brand, colour, { bottom = page.inset } = {}) =>
  `<p class="abs lead" style="left:${col(1)}px;bottom:${bottom}px;width:${span(6)}px;color:${colour}">${h(brand.identity.tagline.value)}</p>`;

const edition = (brand, colour, position) =>
  `<p class="abs num" style="${position};font-size:13px;line-height:20px;font-weight:500;color:${colour}">Edition ${h(year(brand))}</p>`;

const logoTop = `left:${col(1)}px;top:${page.inset}px`;
const editionFoot = `left:${col(1)}px;bottom:${page.inset}px`;

/**
 * Light. Paper carries the type; a Mist plane takes the right of the page on one slanted edge
 * that stays clear of the title, and the brand gradient fills the far corner on a second edge.
 */
export function coverLight(kit) {
  const { brand, logo } = kit;
  const size = { width: W, height: H };

  return `<section class="pg">
${rightOf(840, 'var(--mist)', size)}
${rightOf(1190, ribbonFill(kit, { angle: 150, start: 58, middle: 94, end: 118 }), size)}
${logo('horizontal-colour-on-light-accessible', { height: 46, className: 'abs', style: logoTop })}
${edition(brand, 'var(--slate)', editionFoot)}
${title({ top: 300 })}
<p class="abs lead" style="left:${col(1)}px;top:640px;width:${span(6)}px;color:var(--slate)">${h(brand.identity.tagline.value)}</p>
</section>`;
}

/**
 * Light, second composition. One gradient plane hangs from the top edge and leaves the frame at
 * the top and the right; its lower edge is level, its left edge slanted. The title stands below it.
 */
export function coverLightHanging(kit) {
  const { brand, logo } = kit;
  const base = 420;
  const bottomX = 720 - runOver(H - base);

  return `<section class="pg">
${plane(
  [
    [edge(bottomX, 0, H), 0],
    [W + 2, 0],
    [W + 2, base],
    [edge(bottomX, base, H), base],
  ],
  ribbonFill(kit, { angle: 170, start: 0, middle: 92, end: 140 }),
)}
${logo('horizontal-colour-on-light-accessible', { height: 46, className: 'abs', style: logoTop })}
${title({ top: 500, size: 148, lineHeight: 134 })}
${edition(brand, 'var(--slate)', `right:${page.margin}px;bottom:${page.inset}px`)}
${tagline(brand, 'var(--slate)')}
</section>`;
}

/**
 * Dark. Night carries the type; a Deep Blue plane gives depth on the right, and a smaller
 * fragment of the brand gradient leaves the frame at its far corner.
 */
export function coverDark(kit) {
  const { brand, logo } = kit;
  const size = { width: W, height: H };

  return `<section class="pg night">
${rightOf(840, 'var(--deep-blue)', size)}
${rightOf(1290, ribbonFill(kit, { angle: 150, start: 66, middle: 96, end: 118 }), size)}
${logo('horizontal-colour-on-dark', { height: 46, className: 'abs', style: logoTop })}
${edition(brand, 'var(--fog)', editionFoot)}
${title({ top: 300, colour: 'var(--snow)' })}
<p class="abs lead" style="left:${col(1)}px;top:640px;width:${span(6)}px;color:var(--fog)">${h(brand.identity.tagline.value)}</p>
</section>`;
}

/**
 * Nevo Blue, led by the logo. One slanted edge divides the page into two surfaces: Nevo Blue
 * carries the stacked white lockup (the variant made for Nevo Blue) at a large size, and a Deep
 * Blue plane carries the title.
 */
export function coverBlue(kit) {
  const { brand, logo } = kit;
  const bottomX = 640;
  const logoHeight = 236;

  return `<section class="pg" style="background:var(--blue);color:var(--paper)">
${rightOf(bottomX, 'var(--deep-blue)', { width: W, height: H })}
${logo('stacked-mono-white', { height: logoHeight, className: 'abs', style: `left:${col(1)}px;top:${(H - logoHeight) / 2}px` })}
<h1 class="abs" style="left:${col(8) - 4}px;top:520px;width:${span(5)}px;font-size:88px;line-height:88px;font-weight:600;letter-spacing:-.045em">Brand<br>guidelines</h1>
<p class="abs lead" style="left:${col(8)}px;top:720px;width:${span(4)}px">${h(brand.identity.tagline.value)}</p>
${edition(brand, 'var(--paper)', `right:${page.margin}px;bottom:${page.inset}px`)}
</section>`;
}

// Covers in the "Refined Architectural Diagonal" direction: the editorial cover's type hierarchy
// (a large two-line title, the logo, one line of tagline) with large slanted planes that divide the
// page. Every logo is an approved file, intact, on a ground made for it.
import { col, h, page, span } from './kit.mjs';
import { edge, plane, ribbonFill, rightOf, runOver } from './planes.mjs';

const year = (brand) => brand.meta.date.slice(0, 4);
const { width: W, height: H } = page;

const title = ({ top, size = 168, lineHeight = 150, colour, x = col(1) - 6 }) =>
  `<h1 class="abs" style="left:${x}px;top:${top}px;width:${span(8)}px;font-size:${size}px;line-height:${lineHeight}px;font-weight:600;letter-spacing:-.055em${colour ? `;color:${colour}` : ''}">Brand<br>guidelines</h1>`;

const tagline = (brand, colour, { bottom = 64 } = {}) =>
  `<p class="abs lead" style="left:${col(1)}px;bottom:${bottom}px;width:${span(6)}px;color:${colour}">${h(brand.identity.tagline.value)}</p>`;

const edition = (brand, colour, position) =>
  `<p class="abs num" style="${position};font-size:13px;line-height:20px;font-weight:500;color:${colour}">Edition ${h(year(brand))}</p>`;

/**
 * Light. Paper carries the type; a Mist plane takes the right of the page on one slanted edge,
 * and the brand gradient fills the far corner on a second edge of the same tilt.
 */
export function coverLight(kit) {
  const { brand, logo } = kit;
  const size = { width: W, height: H };

  return `<section class="pg">
${rightOf(590, 'var(--mist)', size)}
${rightOf(1190, ribbonFill(kit, { angle: 150, start: 58, middle: 94, end: 118 }), size)}
${logo('horizontal-colour-on-light-accessible', { height: 46, className: 'abs', style: `left:${col(1)}px;top:64px` })}
${edition(brand, 'var(--slate)', `left:${col(1)}px;top:${H - 64 - 20}px`)}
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
${logo('horizontal-colour-on-light-accessible', { height: 46, className: 'abs', style: `left:${col(1)}px;top:64px` })}
${title({ top: 484, size: 148, lineHeight: 134 })}
${edition(brand, 'var(--slate)', `right:${page.margin}px;bottom:64px`)}
${tagline(brand, 'var(--slate)', { bottom: 64 })}
</section>`;
}

/**
 * Dark. Night carries the type; a Deep Blue plane gives depth on the right, and the brand
 * gradient, kept between Nevo Blue and Azure, overlaps it on an edge of the same tilt.
 */
export function coverDark(kit) {
  const { brand, logo } = kit;
  const size = { width: W, height: H };

  return `<section class="pg night">
${rightOf(590, 'var(--night-surface)', size)}
${rightOf(1190, ribbonFill(kit, { angle: 150, start: 58, middle: 94, end: 118 }), size)}
${logo('horizontal-colour-on-dark', { height: 46, className: 'abs', style: `left:${col(1)}px;top:64px` })}
${edition(brand, 'var(--fog)', `left:${col(1)}px;top:${H - 64 - 20}px`)}
${title({ top: 300, colour: 'var(--snow)' })}
<p class="abs lead" style="left:${col(1)}px;top:640px;width:${span(6)}px;color:var(--fog)">${h(brand.identity.tagline.value)}</p>
</section>`;
}

/**
 * Nevo Blue, second dark composition. The full identity colour as the ground; a Deep Blue plane
 * rises from the bottom right with a level top and a slanted left edge, and the white logo, the
 * variant made for Nevo Blue, is drawn large.
 */
export function coverBlue(kit) {
  const { brand, logo } = kit;
  const top = 600;
  const bottomX = 820;

  return `<section class="pg" style="background:var(--blue);color:var(--paper)">
${plane(
  [
    [edge(bottomX, top, H), top],
    [W + 2, top],
    [W + 2, H + 2],
    [bottomX, H + 2],
  ],
  'var(--deep-blue)',
)}
${logo('horizontal-mono-white', { height: 46, className: 'abs', style: `left:${col(1)}px;top:64px` })}
${title({ top: 236, colour: 'var(--paper)' })}
<p class="abs lead" style="left:${col(1)}px;top:584px;width:${span(5)}px;color:var(--paper)">${h(brand.identity.tagline.value)}</p>
${edition(brand, 'var(--paper)', `right:${page.margin}px;bottom:64px`)}
</section>`;
}

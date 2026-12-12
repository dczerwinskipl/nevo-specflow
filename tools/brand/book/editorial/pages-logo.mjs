// Logo: the lockups and variants, clear space and minimum sizes, grounds and misuse. Every logo is
// an approved file from logos/, scaled uniformly.
import { at, col, h, lead, list, page, shell, span, title } from './parts.mjs';
import { edge, plane } from './planes.mjs';

const { width: W, height: H } = page;

const caption = (text, x, y, width, colour = 'var(--slate)') =>
  `<p class="abs small" style="left:${x}px;top:${y}px;width:${width}px;color:${colour}">${text}</p>`;

/** Lockups on Paper above, the dark and Nevo Blue variants on a Night field below. */
export function logoPage(kit, { chapter, pageNo }) {
  const { logo } = kit;
  const nightTop = 540;
  const blueFoot = 600;
  const blueEdge = (y) => edge(blueFoot, y, H);
  const placed = (file, height, x, y) =>
    logo(file, { height, className: 'abs', style: `left:${x}px;top:${y}px` });

  return shell({
    chapter,
    pageNo,
    pageNoColour: 'var(--fog)',
    body: `<div class="abs" style="left:0;top:${nightTop}px;width:${W}px;height:${H - nightTop}px;background:var(--night)"></div>
${plane(
  [
    [blueEdge(nightTop), nightTop],
    [W + 2, nightTop],
    [W + 2, H + 2],
    [blueEdge(H), H + 2],
  ],
  'var(--blue)',
)}
${title('Logo')}
${lead('The logo combines the N mark, the "nevo" wordmark and the product name. Use the files in the package as they are: never redraw, retype or rearrange them.', { width: span(5) })}
${placed('horizontal-colour-on-light-accessible', 96, col(7), 150)}
${caption('<b style="color:var(--ink)">Horizontal lockup.</b> The default for documents, slides, the README and the web.', col(7), 270, span(5))}
${placed('stacked-colour-on-light-accessible', 120, col(7), 330)}
${caption('<b style="color:var(--ink)">Stacked lockup.</b> For square and narrow spaces.', col(7), 466, span(3))}
${placed('mark-colour', 72, col(10), 354)}
${caption('<b style="color:var(--ink)">Mark.</b> Where a square icon or avatar is needed.', col(10), 466, span(3))}
<p class="abs kicker" style="left:${col(1)}px;top:${nightTop + 48}px;color:var(--fog)">On dark grounds</p>
${placed('horizontal-colour-on-dark', 64, col(1), nightTop + 96)}
${caption('On Night and Ink, use the colour lockup with a white "nevo" wordmark.', col(1), nightTop + 184, span(3), 'var(--fog)')}
${placed('stacked-colour-on-dark', 96, col(4) + 10, nightTop + 96)}
<p class="abs kicker" style="left:${col(9) + 24}px;top:${nightTop + 48}px;color:var(--snow)">On Nevo Blue</p>
${placed('horizontal-mono-white', 56, col(9) + 24, nightTop + 100)}
${caption('Use only the white monochrome logo. The colour mark does not stand out against Nevo Blue.', col(9) + 24, nightTop + 184, span(3), 'var(--snow)')}
${caption('The light lockups on this page use the accessible "SpecFlow" colour recommended for communication on light grounds (Chapter 3).', col(1), H - 124, span(5), 'var(--fog)')}`,
  });
}

/** Clear space and minimum sizes: a neutral, technical page. */
export function clearSpacePage(kit, { chapter, pageNo }) {
  const { logo, logoWidth, context } = kit;
  const { mark } = context.product;
  const band = mark.bandWidth / mark.field.width;
  const markHeight = 200;
  const markWidth = logoWidth('mark-colour', markHeight);
  const clear = band * markWidth;
  const lockupHeight = 88;
  const lockupWidth = logoWidth('horizontal-colour-on-light-accessible', lockupHeight);
  const lockupClear = band * logoWidth('mark-colour', lockupHeight);
  const zone = (
    x,
    y,
    width,
    height,
    inset,
  ) => `<div class="abs" style="left:${x - inset}px;top:${y - inset}px;width:${width + 2 * inset}px;height:${height + 2 * inset}px;background:var(--mist);outline:1px dashed var(--line-strong, #9aa3ad);outline-offset:-1px"></div>
<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;outline:1px solid var(--line)"></div>`;
  const markX = col(1) + clear;
  const markY = 360;
  const lockX = col(6) + lockupClear;
  const lockY = markY + (markHeight - lockupHeight) / 2;
  const sizes = [
    { file: 'mark-colour', height: 16, label: 'Mark, 16 px', note: 'Minimum size on screen' },
    {
      file: 'horizontal-colour-on-light-accessible',
      height: 20,
      label: 'Horizontal lockup, 20 px mark',
      note: 'Minimum size on screen',
    },
    {
      file: 'horizontal-colour-on-light-accessible',
      height: 28,
      label: '28 px mark',
      note: 'Product header size',
    },
  ];

  return shell({
    chapter,
    pageNo,
    body: `${title('Clear space and size')}
${lead(`Keep clear space around the logo equal to one band of the mark: ${mark.bandWidth} of its ${mark.field.width} units, about ${band.toFixed(2)} × the mark width. Keep other elements out of it.`, { width: span(8) })}
${zone(markX, markY, markWidth, markHeight, clear)}
${logo('mark-colour', { height: markHeight, className: 'abs', style: `left:${markX}px;top:${markY}px` })}
${zone(lockX, lockY, lockupWidth, lockupHeight, lockupClear)}
${logo('horizontal-colour-on-light-accessible', { height: lockupHeight, className: 'abs', style: `left:${lockX}px;top:${lockY}px` })}
${caption('The tinted area is the clear space: one band on every side.', col(6), markY + markHeight + clear + 20, span(5))}
<p class="abs kicker" style="left:${col(1)}px;top:676px">Minimum sizes, shown at actual size</p>
${sizes
  .map(
    (
      size,
      index,
    ) => `${logo(size.file, { height: size.height, className: 'abs', style: `left:${col(1 + index * 3)}px;top:${740 - size.height / 2}px` })}
${caption(`<b style="color:var(--ink)">${h(size.label)}</b><br>${h(size.note)}`, col(1 + index * 3), 772, span(3))}`,
  )
  .join('')}
${at(
  { x: col(10), y: 676, width: span(3) },
  `<p class="h">In the product</p><p class="body" style="margin-top:6px">${h(kit.brand.logo.usage[3].rule)}</p>`,
)}`,
  });
}

/** Grounds: the allowed ground for each variant as flat fields, then what not to do. */
export function groundsPage(kit, { chapter, pageNo }) {
  const { logo, logoWidth, brand } = kit;
  const grounds = [
    {
      ground: 'var(--paper)',
      file: 'horizontal-colour-on-light-accessible',
      name: 'Paper',
      text: 'var(--ink)',
      outline: true,
    },
    {
      ground: 'var(--mist)',
      file: 'horizontal-colour-on-light-accessible',
      name: 'Mist',
      text: 'var(--ink)',
    },
    {
      ground: 'var(--night)',
      file: 'horizontal-colour-on-dark',
      name: 'Night',
      text: 'var(--snow)',
    },
    { ground: 'var(--ink)', file: 'horizontal-colour-on-dark', name: 'Ink', text: 'var(--snow)' },
    {
      ground: 'var(--blue)',
      file: 'horizontal-mono-white',
      name: 'Nevo Blue',
      text: 'var(--snow)',
    },
  ];
  const top = 300;
  const height = 230;
  const seam = 2;
  const width = (W - seam * (grounds.length - 1)) / grounds.length;
  const logoHeight = 40;
  const tiles = grounds
    .map((entry, index) => {
      const x = index * (width + seam);
      const lw = logoWidth(entry.file, logoHeight);

      return `<div class="abs" style="left:${x}px;top:${top}px;width:${width}px;height:${height}px;background:${entry.ground}${entry.outline ? ';box-shadow:inset 0 1px 0 var(--line),inset 0 -1px 0 var(--line)' : ''}"></div>
${logo(entry.file, { height: logoHeight, className: 'abs', style: `left:${x + (width - lw) / 2}px;top:${top + (height - logoHeight) / 2}px` })}
<p class="abs small" style="left:${x + 20}px;top:${top + height - 34}px;color:${entry.text};opacity:.85">${h(entry.name)}</p>`;
    })
    .join('');
  const donts = brand.logo.donts.items;

  return shell({
    chapter,
    pageNo,
    body: `${title('Grounds')}
${lead('Use a plain, solid background (ground): the light lockup on Paper and Mist, the lockup for dark backgrounds on Night and Ink, and only the white logo on Nevo Blue.', { width: span(6) })}
${tiles}
${at(
  { x: col(1), y: 590, width: span(4) },
  `<p class="h">Over images and gradients</p><p class="body" style="margin-top:6px">Do not put the logo straight onto a screenshot, a photo or a gradient. If it has to sit there, place it on a solid Paper or Night area that keeps the full clear space.</p>
<p class="h" style="margin-top:22px">Monochrome</p><p class="body" style="margin-top:6px">The one-colour logo in Ink or white is for single-colour print, embossing and Nevo Blue grounds.</p>`,
)}
<p class="abs h" style="left:${col(6)}px;top:590px">Do not</p>
${list(donts.slice(0, 5), { x: col(6), y: 620, width: span(3) })}
${list(donts.slice(5), { x: col(9) + 12, y: 620, width: span(4) - 12 })}`,
  });
}

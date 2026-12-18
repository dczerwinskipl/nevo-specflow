// Logo: the lockups and variants, clear space and minimum sizes, grounds and misuse. Every logo is
// an approved file from logos/, scaled uniformly.
import { dataUri } from '../../lib/html.mjs';
import { fromPackage } from '../../lib/paths.mjs';
import { at, col, h, lead, page, shell, span, title } from './parts.mjs';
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
<p class="abs kicker" style="left:${col(1)}px;top:${nightTop + 48}px;color:var(--fog)">On dark backgrounds</p>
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
<p class="abs kicker" style="left:${col(10) + 20}px;top:300px">Favicon and app icon</p>
${iconBlock(kit)}
${at(
  { x: col(10), y: 676, width: span(3) },
  `<p class="h">In the product</p><p class="body" style="margin-top:6px">${h(kit.brand.logo.usage[3].rule)}</p>`,
)}`,
  });
}

/** Logo backgrounds: the allowed ground for each variant as flat fields, then what not to do. */
export function groundsPage(kit, { chapter, pageNo }) {
  const { logo, logoWidth } = kit;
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
  const height = 170;
  const seam = 2;
  const width = (W - seam * (grounds.length - 1)) / grounds.length;
  const logoHeight = 36;
  const tiles = grounds
    .map((entry, index) => {
      const x = index * (width + seam);
      const lw = logoWidth(entry.file, logoHeight);

      return `<div class="abs" style="left:${x}px;top:${top}px;width:${width}px;height:${height}px;background:${entry.ground}${entry.outline ? ';box-shadow:inset 0 1px 0 var(--line),inset 0 -1px 0 var(--line)' : ''}"></div>
${logo(entry.file, { height: logoHeight, className: 'abs', style: `left:${x + (width - lw) / 2}px;top:${top + (height - logoHeight) / 2}px` })}
<p class="abs small" style="left:${x + 20}px;top:${top + height - 34}px;color:${entry.text};opacity:.85">${h(entry.name)}</p>`;
    })
    .join('');
  const light = 'horizontal-colour-on-light-accessible';
  const examples = [
    { ok: true, bg: 'var(--paper)', file: light, text: 'the supplied file on a plain background' },
    {
      bg: 'var(--paper)',
      file: light,
      style: 'transform:scale(1.45,.8)',
      text: 'stretch or squash',
    },
    {
      bg: 'var(--paper)',
      file: 'horizontal-colour-on-light',
      style: 'filter:hue-rotate(140deg) saturate(1.5)',
      text: 'recolour the bands or the ribbon',
    },
    { bg: 'var(--blue)', file: light, text: 'use the light logo on Nevo Blue' },
    {
      bg: 'var(--paper)',
      file: light,
      style: 'filter:drop-shadow(0 6px 5px rgba(0,0,0,.45)) drop-shadow(0 0 8px #00aff1)',
      text: 'add effects, glows or shadows',
    },
    {
      bg: 'var(--mist)',
      file: light,
      dy: -12,
      extra:
        '<span class="abs" style="left:34px;top:56px;font-size:10px;line-height:12px;font-weight:600;color:var(--ink)">Spec-driven development</span>',
      text: 'crowd the logo with other elements',
    },
    { bg: 'var(--paper)', file: light, style: 'transform:rotate(-14deg)', text: 'rotate it' },
    {
      bg: 'linear-gradient(120deg,var(--blue),var(--azure) 55%,var(--cyan))',
      file: 'horizontal-colour-on-dark',
      text: 'put it on a busy or low-contrast ground',
    },
  ];
  const cellWidth = (span(7) - 3 * 16) / 4;
  const thumbHeight = 84;
  const thumbs = examples
    .map((entry, index) => {
      const x = col(6) + (index % 4) * (cellWidth + 16);
      const y = 536 + Math.floor(index / 4) * 142;
      const lw = logoWidth(entry.file, 26);

      return `<div class="abs" style="left:${x}px;top:${y}px;width:${cellWidth}px;height:${thumbHeight}px;overflow:hidden;background:${entry.bg};box-shadow:inset 0 0 0 1px var(--line)">
${logo(entry.file, { height: 26, className: 'abs', style: `left:${(cellWidth - lw) / 2}px;top:${(thumbHeight - 26) / 2 + (entry.dy ?? 0)}px;${entry.style ?? ''}` })}${entry.extra ?? ''}</div>
${caption(`<b style="color:var(--ink)">${entry.ok ? 'Do:' : 'Do not'}</b> ${h(entry.text)}`, x, y + thumbHeight + 8, cellWidth)}`;
    })
    .join('');

  return shell({
    chapter,
    pageNo,
    body: `${title('Logo backgrounds')}
${lead('Use a plain, solid background (ground): the light lockup on Paper and Mist, the lockup for dark backgrounds on Night and Ink, and only the white logo on Nevo Blue.', { width: span(6) })}
${tiles}
${at(
  { x: col(1), y: 510, width: span(4) },
  `<p class="h">Over images and gradients</p><p class="body" style="margin-top:6px">Do not put the logo straight onto a screenshot, a photo or a gradient. If it has to sit there, place it on a solid Paper or Night area that keeps the full clear space.</p>
<p class="h" style="margin-top:22px">Monochrome</p><p class="body" style="margin-top:6px">The one-colour logo in Ink or white is for single-colour print, embossing and Nevo Blue backgrounds.</p>`,
)}
<p class="abs h" style="left:${col(6)}px;top:500px">Correct and incorrect use</p>
${thumbs}
${caption('Also do not outline the mark or the words, retype the wordmark, set the words in other weights or sizes, or separate them or change their order.', col(6), 830, span(7))}`,
  });
}

/** The favicon and app icon files from icons/, at the sizes they are used. */
function iconBlock(kit) {
  const { files } = kit.brand.icons;
  const img = (file, size, x, y) =>
    `<img class="abs" alt="" src="${dataUri(fromPackage(`icons/${file}`), 'image/png')}" style="left:${x}px;top:${y}px;width:${size}px;height:${size}px">`;
  const exists = (file) => files.some((entry) => entry.file === file);
  const x0 = col(10) + 20;

  if (
    !['app-icon-512.png', 'app-icon-light-512.png', 'favicon-32.png', 'favicon-16.png'].every(
      exists,
    )
  ) {
    throw new Error('brand book: icon files are missing from brand.icons.files');
  }

  return `${img('app-icon-512.png', 96, x0, 340)}
${img('app-icon-light-512.png', 96, x0 + 112, 340)}
${caption('<b style="color:var(--ink)">App icon.</b> Dark and light, 512 and 1024 px.', x0, 446, span(3) - 20)}
${img('favicon-32.png', 32, x0, 510)}
${img('favicon-16.png', 16, x0 + 48, 518)}
${caption('<b style="color:var(--ink)">Favicon.</b> 16 and 32 px at actual size, also as SVG.', x0 + 80, 508, span(3) - 100)}`;
}

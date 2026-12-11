// Logo on grounds (allowed and not allowed, with the scrim rule) and the favicon / app icon
// proposals at their real pixel sizes. Both sheets are light; the tiles carry the grounds.
import { el, escapeHtml } from '../lib/html.mjs';
import { iconSvg } from '../lib/logo.mjs';
import { svg } from '../lib/motif.mjs';
import { themeColours } from '../lib/theme.mjs';
import { application, artboard, at, lockup, text, variantById } from './common.mjs';

const verdictGlyph = (allowed, colour) =>
  svg(
    20,
    20,
    allowed
      ? `<path d="M4 10.5L8.5 15L16 5.5" stroke="${colour}" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="M5 5L15 15M15 5L5 15" stroke="${colour}" stroke-width="2.2" stroke-linecap="round"/>`,
  );

// mode 'book': the header-less plate at its real size in the book, so every label stays readable.
function groundsSheet(context, images, mode = 'png') {
  const { brand, product, colours } = context;
  const item = application(brand, 'logo-grounds');
  const c = themeColours(brand, colours, 'light');
  const book = mode === 'book';
  const [width, height] = book ? brand.book.plateArtwork : item.size;
  const margin = book ? 0 : brand.geometry.layout.margin;
  const columns = 4;
  const gap = book ? 24 : 32;
  const tileWidth = (width - 2 * margin - (columns - 1) * gap) / columns;
  const tileHeight = book ? 220 : 264;
  const rowPitch = tileHeight + (book ? 100 : 120);
  const top = book ? 0 : 248;
  const markHeight = book ? 48 : 72;
  const clearSpace = (product.mark.bandWidth * markHeight) / product.mark.field.height;
  const groundName = (id) => (id === 'screenshot' ? 'Screenshot' : colours.get(id).name);
  const tiles = item.grounds
    .map((entry, index) => {
      const x = margin + (index % columns) * (tileWidth + gap);
      const y = top + Math.floor(index / columns) * rowPitch;
      const logo = lockup(context, {
        variant: entry.variant,
        markHeight,
        prefix: `grounds-${mode}-${index}`,
      });
      const ground =
        entry.ground === 'screenshot'
          ? {
              'background-image': images.css(item.screenshot),
              'background-size': 'cover',
              'background-position': 'left top',
            }
          : { background: colours.hex(entry.ground) };
      const scrimmed = entry.scrim
        ? el(
            'div',
            { background: colours.hex(entry.scrim), padding: clearSpace, 'border-radius': 12 },
            logo,
          )
        : logo;

      return [
        at(
          x,
          y,
          {
            width: tileWidth,
            height: tileHeight,
            'box-sizing': 'border-box',
            'border-radius': 16,
            border: entry.ground === 'paper' ? `1px solid ${c.line}` : undefined,
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'center',
            ...ground,
          },
          scrimmed,
        ),
        at(
          x,
          y + tileHeight + 16,
          { width: tileWidth },
          [
            el(
              'div',
              { display: 'flex', gap: 8, 'align-items': 'center' },
              [
                verdictGlyph(entry.allowed, c.text),
                text(
                  brand,
                  'body',
                  c.text,
                  `${entry.allowed ? 'Allowed' : 'Not allowed'} · ${groundName(entry.ground)}`,
                  { 'font-weight': 600 },
                ),
              ].join(''),
            ),
            text(
              brand,
              'caption',
              c.textSecondary,
              entry.note ?? variantById(brand, entry.variant).title,
              { 'margin-top': 4, 'padding-left': 28 },
            ),
          ].join(''),
        ),
      ].join('');
    })
    .join('');
  const rule = brand.logo.usage.find((entry) => entry.id === 'grounds');

  return artboard(
    { width, height, ground: c.ground, text: c.text },
    [
      book
        ? ''
        : at(
            margin,
            margin,
            { width: 1400 },
            [
              text(brand, 'label', c.textSecondary, item.title),
              text(brand, 'lead', c.text, rule.rule, { 'margin-top': 16 }),
            ].join(''),
          ),
      tiles,
    ].join(''),
  );
}

function iconsSheet(context, mode = 'png') {
  const { brand, product, colours } = context;
  const item = application(brand, 'icons');
  const c = themeColours(brand, colours, 'light');
  const book = mode === 'book';
  const [width, height] = book ? brand.book.plateArtwork : item.size;
  const margin = book ? 48 : brand.geometry.layout.margin;
  const files = brand.icons.files.filter((file) => file.size && item.sizes.includes(file.size));
  const gap = book ? 48 : 72;
  const baseline = book ? 420 : 832;
  // In the book, icons larger than bookMaxSize are shown smaller, and say so.
  const shown = (size) => (book ? Math.min(size, item.bookMaxSize) : size);
  let x = margin;
  const icons = files
    .map((file) => {
      const tile = brand.icons.tiles.find((candidate) => candidate.id === file.tile);
      const icon = iconSvg({
        brand,
        mark: product.mark,
        colours,
        tile,
        kind: file.kind,
        fullBleed: file.fullBleed,
        size: file.size,
      })
        .replace(/id="nevo-icon-/g, `id="sheet-${mode}-${file.size}-${file.tile}-`)
        .replace(/url\(#nevo-icon-/g, `url(#sheet-${mode}-${file.size}-${file.tile}-`)
        .replace(
          /<svg /,
          `<svg style="display:block;width:${shown(file.size)}px;height:${shown(file.size)}px" `,
        );
      const size = shown(file.size);
      const block = [
        at(x, baseline - size, {}, icon),
        at(
          x,
          baseline + 24,
          { width: Math.max(size, 120) },
          [
            text(
              brand,
              'caption',
              c.text,
              size === file.size
                ? `${file.size} px`
                : item.shownAtNote.replace('{size}', file.size).replace('{shown}', size),
              { 'font-weight': 600 },
            ),
            el(
              'div',
              {
                'margin-top': 4,
                'font-family': product.css.fontMono,
                'font-size': 13,
                'line-height': '18px',
                color: c.textSecondary,
              },
              escapeHtml(file.file),
            ),
          ].join(''),
        ),
      ].join('');
      x += Math.max(size, 120) + gap;

      return block;
    })
    .join('');

  return artboard(
    { width, height, ground: c.surface, text: c.text },
    [
      book
        ? ''
        : at(
            margin,
            margin,
            { width: 1400 },
            [
              text(brand, 'label', c.textSecondary, item.title),
              text(brand, 'lead', c.text, brand.icons.summary, { 'margin-top': 16 }),
            ].join(''),
          ),
      icons,
    ].join(''),
  );
}

/** The grounds and icons sheets as book plates (header-less, real size in the book). */
export function logoSheetPlates(context, images) {
  const [width, height] = context.brand.book.plateArtwork;

  return [
    {
      file: 'examples/logo-grounds.png',
      width,
      height,
      html: groundsSheet(context, images, 'book'),
    },
    { file: 'examples/icons.png', width, height, html: iconsSheet(context, 'book') },
  ];
}

export function logoSheetArtworks(context, images) {
  const grounds = application(context.brand, 'logo-grounds');
  const icons = application(context.brand, 'icons');

  return [
    {
      file: `examples/${grounds.id}.png`,
      title: grounds.title,
      width: grounds.size[0],
      height: grounds.size[1],
      html: groundsSheet(context, images),
    },
    {
      file: `examples/${icons.id}.png`,
      title: icons.title,
      width: icons.size[0],
      height: icons.size[1],
      html: iconsSheet(context),
    },
  ];
}

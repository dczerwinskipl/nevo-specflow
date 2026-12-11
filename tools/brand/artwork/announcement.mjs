// Feature announcement (Agent notes): a social card and a square post, light and dark. The motif
// is bands and folds only: upright bands (a Specification and its Tasks) joined by the ribbon,
// abstract shapes, never an app list.
// Type comes from the communication scale; the ribbon is the one decorative gradient moment.
import { el } from '../lib/html.mjs';
import { bandsAndRibbon, radiusRatio, svg } from '../lib/motif.mjs';
import { themeColours } from '../lib/theme.mjs';
import { application, artboard, at, lockup, lockupVariant, lucideIcon, text } from './common.mjs';

/**
 * Upright bands in a `width` × `height` box (optionally a neutral one hanging from the top, then
 * the Specification and Task bands) and the ribbon joining the last two. `bleed` runs the Task band
 * off the bottom edge.
 */
function notesMotif(context, c, prefix, { width, height, bandWidth, bleed, right, hanging }) {
  const { brand, product, colours } = context;
  const radius = radiusRatio(product.mark) * bandWidth;
  const gap = Math.round(bandWidth * 0.5);
  const count = hanging ? 3 : 2;
  const x0 = width - right - count * bandWidth - (count - 1) * gap;
  const column = (index) => x0 + index * (bandWidth + gap);
  const bands = [
    ...(hanging
      ? [{ x: column(0), y: -radius, height: Math.round(height * 0.38), fill: c.surface }]
      : []),
    {
      x: column(count - 2),
      y: Math.round(height * 0.12),
      height: Math.round(height * 0.62),
      fill: colours.hex('deep-blue'),
    },
    {
      x: column(count - 1),
      y: Math.round(height * 0.32),
      height: bleed ? height : Math.round(height * 0.68),
      fill: colours.hex('teal'),
    },
  ];

  return svg(
    width,
    height,
    bandsAndRibbon({
      prefix,
      brand,
      colours,
      mark: product.mark,
      width: bandWidth,
      bands,
      ribbon: { from: count - 2, to: count - 1 },
    }),
  );
}

function claimRow(context, c, icon, claim) {
  return el(
    'div',
    { display: 'flex', gap: 16, 'align-items': 'flex-start' },
    [
      el('div', { 'padding-top': 2 }, lucideIcon(icon, { size: 20, colour: c.textSecondary })),
      text(context.brand, 'body', c.text, claim, { 'text-wrap': 'pretty' }),
    ].join(''),
  );
}

function announcement(context, theme, format) {
  const { brand, product, colours } = context;
  const item = application(brand, 'feature-announcement');
  const c = themeColours(brand, colours, theme);
  const [width, height] = format.size;
  const { layout } = brand.geometry;
  const margin = Math.round((layout.margin * width) / layout.canvas[0] / layout.grid) * layout.grid;
  const icon = (name) => product.lucide.find((entry) => entry.name === name);
  const prefix = `announce-${format.id}-${theme}`;
  const claims = item.claims
    .slice(0, format.claims)
    .map((claim, index) => claimRow(context, c, icon(item.claimIcons[index]), claim))
    .join(el('div', { height: 12 }));
  const logo = at(
    margin,
    margin,
    {},
    lockup(context, {
      variant: lockupVariant(context, theme),
      markHeight: 40,
      prefix: `${prefix}-logo`,
    }),
  );
  const copyBlock = (copyWidth) =>
    [
      text(brand, 'label', c.highlightText, item.eyebrow),
      text(brand, 'display', c.text, item.headline, { 'margin-top': 16, 'text-wrap': 'balance' }),
      text(brand, 'lead', c.textSecondary, item.lead, {
        'margin-top': 16,
        'max-width': copyWidth,
        'text-wrap': 'pretty',
      }),
      el(
        'div',
        {
          'margin-top': 32,
          'padding-top': 24,
          'border-top': `1px solid ${c.line}`,
          width: copyWidth,
        },
        claims,
      ),
    ].join('');

  if (format.id === 'social') {
    const motifWidth = 400;

    return artboard(
      { width, height, ground: c.ground, text: c.text },
      [
        at(
          width - motifWidth,
          0,
          {},
          notesMotif(context, c, prefix, {
            width: motifWidth,
            height,
            bandWidth: 96,
            bleed: true,
            right: 64,
          }),
        ),
        logo,
        // The copy sits on the bottom margin: top-left logo, bottom-left message.
        at(margin, 'auto', { bottom: margin, width: 780 }, copyBlock(780)),
      ].join(''),
    );
  }

  const motifHeight = 640;

  return artboard(
    { width, height, ground: c.ground, text: c.text },
    [
      at(
        0,
        0,
        {},
        notesMotif(context, c, prefix, {
          width,
          height: motifHeight,
          bandWidth: 144,
          bleed: false,
          right: 136,
          hanging: true,
        }),
      ),
      logo,
      at(
        margin,
        'auto',
        { bottom: margin, width: width - 2 * margin },
        copyBlock(width - 2 * margin),
      ),
    ].join(''),
  );
}

export function announcementArtworks(context) {
  const item = application(context.brand, 'feature-announcement');

  return item.themes.flatMap((theme) =>
    item.formats.map((format) => ({
      file: `examples/${item.id}-${format.id}-${theme}.png`,
      title: `${item.title}, ${format.id} ${format.size.join(' × ')}, ${theme}`,
      width: format.size[0],
      height: format.size[1],
      html: announcement(context, theme, format),
    })),
  );
}

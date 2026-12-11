// Illustration style: four spot illustrations in the bands-and-folds language (Specification,
// Task breakdown, Agent session, Review and approval), each with one highlight or one gradient
// moment, plus the don'ts as text tiles only. Light and dark.
import { el } from '../lib/html.mjs';
import { bandsAndRibbon, radiusRatio, svg } from '../lib/motif.mjs';
import { themeColours } from '../lib/theme.mjs';
import { application, artboard, at, text } from './common.mjs';

const tile = 400;

/** Each spot draws into a 400 × 400 tile whose own fill is the theme surface. */
const spots = {
  specification(context, c, prefix) {
    const { brand, product, colours } = context;
    const band = bandsAndRibbon({
      prefix,
      brand,
      colours,
      mark: product.mark,
      width: 96,
      bands: [{ x: 88, y: 64, height: 272, fill: colours.hex('deep-blue') }],
    });
    const r = radiusRatio(product.mark) * 40;
    const lines = [
      [216, 96, 112, c.ground],
      [216, 152, 88, c.ground],
      [216, 208, 112, c.highlight],
      [216, 264, 64, c.ground],
    ]
      .map(
        ([x, y, w, fill]) =>
          `<rect x="${x}" y="${y}" width="${w}" height="32" rx="${r}" fill="${fill}"/>`,
      )
      .join('');

    return band + lines;
  },
  breakdown(context, c, prefix) {
    const { brand, product, colours } = context;
    const radius = radiusRatio(product.mark) * 72;
    const top = `<rect x="64" y="64" width="272" height="72" rx="${radius}" fill="${colours.hex('deep-blue')}"/>`;
    const heights = [176, 136, 200, 152];
    const bands = heights.map((height, index) => ({
      x: 64 + index * 74,
      y: 160,
      height,
      fill: index === 2 ? c.highlight : c.ground,
    }));

    return top + bandsAndRibbon({ prefix, brand, colours, mark: product.mark, width: 50, bands });
  },
  session(context, c, prefix) {
    const { brand, product, colours } = context;
    const badgeSize = 96;
    const bands = [
      { x: 72, y: 96, height: badgeSize, fill: c.ground },
      { x: 232, y: 128, height: 200, fill: colours.hex('teal') },
    ];
    const inset = 3;
    const badge = `<rect x="${72 + inset}" y="${96 + inset}" width="${badgeSize - 2 * inset}" height="${badgeSize - 2 * inset}" rx="${radiusRatio(product.mark) * badgeSize}" fill="none" stroke="${c.text}" stroke-width="6"/>`;
    const ribbon = bandsAndRibbon({
      prefix,
      brand,
      colours,
      mark: product.mark,
      width: badgeSize,
      bands,
      ribbon: { from: 0, to: 1 },
      shadow: 'to',
    });

    // The badge sits on top of the ribbon's start: work leaves the agent along the ribbon.
    return ribbon + badge;
  },
  review(context, c, prefix) {
    const { brand, product, colours } = context;
    const bands = [
      { x: 64, y: 72, height: 256, fill: colours.hex('deep-blue') },
      { x: 256, y: 72, height: 256, fill: colours.hex('teal') },
    ];
    const cx = 200;
    const cy = 200;
    const half = 36;
    const path = `<path d="M144 ${cy}H256" stroke="${c.lineStrong}" stroke-width="4" stroke-linecap="round"/>`;
    const gate = `<path d="M${cx} ${cy - half}L${cx + half} ${cy}L${cx} ${cy + half}L${cx - half} ${cy}Z" fill="${c.highlight}" stroke="${c.highlight}" stroke-width="10" stroke-linejoin="round"/>`;

    return (
      bandsAndRibbon({ prefix, brand, colours, mark: product.mark, width: 80, bands }) + path + gate
    );
  },
};

function crossGlyph(colour) {
  return svg(
    20,
    20,
    `<path d="M5 5L15 15M15 5L5 15" stroke="${colour}" stroke-width="2" stroke-linecap="round"/>`,
  );
}

function illustrations(context, theme) {
  const { brand, colours } = context;
  const item = application(brand, 'illustrations');
  const c = themeColours(brand, colours, theme);
  const [width, height] = item.size;
  const { margin } = brand.geometry.layout;
  const gap = (width - 2 * margin - item.spots.length * tile) / (item.spots.length - 1);
  const top = 272;
  const spotHtml = item.spots
    .map((spot, index) => {
      const x = margin + index * (tile + gap);

      return [
        at(
          x,
          top,
          {
            width: tile,
            height: tile,
            background: c.surface,
            'border-radius': 24,
            overflow: 'hidden',
          },
          svg(tile, tile, spots[spot.id](context, c, `illus-${theme}-${spot.id}`)),
        ),
        at(
          x,
          top + tile + 24,
          { width: tile },
          [
            text(brand, 'body', c.text, spot.title, { 'font-weight': 600 }),
            text(brand, 'body', c.textSecondary, spot.meaning, {
              'margin-top': 4,
              'font-size': 15,
              'line-height': '22px',
            }),
          ].join(''),
        ),
      ].join('');
    })
    .join('');
  const dontTop = 880;
  const dontWidth = (width - 2 * margin - 2 * 24 - 160) / item.donts.length;
  const donts = item.donts
    .map((dont, index) =>
      at(
        margin + 160 + index * (dontWidth + 24),
        dontTop,
        {
          width: dontWidth,
          height: 120,
          'box-sizing': 'border-box',
          padding: '20px 24px',
          border: `1.5px dashed ${c.lineStrong}`,
          'border-radius': 16,
        },
        [
          el(
            'div',
            { display: 'flex', gap: 10, 'align-items': 'center' },
            [
              crossGlyph(c.text),
              text(brand, 'body', c.text, dont.title, { 'font-weight': 600 }),
            ].join(''),
          ),
          text(brand, 'caption', c.textSecondary, dont.reason, { 'margin-top': 10 }),
        ].join(''),
      ),
    )
    .join('');

  return artboard(
    { width, height, ground: c.ground, text: c.text },
    [
      at(
        margin,
        margin,
        { width: 1300 },
        [
          text(brand, 'label', c.textSecondary, item.title),
          text(brand, 'title', c.text, brand.geometry.motif, { 'margin-top': 16 }),
          text(brand, 'lead', c.textSecondary, brand.geometry.illustration.style, {
            'margin-top': 16,
          }),
        ].join(''),
      ),
      spotHtml,
      at(
        margin,
        dontTop,
        { width: 136 },
        [
          text(brand, 'label', c.textSecondary, "Don't"),
          text(brand, 'caption', c.textSecondary, item.dontRule, { 'margin-top': 12 }),
        ].join(''),
      ),
      donts,
    ].join(''),
  );
}

export function illustrationArtworks(context) {
  const item = application(context.brand, 'illustrations');

  return item.themes.map((theme) => ({
    file: `examples/${item.id}-${theme}.png`,
    title: `${item.title}, ${theme}`,
    width: item.size[0],
    height: item.size[1],
    html: illustrations(context, theme),
  }));
}

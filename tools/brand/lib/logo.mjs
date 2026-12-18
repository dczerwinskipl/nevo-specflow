// Builds every logo and icon SVG from the product's mark geometry and the outlined wordmark files.
// All lettering is outlined paths: no <text>, no font dependency. Layout values come from
// brand.json (logo.wordmark.geometry / stacked) and colours from brand.json colour ids.
import { readFileSync } from 'node:fs';
import { fromPackage } from './paths.mjs';

const round = (value) => Math.round(value * 1000) / 1000;
const attribute = (name, value) => (value === undefined ? '' : ` ${name}="${value}"`);

export function readWordmarkFile(brand, file) {
  const svg = readFileSync(fromPackage(`${brand.logo.wordmark.sourceDir}/${file}`), 'utf8');
  const data = (name) => {
    const match = new RegExp(`data-${name}="([^"]+)"`).exec(svg);
    if (!match) {
      throw new Error(`brand: wordmark ${file} has no data-${name}`);
    }

    return match[1];
  };

  const d = /<path d="([^"]+)"\/>/.exec(svg)?.[1];
  const viewBox = data('text') && /viewBox="([^"]+)"/.exec(svg)?.[1].split(' ').map(Number);
  if (!d || !viewBox) {
    throw new Error(`brand: wordmark ${file} has no path`);
  }

  return {
    d,
    minX: viewBox[0],
    minY: viewBox[1],
    maxX: viewBox[0] + viewBox[2],
    maxY: viewBox[1] + viewBox[3],
    advance: Number(data('advance')),
    xHeight: Number(data('x-height')),
    capHeight: Number(data('cap-height')),
  };
}

export function wordmarkPair(brand, { nevo, product } = {}) {
  const { wordmark } = brand.logo;
  const nevoId = nevo ?? wordmark.selected;
  const productId = product ?? wordmark.productWord.selected;
  const nevoCandidate = wordmark.candidates.find((candidate) => candidate.id === nevoId);
  const productCandidate = wordmark.productWord.candidates.find(
    (candidate) => candidate.id === productId,
  );
  if (!nevoCandidate || !productCandidate) {
    throw new Error(`brand: unknown wordmark candidate ${nevoId} / ${productId}`);
  }

  return {
    nevo: { ...readWordmarkFile(brand, nevoCandidate.file), candidate: nevoCandidate },
    product: { ...readWordmarkFile(brand, productCandidate.file), candidate: productCandidate },
  };
}

/** The mark's paths in its field (read from NevoMark.tsx); `prefix` keeps gradient ids unique per document. */
export function markGroup({ brand, mark, colours, appearance, fill, prefix }) {
  const { leftBack, rightBack, ribbon } = mark.geometry;
  if (appearance === 'monochrome') {
    return `<g fill="${fill}"><path d="${leftBack}"/><path d="${rightBack}"/><path d="${ribbon}"/></g>`;
  }

  const hex = (id) => colours.hex(id);
  const stops = (list) =>
    list
      .map(
        ([offset, colour, opacity]) =>
          `<stop offset="${offset}" stop-color="${colour}"${attribute('stop-opacity', opacity)}/>`,
      )
      .join('');
  const band = [
    [0, hex('deep-blue')],
    [0.5, hex('steel-teal')],
    [1, hex('teal')],
  ];
  const shadow = hex('night');
  const id = (name) => `${prefix}-${name}`;
  const vector = (name) => {
    const { x1, x2, y1, y2 } = mark.gradients[name];

    return `x1="${x1}" x2="${x2}" y1="${y1}" y2="${y2}"`;
  };

  return [
    '<defs>',
    `<linearGradient id="${id('back-left')}" ${vector('leftBack')} gradientUnits="userSpaceOnUse">${stops(band)}</linearGradient>`,
    `<linearGradient id="${id('back-right')}" ${vector('rightBack')} gradientUnits="userSpaceOnUse">${stops(band)}</linearGradient>`,
    `<linearGradient id="${id('shadow-left')}" ${vector('leftShadow')} gradientUnits="userSpaceOnUse">${stops(
      [
        [0, shadow],
        [0.5, shadow, 0],
        [1, shadow, 0],
      ],
    )}</linearGradient>`,
    `<linearGradient id="${id('shadow-right')}" ${vector('rightShadow')} gradientUnits="userSpaceOnUse">${stops(
      [
        [0, shadow, 0],
        [0.5, shadow, 0],
        [1, shadow],
      ],
    )}</linearGradient>`,
    `<linearGradient id="${id('ribbon')}" ${vector('ribbon')} gradientUnits="userSpaceOnUse">${stops(
      brand.colour.brand.gradients
        .find((gradient) => gradient.id === 'ribbon')
        .stops.map((stop) => [stop.offset, hex(stop.colour)]),
    )}</linearGradient>`,
    '</defs>',
    `<path d="${leftBack}" fill="url(#${id('back-left')})"/>`,
    `<path d="${leftBack}" fill="url(#${id('shadow-left')})" fill-opacity="${mark.foldShadowOpacity.left}"/>`,
    `<path d="${rightBack}" fill="url(#${id('back-right')})"/>`,
    `<path d="${rightBack}" fill="url(#${id('shadow-right')})" fill-opacity="${mark.foldShadowOpacity.right}"/>`,
    `<path d="${ribbon}" fill="url(#${id('ribbon')})"/>`,
  ].join('');
}

/** Resolves a variant (brand.json logo.variants) to the mark appearance and word fills. */
function variantFills(variant, colours) {
  if (variant.mark === 'monochrome') {
    const fill = colours.hex(variant.colour);

    return { appearance: 'monochrome', markFill: fill, nevoFill: fill, productFill: fill };
  }

  return {
    appearance: 'brand',
    nevoFill: colours.hex(variant.brandWord),
    productFill: colours.hex(variant.productWord),
  };
}

const wordPath = (word, x, y, scale, fill) =>
  `<path transform="translate(${round(x)} ${round(y)}) scale(${round(scale)})" fill="${fill}" d="${word.d}"/>`;

/**
 * Lays out a lockup in mark units (mark field 188 × 176). Returns the SVG body and its tight box.
 * Horizontal: the README lockup geometry. Stacked: brand.json logo.wordmark.stacked proportions.
 */
export function lockupLayout(brandJson, mark, pair, composition) {
  const { geometry, stacked } = brandJson.logo.wordmark;
  const scaleFor = (fontSize) => {
    const productScale = fontSize / 100;
    // x-height alignment: "nevo" is scaled so its x-height equals the product word's.
    const nevoScale = (pair.product.xHeight * productScale) / pair.nevo.xHeight;

    return { productScale, nevoScale };
  };

  if (composition === 'horizontal') {
    const fontSize = (geometry.fontSize * mark.field.height) / geometry.markHeight;
    const { productScale, nevoScale } = scaleFor(fontSize);
    const baseline = (geometry.baselineFromMarkTop * mark.field.height) / geometry.markHeight;
    const nevoX =
      mark.field.width + (geometry.markToWordGap * mark.field.height) / geometry.markHeight;
    const productX = nevoX + pair.nevo.advance * nevoScale + geometry.wordGapEm * fontSize;
    const width = productX + pair.product.maxX * productScale;

    return {
      width: round(width),
      height: mark.field.height,
      markTransform: '',
      words: { nevo: [nevoX, baseline, nevoScale], product: [productX, baseline, productScale] },
    };
  }

  const fontSize = stacked.fontSizeToMarkHeight * mark.field.height;
  const { productScale, nevoScale } = scaleFor(fontSize);
  const gap = stacked.gapToMarkHeight * mark.field.height;
  const capTop = pair.product.capHeight * productScale;
  const baseline = mark.field.height + gap + capTop;
  const rowLeft = pair.nevo.minX * nevoScale;
  const productOffset =
    pair.nevo.advance * nevoScale + brandJson.logo.wordmark.geometry.wordGapEm * fontSize;
  const rowRight = productOffset + pair.product.maxX * productScale;
  const rowWidth = rowRight - rowLeft;
  const width = Math.max(rowWidth, mark.field.width);
  const rowX = (width - rowWidth) / 2 - rowLeft;
  const descent = Math.max(pair.nevo.maxY * nevoScale, pair.product.maxY * productScale);

  return {
    width: round(width),
    height: round(baseline + descent),
    markTransform: `translate(${round((width - mark.field.width) / 2)} 0)`,
    words: {
      nevo: [rowX, baseline, nevoScale],
      product: [rowX + productOffset, baseline, productScale],
    },
  };
}

export function logoSvg({ brand: brandJson, mark, colours, composition, variant, pair, title }) {
  const fills = variantFills(variant, colours);
  const prefix = `nevo-${composition}-${variant.id}`;
  const markBody = markGroup({
    brand: brandJson,
    mark,
    colours,
    appearance: fills.appearance,
    fill: fills.markFill,
    prefix,
  });
  if (composition === 'mark') {
    return svgDocument(mark.field.width, mark.field.height, title, markBody);
  }

  const layout = lockupLayout(brandJson, mark, pair, composition);
  const [nx, ny, ns] = layout.words.nevo;
  const [px, py, ps] = layout.words.product;
  const body = [
    layout.markTransform ? `<g transform="${layout.markTransform}">${markBody}</g>` : markBody,
    wordPath(pair.nevo, nx, ny, ns, fills.nevoFill),
    wordPath(pair.product, px, py, ps, fills.productFill),
  ].join('');

  return svgDocument(layout.width, layout.height, title, body);
}

function svgDocument(width, height, title, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"><title>${title}</title>${body}</svg>\n`;
}

/** A square icon tile: the colour mark centred on a ground, rounded unless full-bleed. */
export function iconSvg({ brand: brandJson, mark, colours, tile, kind, fullBleed, size = 1024 }) {
  const { icons } = brandJson;
  const markWidth = icons.markWidth[kind] * size;
  const scale = markWidth / mark.field.width;
  const x = (size - markWidth) / 2;
  const y = (size - mark.field.height * scale) / 2;
  const radius = fullBleed ? 0 : icons.cornerRadius * size;
  const ground = colours.hex(tile.ground);
  const border = tile.border
    ? `<rect x="${round(size / 512)}" y="${round(size / 512)}" width="${round(size - size / 256)}" height="${round(size - size / 256)}" rx="${round(radius)}" fill="none" stroke="${colours.hex(tile.border)}" stroke-width="${round(size / 256)}"/>`
    : '';
  const body = [
    `<rect width="${size}" height="${size}" rx="${round(radius)}" fill="${ground}"/>`,
    border,
    `<g transform="translate(${round(x)} ${round(y)}) scale(${round(scale)})">${markGroup({
      brand: brandJson,
      mark,
      colours,
      appearance: 'brand',
      prefix: `nevo-icon-${tile.id}-${kind}`,
    })}</g>`,
  ].join('');

  return svgDocument(size, size, 'Nevo SpecFlow', body);
}

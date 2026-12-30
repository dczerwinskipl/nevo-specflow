// logos/: the mark and the horizontal and stacked lockups in every variant brand.json defines,
// as SVG (outlined lettering) plus PNG at the export scales.
import { logoSvg } from '../lib/logo.mjs';

/** File stem of a logo: the colour mark is one file for every colour variant. */
export function logoName(composition, variant) {
  if (composition === 'mark') {
    return variant.mark === 'monochrome' ? `mark-${variant.id}` : 'mark-colour';
  }

  return `${composition}-${variant.id}`;
}

export function logoFiles(brand) {
  const files = new Map();
  for (const composition of brand.logo.exports.compositions) {
    for (const variant of brand.logo.variants) {
      const name = logoName(composition, variant);
      if (!files.has(name)) {
        files.set(name, { composition, variant });
      }
    }
  }

  return files;
}

export function registerLogos(outputs, context) {
  const { brand, product, colours, pair } = context;
  outputs.own('logos');
  for (const [name, { composition, variant }] of logoFiles(brand)) {
    const svg = logoSvg({
      brand,
      mark: product.mark,
      colours,
      composition,
      variant,
      pair,
      title: 'Nevo SpecFlow',
    });
    outputs.addText(`logos/${name}.svg`, svg);
    for (const scale of brand.logo.exports.pngScales) {
      const height = brand.logo.exports.pngHeight[composition];
      outputs.addBinary(
        `logos/png/${name}@${scale}x.png`,
        [svg, `${height}@${scale}`],
        ({ renderer }) => renderer.svg(svg, { height, scale }),
      );
    }
  }
}

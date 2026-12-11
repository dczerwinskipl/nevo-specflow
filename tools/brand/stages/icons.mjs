// icons/: favicon and app icon proposals (not wired into the product).
import { iconSvg } from '../lib/logo.mjs';

export function registerIcons(outputs, context) {
  const { brand, product, colours } = context;
  outputs.own('icons');
  for (const file of brand.icons.files) {
    const tile = brand.icons.tiles.find((candidate) => candidate.id === file.tile);
    const svg = iconSvg({
      brand,
      mark: product.mark,
      colours,
      tile,
      kind: file.kind,
      fullBleed: file.fullBleed,
    });
    if (file.file.endsWith('.svg')) {
      outputs.addText(`icons/${file.file}`, svg);
    } else {
      outputs.addBinary(`icons/${file.file}`, [svg, `${file.size}`], ({ renderer }) =>
        renderer.svg(svg, { height: file.size, scale: 1 }),
      );
    }
  }
}

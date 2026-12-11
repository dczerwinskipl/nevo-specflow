// Product graphic: the tagline with the real README hero screenshot (desktop window and phone on
// its soft gradient ground) as the README shows it — no second frame — with the demo-data
// caption. Light and dark.
import { webpSize } from '../lib/html.mjs';
import { themeColours } from '../lib/theme.mjs';
import { application, artboard, at, copy, lockup, lockupVariant, text } from './common.mjs';

function productGraphic(context, theme, images) {
  const { brand, colours } = context;
  const item = application(brand, 'product-graphic');
  const c = themeColours(brand, colours, theme);
  const [width, height] = item.size;
  const { margin } = brand.geometry.layout;
  const heroSize = webpSize(item.imagery[theme]);
  const frameX = 840;
  const frameWidth = width - margin - frameX;
  const frameHeight = Math.round((frameWidth * heroSize[1]) / heroSize[0]);
  const frameY = Math.round((height - frameHeight) / 2);

  return artboard(
    { width, height, ground: c.ground, text: c.text },
    [
      at(
        margin,
        margin,
        {},
        lockup(context, {
          variant: lockupVariant(context, theme),
          markHeight: 56,
          prefix: `product-${theme}-logo`,
        }),
      ),
      at(
        margin,
        320,
        { width: 700 },
        [
          text(brand, 'display', c.text, copy(brand, item.headline)),
          text(brand, 'lead', c.textSecondary, item.lead, { 'margin-top': 32 }),
        ].join(''),
      ),
      at(
        margin,
        height - margin - 18,
        { width: 600 },
        text(brand, 'caption', c.textSecondary, item.caption),
      ),
      at(
        frameX,
        frameY,
        {
          width: frameWidth,
          height: frameHeight,
          'background-image': images.css(item.imagery[theme]),
          'background-size': 'contain',
          'background-position': 'center',
        },
        '',
      ),
    ].join(''),
  );
}

export function productGraphicArtworks(context, images) {
  const item = application(context.brand, 'product-graphic');

  return item.themes.map((theme) => ({
    file: `examples/${item.id}-${theme}.png`,
    title: `${item.title}, ${theme}`,
    width: item.size[0],
    height: item.size[1],
    html: productGraphic(context, theme, images),
  }));
}

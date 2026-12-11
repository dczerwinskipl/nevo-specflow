// Architecture: the four numbered logical layers and the process boundaries, with the exact
// component names of docs/architecture/overview.md (copied into brand.json with sources).
import { el, escapeHtml } from '../lib/html.mjs';
import { themeColours, typeStyle } from '../lib/theme.mjs';
import { application, artboard, at, lockup, lockupVariant, text } from './common.mjs';

function architecture(context, theme) {
  const { brand, product, colours } = context;
  const item = application(brand, 'architecture-diagram');
  const c = themeColours(brand, colours, theme);
  const [width, height] = item.size;
  const { margin } = brand.geometry.layout;
  const mono = product.css.fontMono;
  const layersX = margin;
  const layersWidth = 1080;
  const top = 320;
  const layerHeight = 152;
  const layerGap = 16;
  const chip = (name, highlighted) =>
    el(
      'div',
      {
        flex: 1,
        height: 88,
        'box-sizing': 'border-box',
        padding: '0 24px',
        display: 'flex',
        'align-items': 'center',
        'border-radius': 12,
        background: highlighted ? c.highlight : c.ground,
        border: `1.5px solid ${highlighted ? c.highlight : c.lineStrong}`,
        color: highlighted ? c.onHighlight : c.text,
        'font-size': 20,
        'line-height': '26px',
        'font-weight': highlighted ? 600 : 500,
      },
      escapeHtml(name),
    );
  const layers = item.layers
    .map((layer, index) =>
      at(
        layersX,
        top + index * (layerHeight + layerGap),
        {
          width: layersWidth,
          height: layerHeight,
          'box-sizing': 'border-box',
          padding: '0 32px',
          display: 'flex',
          'align-items': 'center',
          gap: 32,
          background: c.surface,
          'border-radius': 24,
        },
        [
          el(
            'div',
            { width: 40, flex: 'none', color: c.textSecondary, ...typeStyle(brand, 'title') },
            String(layer.number),
          ),
          el(
            'div',
            { width: 260, flex: 'none' },
            text(brand, 'heading', c.text, layer.title, { 'font-size': 24, 'line-height': '30px' }),
          ),
          el(
            'div',
            { flex: 1, display: 'flex', gap: 16 },
            layer.parts.map((part) => chip(part, part === item.highlight)).join(''),
          ),
        ].join(''),
      ),
    )
    .join('');
  const processX = layersX + layersWidth + 64;
  const processWidth = width - margin - processX;
  const processes = item.processes
    .map((process, index) =>
      el(
        'div',
        {
          'padding-top': index ? 20 : 0,
          'margin-top': index ? 20 : 0,
          'border-top': index ? `1px solid ${c.line}` : undefined,
        },
        [
          el(
            'div',
            {
              'font-family': process.code ? mono : undefined,
              'font-size': 20,
              'line-height': '28px',
              'font-weight': 600,
              color: c.text,
            },
            escapeHtml(process.name),
          ),
          text(brand, 'body', c.textSecondary, process.text, {
            'margin-top': 6,
            'font-size': 18,
            'line-height': '26px',
          }),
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
        { width: 1240 },
        [
          text(brand, 'label', c.textSecondary, item.eyebrow),
          text(brand, 'title', c.text, item.headline, { 'margin-top': 16 }),
          text(brand, 'lead', c.textSecondary, item.lead, { 'margin-top': 16, 'max-width': 1100 }),
        ].join(''),
      ),
      at(
        width - margin - 56 * (product.mark.field.width / product.mark.field.height),
        margin,
        {},
        lockup(context, {
          composition: 'mark',
          variant: lockupVariant(context, theme),
          markHeight: 56,
          prefix: `architecture-${theme}-mark`,
        }),
      ),
      layers,
      at(
        processX,
        top,
        { width: processWidth },
        [
          text(brand, 'label', c.textSecondary, item.processesTitle),
          el('div', { 'margin-top': 24 }, processes),
        ].join(''),
      ),
    ].join(''),
  );
}

export function architectureArtworks(context) {
  const item = application(context.brand, 'architecture-diagram');

  return item.themes.map((theme) => ({
    file: `examples/${item.id}-${theme}.png`,
    title: `${item.title}, ${theme}`,
    width: item.size[0],
    height: item.size[1],
    html: architecture(context, theme),
  }));
}

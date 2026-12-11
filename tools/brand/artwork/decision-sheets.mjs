// Decision sheets for the owner: the "nevo" candidates W1–W5, the "SpecFlow" weight, the stacked
// proportion and the mark size in the horizontal lockup, as full lockups on light and dark grounds.
// Lockups come from the logo builder with the candidate or proportion swapped in; nothing is
// retyped. Each sheet has two layouts: the 1920 × 1080 PNG with its header, and a header-less book
// plate rendered at its real size in the book (1:1), so every label stays readable there.
import { el, escapeHtml } from '../lib/html.mjs';
import { wordmarkPair } from '../lib/logo.mjs';
import { themeColours } from '../lib/theme.mjs';
import { artboard, at, lockup, lockupVariant, text } from './common.mjs';

const withPair = (context, ids) => ({ ...context, pair: wordmarkPair(context.brand, ids) });

/** A copy of the context whose brand.json logo.wordmark has some fields replaced. */
function withWordmark(context, change) {
  const { brand } = context;
  const { wordmark } = brand.logo;

  return {
    ...context,
    brand: { ...brand, logo: { ...brand.logo, wordmark: { ...wordmark, ...change(wordmark) } } },
  };
}

const withStacked = (context, fontSizeToMarkHeight) =>
  withWordmark(context, (wordmark) => ({
    stacked: { ...wordmark.stacked, fontSizeToMarkHeight },
  }));

/** Layouts: the PNG (with header and footnote) and the book plate (artwork only, 1:1). */
function layoutFor(brand, mode) {
  const [width, height] = mode === 'book' ? brand.book.plateArtwork : [1920, 1080];
  const margin = mode === 'book' ? 0 : brand.geometry.layout.margin;

  return {
    mode,
    width,
    height,
    margin,
    header: mode !== 'book',
    top: mode === 'book' ? 32 : 256,
    bottom: mode === 'book' ? 0 : margin + 40,
    labelWidth: mode === 'book' ? 220 : 340,
  };
}

const tagPill = (c, label) =>
  el(
    'span',
    {
      padding: '2px 10px',
      'border-radius': 999,
      border: `1.5px solid ${c.lineStrong}`,
      color: c.text,
      'font-size': 13,
      'line-height': '18px',
      'font-weight': 600,
      'white-space': 'nowrap',
    },
    escapeHtml(label),
  );

function header(brand, c, layout, spec) {
  return at(
    layout.margin,
    layout.margin,
    { width: layout.width - 2 * layout.margin },
    [
      text(brand, 'label', c.highlightText, spec.eyebrow),
      text(brand, 'title', c.text, spec.title, { 'margin-top': 16 }),
      text(brand, 'lead', c.textSecondary, spec.lead, { 'margin-top': 12, 'max-width': 1500 }),
    ].join(''),
  );
}

/**
 * A grid sheet: column heads, then rows of { code, tag, label, note, cells: [html…] }. Each column
 * is { head, ground, border }.
 */
function gridSheet(context, spec, layout, { columns, rows, centre = false, padding = 40 }) {
  const { brand, colours } = context;
  const c = themeColours(brand, colours, 'light');
  const { width, height, margin, top, labelWidth } = layout;
  const cellGap = 16;
  const cellX = margin + labelWidth + 24;
  const cellWidth = (width - margin - cellX - cellGap * (columns.length - 1)) / columns.length;
  const rowHeight = (height - top - layout.bottom) / rows.length;
  const cell = (x, y, column, content) =>
    at(
      x,
      y,
      {
        width: cellWidth,
        height: rowHeight - 16,
        background: column.ground,
        border: column.border ? `1px solid ${column.border}` : undefined,
        'box-sizing': 'border-box',
        'border-radius': 16,
        overflow: 'hidden',
        display: 'flex',
        'align-items': 'center',
        'justify-content': centre ? 'center' : 'flex-start',
        gap: 40,
        padding: `0 ${padding}px`,
      },
      content,
    );

  return artboard(
    { width, height, ground: c.ground, text: c.text },
    [
      layout.header ? header(brand, c, layout, spec) : '',
      ...columns.map((column, index) =>
        at(
          cellX + index * (cellWidth + cellGap),
          top - (layout.headHeight ?? 32),
          { width: cellWidth },
          text(brand, column.headStyle ?? 'label', c.textSecondary, column.head),
        ),
      ),
      ...rows.map((row, index) => {
        const y = top + index * rowHeight;

        return [
          at(
            margin,
            y,
            {
              width: labelWidth,
              height: rowHeight - 16,
              display: 'flex',
              'flex-direction': 'column',
              'justify-content': 'center',
            },
            [
              el(
                'div',
                { display: 'flex', gap: 10, 'align-items': 'center', 'flex-wrap': 'wrap' },
                [text(brand, 'heading', c.text, row.code), row.tag ? tagPill(c, row.tag) : ''].join(
                  '',
                ),
              ),
              row.label
                ? text(brand, 'body', c.text, row.label, { 'margin-top': 6, 'font-weight': 600 })
                : '',
              row.note
                ? text(brand, 'caption', c.textSecondary, row.note, { 'margin-top': 4 })
                : '',
            ].join(''),
          ),
          ...row.cells.map((content, column) =>
            cell(cellX + column * (cellWidth + cellGap), y, columns[column], content),
          ),
        ].join('');
      }),
      layout.header && spec.footnote
        ? at(
            margin,
            height - margin - 18,
            { width: width - 2 * margin },
            text(brand, 'caption', c.textSecondary, spec.footnote),
          )
        : '',
    ].join(''),
  );
}

function themeColumns(context) {
  const { brand, colours } = context;
  const sheets = brand.logo.wordmark.decisionSheets;
  const c = themeColours(brand, colours, 'light');
  const dark = themeColours(brand, colours, 'dark');

  return [
    { head: sheets.columns.light, ground: c.ground, border: c.lineStrong, theme: 'light' },
    { head: sheets.columns.dark, ground: dark.ground, theme: 'dark' },
  ];
}

function wordmarkSheets(context, mode) {
  const { brand } = context;
  const { wordmark } = brand.logo;
  const sheets = wordmark.decisionSheets;
  const layout = layoutFor(brand, mode);
  const book = mode === 'book';
  const spec = (id) => sheets.sheets.find((entry) => entry.id === id);
  const markHeight = book ? 64 : sheets.markHeight;
  const columns = themeColumns(context);
  const themes = columns.map((column) => column.theme);
  const horizontal = (ctx, theme, prefix, height = markHeight) =>
    lockup(ctx, {
      variant: lockupVariant(ctx, theme),
      markHeight: height,
      prefix: `${prefix}-${mode}-${theme}`,
    });
  const chosen = (candidate) =>
    candidate.id === wordmark.selected || candidate.id === wordmark.productWord.selected
      ? spec('nevo').chosenTag
      : '';

  const nevoRows = wordmark.candidates.map((candidate) => ({
    code: candidate.id.toUpperCase(),
    tag: chosen(candidate),
    label: `${candidate.family} ${candidate.weight}`,
    note: candidate.licence,
    cells: themes.map((theme) =>
      horizontal(withPair(context, { nevo: candidate.id }), theme, `sheet-nevo-${candidate.id}`),
    ),
  }));
  const productRows = wordmark.productWord.candidates.map((candidate) => ({
    code: `Inter ${candidate.weight}`,
    tag: chosen(candidate),
    label: `"${wordmark.productWord.text}" in ${candidate.family} ${candidate.weight}`,
    note: candidate.note,
    cells: themes.map((theme) => {
      const ctx = withPair(context, { product: candidate.id });

      return (
        horizontal(ctx, theme, `sheet-product-${candidate.id}`) +
        horizontal(ctx, theme, `sheet-product-${candidate.id}-small`, book ? 32 : 40)
      );
    }),
  }));
  const stackedSpec = spec('stacked');
  const stackedRows = [
    ['existing', wordmark.stacked.fontSizeToMarkHeight, wordmark.stacked.basis],
    [
      'alternative',
      wordmark.stacked.alternative.fontSizeToMarkHeight,
      wordmark.stacked.alternative.basis,
    ],
  ].map(([kind, ratio, basis]) => ({
    code: `${ratio} × mark`,
    tag: stackedSpec.tags[kind],
    label: stackedSpec.rowLabels[kind],
    note: book ? '' : basis,
    cells: themes.map((theme) =>
      lockup(withStacked(context, ratio), {
        composition: 'stacked',
        variant: lockupVariant(context, theme),
        markHeight: book ? 110 : 150,
        prefix: `sheet-stacked-${String(ratio).replace('.', '')}-${mode}-${theme}`,
      }),
    ),
  }));

  return [
    { spec: spec('nevo'), rows: nevoRows },
    { spec: spec('specflow'), rows: productRows, padding: book ? 24 : 40 },
    { spec: stackedSpec, rows: stackedRows, centre: true },
  ].map(({ spec: entry, rows, centre, padding }) => ({
    spec: entry,
    html: gridSheet(context, entry, layout, { columns, rows, centre, padding }),
    layout,
  }));
}

/** The horizontal lockup at product proportions; markScale < 1 shrinks the mark only. */
function productLockup(context, entry, theme, { scale, markScale = 1, prefix }) {
  const { brand, product, pair } = context;
  const { markBox } = brand.logo.lockupProportion;
  const field = product.mark.field;
  const visible = (entry.markBox * scale * field.height * markScale) / markBox.size;
  const units = field.height / visible;
  const fontSize = entry.word * scale * units;
  // The box padding around the visible mark counts towards the product's word gap.
  const boxPadding = ((markBox.size - field.width) / 2 / markBox.size) * entry.markBox * scale;
  const ctx = withWordmark(context, (wordmark) => ({
    geometry: {
      ...wordmark.geometry,
      markHeight: field.height,
      fontSize,
      baselineFromMarkTop: field.height / 2 + (pair.product.xHeight * fontSize) / 100 / 2,
      markToWordGap: (entry.gap * scale + boxPadding) * units,
    },
  }));

  return lockup(ctx, { variant: lockupVariant(context, theme), markHeight: visible, prefix });
}

function proportionSheet(context, mode) {
  const { brand, colours, product } = context;
  const spec = brand.logo.lockupProportion;
  const base = layoutFor(brand, mode);
  // Two-line column heads: the rows start lower.
  const layout = {
    ...base,
    top: base.top + 20,
    headHeight: 52,
    labelWidth: mode === 'book' ? 200 : 300,
  };
  const c = themeColours(brand, colours, 'light');
  const dark = themeColours(brand, colours, 'dark');
  const themes = { light: c, dark };
  const ground = (entry, theme) =>
    entry.ground === 'ui' ? product.themes[theme].canvas : themes[theme].ground;
  const columns = ['light', 'dark'].flatMap((theme) =>
    ['current', 'alternative'].map((kind) => ({
      head: `${spec.columns[theme]} · ${spec.columns[kind]}`,
      headStyle: 'caption',
      ground: 'transparent',
      border: theme === 'light' ? c.line : undefined,
      theme,
      kind,
    })),
  );
  const rows = spec.contexts.map((entry) => {
    const scale = entry.scale[mode === 'book' ? 'book' : 'png'];

    return {
      code: entry.title,
      tag: '',
      label: '',
      note: spec.noteTemplate
        .replace('{size}', entry.size)
        .replace('{box}', entry.markBox)
        .replace('{word}', entry.word)
        .replace('{scale}', scale),
      cells: columns.map((column) => {
        const art = productLockup(context, entry, column.theme, {
          scale,
          markScale: column.kind === 'alternative' ? spec.markScale : 1,
          prefix: `proportion-${entry.id}-${column.theme}-${column.kind}-${mode}`,
        });
        const t = themes[column.theme];
        const strip = {
          'app-header': {
            height: 56 * scale,
            'border-bottom': `1px solid ${product.themes[column.theme]['border-subtle']}`,
            padding: `0 ${16 * scale}px`,
          },
          hero: { padding: `${32 * scale}px ${16 * scale}px` },
          footer: { 'border-top': `1px solid ${t.line}`, padding: `${16 * scale}px` },
        }[entry.id];

        return el(
          'div',
          {
            position: 'absolute',
            inset: 0,
            background: ground(entry, column.theme),
            display: 'flex',
            'flex-direction': 'column',
            'justify-content': { footer: 'flex-end', hero: 'center' }[entry.id] ?? 'flex-start',
          },
          el(
            'div',
            { display: 'flex', 'align-items': 'center', 'box-sizing': 'border-box', ...strip },
            art,
          ),
        );
      }),
    };
  });

  return {
    spec,
    layout,
    html: gridSheet(context, spec, layout, { columns, rows, padding: 0 }),
  };
}

function sheets(context, mode) {
  return [...wordmarkSheets(context, mode), proportionSheet(context, mode)];
}

/** The PNG sheets in examples/. */
export function decisionSheetArtworks(context) {
  return sheets(context, 'png').map(({ spec, layout, html }) => ({
    file: spec.file,
    title: spec.title,
    width: layout.width,
    height: layout.height,
    html,
  }));
}

/** The same sheets for book plates: artwork only, at the plate's real size. */
export function decisionSheetPlates(context) {
  return sheets(context, 'book').map(({ spec, layout, html }) => ({
    file: spec.file,
    spec,
    width: layout.width,
    height: layout.height,
    html,
  }));
}

// book/: the brand book as one self-contained HTML file (Inter and every image inlined) and a PDF
// with one spread per page. The spreads embed the same artwork functions as examples/, as live
// HTML, so the HTML output is deterministic text and --check compares it byte for byte.
import { markSvg } from '../artwork/common.mjs';
import { createImages, escapeHtml, interFontFaces } from '../lib/html.mjs';
import { themeColours } from '../lib/theme.mjs';
import { spreadHtml } from '../book/components.mjs';
import { bookCss, fitScript } from '../book/style.mjs';
import * as applications from '../book/spreads-applications.mjs';
import * as colourType from '../book/spreads-colour-type.mjs';
import * as identityLogo from '../book/spreads-identity-logo.mjs';
import { decisionSheetPlates } from '../artwork/decision-sheets.mjs';
import { logoSheetPlates } from '../artwork/logo-sheets.mjs';
import { exampleArtworks } from './examples.mjs';

/** The book order: section, contents title and the spread body (or bodies). Headings only. */
const plan = [
  ['Identity', 'Essence and positioning', identityLogo.essenceSpread],
  ['Identity', 'Principles and personality', identityLogo.principlesSpread],
  ['Identity', 'Brand architecture', identityLogo.architectureSpread],
  ['Logo', 'The mark', identityLogo.markSpread],
  ['Logo', 'Lockups and variants', identityLogo.lockupsSpread],
  ['Logo', 'Decision record: wordmark typeface', identityLogo.wordmarkDecisionSpread],
  [
    'Logo',
    (brand) => [
      ...brand.logo.wordmark.decisionSheets.sheets.map((sheet) => sheet.bookTitle),
      brand.logo.lockupProportion.bookTitle,
    ],
    identityLogo.decisionSheetSpreads,
  ],
  ['Logo', 'Logo usage', identityLogo.logoUsageSpread],
  ['Logo', 'Logo on grounds', identityLogo.groundsSpread],
  ['Logo', 'Favicon and app icon', applications.iconsSpread],
  ['Colour', 'Brand palette', colourType.brandPaletteSpread],
  ['Colour', 'Product colour on light grounds', colourType.productColourSpread],
  ['Colour', (brand) => brand.colour.ui.title, colourType.uiTokensSpread],
  [
    'Colour',
    ['Communication palette', 'Theme roles, series and states'],
    colourType.communicationSpread,
  ],
  ['Colour', 'Accessibility', colourType.accessibilitySpread],
  ['Typography', 'Typography', colourType.typographySpread],
  ['Typography', 'Typography in the product', colourType.productTypeSpread],
  ['Graphic language', 'Iconography', colourType.iconographySpread],
  ['Graphic language', 'Geometry', colourType.geometrySpread],
  ['Graphic language', 'Illustration style', applications.illustrationSpread],
  ['Diagrams', ['Business process', 'Diagram rules'], applications.processSpreads],
  ['Diagrams', 'Architecture', applications.architectureDiagramSpread],
  ['Applications', 'Presentations', applications.presentationSpread],
  ['Applications', 'Product graphics', applications.productGraphicSpread],
  [
    'Applications',
    [
      'Feature announcements',
      'Announcement: social, light',
      'Announcement: social, dark',
      'Announcement: square',
    ],
    applications.announcementSpreads,
  ],
  ['Voice', 'Voice and tone', applications.voiceSpread],
  ['Voice', 'Vocabulary and registers', applications.vocabularySpread],
  ['Reference', 'Known gaps', applications.knownGapsSpread],
  ['Reference', 'Quick reference', applications.quickReferenceSpread],
  ['Reference', 'Colophon', applications.colophonSpread],
];

function fill(template, brand) {
  return template.replace(/\{(name|version|date)\}/g, (_, key) => brand.meta[key]);
}

export function bookHtml(context) {
  const { brand, colours, product } = context;
  const { book } = brand;
  const images = createImages('shared');
  const c = themeColours(brand, colours, 'light');
  const artworks = new Map(
    exampleArtworks(context, images).map((artwork) => [artwork.file, artwork]),
  );
  const lead = (id) => {
    if (!book.leads[id]) {
      throw new Error(`brand: book.leads has no "${id}"`);
    }

    return book.leads[id];
  };

  const ctx = {
    context,
    c,
    artworks,
    images,
    lead,
    plates: decisionSheetPlates(context),
    logoPlates: new Map(logoSheetPlates(context, images).map((entry) => [entry.file, entry])),
  };

  // Bodies first (numbers start at 3: cover, contents), then contents and chrome.
  const entries = [];
  for (const [section, titles, render] of plan) {
    const bodies = [render(ctx)].flat();
    const names = [typeof titles === 'function' ? titles(brand) : titles].flat();
    bodies.forEach((body, index) => {
      entries.push({ section, title: names[index], body, number: entries.length + 3 });
    });
  }

  const total = entries.length + 2;
  const chrome = { head: book.chrome.head, foot: fill(book.chrome.foot, brand) };
  const mark = markSvg(context, { height: 20, prefix: 'book-rh' });
  const spreads = [
    identityLogo.coverSpread(ctx),
    spreadHtml({
      number: 2,
      total,
      section: 'Contents',
      body: identityLogo.contentsSpread(ctx, entries),
      chrome,
      markSvg: mark,
    }),
    ...entries.map((entry) =>
      spreadHtml({
        ...entry,
        total,
        chrome,
        markSvg: mark.replaceAll('book-rh', `book-rh${entry.number}`),
      }),
    ),
  ];
  const css = bookCss({
    c,
    gallery: colours.hex(book.ground),
    mono: product.css.fontMono,
    spread: book.spread,
    fontFaces: interFontFaces(),
    imageVars: images.rootCss(),
  });

  return {
    pages: spreads.length,
    html: `<!doctype html>
<html lang="${brand.meta.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`${brand.meta.name} — ${book.title}`)}</title>
<style>${css}</style></head>
<body><main class="book">
${spreads.join('\n')}
</main>${fitScript(book.spread[0])}</body></html>`,
  };
}

export function registerBook(outputs, context) {
  const { book } = context.brand;
  const [width, height] = book.spread;
  const { html } = bookHtml(context);
  outputs.own('book');
  outputs.addText(book.html, html);
  outputs.addBinary(book.pdf, [html, `${width}x${height}`], ({ renderer }) =>
    renderer.pdf(html, { width, height }),
  );
}

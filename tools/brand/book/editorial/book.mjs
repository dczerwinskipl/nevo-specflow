// The brand book: every page in order, as one self-contained HTML document (Inter, logos and
// screenshots inlined) printed one 1440 × 900 page per sheet.
import {
  announcementArtworks,
  announcementsPage,
  presentationSlides,
  presentationsPage,
  presentationsPage2,
  presentationsPage3,
} from './pages-applications.mjs';
import { chapterColour, chapterHanging } from './chapter.mjs';
import { coverDark } from './covers.mjs';
import {
  architecturePage,
  businessProcessPage,
  processPage,
  workflowRangePage,
} from './pages-diagrams.mjs';
import { contentsPage, identityPage } from './pages-front.mjs';
import { clearSpacePage, groundsPage, logoPage } from './pages-logo.mjs';
import { colourPage } from './pages-colour.mjs';
import { quickReferencePage, voicePage } from './pages-reference.mjs';
import { contrastPage, typeSizesPage, typographyPage } from './pages-type.mjs';
import { registersPage, screenshotsPage, slantPage } from './pages-visual.mjs';
import { processDocumentation } from './diagrams/index.mjs';
import { createKit, h, packageFontFaces } from './kit.mjs';
import { editorialCss } from './style.mjs';

const chapters = [
  'Identity',
  'Logo',
  'Colour',
  'Typography',
  'Visual language',
  'Diagrams',
  'Applications',
  'Voice and tone',
  'Quick reference',
].map((title, index) => ({ number: index + 1, title }));

const chapter = (title) => chapters.find((entry) => entry.title === title);

/**
 * The page plan: each entry is [chapter title or null, render(kit, { pageNo, chapter, ... })].
 * Page numbers follow the order; the contents page reads the first page of every chapter.
 */
function plan(kit, { provenance }) {
  const slides = presentationSlides(kit);
  const cards = announcementArtworks(kit);
  const registerExamples = {
    functional: processDocumentation(kit, { theme: 'light', background: true }),
    editorial: slides[5],
    expressive: slides[0],
  };

  return [
    [null, () => coverDark(kit)],
    [
      null,
      ({ pageNo, pages }) =>
        contentsPage(kit, {
          chapters: chapters.map((entry) => ({ ...entry, page: pages.first[entry.title] })),
          pageNo,
        }),
    ],
    ['Identity', (args) => identityPage(kit, args)],
    ['Logo', (args) => logoPage(kit, args)],
    ['Logo', (args) => clearSpacePage(kit, args), 'clearSpace'],
    ['Logo', (args) => groundsPage(kit, args)],
    [
      'Colour',
      ({ pageNo }) =>
        chapterColour(kit, {
          number: chapter('Colour').number,
          lead: 'The brand colours, the backgrounds, and which text colours have enough contrast on each.',
          pageNo,
        }),
    ],
    ['Colour', ({ pageNo }) => colourPage(kit, { number: chapter('Colour').number, page: pageNo })],
    ['Colour', (args) => contrastPage(kit, args)],
    ['Typography', (args) => typographyPage(kit, args)],
    ['Typography', (args) => typeSizesPage(kit, args), 'typeSizes'],
    ['Visual language', (args) => slantPage(kit, args)],
    ['Visual language', (args) => registersPage(kit, { ...args, examples: registerExamples })],
    ['Visual language', (args) => screenshotsPage(kit, { ...args, provenance })],
    ['Diagrams', (args) => workflowRangePage(kit, args)],
    ['Diagrams', (args) => processPage(kit, args)],
    ['Diagrams', (args) => architecturePage(kit, args)],
    ['Diagrams', (args) => businessProcessPage(kit, args)],
    [
      'Applications',
      ({ pageNo }) =>
        chapterHanging(kit, {
          number: chapter('Applications').number,
          title: 'Applications',
          size: 136,
          lead: 'Example presentations and feature announcements, built from real product material.',
          pageNo,
        }),
    ],
    ['Applications', (args) => presentationsPage(kit, { ...args, slides })],
    ['Applications', (args) => presentationsPage2(kit, { ...args, slides })],
    ['Applications', (args) => presentationsPage3(kit, { ...args, slides })],
    ['Applications', (args) => announcementsPage(kit, { ...args, cards })],
    ['Voice and tone', (args) => voicePage(kit, args)],
    ['Quick reference', (args) => quickReferencePage(kit, args)],
  ];
}

/** Repeated data URIs in CSS backgrounds become custom properties, so each image is stored once. */
function shareImages(html) {
  const ids = new Map();
  const body = html.replace(/url\((data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+)\)/g, (_, uri) => {
    if (!ids.has(uri)) {
      ids.set(uri, `--img${ids.size + 1}`);
    }

    return `var(${ids.get(uri)})`;
  });
  const vars = [...ids].map(([uri, id]) => `${id}:url(${uri})`).join(';');

  return { body, css: vars ? `:root{${vars}}` : '' };
}

export function bookPages(context, { provenance } = {}) {
  const kit = createKit(context);
  const entries = plan(kit, { provenance: provenance ?? context.screenshots });
  const first = {};
  const named = {};
  entries.forEach(([title, , name], index) => {
    if (title && !(title in first)) {
      first[title] = index + 1;
    }

    if (name) {
      named[name] = index + 1;
    }
  });
  const pages = { first, ...named };

  return {
    kit,
    pages: entries.map(([title, render], index) => ({
      chapter: title,
      html: render({ pageNo: index + 1, chapter: title ? chapter(title) : undefined, pages }),
    })),
  };
}

export function bookHtml(context, options) {
  const { brand } = context;
  const { kit, pages } = bookPages(context, options);
  const css = editorialCss({ kit, fontFaces: packageFontFaces(brand) });
  const { body, css: images } = shareImages(pages.map((entry) => entry.html).join('\n'));

  return {
    pages: pages.length,
    html: `<!doctype html>
<html lang="${brand.meta.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(`${brand.identity.name.value} — ${brand.book.title}`)}</title>
<style>${css}
${images}</style></head>
<body><main class="book">
${body}
</main></body></html>
`,
  };
}

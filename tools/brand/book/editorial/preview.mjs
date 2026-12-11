// The preview set of the "Refined Architectural Diagonal" direction: covers in light and dark,
// a chapter opener, the Colour page and one application page.
import { chapterColour } from './chapter.mjs';
import { coverBlue, coverDark, coverLight, coverLightHanging } from './covers.mjs';
import { createKit, h, packageFontFaces, page } from './kit.mjs';
import { presentationPage } from './pages-applications.mjs';
import { colourPage } from './pages-colour.mjs';
import { editorialCss } from './style.mjs';

export function editorialPreview(context, { noLogo = false, screenshot } = {}) {
  const kit = createKit(context, { noLogo });
  const pages = [
    { name: 'cover-light', html: coverLight(kit) },
    { name: 'cover-dark', html: coverDark(kit) },
    { name: 'cover-light-variant-2', html: coverLightHanging(kit) },
    { name: 'cover-dark-variant-2', html: coverBlue(kit) },
    { name: 'chapter-colour', html: chapterColour(kit, { number: 3 }) },
    { name: 'page-colour', html: colourPage(kit, { number: 3, page: 8 }) },
    {
      name: 'application-presentation',
      html: presentationPage(kit, { number: 7, page: 15, screenshot }),
    },
  ];
  const css = editorialCss({ kit, fontFaces: packageFontFaces(context.brand) });
  const doc = (body, title) =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${h(title)}</title><style>${css}</style></head><body>${body}</body></html>`;

  return {
    pages,
    size: { width: page.width, height: page.height },
    documentFor: (entry) =>
      doc(entry.html, entry.name).replace('<style>', '<style>html,body{background:none}'),
    combined: doc(
      `<main class="book">${pages.map((entry) => entry.html).join('\n')}</main>`,
      'Nevo SpecFlow brand guidelines — preview',
    ),
  };
}

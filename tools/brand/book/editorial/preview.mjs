// The preview set of the editorial book: three cover directions and representative inner pages.
import { coverEditorial, coverExpressive, coverMinimal } from './covers.mjs';
import { createKit, h, packageFontFaces, page } from './kit.mjs';
import { applicationsPresentationPage, applicationsSocialPage } from './pages-applications.mjs';
import { colourPage } from './pages-colour.mjs';
import { typographyPage } from './pages-typography.mjs';
import { candidateDevicesPage, visualLanguagePage } from './pages-visual.mjs';
import { editorialCss } from './style.mjs';

export function editorialPreview(context, { noLogo = false } = {}) {
  const kit = createKit(context, { noLogo });
  const pages = [
    { name: 'cover-a-minimal', html: coverMinimal(kit) },
    { name: 'cover-b-editorial', html: coverEditorial(kit) },
    { name: 'cover-c-expressive', html: coverExpressive(kit) },
    { name: 'page-colour', html: colourPage(kit, { number: 3, page: 8 }) },
    { name: 'page-typography', html: typographyPage(kit, { number: 4, page: 10 }) },
    { name: 'page-visual-language', html: visualLanguagePage(kit, { number: 5, page: 12 }) },
    {
      name: 'page-visual-language-2-candidates',
      html: candidateDevicesPage(kit, { number: 5, page: 13 }),
    },
    {
      name: 'page-applications-1-presentation',
      html: applicationsPresentationPage(kit, { number: 7, page: 15 }),
    },
    {
      name: 'page-applications-2-social',
      html: applicationsSocialPage(kit, { number: 7, page: 16 }),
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

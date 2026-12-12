// examples/: reference artwork rendered to PNG from the same modules the brand book shows: the
// presentation deck, the feature announcements and the documentation diagrams. They show the
// identity applied; they are not templates. `context.examples` lists them for BRAND.md and the
// AI image guide.
import { announcementArtworks, presentationSlides } from '../book/editorial/pages-applications.mjs';
import {
  architectureDiagram,
  processDocumentation,
  workflowRange,
} from '../book/editorial/diagrams/index.mjs';
import { createKit, packageFontFaces } from '../book/editorial/kit.mjs';

const titles = {
  'slide-01-cover': 'Presentation: cover slide',
  'slide-02-difference': 'Presentation: slide on how Nevo SpecFlow differs',
  'slide-03-yaml': 'Presentation: slide with a workflow definition',
  'slide-04-adapt': 'Presentation: slide on adapting the workflow',
  'slide-05-engine': 'Presentation: slide on what the Engine does',
  'slide-06-context': 'Presentation: slide with a product screenshot',
  'slide-07-cost': 'Presentation: slide on cost',
  'slide-08-worktrees': 'Presentation: slide on worktrees',
  'slide-09-people': 'Presentation: slide on people and agents',
  'slide-10-start': 'Presentation: closing slide',
  'announce-overview-social': 'Feature announcement: social card with a screenshot crop',
  'announce-run-with-agent-square': 'Feature announcement: square post',
};

/** Every example artwork: { file, title, width, height, html }. */
export function exampleArtworks(context) {
  const kit = createKit(context);
  const slides = presentationSlides(kit).map((slide, index) => ({
    file: `examples/presentation-${index + 1}-${slide.name.replace(/^slide-\d+-/, '')}.png`,
    title: titles[slide.name],
    ...slide,
  }));
  const cards = announcementArtworks(kit).map((card) => ({
    file: `examples/${card.name.replace(/^announce-/, 'announcement-')}.png`,
    title: titles[card.name],
    ...card,
  }));
  const diagrams = ['light', 'dark'].flatMap((theme) => [
    {
      file: `examples/diagram-workflow-definitions-${theme}.png`,
      title: `Documentation diagram: two workflow definitions run by one engine, ${theme}`,
      ...workflowRange(kit, { theme, background: true }),
    },
    {
      file: `examples/diagram-process-${theme}.png`,
      title: `Documentation diagram: the standard Specification and Task workflows, ${theme}`,
      ...processDocumentation(kit, { theme, background: true }),
    },
    {
      file: `examples/diagram-architecture-${theme}.png`,
      title: `Documentation diagram: architecture, ${theme}`,
      ...architectureDiagram(kit, { theme, background: true }),
    },
  ]);

  return [...slides, ...cards, ...diagrams];
}

const documentFor = (fontFaces, { width, height, html }) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>${fontFaces}html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}</style></head><body>${html}</body></html>`;

export function registerExamples(outputs, context) {
  const fontFaces = packageFontFaces(context.brand);
  const artworks = exampleArtworks(context);
  outputs.own('examples');
  for (const artwork of artworks) {
    const document = documentFor(fontFaces, artwork);
    outputs.addBinary(
      artwork.file,
      [document, `${artwork.width}x${artwork.height}`],
      ({ renderer }) => renderer.html(document, { width: artwork.width, height: artwork.height }),
    );
  }

  context.examples = artworks.map(({ file, title }) => ({ file, title }));
}

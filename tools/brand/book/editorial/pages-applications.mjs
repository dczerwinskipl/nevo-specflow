// Applications: the presentation deck and the feature announcements, from the application
// modules. The deck holds three alternative covers and six slides; the pages show them large
// enough to read, with a hairline so light slides keep their edge on Paper.
import path from 'node:path';
import { readScreen, readScreens } from './applications/common.mjs';
import { announcements } from './applications/announcements.mjs';
import { deck } from './applications/deck.mjs';
import { fromPackage } from '../../lib/paths.mjs';
import { at, col, lead, note, page, shell, shown, shownHeight, span, title } from './parts.mjs';

const { height: H } = page;
const edge = 'box-shadow:0 0 0 1px var(--line)';

/** The screens the deck crops: the three dark ones plus the light list and Overview. */
function deckScreens() {
  const dir = fromPackage('screenshots');

  return {
    ...readScreens(dir),
    listLight: readScreen(path.join(dir, 'specifications-light.png')),
    overviewLight: readScreen(path.join(dir, 'overview-light.png')),
  };
}

/** The deck in order: covers A, B and C, then six slides. */
export function presentationSlides(kit) {
  return deck(kit, deckScreens());
}

export function announcementArtworks(kit) {
  return announcements(kit, readScreens(fromPackage('screenshots')));
}

const caption = (x, y, width, name, text) =>
  at(
    { x, y, width },
    `<p class="small"><b style="color:var(--ink);font-weight:600">${name}</b> ${text}</p>`,
  );

/** Slides two to a row from y = top, `width` wide. */
const grid = (slides, top, width) =>
  slides
    .map((slide, i) =>
      shown(
        slide,
        i % 2 ? page.width - page.margin - width : col(1),
        top + Math.floor(i / 2) * (shownHeight(slide, width) + 24),
        width,
        { style: edge },
      ),
    )
    .join('');

/** Guidance and the three cover variants. */
export function presentationsPage(kit, { chapter, pageNo, slides }) {
  const top = 440;
  const width = span(4);
  const covers = [
    [
      'A. Product overview.',
      'For introducing the product: the lockup set large, with the positioning line.',
    ],
    ['B. Value.', 'For talks about the problem it solves: one line on what the product does.'],
    ['C. Product demo.', 'For demos and feature talks: positioning next to a real product screen.'],
  ];
  const tips = [
    [
      'Slide layouts',
      'Match the layout to the content: a statement, a comparison, a screenshot, a diagram or code. Not every slide needs two columns.',
    ],
    [
      'The slanted edge',
      'A diagonal plane suits covers and a few key slides. Many slides work better with straight edges or no plane at all.',
    ],
    [
      'Amount of text',
      'One point per slide: a short headline and one or two lines of text. The speaker covers the rest.',
    ],
  ];

  return shell({
    chapter,
    pageNo,
    body: `${title('Presentations', { width: span(6), size: 56 })}
${lead('Slides support a spoken talk. A deck uses one cover; choose A, B or C by the purpose of the talk.', { y: 180, width: span(8) })}
${tips.map(([heading, text], i) => note({ heading, text }, { x: col(1 + i * 4), y: 290, width: span(4) - 16 })).join('')}
${slides
  .slice(0, 3)
  .map(
    (slide, i) =>
      `${shown(slide, col(1 + i * 4), top, width, { style: edge })}${caption(col(1 + i * 4), top + shownHeight(slide, width) + 14, width, ...covers[i])}`,
  )
  .join('')}`,
  });
}

/** Problem and solution, comparison, product screen and diagram. */
export function presentationsPage2(kit, { chapter, pageNo, slides }) {
  return shell({ chapter, pageNo, body: grid(slides.slice(3, 7), 104, 612) });
}

/** The technical slide and the closing slide, with practical notes. */
export function presentationsPage3(kit, { chapter, pageNo, slides }) {
  const width = span(6);
  const top = 104;
  const below = top + shownHeight(slides[7], width) + 14;
  const notes = [
    [
      'Text size',
      'For a projected slide at 1920 × 1080, set headlines at 64 px or more and other text and code at 30 px or more. Slides that people read on their own screens can use smaller captions.',
    ],
    [
      'Screenshots',
      'Use real screens. Crop to the part you talk about and enlarge it 1.5 to 2 times so the interface text can be read. Point at details with short notes.',
    ],
    [
      'Product claims',
      'Check each claim against the README and the workflow definitions, and leave out what you can’t confirm. Present the standard workflows as installed examples.',
    ],
  ];

  return shell({
    chapter,
    pageNo,
    body: `${grid(slides.slice(7, 9), top, width)}
${caption(col(1), below, width, 'Technical slide.', 'A real excerpt from a workflow definition, set large, with notes on four lines.')}
${caption(col(7), below, width, 'Closing slide.', 'What to run, where to find it, and the lockup.')}
${at({ x: col(1), y: below + 80, width: span(12), style: 'border-top:1px solid var(--line)' }, '')}
${notes.map(([heading, text], i) => note({ heading, text }, { x: col(1 + i * 4), y: below + 104, width: span(4) - 16 })).join('')}`,
  });
}

/** Feature announcements: a social card and a square post. */
export function announcementsPage(kit, { chapter, pageNo, cards }) {
  const kind = kit.brand.applications.kinds.find((entry) => entry.id === 'announcement');
  const [social, square] = cards;
  const top = 330;
  const socialWidth = span(7);
  const squareHeight = shownHeight(social, socialWidth);
  const squareX = col(8);

  return shell({
    chapter,
    pageNo,
    body: `${title('Feature announcements', { width: span(10) })}
${lead(kind.guidance, { width: span(8) })}
${shown(social, col(1), top, socialWidth, { style: edge })}
${shown(square, squareX, top, squareHeight, { style: edge })}
${at({ x: col(1), y: top + squareHeight + 16, width: socialWidth }, `<p class="small"><b style="color:var(--ink);font-weight:600">Social card, 1200 × 675.</b> A crop of the real Overview below the headline.</p>`)}
${at({ x: squareX, y: top + squareHeight + 16, width: span(5) }, `<p class="small"><b style="color:var(--ink);font-weight:600">Square post, 1080 × 1080.</b> Run with agent, shown on a crop of a real Task step.</p>`)}
${at({ x: col(1), y: H - 104, width: span(8) }, `<p class="small">Announcements can be shorter and less formal than product copy, but use no hype and no exclamation marks. Start with the concrete change.</p>`)}`,
  });
}

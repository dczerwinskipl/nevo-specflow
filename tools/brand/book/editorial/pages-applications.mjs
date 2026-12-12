// Applications: the presentation deck and the feature announcements, from the application
// modules. Slides are shown two to a row, large enough to read, with a hairline so light slides
// keep their edge on Paper.
import path from 'node:path';
import { readScreen, readScreens } from './applications/common.mjs';
import { announcements } from './applications/announcements.mjs';
import { deck } from './applications/deck.mjs';
import { fromPackage } from '../../lib/paths.mjs';
import { at, col, lead, page, shell, shown, shownHeight, span, title } from './parts.mjs';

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

/** The deck in order, ten slides. */
export function presentationSlides(kit) {
  return deck(kit, deckScreens());
}

export function announcementArtworks(kit) {
  return announcements(kit, readScreens(fromPackage('screenshots')));
}

/** Four slides, two to a row, from y = top; a little narrower than half the page so two rows fit. */
const quarter = 612;
const grid = (slides, top) =>
  slides
    .map((slide, i) =>
      shown(
        slide,
        i % 2 ? page.width - page.margin - quarter : col(1),
        top + Math.floor(i / 2) * (shownHeight(slide, quarter) + 24),
        quarter,
        { style: edge },
      ),
    )
    .join('');

/** Slides 1 and 2, with what the deck is for and how it is built. */
export function presentationsPage(kit, { chapter, pageNo, slides }) {
  const kind = kit.brand.applications.kinds.find((entry) => entry.id === 'presentation');
  const top = 330;
  const below = top + shownHeight(slides[0], quarter) + 28;

  return shell({
    chapter,
    pageNo,
    body: `${title('Presentations', { width: span(6), size: 56 })}
${lead(kind.guidance, { y: 180, width: span(8) })}
${grid(slides.slice(0, 2), top)}
${at(
  { x: col(1), y: below, width: quarter },
  `<p class="body">A ten-slide product presentation for engineering leads. Each slide makes one point, and every product claim comes from the README, the workflow definitions or the architecture documents.</p>`,
)}
${at(
  { x: page.width - page.margin - quarter, y: below, width: quarter },
  `<p class="body">Grounds change from slide to slide: Paper, Night, Nevo Blue. Body text is 32 to 36 px at 1920 × 1080, and screenshots are cropped to the part the slide talks about.</p>`,
)}`,
  });
}

/** Slides 3 to 6: how the product is configured and what the Engine does. */
export function presentationsPage2(kit, { chapter, pageNo, slides }) {
  return shell({ chapter, pageNo, body: grid(slides.slice(2, 6), 104) });
}

/** Slides 7 to 10: cost, parallel work, people, and how to start. */
export function presentationsPage3(kit, { chapter, pageNo, slides }) {
  return shell({ chapter, pageNo, body: grid(slides.slice(6, 10), 104) });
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
${at({ x: col(1), y: H - 104, width: span(8) }, `<p class="small">Announcements can be shorter and less formal than product copy, but use no hype and no exclamation marks. Start with what the reader gets.</p>`)}`,
  });
}

// Applications: the presentation deck (with the diagram slide after slide 3) and the feature
// announcements, all from the application and diagram modules. Slides are shown scaled, with a
// hairline so light slides keep their edge on Paper.
import { readScreens } from './applications/common.mjs';
import { announcements } from './applications/announcements.mjs';
import { deck } from './applications/deck.mjs';
import { workflowRangeSlide } from './diagrams/index.mjs';
import { fromPackage } from '../../lib/paths.mjs';
import { at, col, h, lead, page, shell, shown, shownHeight, span, title } from './parts.mjs';

const { height: H } = page;
const edge = 'box-shadow:0 0 0 1px var(--line)';

/** The deck in order: cover, question, workflow file, the diagram slide, attention, team. */
export function presentationSlides(kit) {
  const slides = deck(kit, readScreens(fromPackage('screenshots')));
  const diagram = { name: 'slide-4-diagram', ...workflowRangeSlide(kit, { theme: 'light' }) };

  return [...slides.slice(0, 3), diagram, ...slides.slice(3)];
}

export function announcementArtworks(kit) {
  return announcements(kit, readScreens(fromPackage('screenshots')));
}

const key = (items, place) =>
  at(
    place,
    items
      .map(
        ([number, name, text], index) =>
          `<div style="display:flex;gap:14px;${index ? 'margin-top:18px' : ''}"><span class="num" style="flex:none;width:20px;font-size:14px;line-height:21px;font-weight:600;color:var(--blue)">${number}</span><p class="body"><b style="color:var(--ink);font-weight:600">${h(name)}.</b> ${h(text)}</p></div>`,
      )
      .join(''),
  );

/** Slides 1 to 3: a large cover, then the statement and the content slide. */
export function presentationsPage(kit, { chapter, pageNo, slides }) {
  const kind = kit.brand.applications.kinds.find((entry) => entry.id === 'presentation');
  const x = col(5);
  const big = span(8);
  const small = (big - 24) / 2;
  const top = 104;
  const lower = top + shownHeight(slides[0], big) + 24;

  return shell({
    chapter,
    pageNo,
    body: `${title('Presentations', { width: span(4), size: 56 })}
${lead(kind.guidance, { y: 180, width: span(4) })}
${key(
  [
    ['1', 'Cover', 'The title on Night; Deep Blue and the brand gradient on planes to the right.'],
    [
      '2',
      'Statement',
      'A question set large on Nevo Blue with the problem below it; the answer is on the Paper side.',
    ],
    [
      '3',
      'Content',
      'An excerpt of a real workflow definition, with numbered notes on specific lines.',
    ],
  ],
  { x: col(1), y: 520, width: span(4) },
)}
${shown(slides[0], x, top, big, { style: edge })}
${shown(slides[1], x, lower, small, { style: edge })}
${shown(slides[2], x + small + 24, lower, small, { style: edge })}`,
  });
}

/** Slides 4 to 6: the diagram slide large, then the screenshot and summary slides. */
export function presentationsPage2(kit, { chapter, pageNo, slides }) {
  const big = span(8);
  const small = span(4);
  const top = 104;
  const smallHeight = shownHeight(slides[4], small);

  return shell({
    chapter,
    pageNo,
    body: `${shown(slides[3], col(1), top, big, { style: edge })}
${shown(slides[4], col(9), top, small, { style: edge })}
${shown(slides[5], col(9), top + smallHeight + 24, small, { style: edge })}
${key(
  [
    [
      '4',
      'Diagram',
      'Two workflow definitions side by side, simplified from the documentation diagram without changing what it says.',
    ],
    [
      '5',
      'Screenshot',
      'A real screen, cropped to the part the slide talks about and shown large enough to read.',
    ],
    [
      '6',
      'Summary',
      'Numbered points to the right; the title and the logo sit on a Mist plane on the left.',
    ],
  ],
  { x: col(9), y: top + 2 * smallHeight + 60, width: span(4) },
)}
${at(
  { x: col(1), y: top + shownHeight(slides[3], big) + 32, width: span(8) },
  `<p class="body">Set body text on slides at about 32 to 42 px at 1920 × 1080. Slides do not need to share one layout: choose the plane, the ground and the amount of text to suit the content.</p>`,
)}`,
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
${at({ x: col(1), y: H - 104, width: span(8) }, `<p class="small">Announcements can be shorter and less formal than product copy, but use no hype and no exclamation marks. Start with what the reader gets.</p>`)}`,
  });
}

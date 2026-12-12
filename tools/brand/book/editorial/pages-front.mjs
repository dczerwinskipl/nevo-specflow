// Contents and Identity.
import { at, col, h, lead, list, page, shell, span, title } from './parts.mjs';
import { edge, plane } from './planes.mjs';

const { height: H } = page;

/** Contents: type only, the chapter list in the right half. */
export function contentsPage(kit, { chapters, pageNo }) {
  const rowHeight = 64;
  const top = 132;
  const rows = chapters
    .map(
      (
        chapter,
        index,
      ) => `<div class="abs" style="left:${col(7)}px;top:${top + index * rowHeight}px;width:${span(6)}px;height:${rowHeight}px;border-top:1px solid var(--line);display:flex;align-items:center;gap:24px">
<span class="num" style="width:40px;font-size:15px;font-weight:500;color:var(--slate)">${String(index + 1).padStart(2, '0')}</span>
<span style="flex:1;font-size:24px;line-height:30px;font-weight:600;letter-spacing:-.015em">${h(chapter.title)}</span>
<span class="num" style="font-size:15px;color:var(--slate)">${chapter.page}</span></div>`,
    )
    .join('');

  return shell({
    pageNo,
    body: `${title('Contents')}
${lead(
  'This guide describes the Nevo SpecFlow identity, the logo, colour, type and visual language, and how to apply it in documents, presentations, diagrams and marketing.',
  { width: span(5) },
)}
${at(
  { x: col(1), y: 470, width: span(5) },
  `<p class="h">Rules and recommendations</p><p class="body" style="margin-top:6px">The logo files, the core palette, Inter and the logo usage rules (clear space, minimum sizes, allowed backgrounds, what not to do) are approved. Layout, type sizes and the slanted edge are recommendations: follow them by default and change them when the content needs it.</p>
<p class="h" style="margin-top:28px">The agent package</p><p class="body" style="margin-top:6px">This book is part of the Nevo SpecFlow brand package. The package also holds the logo files, fonts, colour tokens, real product screenshots, a description of the product and its workflows, and prompts for image models.</p>`,
)}
${rows}
<div class="abs" style="left:${col(7)}px;top:${top + chapters.length * rowHeight}px;width:${span(6)}px;border-top:1px solid var(--line)"></div>`,
  });
}

/** Identity: what the product is, its principles, and the tagline on a Night plane at the foot. */
export function identityPage(kit, { chapter, pageNo }) {
  const { brand } = kit;
  const { identity } = brand;
  const planeTop = 610;
  const footX = 900;
  const slant = (y) => edge(footX, y, H);
  const principleWidth = (span(12) - 4 * 24) / 5;
  const principles = identity.principles
    .map(
      (
        principle,
        index,
      ) => `<div class="abs" style="left:${col(1) + index * (principleWidth + 24)}px;top:430px;width:${principleWidth}px;border-top:1px solid var(--line);padding-top:14px">
<p class="h">${h(principle.title)}</p><p class="body" style="margin-top:6px">${h(principle.summary)}</p></div>`,
    )
    .join('');

  return shell({
    chapter,
    pageNo,
    pageNoColour: 'var(--fog)',
    body: `${plane(
      [
        [-2, planeTop],
        [slant(planeTop), planeTop],
        [slant(H), H + 2],
        [-2, H + 2],
      ],
      'var(--night)',
    )}
${title('Identity')}
${lead(identity.description.value, { width: span(7) })}
${list(
  [
    { label: 'Product name', text: identity.name.value },
    { label: 'Written lockup', text: identity.writtenLockup.value },
    { label: 'Executable', text: 'nevo-specflow' },
  ],
  { x: col(10), y: 120, width: span(3) },
)}
<p class="abs kicker" style="left:${col(1)}px;top:394px">Principles</p>
${principles}
<p class="abs" style="left:${col(1)}px;top:${planeTop + 64}px;font-size:13px;line-height:20px;font-weight:600;letter-spacing:.02em;color:var(--fog)">Tagline</p>
<p class="abs" style="left:${col(1) - 2}px;top:${planeTop + 96}px;width:${span(7)}px;font-size:44px;line-height:52px;font-weight:600;letter-spacing:-.03em;color:var(--snow)">${h(identity.tagline.value)}</p>
${at(
  { x: col(10), y: planeTop + 12, width: span(3) },
  `<p class="kicker">Who it is for</p>${identity.audience
    .map(
      (person) =>
        `<p class="h" style="margin-top:14px">${h(person.title.replace(/ \(.*\)$/, ''))}</p><p class="body" style="margin-top:4px">${h(person.summary)}</p>`,
    )
    .join('')}`,
)}`,
  });
}

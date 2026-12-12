// Small building blocks shared by the book pages: the page shell with its chapter line and page
// number, text blocks placed on the grid, a hairline list, a scaled artwork and a specialist slot.
import { col, h, page, span } from './kit.mjs';
import { folio, pageNumber } from './style.mjs';

/** A book page. `ground` is 'paper', 'mist' or 'night'; `chapter` is { number, title } or none. */
export function shell({ ground = 'paper', chapter, pageNo, body, folioColour, pageNoColour }) {
  const className = ground === 'paper' ? 'pg' : `pg ${ground}`;
  const chapterLine = chapter
    ? folio(chapter).replace(
        '<div class="folio"',
        `<div class="folio"${folioColour ? ` style="color:${folioColour}"` : ''}`,
      )
    : '';
  const number = pageNumber(pageNo).replace(
    '<div class="pageno"',
    `<div class="pageno"${pageNoColour ? ` style="color:${pageNoColour}"` : ''}`,
  );

  return `<section class="${className}">
${body}
${chapterLine}
${number}
</section>`;
}

/** Absolutely placed block: x and width in grid columns or px. */
export function at({ x, y, width, style = '', className = '' }, html) {
  return `<div class="abs ${className}" style="left:${x}px;top:${y}px${width ? `;width:${width}px` : ''}${style ? `;${style}` : ''}">${html}</div>`;
}

/** The page title at the standard place (below the chapter line). */
export const title = (text, { x = col(1), y = 104, width = span(7), colour, size = 72 } = {}) =>
  `<h2 class="abs title" style="left:${x - 3}px;top:${y}px;width:${width}px;font-size:${size}px;line-height:${size}px${colour ? `;color:${colour}` : ''}">${h(text)}</h2>`;

/** A lead paragraph. */
export const lead = (text, { x = col(1), y = 200, width = span(6), colour } = {}) =>
  `<p class="abs lead" style="left:${x}px;top:${y}px;width:${width}px${colour ? `;color:${colour}` : ''}">${h(text)}</p>`;

/** A heading and a body paragraph (or HTML) as one block. */
export const note = ({ heading, text, html }, place) =>
  at(
    place,
    `${heading ? `<p class="h">${h(heading)}</p>` : ''}${text ? `<p class="body" style="margin-top:6px">${h(text)}</p>` : ''}${html ?? ''}`,
  );

/** A hairline list: items are strings or { label, text }. */
export function list(items, place, { dark = false } = {}) {
  const rows = items
    .map((item) =>
      typeof item === 'string'
        ? `<li>${h(item)}</li>`
        : `<li><b>${h(item.label)}</b>${item.text ? `<br>${h(item.text)}` : ''}</li>`,
    )
    .join('');

  return at(
    {
      ...place,
      style: `${place.style ?? ''};border-bottom:1px solid ${dark ? 'var(--line-dark)' : 'var(--line)'}`,
    },
    `<ul class="list">${rows}</ul>`,
  );
}

/** An artwork of a native size, shown scaled to `width` at (x, y). */
export function shown(art, x, y, width, { style = '' } = {}) {
  const scale = width / art.width;
  const height = art.height * scale;

  return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;overflow:hidden${style ? `;${style}` : ''}"><div style="width:${art.width}px;height:${art.height}px;transform:scale(${scale.toFixed(5)});transform-origin:0 0;position:relative;overflow:hidden">${art.html}</div></div>`;
}

/** A clearly marked slot for a module another designer delivers. */
export function pending(label, x, y, width, height, { dark = false } = {}) {
  return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;border:1.5px dashed ${dark ? 'var(--line-dark)' : 'var(--line)'};display:flex;align-items:center;justify-content:center;text-align:center;font-size:14px;line-height:20px;color:${dark ? 'var(--fog)' : 'var(--slate)'}">${h(label)}<br>pending specialist module</div>`;
}

/** Height of a shown artwork. */
export const shownHeight = (art, width) => (art.height * width) / art.width;

export { col, h, page, span };

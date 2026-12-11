// Book building blocks: the page chrome (running head, footer, section marker), status badges
// with sources, swatches, rule lists and embedded artwork. Layout only: every value and every
// sentence comes from brand.json or the product values the build reads.
import { escapeHtml } from '../lib/html.mjs';
import { formatRatio } from '../lib/colour.mjs';

export const h = escapeHtml;

const statusLabels = {
  existing: 'Existing',
  proposal: 'Proposal',
  'pending-decision': 'Decision pending',
  'owner-decision': 'Owner decision',
};

/** A status badge; existing facts show their first source path (and how many more). */
export function status(fact, { source = true } = {}) {
  const value = typeof fact === 'string' ? fact : fact.status;
  if (!statusLabels[value]) {
    throw new Error(`brand: no book badge for status "${value}"`);
  }

  const sources = typeof fact === 'object' ? (fact.sources ?? []) : [];
  const readFrom = typeof fact === 'object' ? fact.readFrom : undefined;
  let where = '';
  if (source && typeof fact === 'object' && fact.decided) {
    where = `decided ${fact.decided}`;
  } else if (source && sources.length) {
    const first = sources[0];
    where = `${first.path}${first.line ? `:${first.line}` : ''}${sources.length > 1 ? ` +${sources.length - 1}` : ''}`;
  } else if (source && readFrom) {
    where = `read from ${readFrom.path}`;
  }

  return `<span class="status"><span class="badge badge-${value}"><i></i>${statusLabels[value]}</span>${where ? `<span class="src">${h(where)}</span>` : ''}</span>`;
}

/** A rule line: text plus its badge. */
export const rule = (text, fact) => `<li class="rule"><span>${h(text)}</span>${status(fact)}</li>`;

export const rules = (items) => `<ul class="rules">${items.join('')}</ul>`;

/** A colour chip with name, hex and OKLCH. */
export function swatch(colours, id, { size = 'md', label, note } = {}) {
  const entry = colours.entries.find((candidate) => candidate.id === id);
  const hex = colours.hex(id);

  return `<div class="swatch swatch-${size}"><div class="chip" style="background:${hex}"></div><div class="swatch-text"><b>${h(label ?? entry.name)}</b><span class="mono">${hex}</span><span class="mono dim">${h(entry.oklch)}</span>${note ? `<span class="note">${h(note)}</span>` : ''}</div></div>`;
}

export const ratio = formatRatio;

/** Artwork scaled into the page: a box of the scaled size holding the full-size artwork. */
export function embed(artwork, width, { caption } = {}) {
  const scale = width / artwork.width;
  const height = Math.round(artwork.height * scale);

  return `<figure class="art"><div class="art-box" style="width:${width}px;height:${height}px"><div style="width:${artwork.width}px;height:${artwork.height}px;transform:scale(${scale.toFixed(5)});transform-origin:0 0">${artwork.html}</div></div>${caption ? `<figcaption>${h(caption)}</figcaption>` : ''}</figure>`;
}

/** The spread title block: section marker diamond, title, optional lead. */
export const titleBlock = (title, lead) =>
  `<div class="title-block"><div class="title-row"><span class="diamond"></span><h2>${h(title)}</h2></div>${lead ? `<p class="lead">${h(lead)}</p>` : ''}</div>`;

/** Book chrome around a spread body. */
export function spreadHtml({ number, total, section, body, chrome, markSvg }) {
  const pad = (value) => String(value).padStart(2, '0');

  return `<section class="spread">
<header class="rh"><span class="rh-left">${markSvg}<span class="label ink">${pad(number)} · ${h(section)}</span></span><span class="label">${h(chrome.head)}</span></header>
<div class="content">${body}</div>
<footer class="ft"><span class="label">${h(chrome.foot)}</span><span class="label">${pad(number)} / ${pad(total)}</span></footer>
</section>`;
}

/**
 * A plate spread: a two-line caption strip (title, status, file and notes) above artwork that fills
 * the rest of the page. Several artworks sit side by side at one shared height.
 */
export function plate({
  title,
  fact,
  artworks,
  notes = [],
  width = 1328,
  height = 650,
  frame = true,
}) {
  const totalWidth = artworks.reduce((sum, artwork) => sum + artwork.width / artwork.height, 0);
  const gap = 20;
  const shared = Math.min(height, (width - gap * (artworks.length - 1)) / totalWidth);
  const art = artworks
    .map((artwork) => embed(artwork, Math.round((artwork.width / artwork.height) * shared)))
    .join('');
  const files = artworks.map((artwork) => artwork.file).join(' · ');

  return `<div class="plate${frame ? ' framed' : ''}"><div class="plate-strip"><div class="title-row"><span class="diamond"></span><h2>${h(title)}</h2>${fact ? status(fact, { source: false }) : ''}</div><p class="small dim"><span class="mono">${h(files)}</span>${notes.map((note) => ` · ${h(note)}`).join('')}</p></div><div class="plate-art">${art}</div></div>`;
}

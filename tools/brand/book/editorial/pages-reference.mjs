// Voice and tone with product terminology, and the quick reference that closes the book.
import { at, col, h, lead, list, page, shell, span, title } from './parts.mjs';
import { leftOf, rightOf } from './planes.mjs';

const { width: W, height: H } = page;

const termLabels = {
  'product-terms': 'Product terms',
  'capitalise-domain-nouns': 'Capitals',
  'not-a-ticket': 'Not a ticket',
  surfaces: 'UI and Runtime',
  'screen-names': 'Screen names',
  'who-acts': 'Who acts',
  'standard-workflow': 'Workflows are configurable',
};

/** A terminology rule for the book: package file references stay in the package documents. */
const bookRule = (text) =>
  text
    .replace(/\s*[^.;]*product-context\.md[^.]*\./g, '.')
    .replace(/\.\./g, '.')
    .replace(/;\./g, '.');

export function voicePage(kit, { chapter, pageNo }) {
  const { voice } = kit.brand;
  const planeTop = 500;
  const foot = 600;
  const pairs = voice.weAre.rows
    .map(
      (row) =>
        `<div><p style="font-size:16px;line-height:22px;font-weight:600;letter-spacing:-.01em">${h(row.rule)}</p><p class="small" style="margin-top:2px">${h(row.example)}</p></div>`,
    )
    .join('');
  const registers = voice.registers.items
    .map(
      (
        item,
        index,
      ) => `<div style="${index ? 'margin-top:26px' : ''}"><p class="h">${h(item.name)}<span style="font-weight:400;color:var(--slate)">&ensp;${h(item.where)}</span></p>
<p style="margin-top:8px;font-size:18px;line-height:27px;letter-spacing:-.005em">${h(item.sample)}</p></div>`,
    )
    .join('');
  const terms = voice.terminology.rules.map((rule) => ({
    label: termLabels[rule.id] ?? rule.id,
    text: bookRule(rule.rule).replace(/^Workflows are configurable\. /, ''),
  }));

  return shell({
    chapter,
    pageNo,
    body: `${leftOf(foot, 'var(--mist)', { height: H, top: planeTop })}
${title('Voice and tone', { width: span(6) })}
${lead('Write natural, professional English for software engineers and technical decision-makers, in the tone of developer tools and technical documentation, not marketing.', { width: span(6) })}
${at({ x: col(1), y: 322, width: span(6) }, `<div style="display:grid;grid-template-columns:1fr 1fr;row-gap:8px;column-gap:24px">${pairs}</div>`)}
<p class="abs kicker" style="left:${col(1)}px;top:${planeTop + 44}px">${h(voice.registers.title)}</p>
${at({ x: col(1), y: planeTop + 80, width: span(5) }, registers)}
<p class="abs kicker" style="left:${col(8)}px;top:104px">Product terminology</p>
${list(terms, { x: col(8), y: 132, width: span(5), className: 'terms' })}`,
  });
}

/** One page with the values people look up most, and the edition line at the foot. */
export function quickReferencePage(kit, { chapter, pageNo, pages }) {
  const { brand, hex, name, logo } = kit;
  const swatches = [
    'nevo-blue',
    'azure',
    'cyan',
    'deep-blue',
    'night',
    'ink',
    'paper',
    'mist',
    'snow',
  ]
    .map(
      (id) =>
        `<div style="display:flex;align-items:center;gap:12px;margin-top:8px"><span style="width:28px;height:28px;flex:none;background:${hex(id)};box-shadow:inset 0 0 0 1px rgba(0,0,0,.08)"></span><span class="body" style="color:var(--ink)"><b style="font-weight:600">${h(name(id))}</b>&ensp;<span class="num" style="color:var(--slate)">${h(hex(id).toUpperCase())}</span></span></div>`,
    )
    .join('');
  const block = (heading, items) =>
    `<p class="h">${h(heading)}</p>${items.map((item) => `<p class="body" style="margin-top:8px">${h(item)}</p>`).join('')}`;
  const v = brand.visualLanguage;
  const statement = brand.typography.communicationScale.styles.find(
    (style) => style.id === 'statement',
  );
  const nightTop = 668;
  const foot = 860;

  return shell({
    chapter,
    pageNo,
    pageNoColour: 'var(--slate)',
    body: `${rightOf(foot, 'var(--night)', { width: W, height: H, top: nightTop })}
${title('Quick reference')}
${at({ x: col(1), y: 216, width: span(3) }, `<p class="h">Colour</p>${swatches}`)}
${at(
  { x: col(4), y: 216, width: span(3) },
  block('Logo', [
    'Use the approved files unchanged. The horizontal lockup is the default, the stacked lockup is for square spaces, the mark is for icons.',
    `Clear space: one band of the mark on every side. Minimum sizes: mark 16 px; horizontal lockup with a 20 px mark (page ${pages.clearSpace}).`,
    'On Nevo Blue, only the white logo.',
  ]),
)}
${at(
  { x: col(7), y: 216, width: span(3) },
  block('Type', [
    'Inter for all text (the wordmark is a fixed logo file). Headings 600–700, body 400. Sentence case, left-aligned.',
    `On a 1920 × 1080 slide: statement ${statement.size} px, slide text about 32 to 42 px (page ${pages.typeSizes}).`,
    'Product screens keep the product UI type scale.',
  ]),
)}
${at(
  { x: col(10), y: 216, width: span(3) },
  block('Layout', [
    `Base margin ${v.layout.margin.value} px at ${v.layout.margin.at} px wide; scale it with the canvas.`,
    `A slanted edge, where you use one, leans about ${v.diagonal.tiltFromVertical}° from vertical.`,
    'Use large areas of flat colour. Nevo Blue marks information, such as the main path or the active element.',
  ]),
)}
${at(
  { x: col(4), y: 470, width: span(9) },
  `<div style="display:grid;grid-template-columns:repeat(3,1fr);column-gap:24px">
<div>${block('Voice', ['Sentence case, no exclamation marks, one term for one concept. The action is "Run with agent".'])}</div>
<div>${block('Product material', ['Real screenshots only, cropped without changing what they show. Diagrams are drawn from the definitions.'])}</div>
<div>${block('Workflows', ['Workflows are configured per repository. Describe the standard workflows as examples, not as fixed product behaviour.'])}</div>
</div>`,
)}
${logo('horizontal-colour-on-dark', { height: 44, className: 'abs', style: `left:${W - page.margin - kit.logoWidth('horizontal-colour-on-dark', 44)}px;top:${nightTop + 72}px` })}
<p class="abs small" style="left:${col(8)}px;top:${H - page.inset - 16}px;width:${span(5)}px;text-align:right;color:var(--fog)">${h(brand.book.title)} · ${h(brand.book.edition)} · version ${h(brand.meta.version)}, ${h(brand.meta.date)}</p>`,
  });
}

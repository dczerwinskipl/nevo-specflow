// Typography: the Inter specimen at scale, its weights, the hierarchy set as a real passage with
// quiet annotations, and how the wordmark relates to type.
import { col, h, span } from './kit.mjs';
import { folio, pageNumber } from './style.mjs';

const weights = [
  [400, 'Regular'],
  [500, 'Medium'],
  [600, 'Semibold'],
  [700, 'Bold'],
];

export function typographyPage(kit, { number, page: pageNo }) {
  const { brand, logo } = kit;
  const principle = brand.identity.principles.find((entry) => entry.id === 'human-led');
  const description = brand.identity.description.value.split('. ').slice(0, 2).join('. ');

  const weightRow = weights
    .map(
      ([weight, label]) =>
        `<div style="flex:1"><p style="font-size:40px;line-height:48px;font-weight:${weight};letter-spacing:-.025em">Flow</p><p class="small num" style="margin-top:6px">${label} ${weight}</p></div>`,
    )
    .join('');

  const annotate = (top, label, detail) =>
    `<div class="abs" style="left:${col(7)}px;top:${top}px;width:${span(2)}px"><p class="small" style="color:var(--ink);font-weight:600">${label}</p><p class="small num">${detail}</p></div>`;

  const textX = col(9);
  const textW = span(4);

  return `<section class="pg">
${folio({ number, title: 'Typography' })}
<p class="abs" style="left:${col(1) - 14}px;top:72px;font-size:380px;line-height:400px;font-weight:600;letter-spacing:-.06em">Aa</p>
<h2 class="abs" style="left:${col(1)}px;top:500px;font-size:40px;line-height:44px;font-weight:600;letter-spacing:-.03em">Inter</h2>
<p class="abs body" style="left:${col(1)}px;top:556px;width:${span(5)}px;color:var(--ink);font-size:16px;line-height:24px">One family for the product and for everything said about it: slides, diagrams, announcements and this book. Sentence case, set left.</p>
<div class="abs" style="left:${col(1)}px;top:676px;width:${span(5)}px;display:flex;gap:24px;border-top:1px solid var(--line);padding-top:20px">${weightRow}</div>

<div class="abs" style="left:${col(7)}px;top:120px;width:${span(6)}px;height:1px;background:var(--ink)"></div>
<p class="abs h" style="left:${col(7)}px;top:136px">Hierarchy</p>
<p class="abs body" style="left:${textX}px;top:136px;width:${textW}px">Few sizes, far apart; weight and space do the rest. Sizes in px on a 1920 × 1080 slide.</p>

${annotate(224, 'Label', '12 · 600 · caps')}
<p class="abs" style="left:${textX}px;top:226px;font-size:12px;line-height:16px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--slate)">${h(principle.title)}</p>

${annotate(300, 'Display', '64 · 700')}
<p class="abs" style="left:${textX - 3}px;top:292px;width:${textW}px;font-size:64px;line-height:72px;font-weight:700;letter-spacing:-.02em">The owner decides.</p>

${annotate(484, 'Lead', '20 · 400')}
<p class="abs" style="left:${textX}px;top:484px;width:${textW}px;font-size:20px;line-height:30px;letter-spacing:-.005em">${h(principle.summary)}</p>

${annotate(604, 'Body', '16 · 400')}
<p class="abs" style="left:${textX}px;top:604px;width:${textW}px;font-size:16px;line-height:24px;color:var(--slate)">${h(description)}.</p>

<div class="abs" style="left:${col(7)}px;top:762px;width:${span(6)}px;border-top:1px solid var(--line);padding-top:20px;display:flex;gap:24px;align-items:flex-start">
<div style="width:${span(2)}px">${logo('horizontal-colour-on-light-accessible', { height: 22 })}</div>
<p class="body" style="width:${textW}px">The wordmark is drawn, not typed: <b style="color:var(--ink);font-weight:600">nevo</b> in Nunito Black, <b style="color:var(--ink);font-weight:600">SpecFlow</b> in Inter Medium. Use the logo files; never set the name in type as a logo.</p>
</div>
${pageNumber(pageNo)}
</section>`;
}

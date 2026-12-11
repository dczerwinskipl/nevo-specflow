// Applications: presentation slides and announcement graphics built in the editorial language,
// each drawn at its real size and shown scaled on the page. Margins are 1/20 of the width.
import { clause, stateRail, workflowSteps } from './devices.mjs';
import { col, h, span } from './kit.mjs';
import { folio, pageNumber } from './style.mjs';

/** The statement size: a recommendation for one-line slide statements, beyond Display. */
export const statementType = { size: 144, lineHeight: 144, weight: 700, tracking: '-0.03em' };

/** An artwork of a native size shown at `width` on the page. */
function shown(art, x, y, width, { outline = false } = {}) {
  const scale = width / art.width;
  const height = art.height * scale;

  return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;overflow:hidden${outline ? ';box-shadow:0 0 0 1px var(--line)' : ''}"><div style="width:${art.width}px;height:${art.height}px;transform:scale(${scale.toFixed(5)});transform-origin:0 0;position:relative">${art.html}</div></div>`;
}

/** A 1920 × 1080 statement slide: one statement with its clause number, the logo small. */
export function statementSlide(kit, { thumbnail = false } = {}) {
  const { logo, hex } = kit;
  const m = 96;
  const textX = 400;
  const t = statementType;

  return {
    width: 1920,
    height: 1080,
    html: `<div class="abs" style="inset:0;background:var(--night)"></div>
${thumbnail ? '' : logo('horizontal-colour-on-dark', { height: 60, className: 'abs', style: `left:${m}px;top:${m}px` })}
${clause('03', { x: textX, top: 372, size: t.size, colour: hex('azure'), weight: 400, gap: 0.2 })}
<h1 class="abs" style="left:${textX - 8}px;top:360px;width:${1920 - textX - m}px;font-size:${t.size}px;line-height:${t.lineHeight}px;font-weight:${t.weight};letter-spacing:${t.tracking};color:var(--snow)">The workflow lives in <span style="color:var(--azure)">your repository.</span></h1>
${thumbnail ? '' : `<p class="abs" style="left:${textX}px;top:712px;width:1200px;font-size:34px;line-height:46px;color:var(--fog)">Definitions, rules and state stay in Git, next to the code they govern.</p>`}`,
  };
}

/** A 1920 × 1080 content slide: where a Specification stands, on the state rail. */
export function workflowSlide(kit) {
  const { logo, hex, context } = kit;
  const m = 96;
  const textX = 400;
  const steps = workflowSteps(context, 'specification');

  return {
    width: 1920,
    height: 1080,
    html: `<div class="abs" style="inset:0;background:var(--paper)"></div>
${clause('04', { x: textX, top: m + 182, size: 64, colour: hex('nevo-blue'), weight: 400, gap: 0.3 })}
<h1 class="abs" style="left:${textX - 3}px;top:${m + 176}px;width:1200px;font-size:64px;line-height:72px;font-weight:700;letter-spacing:-.02em;color:var(--ink)">Where a Specification stands</h1>
<p class="abs" style="left:${textX}px;top:${m + 272}px;width:1400px;font-size:34px;line-height:46px;color:var(--slate)">Each step is defined in the repository. The engine records which one is current.</p>
${stateRail({
  steps,
  current: 5,
  x: textX + 10,
  y: 640,
  width: 1920 - textX - m - 150,
  node: 22,
  label: 34,
  labelWidth: 330,
  numbered: true,
  bleedEnd: 1920,
  stagger: true,
  colours: {
    line: hex('line-strong-light'),
    done: hex('ink'),
    current: hex('nevo-blue'),
    ground: hex('paper'),
    text: hex('ink'),
    muted: hex('text-secondary-light'),
  },
})}
${logo('horizontal-colour-on-light-accessible', { height: 60, className: 'abs', style: `left:${m}px;bottom:${m}px` })}`,
  };
}

/**
 * A 1200 × 675 announcement for social feeds. The state rail shows where the feature lives in
 * the real Task workflow and leaves the card at its left edge.
 */
export function announcementCard(kit, { icon: iconName, label, title, line, workflow, current }) {
  const { logo, icon, hex, context } = kit;
  const fieldWidth = 420;
  const m = 60;
  const railY = 548;

  return {
    width: 1200,
    height: 675,
    html: `<div class="abs" style="inset:0;background:var(--paper)"></div>
<div class="abs" style="right:0;top:0;bottom:0;width:${fieldWidth}px;background:var(--blue);display:flex;align-items:center;justify-content:center">${icon(iconName, { size: 200, colour: hex('paper'), stroke: 1.5 })}</div>
${logo('horizontal-colour-on-light-accessible', { height: 30, className: 'abs', style: `left:${m}px;top:${m}px` })}
<p class="abs" style="left:${m}px;top:196px;font-size:18px;line-height:24px;font-weight:600;color:var(--blue)">${h(label)}</p>
<h1 class="abs" style="left:${m - 4}px;top:232px;width:${1200 - fieldWidth - 2 * m}px;font-size:76px;line-height:80px;font-weight:700;letter-spacing:-.03em;color:var(--ink)">${h(title)}</h1>
<p class="abs" style="left:${m}px;top:412px;width:${1200 - fieldWidth - 2 * m - 20}px;font-size:20px;line-height:29px;color:var(--slate)">${h(line)}</p>
${stateRail({
  steps: workflowSteps(context, workflow),
  current,
  x: m + 9,
  y: railY,
  width: 1200 - fieldWidth - 2 * m - 120,
  node: 14,
  label: 17,
  bleedStart: m + 9,
  colours: {
    line: hex('line-strong-light'),
    done: hex('ink'),
    current: hex('nevo-blue'),
    ground: hex('paper'),
    text: hex('ink'),
    muted: hex('text-secondary-light'),
  },
})}`,
  };
}

/** A 1080 × 1080 announcement on a Nevo Blue ground with the white logo. */
export function announcementSquare(kit, { icon: iconName, label, title }) {
  const { logo, icon, hex } = kit;
  const m = 54;

  return {
    width: 1080,
    height: 1080,
    html: `<div class="abs" style="inset:0;background:var(--blue)"></div>
<div class="abs" style="left:${m}px;top:${m + 10}px">${icon(iconName, { size: 168, colour: hex('paper'), stroke: 1.5 })}</div>
<p class="abs" style="left:${m + 6}px;top:540px;font-size:28px;line-height:36px;font-weight:600;color:var(--paper)">${h(label)}</p>
<h1 class="abs" style="left:${m}px;top:590px;width:${1080 - 2 * m}px;font-size:120px;line-height:120px;font-weight:700;letter-spacing:-.03em;color:var(--paper)">${h(title)}</h1>
${logo('horizontal-mono-white', { height: 48, className: 'abs', style: `left:${m + 6}px;bottom:${m}px` })}`,
  };
}

const note = (title, text) =>
  `<div style="flex:1;padding-top:14px;border-top:1px solid var(--line)"><p class="h">${h(title)}</p><p class="body" style="margin-top:4px">${h(text)}</p></div>`;

export function applicationsPresentationPage(kit, { number, page: pageNo }) {
  const slideWidth = span(6);
  const slideHeight = (slideWidth * 9) / 16;
  const top = 236;
  const t = statementType;

  return `<section class="pg">
${folio({ number, title: 'Applications' })}
<h2 class="abs" style="left:${col(1) - 2}px;top:112px;font-size:40px;line-height:44px;font-weight:600;letter-spacing:-.03em">Presentations</h2>
<p class="abs lead" style="left:${col(7)}px;top:116px;width:${span(6)}px;font-size:17px;line-height:26px">A slide makes one point. Say it in the headline, large enough to read from the back of the room.</p>
${shown(statementSlide(kit), col(1), top, slideWidth)}
${shown(workflowSlide(kit), col(7), top, slideWidth, { outline: true })}
<p class="abs small" style="left:${col(1)}px;top:${top + slideHeight + 14}px">Statement slide, dark ground, in the statement size.</p>
<p class="abs small" style="left:${col(7)}px;top:${top + slideHeight + 14}px">Content slide, light ground: the Specification workflow as defined.</p>
<div class="abs" style="left:${col(1)}px;top:${top + slideHeight + 72}px;width:${span(12)}px;display:flex;gap:24px">
${note('One dominant message', 'Headline first; a single supporting line at most.')}
${note('Quiet frame', 'The logo small in a corner and nothing else competing.')}
${note('One accent', 'Nevo Blue on light grounds, Azure for text on dark grounds.')}
${note('Statement size', `${t.size} px, ${t.weight}, for short statements. A recommendation beyond Display (64).`)}
</div>
${pageNumber(pageNo)}
</section>`;
}

export function applicationsSocialPage(kit, { number, page: pageNo }) {
  const feature = {
    icon: 'notebook-pen',
    label: 'New in Nevo SpecFlow',
    title: 'Agents can leave notes',
    line: 'An agent records an issue outside its Task, or an idea, as a note instead of stopping its work.',
    workflow: 'task',
    current: 0,
  };
  const card = announcementCard(kit, feature);
  const square = announcementSquare(kit, feature);
  const available = span(12) - 24;
  const height = available / (card.width / card.height + 1);
  const cardWidth = height * (card.width / card.height);
  const top = 236;

  return `<section class="pg">
${folio({ number, title: 'Applications' })}
<h2 class="abs" style="left:${col(1) - 2}px;top:112px;font-size:40px;line-height:44px;font-weight:600;letter-spacing:-.03em">Announcements</h2>
<p class="abs lead" style="left:${col(7)}px;top:116px;width:${span(6)}px;font-size:17px;line-height:26px">The news is the headline. One colour field and one icon give the image its weight; the logo stays small.</p>
${shown(card, col(1), top, cardWidth, { outline: true })}
${shown(square, col(1) + cardWidth + 24, top, height)}
<p class="abs small" style="left:${col(1)}px;top:${top + height + 14}px">Social card, 1200 × 675: a Nevo Blue field and the Task workflow on the state rail.</p>
<p class="abs small" style="left:${col(1) + cardWidth + 24}px;top:${top + height + 14}px">Square, 1080 × 1080, Nevo Blue ground.</p>
${pageNumber(pageNo)}
</section>`;
}

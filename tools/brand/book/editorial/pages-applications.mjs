// Applications: a presentation slide and announcement graphics built in the editorial language,
// each drawn at its real size and shown scaled on the page.
import { col, h, span } from './kit.mjs';
import { folio, pageNumber } from './style.mjs';

/** An artwork of a native size shown at `width` on the page. */
function shown(art, x, y, width, { outline = false } = {}) {
  const scale = width / art.width;
  const height = art.height * scale;

  return `<div class="abs" style="left:${x}px;top:${y}px;width:${width}px;height:${height}px;overflow:hidden${outline ? ';box-shadow:0 0 0 1px var(--line)' : ''}"><div style="width:${art.width}px;height:${art.height}px;transform:scale(${scale.toFixed(5)});transform-origin:0 0;position:relative">${art.html}</div></div>`;
}

/** A 1920 × 1080 slide: one statement, the logo small, nothing else competing. */
export function statementSlide(kit) {
  const { logo } = kit;
  const m = 112;

  return {
    width: 1920,
    height: 1080,
    html: `<div class="abs" style="inset:0;background:var(--night)"></div>
${logo('horizontal-colour-on-dark', { height: 40, className: 'abs', style: `left:${m}px;top:${m - 8}px` })}
<p class="abs" style="left:${m}px;top:${m}px;right:${m}px;text-align:right;font-size:22px;line-height:28px;font-weight:500;color:var(--fog)" class="num">03</p>
<h1 class="abs" style="left:${m - 8}px;bottom:${m + 86}px;width:1480px;font-size:168px;line-height:164px;font-weight:600;letter-spacing:-.05em;color:var(--snow)">The workflow lives in <span style="color:var(--azure)">your repository.</span></h1>
<p class="abs" style="left:${m}px;bottom:${m}px;width:1100px;font-size:30px;line-height:42px;color:var(--fog)">Definitions, rules and state stay in Git, next to the code they govern.</p>`,
  };
}

/** A 1200 × 675 announcement for social feeds. */
export function announcementCard(kit, { icon: iconName, label, title, line }) {
  const { logo, icon, hex } = kit;
  const fieldWidth = 420;

  return {
    width: 1200,
    height: 675,
    html: `<div class="abs" style="inset:0;background:var(--paper)"></div>
<div class="abs" style="right:0;top:0;bottom:0;width:${fieldWidth}px;background:var(--blue);display:flex;align-items:center;justify-content:center">${icon(iconName, { size: 200, colour: hex('paper'), stroke: 1.5 })}</div>
${logo('horizontal-colour-on-light', { height: 30, className: 'abs', style: 'left:64px;top:60px' })}
<p class="abs" style="left:64px;top:262px;font-size:16px;line-height:22px;font-weight:600;color:var(--blue)">${h(label)}</p>
<h1 class="abs" style="left:60px;top:296px;width:${1200 - fieldWidth - 120}px;font-size:76px;line-height:76px;font-weight:600;letter-spacing:-.045em;color:var(--ink)">${h(title)}</h1>
<p class="abs" style="left:64px;bottom:60px;width:${1200 - fieldWidth - 140}px;font-size:20px;line-height:29px;color:var(--slate)">${h(line)}</p>`,
  };
}

/** A 1080 × 1080 announcement, dark. */
export function announcementSquare(kit, { label, title }) {
  const { logo } = kit;

  return {
    width: 1080,
    height: 1080,
    html: `<div class="abs" style="inset:0;background:var(--night)"></div>
${logo('mark-colour', { height: 460, className: 'abs', style: 'right:-70px;top:-50px' })}
<p class="abs" style="left:88px;top:560px;font-size:26px;line-height:34px;font-weight:600;color:var(--azure)">${h(label)}</p>
<h1 class="abs" style="left:82px;top:610px;width:900px;font-size:112px;line-height:116px;font-weight:600;letter-spacing:-.05em;color:var(--snow)">${h(title)}</h1>
${logo('horizontal-mono-white', { height: 36, className: 'abs', style: 'left:88px;bottom:88px' })}`,
  };
}

const note = (title, text) =>
  `<div style="padding:14px 0 16px;border-top:1px solid var(--line)"><p class="h">${h(title)}</p><p class="body" style="margin-top:4px">${h(text)}</p></div>`;

export function applicationsPresentationPage(kit, { number, page: pageNo }) {
  const slideWidth = span(9);

  return `<section class="pg">
${folio({ number, title: 'Applications' })}
${shown(statementSlide(kit), col(1), 120, slideWidth)}
<div class="abs" style="left:${col(10)}px;top:120px;width:${span(3)}px">
<h2 style="font-size:40px;line-height:44px;font-weight:600;letter-spacing:-.03em">Presentations</h2>
<p class="lead" style="margin-top:16px;font-size:17px;line-height:26px;color:var(--ink)">A slide makes one point. Say it in the headline, large enough to read from the back of the room.</p>
<div style="margin-top:36px">
${note('One dominant message', 'Headline first; a single supporting line at most.')}
${note('Quiet frame', 'The logo small in a corner, a slide number, nothing more.')}
${note('One accent', 'Colour picks out the words that carry the point.')}
</div></div>
<p class="abs small" style="left:${col(1)}px;top:${120 + (slideWidth * 9) / 16 + 14}px">Statement slide, 1920 × 1080, dark ground.</p>
${pageNumber(pageNo)}
</section>`;
}

export function applicationsSocialPage(kit, { number, page: pageNo }) {
  const card = announcementCard(kit, {
    icon: 'notebook-pen',
    label: 'New in Nevo SpecFlow',
    title: 'Agents can leave notes',
    line: 'An agent records an issue outside its Task, or an idea, as a note instead of stopping its work.',
  });
  const square = announcementSquare(kit, {
    label: 'New in Nevo SpecFlow',
    title: 'Agents can leave notes',
  });
  const cardWidth = span(7);
  const cardHeight = (cardWidth * card.height) / card.width;
  const top = 200;

  return `<section class="pg">
${folio({ number, title: 'Applications' })}
<h2 class="abs" style="left:${col(1) - 2}px;top:112px;font-size:40px;line-height:44px;font-weight:600;letter-spacing:-.03em">Announcements</h2>
<p class="abs lead" style="left:${col(6)}px;top:116px;width:${span(6)}px;font-size:17px;line-height:26px">The news is the headline. One colour field or one large mark gives the image its weight; the feature name does the rest.</p>
${shown(card, col(1), top, cardWidth, { outline: true })}
${shown(square, col(8), top, span(5))}
<p class="abs small" style="left:${col(1)}px;top:${top + cardHeight + 14}px">Social card, 1200 × 675, light ground with a Nevo Blue field.</p>
<p class="abs small" style="left:${col(8)}px;top:${top + span(5) + 14}px">Square, 1080 × 1080, dark ground. The mark is whole; the frame crops it.</p>
${pageNumber(pageNo)}
</section>`;
}

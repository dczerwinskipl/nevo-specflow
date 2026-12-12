// Contrast, Typography and type sizes per format.
import { contrastPairs } from '../../lib/brand.mjs';
import { at, col, h, lead, page, shell, span, title } from './parts.mjs';
import { edge, plane } from './planes.mjs';

const { width: W, height: H } = page;

/** Measured text and graphics contrast: light backgrounds on Paper, dark backgrounds on a Night field. */
export function contrastPage(kit, { chapter, pageNo }) {
  const { brand, colours, logo } = kit;
  const pairs = contrastPairs(brand, colours);
  const darkGrounds = new Set(['night', 'ink', 'night-surface', 'deep-blue', 'nevo-blue']);
  const splitX = col(7) + 40;
  const row = (pair, dark) => {
    const fg = colours.hex(pair.fg);
    const bg = colours.hex(pair.bg);

    return `<div style="display:flex;align-items:center;gap:14px;padding:5px 0;border-top:1px solid ${dark ? 'var(--line-dark)' : 'var(--line)'}">
<span style="width:56px;height:30px;background:${bg};box-shadow:inset 0 0 0 1px ${dark ? 'var(--line-dark)' : 'var(--line)'};display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:600;color:${fg}">Aa</span>
<span style="flex:1;font-size:13px;line-height:17px">${h(colours.get(pair.fg).name.replace(/ text$/, ''))} on ${h(colours.get(pair.bg).name)}<br><span style="color:${dark ? 'var(--fog)' : 'var(--slate)'}">${pair.use === 'avoid' ? `fails: below ${pair.min}:1, not for text` : `${h(pair.use)}, minimum ${pair.min}:1`}</span></span>
<span class="num" style="font-size:14px;font-weight:600">${pair.ratioText}</span></div>`;
  };

  const light = pairs.filter((pair) => !darkGrounds.has(pair.bg));
  const dark = pairs.filter((pair) => darkGrounds.has(pair.bg));
  const half = Math.ceil(light.length / 2);
  const columnWidth = (splitX - col(1) - 48 - 24) / 2;

  return shell({
    chapter,
    pageNo,
    pageNoColour: 'var(--slate)',
    body: `<div class="abs" style="left:${splitX}px;top:0;width:${W - splitX}px;height:${H}px;background:var(--night)"></div>
${title('Contrast')}
${lead('Body text needs 4.5:1 (WCAG 2). Large text, lines and shapes that carry meaning need 3:1. Check each pair below: a colour that works on one dark background can fail on another.', { width: span(6) - 40 })}
${at(
  { x: col(1), y: 330, width: columnWidth },
  light
    .slice(0, half)
    .map((pair) => row(pair, false))
    .join(''),
)}
${at(
  { x: col(1) + columnWidth + 24, y: 330, width: columnWidth },
  light
    .slice(half)
    .map((pair) => row(pair, false))
    .join(''),
)}
${at({ x: splitX + 48, y: 112, width: W - splitX - 48 - page.margin, style: 'color:var(--snow)' }, `<p class="h" style="color:var(--snow);margin-bottom:12px">Dark backgrounds</p>${dark.map((pair) => row(pair, true)).join('')}`)}
<div class="abs" style="left:${col(1)}px;top:716px;width:${splitX - col(1) - 48}px;border-top:1px solid var(--line);padding-top:16px;display:flex;gap:40px;align-items:flex-start">
<div style="flex:none">${logo('horizontal-colour-on-light', { height: 30 })}<p class="small" style="margin-top:8px">Product lockup: Azure</p></div>
<div style="flex:none">${logo('horizontal-colour-on-light-accessible', { height: 30 })}<p class="small" style="margin-top:8px">Recommended on light: ${colours.hex('azure-on-light-aa').toUpperCase()}</p></div>
<p class="body" style="flex:1">Recommended: on light backgrounds, use the darker "SpecFlow" in communication, so the word passes 4.5:1 at every size. Use it for that word only, not for other text or shapes.</p></div>`,
  });
}

/** Typography: a large Inter specimen on a Mist plane rising from the foot, the scale beside it. */
export function typographyPage(kit, { chapter, pageNo }) {
  const { brand } = kit;
  const styles = brand.typography.communicationScale.styles;
  const statementType = styles.find((style) => style.id === 'statement');
  const planeFoot = 380;
  const slant = (y) => edge(planeFoot, y, H);
  const planeTop = 320;
  const specimen = (style) => {
    const shown = Math.min(style.size, 64);
    const label = `${style.id[0].toUpperCase()}${style.id.slice(1)} · ${style.size}/${style.lineHeight} · ${style.weight}`;

    return `<div style="display:flex;align-items:baseline;gap:24px;padding:10px 0;border-top:1px solid var(--line)">
<span class="small num" style="width:190px;flex:none;white-space:nowrap">${h(label)}</span>
<span style="font-size:${shown}px;line-height:${Math.min(style.lineHeight, shown * 1.15)}px;font-weight:${style.weight};letter-spacing:${style.tracking};${style.transform ? `text-transform:${style.transform};` : ''}white-space:nowrap;overflow:hidden">${style.id === 'statement' ? 'Workflows' : style.id === 'label' ? 'Standard workflow' : style.id === 'display' ? 'Specification' : 'Specification and Task'}</span></div>`;
  };

  return shell({
    chapter,
    pageNo,
    body: `${plane(
      [
        [-2, planeTop],
        [slant(planeTop), planeTop],
        [slant(H), H + 2],
        [-2, H + 2],
      ],
      'var(--mist)',
    )}
${title('Typography')}
${lead('Inter sets the product UI and all communication: slides, diagrams, announcements and this book. Headings are in sentence case and left-aligned.', { width: span(5) })}
<p class="abs" style="left:${col(1) - 10}px;top:${planeTop + 30}px;font-size:300px;line-height:300px;font-weight:600;letter-spacing:-.05em">Aa</p>
<p class="abs" style="left:${col(1)}px;top:${planeTop + 360}px;width:${span(4)}px;font-size:22px;line-height:30px;font-weight:500;letter-spacing:-.01em">Inter<br><span style="font-weight:400;color:var(--slate);font-size:15px;line-height:22px">${h(brand.typography.family.licence)}. The font files are in the brand package.</span></p>
${at({ x: col(6) + 40, y: 120, width: span(7) - 40, style: 'border-bottom:1px solid var(--line)' }, styles.map(specimen).join(''))}
<p class="abs small" style="left:${col(6) + 40}px;top:${H - 98}px;width:${span(7) - 40}px">Sizes in px at 100%: this scale is for documents and web pages. Other formats scale it up; the ranges are on the next page. Statement (${statementType.size} px, a few words on a cover) and display are shown reduced.</p>`,
  });
}

/** Type sizes per format: four columns, no plane (a reference page). */
export function typeSizesPage(kit, { chapter, pageNo }) {
  const { formats, summary } = kit.brand.typography.formatRanges;
  const width = (span(12) - 3 * 24) / 4;
  const columns = formats
    .map(
      (
        format,
        index,
      ) => `<div class="abs" style="left:${col(1) + index * (width + 24)}px;top:330px;width:${width}px">
<p class="h" style="font-size:18px;line-height:24px">${h(format.format)}</p>
<div style="margin-top:16px;border-bottom:1px solid var(--line)">${format.sizes
        .map(
          (entry) =>
            `<div style="display:flex;justify-content:space-between;gap:16px;padding:10px 0 11px;border-top:1px solid var(--line);font-size:14px;line-height:20px"><span style="color:var(--slate)">${h(entry.element)}</span><span class="num" style="font-weight:600;white-space:nowrap">${h(entry.size)}</span></div>`,
        )
        .join('')}</div>
${format.note ? `<p class="body" style="margin-top:16px">${h(format.note)}</p>` : ''}</div>`,
    )
    .join('');

  return shell({
    chapter,
    pageNo,
    body: `${title('Type sizes per format')}
${lead(summary, { width: span(7) })}
${columns}`,
  });
}

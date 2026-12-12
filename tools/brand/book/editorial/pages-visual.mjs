// Visual language: the slanted edge with examples, the three registers with composition,
// iconography and illustration, and product screenshots.
import { readFileSync } from 'node:fs';
import { fromPackage } from '../../lib/paths.mjs';
import { chapterColour } from './chapter.mjs';
import { coverDark, coverLightHanging } from './covers.mjs';
import { at, col, h, lead, list, page, shell, shown, shownHeight, span, title } from './parts.mjs';
import { colourPage } from './pages-colour.mjs';
import { edge, plane, rightOf, runOver } from './planes.mjs';

const { width: W, height: H } = page;

/** A book page drawn as a thumbnail: its own section becomes a plain box, so it never breaks a print page. */
export const miniPage = (html) => ({
  width: W,
  height: H,
  html: html
    .replace(/<section class="pg( [\w-]+)?"/, (_, extra = '') => `<div class="pgx${extra}"`)
    .replace(/<\/section>\s*$/, '</div>'),
});

/** The angle in a small drawing: a vertical, the slanted edge, and the 20° between them. */
function angleFigure(x, y, size) {
  const run = runOver(size);
  const r = size * 0.42;
  const a = (20 * Math.PI) / 180;

  return `<svg class="abs" style="left:${x}px;top:${y}px" width="${run + 120}" height="${size + 8}" viewBox="0 0 ${run + 120} ${size + 8}">
<path d="M4 ${size + 4}H${run + 100}" stroke="var(--line)" stroke-width="1"/>
<path d="M4 ${size + 4}V4" stroke="var(--slate)" stroke-width="1.5" stroke-dasharray="4 4"/>
<path d="M4 ${size + 4}L${4 + run} 4" stroke="var(--blue)" stroke-width="3"/>
<path d="M4 ${size + 4 - r}A${r} ${r} 0 0 1 ${4 + r * Math.sin(a)} ${size + 4 - r * Math.cos(a)}" fill="none" stroke="var(--ink)" stroke-width="1.5"/>
<text x="${4 + r * Math.sin(a) + 16}" y="${size + 4 - r * Math.cos(a) + 6}" font-family="Inter" font-size="15" font-weight="600" fill="var(--ink)">20°</text>
</svg>`;
}

export function slantPage(kit, { chapter, pageNo }) {
  const { diagonal } = kit.brand.visualLanguage;
  const examples = [
    [
      coverDark(kit),
      'Cover',
      'The edge divides the page: the title on Night, Deep Blue and the gradient on the right.',
    ],
    [
      coverLightHanging(kit),
      'Light cover',
      'A gradient plane hangs from the top edge and leaves the frame; the title stands below it.',
    ],
    [
      chapterColour(kit, { number: 3, lead: 'The brand colours, grounds and contrast.' }),
      'Chapter opener',
      'The plane sits on the left and leaves the page on three sides.',
    ],
    [
      colourPage(kit, { number: 3, page: '' }),
      'Content page',
      'The edge separates the palette from the text and closes the dark text samples.',
    ],
  ];
  const width = (span(12) - 3 * 24) / 4;
  const top = 452;
  const thumbs = examples
    .map(([html, name, text], index) => {
      const x = col(1) + index * (width + 24);
      const art = miniPage(html);

      return `${shown(art, x, top, width, { style: index === 1 || index === 3 ? 'box-shadow:0 0 0 1px var(--line)' : '' })}
<p class="abs small" style="left:${x}px;top:${top + shownHeight(art, width) + 14}px;width:${width}px"><b style="color:var(--ink);font-weight:600">${h(name)}.</b> ${h(text)}</p>`;
    })
    .join('');

  return shell({
    chapter,
    pageNo,
    body: `${title('Visual language')}
${lead('Nevo SpecFlow material gets its character from composition: large, calm surfaces of colour, a slanted edge that divides them, and a strong contrast in type size. Use them where they help the content; no format requires them.', { width: span(7) })}
${angleFigure(col(10), 120, 200)}
${at({ x: col(10), y: 340, width: span(3) }, `<p class="small">${h(diagonal.rule)}</p>`)}
${thumbs}
${at({ x: col(1), y: 728, width: span(6) }, `<p class="h">The edge organises space</p><p class="body" style="margin-top:6px">${h(diagonal.purpose)}</p>`)}
${at({ x: col(7) + 24, y: 728, width: span(6) - 24 }, `<p class="h">Vary the placement</p><p class="body" style="margin-top:6px">${h(diagonal.sides)}</p>`)}`,
  });
}

/** The three registers, each shown with a real example, then composition, icons and illustration. */
export function registersPage(kit, { chapter, pageNo, examples }) {
  const { brand, icon, hex } = kit;
  const v = brand.visualLanguage;
  const width = (span(12) - 2 * 24) / 3;
  const top = 296;
  const registers = v.registers.items
    .map((item, index) => {
      const x = col(1) + index * (width + 24);
      const art = examples[item.id];
      const artHeight = (width * 9) / 16;
      const picture = art
        ? `<div class="abs" style="left:${x}px;top:${top}px;width:${width}px;height:${artHeight}px;overflow:hidden;background:var(--mist);box-shadow:0 0 0 1px var(--line)">${shown(art, 0, (artHeight - shownHeight(art, width)) / 2, width).replace('class="abs"', 'class="abs"')}</div>`
        : '';

      return `${picture}
${at({ x, y: top + artHeight + 18, width }, `<p class="h" style="font-size:18px;line-height:24px">${h(item.name)}</p><p class="small" style="margin-top:2px">${h(item.where)}</p><p class="body" style="margin-top:8px">${h(item.how)}</p>`)}`;
    })
    .join('');
  const icons = brand.iconography.examples.names
    .map((name) => icon(name, { size: 24, colour: hex('ink') }))
    .join('');

  return shell({
    chapter,
    pageNo,
    body: `${title('Registers')}
${lead(`${v.registers.summary} ${v.registers.boundary}`, { width: span(8) })}
${registers}
<div class="abs rule" style="left:${col(1)}px;top:672px;width:${span(12)}px"></div>
${at({ x: col(1), y: 692, width: span(4) }, `<p class="h">Composition</p><p class="body" style="margin-top:6px">${h(v.composition.items.slice(0, 2).join(' '))}</p>`)}
${at({ x: col(5), y: 692, width: span(4) }, `<p class="h">Icons</p><div style="display:flex;gap:18px;margin:10px 0 10px">${icons}</div><p class="body">Lucide outline icons, 2 px stroke on a 24 px grid, in the text colour. Icons support a label; they are never the main illustration.</p>`)}
${at({ x: col(9), y: 692, width: span(4) }, `<p class="h">Illustration</p><p class="body" style="margin-top:6px">${h(v.illustration.style)} Avoid ${h(v.illustration.avoid.join(', '))}.</p>`)}`,
  });
}

/** Screenshots: what to use and how to crop, with a real full screen and a crop of it. */
export function screenshotsPage(kit, { chapter, pageNo, provenance }) {
  const shot = (file) => {
    const png = readFileSync(fromPackage(`screenshots/${file}`));

    return {
      uri: `data:image/png;base64,${png.toString('base64')}`,
      width: png.readUInt32BE(16) / 2,
      height: png.readUInt32BE(20) / 2,
    };
  };

  const full = shot('overview-light.png');
  const crop = shot('overview-now-light.png');
  const foot = 760;
  const fullWidth = 420;
  const cropWidth = 520;
  const fullX = W - page.margin - cropWidth;
  const rules = [
    {
      label: 'Real screens only',
      text: 'Use the captured screenshots in the package, or capture new ones the same way. Never draw or mock up an app screen.',
    },
    {
      label: 'Crop to the point',
      text: 'A crop may show one block, group or row, as long as nothing in it becomes false without the part that was cut off.',
    },
    {
      label: 'Keep it whole',
      text: 'Do not cut through text, numbers or controls, and keep each status with its item. Scale and crop only; never edit the content.',
    },
    {
      label: 'Large enough to read',
      text: 'A tight crop shown large is better than a full window reduced until its text is unreadable.',
    },
    {
      label: 'Calm presentation',
      text: 'A plain ground, a hairline or a slanted mask. No device mock-ups, perspective or shadows. Say when the data is demo data.',
    },
  ];

  return shell({
    chapter,
    pageNo,
    body: `${rightOf(foot, 'var(--mist)', { width: W, height: H })}
${title('Screenshots', { width: span(6) })}
${lead('Product material shows the real product. The package holds current screenshots of the app with demo data, with the date, app version and commit they were taken from.', { width: span(5) })}
${list(rules, { x: col(1), y: 352, width: span(5) })}
<img class="abs" src="${full.uri}" style="left:${fullX}px;top:120px;width:${fullWidth}px;box-shadow:0 0 0 1px var(--line)">
<p class="abs small" style="left:${fullX + fullWidth + 20}px;top:120px;width:${cropWidth - fullWidth - 20}px"><b style="color:var(--ink);font-weight:600">Full screen.</b> Specification overview, 1440 × 900.</p>
<img class="abs" src="${crop.uri}" style="left:${fullX}px;top:${120 + (full.height * fullWidth) / full.width + 40}px;width:${cropWidth}px;box-shadow:0 0 0 1px var(--line)">
<p class="abs small" style="left:${fullX}px;top:${120 + (full.height * fullWidth) / full.width + 52 + (crop.height * cropWidth) / crop.width}px;width:${cropWidth}px"><b style="color:var(--ink);font-weight:600">Crop.</b> Only the current step, shown at a readable size. Its meaning does not change.</p>
<p class="abs small" style="left:${col(1)}px;top:${H - 98}px;width:${span(5)}px">Screenshots captured ${h(provenance.captured)} from commit ${h(provenance.sourceCommit.slice(0, 9))}.</p>`,
  });
}

export { edge, plane };

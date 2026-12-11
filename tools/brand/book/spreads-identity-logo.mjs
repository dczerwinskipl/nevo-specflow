// Book spreads: cover, essence, principles, architecture, the mark, lockups, the wordmark
// decision, logo usage and grounds. Layout and headings only; content from brand.json.
import { lockup, lockupVariant, markSvg } from '../artwork/common.mjs';
import { style } from '../lib/html.mjs';
import { typeStyle } from '../lib/theme.mjs';
import { bandsAndRibbon, svg } from '../lib/motif.mjs';
import { h, plate, rule, rules, status, titleBlock } from './components.mjs';

const pad = (value) => String(value).padStart(2, '0');

export function coverSpread(ctx) {
  const { context, c } = ctx;
  const { brand, product, colours } = context;
  const [width, height] = brand.book.spread;
  const bandWidth = 96;
  const gap = 24;
  const x0 = width - 72 - 4 * bandWidth - 3 * gap;
  const column = (index) => x0 + index * (bandWidth + gap);
  const motif = bandsAndRibbon({
    prefix: 'book-cover',
    brand,
    colours,
    mark: product.mark,
    width: bandWidth,
    bands: [
      { x: column(0), y: 260, height: 420, fill: c.surface },
      { x: column(1), y: 150, height: 470, fill: colours.hex('deep-blue') },
      { x: column(2), y: 330, height: 470, fill: c.surface },
      { x: column(3), y: 220, height: 480, fill: colours.hex('teal') },
    ],
    ribbon: { from: 1, to: 3 },
  });

  return `<section class="spread cover">
<div style="position:absolute;inset:0">${svg(width, height, motif)}</div>
<div style="position:absolute;left:72px;top:72px">${lockup(context, { variant: 'colour-on-light', markHeight: 72, prefix: 'book-cover-logo' })}</div>
<div style="position:absolute;left:72px;bottom:72px;width:640px">
  <div class="label">${h(brand.meta.name)}</div>
  <div style="${style({ ...typeStyle(brand, 'display'), 'margin-top': 16 })}">${h(brand.book.title)}</div>
  <p class="lead" style="${style({ ...typeStyle(brand, 'lead'), 'margin-top': 20 })}">${h(brand.book.subtitle)}</p>
  <p class="small dim" style="margin-top:32px">Version ${h(brand.meta.version)} · ${h(brand.meta.date)} · ${h(brand.decisions.find((entry) => entry.id === 'wordmark-typeface').outcome)}</p>
</div>
</section>`;
}

export function contentsSpread(ctx, list) {
  const sections = [];
  for (const entry of list) {
    if (!entry.section) {
      continue;
    }

    const last = sections.at(-1);
    if (last?.section === entry.section) {
      last.items.push(entry);
    } else {
      sections.push({ section: entry.section, items: [entry] });
    }
  }

  const columns = [[], [], []];
  const perColumn = Math.ceil(list.length / 3);
  let count = 0;
  for (const group of sections) {
    const index = Math.min(2, Math.floor(count / perColumn));
    columns[index].push(group);
    count += group.items.length + 1;
  }

  const legend = Object.entries(ctx.context.brand.meta.statusLegend)
    .map(
      ([key, text]) =>
        `<div style="margin-top:14px">${status(key, { source: false })}<p class="small dim" style="margin-top:6px">${h(text)}</p></div>`,
    )
    .join('');

  return `<div class="side">${titleBlock('Contents')}<div class="end"><h3>How to read the badges</h3>${legend}<p class="small dim" style="margin-top:14px">${h(ctx.context.brand.meta.sourceNote)}</p></div></div>
<div class="main"><div class="row" style="gap:40px">${columns
    .map(
      (groups) =>
        `<div class="grow">${groups
          .map(
            (group) =>
              `<h3 style="margin-top:0">${h(group.section)}</h3><div style="margin-bottom:22px">${group.items
                .map(
                  (item) =>
                    `<div class="small" style="display:flex;gap:12px;padding:5px 0;border-top:1px solid var(--line)"><span class="dim" style="width:22px">${pad(item.number)}</span><span>${h(item.title)}</span></div>`,
                )
                .join('')}</div>`,
          )
          .join('')}</div>`,
    )
    .join('')}</div></div>`;
}

export function essenceSpread({ context, lead }) {
  const { identity } = context.brand;

  return `<div class="side">${titleBlock('Essence and positioning', lead('essence'))}
<div class="end"><h3>Name</h3><p class="big">${h(identity.name.value)}</p>${status(identity.name)}
<h3>Written lockup</h3><p class="big">${h(identity.writtenLockup.value)}</p>${status(identity.writtenLockup)}</div></div>
<div class="main"><h3>Tagline</h3><p style="font-size:40px;line-height:48px;font-weight:600;letter-spacing:-.015em">${h(identity.tagline.value)}</p>${status(identity.tagline)}
<p class="small dim" style="margin-top:6px">${h(identity.tagline.note)}</p>
<h3>Description</h3><p style="font-size:18px;line-height:28px;max-width:820px">${h(identity.description.value)}</p>${status(identity.description)}
<h3>Audience</h3><div class="row">${identity.audience
    .map(
      (person) =>
        `<div class="card grow"><p class="body" style="font-weight:600">${h(person.title)}</p><p class="small dim" style="margin-top:6px">${h(person.summary)}</p>${status(person)}</div>`,
    )
    .join('')}</div></div>`;
}

export function principlesSpread({ context, lead }) {
  const { identity } = context.brand;
  const { personality } = identity;
  const cards = identity.principles
    .map(
      (principle, index) =>
        `<div class="card" style="display:flex;flex-direction:column"><span class="label">P—${pad(index + 1)}</span><p style="font-size:26px;line-height:32px;font-weight:600;letter-spacing:-.01em;margin-top:14px">${h(principle.title)}</p><p class="body dim" style="margin-top:10px;flex:1">${h(principle.summary)}</p>${status(principle)}</div>`,
    )
    .join('');

  const personalityCard = `<div class="card line" style="display:flex;flex-direction:column"><span class="label">Personality</span><p class="big" style="margin-top:10px">${personality.words.map(h).join(', ')}</p><p class="body dim" style="margin-top:12px;flex:1">Not ${personality.notWords.map(h).join(', not ')}.</p><p class="small dim">${h(personality.basis)}</p>${status(personality)}</div>`;

  return `<div class="side">${titleBlock('Principles and personality', lead('principles'))}</div>
<div class="main"><div class="grid" style="flex:1;grid-template-columns:repeat(3,1fr);grid-auto-rows:1fr">${cards}${personalityCard}</div></div>`;
}

export function architectureSpread({ context }) {
  const { architecture } = context.brand;

  return `<div class="side">${titleBlock('Brand architecture', architecture.basis)}${status(architecture)}
<div class="end">${rules(architecture.facts.map((fact) => rule(fact.fact, fact)))}</div></div>
<div class="main"><div class="row" style="align-items:stretch;height:100%">${architecture.layers
    .map(
      (layer, index) =>
        `<div class="card grow" style="${index ? '' : 'background:var(--paper);border:1px solid var(--line)'}"><span class="label">Layer ${index + 1}</span><p class="big" style="margin-top:10px">${h(layer.title)}</p><ul class="rules" style="margin-top:20px">${layer.owns
          .map(
            (item) =>
              `<li class="rule body">${h(item.charAt(0).toUpperCase() + item.slice(1))}</li>`,
          )
          .join('')}</ul></div>`,
    )
    .join('')}</div></div>`;
}

export function markSpread({ context, c }) {
  const { brand, product, colours } = context;
  const { mark } = product;
  const scale = 2.6;
  const w = mark.field.width * scale;
  const hgt = mark.field.height * scale;
  const ox = 120;
  const oy = 70;
  const plateW = w + 2 * ox;
  const plateH = hgt + 2 * oy;
  const band = mark.bandWidth * scale;
  const guides = [
    `<rect x="${ox}" y="${oy}" width="${w}" height="${hgt}" fill="none" stroke="${c.lineStrong}" stroke-width="1" stroke-dasharray="4 4"/>`,
    `<path d="M${ox} ${oy - 28}H${ox + band}M${ox} ${oy - 36}V${oy - 20}M${ox + band} ${oy - 36}V${oy - 20}" stroke="${c.highlight}" stroke-width="1.5"/>`,
    `<path d="M${ox + w + 28} ${oy}V${oy + hgt}M${ox + w + 20} ${oy}H${ox + w + 36}M${ox + w + 20} ${oy + hgt}H${ox + w + 36}" stroke="${c.lineStrong}" stroke-width="1"/>`,
    `<path d="M${ox} ${oy + hgt + 28}H${ox + w}M${ox} ${oy + hgt + 20}V${oy + hgt + 36}M${ox + w} ${oy + hgt + 20}V${oy + hgt + 36}" stroke="${c.lineStrong}" stroke-width="1"/>`,
  ].join('');
  const markBody = markSvg(context, { height: hgt, prefix: 'book-mark-plate' })
    .replace('<svg ', `<svg x="${ox}" y="${oy}" `)
    .replace(' style="display:block"', '');
  const labels = [
    `<text x="${ox + band / 2}" y="${oy - 44}" text-anchor="middle" fill="${c.highlightText}" font-size="13" font-weight="600">Band ${mark.bandWidth}</text>`,
    `<text x="${ox + w + 44}" y="${oy + hgt / 2}" fill="${c.textSecondary}" font-size="13">${mark.field.height}</text>`,
    `<text x="${ox + w / 2}" y="${oy + hgt + 54}" text-anchor="middle" fill="${c.textSecondary}" font-size="13">${mark.field.width}</text>`,
  ].join('');
  const specs = [
    ['Field', `${mark.field.width} × ${mark.field.height}`],
    ['Band width', `${mark.bandWidth}`],
    [
      'Corner radius',
      `${mark.bandRadius} (${(mark.bandRadius / mark.bandWidth).toFixed(2)} × band)`,
    ],
    ['Fold shadow', `${mark.foldShadowOpacity.left} left · ${mark.foldShadowOpacity.right} right`],
    ['Product sizes', `${Object.values(mark.pixelSizes).join(' / ')} px`],
  ];
  const appearances = brand.logo.mark.appearances
    .map((appearance) => {
      const art =
        appearance.id === 'brand'
          ? markSvg(context, { height: 56, prefix: 'book-mark-app-brand' })
          : markSvg(context, {
              height: 56,
              prefix: 'book-mark-app-mono',
              appearance: 'monochrome',
              fill: colours.hex('ink'),
            });

      return `<div class="grow"><div class="tile" style="height:96px;background:var(--mist)">${art}</div><p class="small" style="margin-top:8px;font-weight:600">${h(appearance.title)}</p>${status(appearance)}</div>`;
    })
    .join('');

  return `<div class="side">${titleBlock('The mark', brand.logo.mark.description)}${status(brand.logo.mark)}
<table class="data" style="margin-top:24px">${specs.map(([key, value]) => `<tr><td class="dim">${h(key)}</td><td>${h(value)}</td></tr>`).join('')}</table>
<p class="small dim" style="margin-top:10px">Measured from the product geometry at build time.</p>
<div class="end row" style="gap:16px">${appearances}</div></div>
<div class="main" style="align-items:center;justify-content:center">${svg(plateW, plateH, `${guides}${markBody}${labels}`, 'font-family:Inter,sans-serif')}</div>`;
}

export function lockupsSpread({ context, lead }) {
  const { brand, colours, product } = context;
  const variants = brand.logo.variants;
  const tile = (variantId, composition, groundId, markHeight, extra = '') => {
    const variant = variants.find((entry) => entry.id === variantId);

    return `<div class="grow"><div class="tile" style="height:150px;background:${colours.hex(groundId)};${groundId === 'paper' ? 'outline:1px solid var(--line);outline-offset:-1px' : ''}">${lockup(
      context,
      {
        composition,
        variant: variantId,
        markHeight,
        prefix: `book-lockup-${composition}-${variantId}-${groundId}`,
      },
    )}</div><p class="small" style="margin-top:8px;font-weight:600">${h(composition === 'stacked' ? 'Stacked · ' : '')}${h(variant.title)}${extra}</p>${status(variant)}</div>`;
  };

  const { wordmark } = brand.logo;
  const geometry = wordmark.geometry;
  const wordPx = (markHeight) =>
    ((geometry.fontSize * markHeight) / geometry.markHeight).toFixed(0);

  return `<div class="side">${titleBlock('Lockups and variants', lead('lockups'))}
<div class="note-box" style="margin-top:20px"><b>${h(brand.decisions.find((entry) => entry.id === 'wordmark-typeface').outcome)}</b></div>
<div class="end">${rules([
    rule(brand.logo.compositions.usage[0].rule, brand.logo.compositions.usage[0]),
    rule(wordmark.xHeightAlignment.rule, wordmark.xHeightAlignment),
    rule(wordmark.stacked.basis, wordmark.stacked),
    rule(
      brand.colour.product.rules.find((entry) => entry.id === 'light-accessible').rule,
      brand.colour.product.rules.find((entry) => entry.id === 'light-accessible'),
    ),
  ])}</div></div>
<div class="main"><div class="stack" style="gap:20px">
<div class="row">${tile('colour-on-light', 'horizontal', 'paper', 64, ` · wordmark ${wordPx(64)} px`)}${tile('colour-on-light-accessible', 'horizontal', 'paper', 64, ` · wordmark ${wordPx(64)} px`)}${tile('colour-on-dark', 'horizontal', 'night', 64)}</div>
<div class="row">${tile('mono-ink', 'horizontal', 'mist', 44)}${tile('mono-white', 'horizontal', 'ink', 44)}${tile('colour-on-light', 'stacked', 'mist', 48)}${tile('colour-on-dark', 'stacked', 'night', 48)}</div>
<p class="small dim">Files: ${h([...new Set(variants.map((variant) => variant.id))].length)} variants × ${h(brand.logo.exports.compositions.join(', '))} in logos/ (SVG, outlined) and logos/png/ at ${h(brand.logo.exports.pngScales.join('×, '))}×. Mark field ${product.mark.field.width} × ${product.mark.field.height}.</p>
</div></div>`;
}

export function wordmarkDecisionSpread(ctx) {
  const { context } = ctx;
  const { brand } = context;
  const decision = brand.decisions.find((entry) => entry.id === 'wordmark-typeface');
  const selected = brand.logo.wordmark.candidates.find(
    (candidate) => candidate.id === brand.logo.wordmark.selected,
  );
  const row = (id) =>
    `<div class="grow"><div class="tile" style="height:180px;background:${context.colours.hex(id === 'dark' ? 'night' : 'paper')};${id === 'dark' ? '' : 'outline:1px solid var(--line);outline-offset:-1px'}">${lockup(
      context,
      {
        variant: lockupVariant(context, id),
        markHeight: 72,
        prefix: `book-record-${id}`,
      },
    )}</div></div>`;

  return `<div class="side">${titleBlock(`Decision record: ${decision.title.toLowerCase()}`, decision.question)}${status(decision)}
<h3>Context</h3><p class="small">${h(decision.context)}</p>
<div class="end"><p class="small dim">${h(decision.runnerUp)}</p><p class="small dim" style="margin-top:10px">Comparison sheets on the next pages, also as files: ${decision.evidence.map(h).join(', ')}</p></div></div>
<div class="main"><h3>Decided</h3><p class="big">${h(decision.outcome)}</p><p class="small dim" style="margin-top:6px">${h(selected.family)} ${h(selected.weight)} · ${h(selected.licence)}</p>
<div class="row" style="margin-top:20px">${row('light')}${row('dark')}</div>
<h3>Why</h3>${rules(decision.reasons.map((reason) => `<li class="rule"><span>${h(reason)}</span></li>`))}</div>`;
}

export function logoUsageSpread({ context, c }) {
  const { brand, product, colours } = context;
  const usage = Object.fromEntries(brand.logo.usage.map((entry) => [entry.id, entry]));
  const markHeight = 64;
  const space = (product.mark.bandWidth * markHeight) / product.mark.field.height;
  const clearSpace = `<div class="tile" style="height:236px;background:var(--mist)"><div style="position:relative;padding:${space}px;outline:1.5px dashed ${c.lineStrong};outline-offset:-1px">${lockup(context, { variant: 'colour-on-light', markHeight, prefix: 'book-clear' })}<div style="position:absolute;left:0;top:0;width:${space}px;height:${space}px;background:${c.highlight};opacity:.18"></div></div></div>`;
  const minSizes = `<div class="row" style="align-items:flex-end;gap:32px">${[
    [markSvg(context, { height: 16, prefix: 'book-min-mark' }), 'Mark, 16 px'],
    [
      lockup(context, {
        variant: 'colour-on-light-accessible',
        markHeight: 20,
        prefix: 'book-min-lockup',
      }),
      'Horizontal, 20 px mark',
    ],
  ]
    .map(
      ([art, label]) =>
        `<div>${art}<p class="small dim" style="margin-top:8px">${h(label)}</p></div>`,
    )
    .join('')}</div>`;
  const misuse = (style, label, art) =>
    `<div class="grow"><div class="tile" style="height:120px;background:var(--mist);overflow:hidden"><div style="${style}">${art}</div><svg width="18" height="18" viewBox="0 0 20 20" style="position:absolute;right:10px;top:10px"><path d="M5 5L15 15M15 5L5 15" stroke="${c.text}" stroke-width="2.2" stroke-linecap="round"/></svg></div><p class="small" style="margin-top:8px">${h(label)}</p></div>`;
  const plain = (prefix) => markSvg(context, { height: 64, prefix });
  const donts = brand.logo.donts.items;
  const examples = [
    misuse(
      '',
      donts[0],
      markSvg(context, {
        height: 64,
        prefix: 'book-dont-0',
        appearance: 'monochrome',
        fill: colours.hex('teal'),
      }),
    ),
    misuse('transform:scaleX(1.45)', donts[1], plain('book-dont-1')),
    misuse('transform:rotate(-16deg)', donts[2], plain('book-dont-2')),
    misuse(
      `filter:drop-shadow(0 8px 10px ${colours.hex('night')})`,
      donts[4],
      plain('book-dont-3'),
    ),
  ].join('');

  return `<div class="side">${titleBlock('Logo usage')}
<h3>Clear space</h3><p class="small">${h(usage['clear-space'].rule)}</p>${status(usage['clear-space'])}
<h3>Minimum sizes</h3><p class="small">${h(usage['min-size'].rule)}</p>${status(usage['min-size'])}
<h3>In the product today</h3><p class="small">${h(usage['existing-sizes'].rule)}</p>${status(usage['existing-sizes'])}</div>
<div class="main"><div class="row"><div class="grow">${clearSpace}<p class="small dim" style="margin-top:8px">The shaded square is one band width.</p></div><div style="width:300px" class="stack"><h3 style="margin-top:0">At minimum size, actual pixels</h3>${minSizes}</div></div>
<h3>Don't</h3><div class="row" style="gap:16px">${examples}</div>
<p class="small dim" style="margin-top:14px">Also never: ${donts
    .slice(3)
    .filter((item) => item !== donts[4])
    .map(h)
    .join('; ')}.</p>${status(brand.logo.donts)}</div>`;
}

export function groundsSpread({ context, logoPlates }) {
  const { brand } = context;
  const grounds = brand.logo.usage.find((entry) => entry.id === 'grounds');

  return plate({
    title: 'Logo on grounds',
    fact: grounds,
    artworks: [logoPlates.get('examples/logo-grounds.png')],
    notes: [grounds.rule],
    frame: false,
  });
}

/** The decision sheets as book plates: header-less artwork at its real size. */
export function decisionSheetSpreads({ context, plates }) {
  return plates.map((sheet) => {
    const decision = context.brand.decisions.find((entry) => entry.id === sheet.spec.record);

    return plate({
      title: sheet.spec.bookTitle,
      fact: sheet.spec,
      artworks: [sheet],
      notes: [sheet.spec.eyebrow, decision.outcome, ...decision.reasons.slice(0, 2)],
      frame: false,
    });
  });
}

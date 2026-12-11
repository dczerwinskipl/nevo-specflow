// Book spreads: illustration, diagrams, presentations, product graphics, announcements, voice,
// icons, known gaps, the quick-reference card and the colophon.
import { lockup } from '../artwork/common.mjs';
import { contrastRatio, formatRatio } from '../lib/colour.mjs';
import { fillColours } from '../lib/brand.mjs';
import { embed, h, plate, rule, rules, status, titleBlock } from './components.mjs';

const app = (brand, id) => brand.applications.items.find((item) => item.id === id);
const sourceList = (sources = []) =>
  sources.map((source) => `${source.path}${source.line ? `:${source.line}` : ''}`);

/** Sources grouped by file: "path (lines a, b)", in first-seen order. */
function sourceSummary(sources = []) {
  const byPath = new Map();
  for (const source of sources) {
    byPath.set(source.path, [...(byPath.get(source.path) ?? []), source.line].filter(Boolean));
  }

  return [...byPath]
    .map(([path, lines]) =>
      lines.length > 1
        ? `${path} (lines ${[...lines].sort((a, b) => a - b).join(', ')})`
        : `${path}${lines.length ? `:${lines[0]}` : ''}`,
    )
    .join(', ');
}

/** Notes under a plate: the dark file and, for light artwork, the accessible-variant proposal. */
function plateNotes({ context, artworks }, file, extra = []) {
  const { book } = context.brand;
  const notes = [...extra];
  if (file.endsWith('-light.png')) {
    const dark = file.replace('-light.png', '-dark.png');
    if (artworks.has(dark)) {
      notes.push(book.plateNotes.dark.replace('{file}', dark));
    }

    notes.push(fillColours(book.plateNotes.lightLockup, context.colours));
  }

  return notes;
}

const plateOf = (ctx, title, files, extra) =>
  plate({
    title,
    fact: ctx.context.brand.applications,
    artworks: files.map((file) => ctx.artworks.get(file)),
    notes: plateNotes(ctx, files[0], extra),
  });

export function illustrationSpread(ctx) {
  const { illustration } = ctx.context.brand.geometry;

  return plateOf(
    ctx,
    'Illustration style',
    ['examples/illustrations-light.png'],
    [`Avoid: ${illustration.avoid.join(', ')}`],
  );
}

export function processSpreads(ctx) {
  const { brand } = ctx.context;
  const { diagrams } = brand;
  const item = app(brand, 'process-diagram');

  return [
    plateOf(
      ctx,
      'Business process',
      ['examples/process-diagram-light.png'],
      [`sources: ${sourceSummary(item.sources)}`],
    ),
    `<div class="side">${titleBlock('Diagram rules', ctx.lead('diagram-rules'))}<p class="small dim" style="margin-top:16px">${h(ctx.lead('process'))}</p>
<div class="end">${embed(ctx.artworks.get('examples/process-diagram-dark.png'), 360, { caption: 'examples/process-diagram-dark.png' })}</div></div>
<div class="main"><h3>Existing rules: documentation diagrams</h3>${rules(diagrams.existing.map((entry) => rule(entry.rule, entry)))}
<div class="row" style="align-items:baseline;gap:12px;margin-top:28px"><h3 style="margin:0">Designed diagrams</h3>${status(diagrams.designed)}</div>
<div class="grid" style="grid-template-columns:1fr 1fr;gap:0 32px;margin-top:8px">${diagrams.designed.rules.map((text) => `<p class="rule">${h(text)}</p>`).join('')}</div></div>`,
  ];
}

export function architectureDiagramSpread(ctx) {
  const { brand } = ctx.context;
  const item = app(brand, 'architecture-diagram');

  return plateOf(
    ctx,
    'Architecture',
    ['examples/architecture-diagram-light.png'],
    [ctx.lead('architecture'), `sources: ${sourceSummary(item.sources)}`],
  );
}

export function presentationSpread({ context, artworks, lead }) {
  const { brand } = context;
  const item = app(brand, 'presentation');
  const row = (theme) =>
    `<div class="row" style="gap:20px">${item.slides
      .map(
        (slide) =>
          `<div>${embed(artworks.get(`examples/presentation-${slide.id}-${theme}.png`), 320, { caption: `${slide.title} · ${theme}` })}</div>`,
      )
      .join('')}</div>`;

  return `<div class="side" style="width:280px">${titleBlock('Presentations', lead('presentations'))}${status(brand.applications)}
<div class="end">${rules([
    rule(brand.geometry.rules.find((entry) => entry.id === 'one-gradient').rule, {
      status: brand.geometry.status,
    }),
    rule(brand.geometry.layout.rule, brand.geometry.layout),
    rule(
      brand.colour.product.rules.find((entry) => entry.id === 'light-accessible').rule,
      brand.colour.product.rules.find((entry) => entry.id === 'light-accessible'),
    ),
  ])}</div></div>
<div class="main" style="gap:18px">${row('light')}${row('dark')}</div>`;
}

export function productGraphicSpread(ctx) {
  const { brand } = ctx.context;
  const item = app(brand, 'product-graphic');

  return plateOf(
    ctx,
    'Product graphics',
    ['examples/product-graphic-light.png'],
    [item.rule, `sources: ${sourceSummary(item.sources)}`],
  );
}

export function announcementSpreads(ctx) {
  const { context, lead } = ctx;
  const { brand } = context;
  const item = app(brand, 'feature-announcement');
  const size = (format) => item.formats.find((entry) => entry.id === format).size.join(' × ');
  const file = (format, theme) => `examples/feature-announcement-${format}-${theme}.png`;
  const register = brand.voice.registers.items.find((entry) => entry.id === 'announcement');

  return [
    `<div class="side">${titleBlock('Feature announcements', lead('announcements'))}${status(brand.applications)}
<div class="end"><h3>Formats</h3><p class="small">${item.formats.map((format) => `${h(format.id)} ${h(size(format.id))}`).join(' · ')}</p></div></div>
<div class="main"><h3>Claims, each sourced</h3><p style="font-size:20px;line-height:30px">${h(item.lead)}</p><ul class="rules" style="margin-top:16px">${item.claims.map((claim) => `<li class="rule" style="font-size:16px;line-height:24px;padding:12px 0">${h(claim)}</li>`).join('')}</ul>
<p class="src" style="margin-top:8px">${h(sourceSummary(item.sources))}</p>
<h3>Merged work</h3>${item.commits.map((commit) => `<p class="src">${h(commit)}</p>`).join('')}
<div class="end card"><h3 style="margin:0 0 8px">Register</h3><p class="body">${h(register.how)}</p><p class="small dim" style="margin-top:10px">${h(brand.voice.registers.boundary)}</p></div></div>`,
    plate({
      title: 'Announcement: social, light',
      fact: brand.applications,
      artworks: [ctx.artworks.get(file('social', 'light'))],
      notes: plateNotes(ctx, file('social', 'light')),
    }),
    plate({
      title: 'Announcement: social, dark',
      fact: brand.applications,
      artworks: [ctx.artworks.get(file('social', 'dark'))],
    }),
    plate({
      title: 'Announcement: square',
      fact: brand.applications,
      artworks: [
        ctx.artworks.get(file('square', 'light')),
        ctx.artworks.get(file('square', 'dark')),
      ],
      notes: [fillColours(brand.book.plateNotes.lightLockup, context.colours)],
    }),
  ];
}

export function voiceSpread({ context, lead }) {
  const { brand } = context;
  const { voice } = brand;
  const rows = voice.weAre.rows
    .map(
      (row) =>
        `<tr><td style="font-weight:600">${h(row.are)}</td><td class="dim">${h(row.areNot)}</td><td>${h(row.example)}</td></tr>`,
    )
    .join('');
  const ruleFact = (entry) =>
    entry.check
      ? {
          ...entry,
          sources: [{ path: `${entry.check.path} (checked: no "${entry.check.absent}")` }],
        }
      : entry;

  return `<div class="side" style="width:240px">${titleBlock('Voice and tone', lead('voice'))}</div>
<div class="main"><div class="row" style="align-items:baseline;gap:12px"><h3 style="margin:0">We are / we are not</h3>${status(voice.weAre)}</div><table class="data tight" style="margin-top:8px"><tr><th>We are</th><th>We are not</th><th>For example</th></tr>${rows}</table>
<h3 style="margin-top:20px">Rules</h3><div class="grid" style="grid-template-columns:1fr 1fr 1fr;gap:0 24px">${voice.rules.map((entry) => rules([rule(entry.rule, ruleFact(entry))])).join('')}</div></div>`;
}

export function vocabularySpread({ context, lead }) {
  const { brand } = context;
  const { voice } = brand;
  const registers = voice.registers.items
    .map(
      (register) =>
        `<div class="card grow" style="display:flex;flex-direction:column"><span class="label">${h(register.where)}</span><p class="big" style="margin-top:8px">${h(register.name)}</p><p class="body dim" style="margin-top:8px">${h(register.how)}</p><p style="font-size:30px;line-height:40px;letter-spacing:-.01em;margin-top:28px">"${h(register.sample)}"</p></div>`,
    )
    .join('');

  return `<div class="side">${titleBlock('Vocabulary and registers', lead('vocabulary'))}${status(voice.vocabulary)}
<h3>Use</h3><div class="chips">${voice.vocabulary.use.map((word) => `<span class="chip-text">${h(word)}</span>`).join('')}</div>
<h3>Avoid</h3><div class="chips">${voice.vocabulary.avoid.map((word) => `<span class="chip-text strike">${h(word)}</span>`).join('')}</div></div>
<div class="main"><div class="row" style="align-items:stretch">${registers}</div>
<div class="end"><div class="note-box">${h(voice.registers.boundary)}</div>${status(voice.registers)}</div></div>`;
}

export function iconsSpread({ context, logoPlates: artworks, lead }) {
  const { brand } = context;

  return plate({
    title: 'Favicon and app icon',
    fact: brand.icons,
    artworks: [artworks.get('examples/icons.png')],
    notes: [
      brand.icons.summary,
      lead('icons'),
      `files: ${brand.icons.files.map((file) => `icons/${file.file}`).join(', ')}`,
    ],
    frame: false,
  });
}

export function knownGapsSpread({ context, lead }) {
  const { brand, colours } = context;
  const gaps = [...brand.identity.naming.knownGaps, ...brand.colour.communication.knownGaps];
  const items = gaps
    .map((gap) => {
      const measured = gap.contrast
        ? ` Measured: ${formatRatio(contrastRatio(colours.hex(gap.contrast.fg), colours.hex(gap.contrast.bg)))} (${colours.get(gap.contrast.fg).name} on ${colours.get(gap.contrast.bg).name}).`
        : '';

      return `<div class="card line"><p class="body">${h(gap.gap)}${h(measured)}</p>${status(gap, { source: false })}<p class="src" style="margin-top:6px">${sourceList(gap.sources).map(h).join(' · ')}</p></div>`;
    })
    .join('');

  return `<div class="side">${titleBlock('Known gaps in the product', lead('known-gaps'))}</div>
<div class="main"><div class="grid" style="grid-template-columns:1fr 1fr;gap:14px">${items}</div></div>`;
}

export function quickReferenceSpread({ context, lead }) {
  const { brand, colours } = context;
  const key = ['nevo-blue', 'azure', 'ink', 'night', 'snow', 'mist'];
  const usage = Object.fromEntries(brand.logo.usage.map((entry) => [entry.id, entry]));
  const chips = key
    .map(
      (id) =>
        `<div class="grow"><div style="height:72px;border-radius:12px;background:${colours.hex(id)};outline:1px solid var(--line);outline-offset:-1px"></div><p class="small" style="margin-top:6px;font-weight:600">${h(colours.get(id).name)}</p><p class="mono dim">${colours.hex(id)}</p></div>`,
    )
    .join('');
  const label = brand.typography.communicationScale.styles.find((style) => style.id === 'label');
  const words = brand.identity.personality.words.join(', ');
  const cell = (title, body) =>
    `<div class="card"><h3 style="margin:0 0 8px">${h(title)}</h3>${body}</div>`;

  return `<div class="main"><div class="row" style="align-items:center;justify-content:space-between">${titleBlock('Quick reference', lead('quick-reference'))}${lockup(context, { variant: 'colour-on-light', markHeight: 56, prefix: 'book-quickref' })}</div>
<div class="row" style="margin-top:24px;gap:14px">${chips}</div>
<div class="grid" style="grid-template-columns:repeat(3,1fr);gap:14px;margin-top:20px">
${cell('Name and line', `<p class="body" style="font-weight:600">${h(brand.identity.name.value)}</p><p class="small">${h(brand.identity.tagline.value)}</p>`)}
${cell('Type', `<p class="body" style="font-weight:600">${h(brand.typography.family.name)} (${h(brand.typography.family.licence)})</p><p class="small dim">Labels ${label.size}/${label.lineHeight} ${label.weight}, ${h(label.tracking)}, ${h(label.transform)}. ${h(brand.typography.rules.find((entry) => entry.id === 'no-mono-brand-face').rule)}</p>`)}
${cell('Logo', `<p class="small">${h(usage['clear-space'].rule)}</p><p class="small" style="margin-top:6px">${h(usage['min-size'].rule)}</p><p class="small dim" style="margin-top:6px">${h(brand.decisions.find((entry) => entry.id === 'wordmark-typeface').outcome)}</p>`)}
${cell('Colour', `<p class="small">${h(brand.colour.communication.rules.find((entry) => entry.id === 'colour-by-function').rule)}</p>`)}
${cell('Voice', `<p class="small">${h(words.charAt(0).toUpperCase() + words.slice(1))}. ${h(brand.voice.rules.find((entry) => entry.id === 'no-exclamation').rule)}</p>`)}
${cell('Files', `<p class="src">logos/ · icons/ · tokens/brand.css · examples/ · ai-image-guide.md · BRAND.md</p>`)}
</div></div>`;
}

export function colophonSpread({ context, lead }) {
  const { brand } = context;
  const sources = new Set();
  JSON.stringify(brand, (key, value) => {
    if (value && typeof value === 'object' && typeof value.path === 'string' && !value.export) {
      sources.add(value.path);
    }

    if (key === 'readFrom' && value?.path) {
      sources.add(value.path);
    }

    return value;
  });
  const counts = { existing: 0, proposal: 0, 'pending-decision': 0, 'owner-decision': 0 };
  JSON.stringify(brand, (key, value) => {
    if (key === 'status' && counts[value] !== undefined) {
      counts[value] += 1;
    }

    return value;
  });
  const list = [...sources].sort();

  return `<div class="side">${titleBlock('Colophon', lead('colophon'))}
<table class="data" style="margin-top:20px"><tr><td class="dim">System</td><td>${h(brand.meta.name)}</td></tr><tr><td class="dim">Version</td><td>${h(brand.meta.version)}</td></tr><tr><td class="dim">Date</td><td>${h(brand.meta.date)}</td></tr><tr><td class="dim">Typeface</td><td>${h(brand.typography.family.name)}, ${h(brand.typography.family.licence)}</td></tr>
<tr><td class="dim">Facts</td><td>${counts.existing} existing · ${counts.proposal} proposals · ${counts['pending-decision']} pending · ${counts['owner-decision']} owner decisions</td></tr>
<tr><td class="dim">Decisions</td><td>${brand.decisions.map((decision) => h(decision.title)).join('; ')}</td></tr></table>
<div class="end"><p class="small dim">${h(brand.book.colophonNote)}</p></div></div>
<div class="main"><h3>Repository sources (${list.length})</h3><div style="columns:2;column-gap:32px">${list.map((path) => `<p class="src" style="break-inside:avoid;padding:2px 0">${h(path)}</p>`).join('')}</div></div>`;
}

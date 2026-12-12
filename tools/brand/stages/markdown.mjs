// BRAND.md (the full brand reference), SKILL.md (the agent entry point) and ai-image-guide.md (for
// people using Gemini or ChatGPT without the repository). All three are rendered from brand.json,
// the product values the build reads and the screenshot provenance; the templates below hold
// headings and layout only. Every rule carries its kind: an approved rule (observed in the product,
// or an owner decision) or a design recommendation. The visual book shows neither label.
import { contrastPairs, fillColours, seriesContrast } from '../lib/brand.mjs';
import { contrastRatio, formatRatio } from '../lib/colour.mjs';
import { GENERATED_HEADER } from '../lib/outputs.mjs';
import { logoFiles } from './logos.mjs';
import { tokenModel } from './tokens.mjs';

const tags = {
  observed: '`approved: observed`',
  'owner-decision': '`approved: owner decision`',
  recommendation: '`recommendation`',
};
const tag = (status) => {
  if (!tags[status]) {
    throw new Error(`brand: no status tag for "${status}"`);
  }

  return tags[status];
};

const cell = (text) => String(text).replace(/\|/g, '\\|');
const table = (head, rows) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n');
const sourceText = (sources = []) =>
  sources.map((source) => `\`${source.path}${source.line ? `:${source.line}` : ''}\``).join(', ');
const withSources = (text, fact) =>
  `${text} ${tag(fact.status)}${fact.decided ? ` (${fact.decided})` : ''}${fact.sources?.length ? ` — ${sourceText(fact.sources)}` : ''}`;
const ruled = (fact, text = fact.rule) => withSources(text, fact);

function readingSection(brand) {
  const legend = Object.entries(brand.meta.statusLegend).map(
    ([status, meaning]) => `- ${tag(status)} ${meaning}`,
  );

  return [
    '## How to read this file',
    '',
    brand.meta.ruleKinds.summary,
    '',
    ...legend,
    '',
    brand.meta.sourceNote,
  ];
}

function identitySection(brand) {
  const { identity } = brand;

  return [
    '## Identity',
    '',
    `- **Name:** ${withSources(identity.name.value, identity.name)}`,
    `- **Written lockup:** ${withSources(identity.writtenLockup.value, identity.writtenLockup)}`,
    `- **Tagline:** ${withSources(`"${identity.tagline.value}"`, identity.tagline)}`,
    `- **Description:** ${withSources(identity.description.value, identity.description)}`,
    '',
    'What the product does, its workflows and vocabulary: `product-context.md` (generated from the repository).',
    '',
    `**Workflows are configurable.** ${WORKFLOWS_NOTE}`,
    '',
    '### Principles',
    '',
    ...identity.principles.map(
      (principle) => `- **${principle.title}.** ${withSources(principle.summary, principle)}`,
    ),
    '',
    `### Personality ${tag(identity.personality.status)}`,
    '',
    `Is: ${identity.personality.words.join(', ')}. Is not: ${identity.personality.notWords.join(', ')}.`,
    '',
    '### Audience',
    '',
    ...identity.audience.map(
      (person) => `- **${person.title}.** ${withSources(person.summary, person)}`,
    ),
    '',
    '### Naming',
    '',
    ...identity.naming.rules.map((rule) => `- ${ruled(rule)}`),
    '',
    table(
      ['Term', 'Meaning', 'Kind'],
      identity.naming.family.map((entry) => [
        entry.term,
        entry.meaning,
        `${tag(entry.status)} ${sourceText(entry.sources)}`,
      ]),
    ),
    '',
    'Known gaps in the product (documented, not fixed here):',
    '',
    ...identity.naming.knownGaps.map((gap) => `- ${withSources(gap.gap, gap)}`),
  ];
}

function architectureSection(brand) {
  const { architecture } = brand;

  return [
    `## Brand architecture ${tag(architecture.status)}`,
    '',
    architecture.basis,
    '',
    ...architecture.layers.map((layer) => `- **${layer.title}:** ${layer.owns.join('; ')}.`),
    '',
    ...architecture.facts.map((fact) => `- ${withSources(fact.fact, fact)}`),
  ];
}

function colourSection(context) {
  const { brand, colours, product } = context;
  const { colour } = brand;
  const model = tokenModel(context);
  const brandRows = model.brand.map((entry) => {
    const source = colour.brand.colours.find((candidate) => candidate.id === entry.id);

    return [
      entry.name,
      entry.hex,
      entry.oklch,
      source.role,
      `${tag(source.status)} (name ${tag(source.nameStatus)})`,
    ];
  });
  const productRows = colour.product.colours.map((entry) => [
    entry.name,
    colours.hex(entry.id),
    colours.entries.find((candidate) => candidate.id === entry.id).oklch,
    entry.role,
    tag(entry.status),
  ]);
  const communicationRows = colour.communication.colours.map((entry) => [
    entry.name,
    `${entry.group}, ${entry.theme}`,
    colours.hex(entry.id),
    colours.entries.find((candidate) => candidate.id === entry.id).oklch,
    entry.role,
  ]);
  const pairs = contrastPairs(brand, colours);
  const name = (id) => colours.get(id).name;
  const ui = product.themes;

  return [
    '## Colour',
    '',
    'Four separate layers. Only the first two are brand identity. There are no target colour proportions; see Visual language for full grounds.',
    '',
    `### 1. Brand colours ${tag('observed')}`,
    '',
    colour.brand.summary,
    '',
    table(['Name', 'Hex', 'OKLCH', 'Role', 'Kind'], brandRows),
    '',
    ...colour.brand.gradients.map(
      (gradient) =>
        `- **${gradient.name}:** ${gradient.stops.map((stop) => `${name(stop.colour)} ${stop.offset}`).join(' → ')}. ${gradient.direction} ${tag(gradient.status)} — ${sourceText(gradient.sources)}`,
    ),
    `- ${withSources(colour.brand.markPalette.fact, colour.brand.markPalette)}`,
    '',
    '### 2. Product colour (Nevo SpecFlow)',
    '',
    table(['Name', 'Hex', 'OKLCH', 'Role', 'Kind'], productRows),
    '',
    ...colour.product.rules.map((rule) => `- ${ruled(rule)}`),
    `- ${fillColours(colour.communication.lockupWord.summary, colours)} ${tag(colour.communication.lockupWord.status)}`,
    '',
    `### 3. Product UI palette (reference) ${tag(colour.ui.status)}`,
    '',
    `${colour.ui.summary} Read from \`${colour.ui.readFrom.path}\` (\`${colour.ui.readFrom.export}\`).`,
    '',
    table(
      ['UI role', 'Light', 'Dark'],
      colour.ui.show.map((role) => [role, ui.light[role], ui.dark[role]]),
    ),
    '',
    ...colour.ui.rules.map((rule) => `- ${ruled(rule)}`),
    '',
    `### 4. Communication palette ${tag(colour.communication.status)}`,
    '',
    colour.communication.summary,
    '',
    table(['Name', 'Group, theme', 'Hex', 'OKLCH', 'Role'], communicationRows),
    '',
    `- **Series (fixed order):** ${colour.communication.series.order.map(name).join(', ')}. ${colour.communication.series.rule}`,
    `- **States:** ${colour.communication.states.rule} Light: ${Object.entries(model.states.light)
      .map(([state, value]) => `${state} ${value.hex}`)
      .join(', ')}. Dark: ${Object.entries(model.states.dark)
      .map(([state, value]) => `${state} ${value.hex}`)
      .join(', ')}.`,
    ...colour.communication.rules.map((rule) => `- ${ruled(rule)}`),
    `- ${ruled(colour.communication.logoContrastNote)}`,
    ...colour.communication.knownGaps.map((gap) => `- Known gap: ${withSources(gap.gap, gap)}`),
    '',
    '#### Verified contrast (WCAG 2)',
    '',
    table(
      ['Foreground', 'Ground', 'Use', 'Ratio', 'Minimum'],
      pairs.map((pair) => [
        `${name(pair.fg)} ${colours.hex(pair.fg)}`,
        `${name(pair.bg)} ${colours.hex(pair.bg)}`,
        pair.use,
        pair.ratioText,
        `${pair.min}:1`,
      ]),
    ),
    '',
    'Series colours against each ground (below 3:1 needs a direct label or an outline):',
    '',
    table(
      [
        'Series',
        ...colour.communication.colours
          .filter((entry) => entry.group === 'ground')
          .map((entry) => entry.name),
      ],
      seriesContrast(brand, colours).map((series) => [
        name(series.id),
        ...series.grounds.map(
          (ground) => `${ground.ratioText}${ground.belowThree ? ' (below 3:1)' : ''}`,
        ),
      ]),
    ),
  ];
}

function logoSection(context) {
  const { brand, product } = context;
  const { logo } = brand;
  const { wordmark } = logo;
  const selected = wordmark.candidates.find((candidate) => candidate.id === wordmark.selected);
  const productWord = wordmark.productWord.candidates.find(
    (candidate) => candidate.id === wordmark.productWord.selected,
  );
  const typeface = brand.decisions.find((entry) => entry.id === 'wordmark-typeface');
  const files = [...logoFiles(brand)].map(([fileName, { composition, variant }]) => [
    `logos/${fileName}.svg`,
    composition,
    composition === 'mark' && variant.mark !== 'monochrome'
      ? 'Colour (every allowed ground)'
      : variant.title,
    tag(composition === 'mark' && variant.mark !== 'monochrome' ? 'observed' : variant.status),
  ]);
  const clearSpace = product.mark.bandWidth / product.mark.field.width;

  return [
    '## Logo',
    '',
    `### Mark ${tag(logo.mark.status)}`,
    '',
    `${logo.mark.description} Field ${product.mark.field.width} × ${product.mark.field.height}; fold shadow opacity ${product.mark.foldShadowOpacity.left} (left) and ${product.mark.foldShadowOpacity.right} (right). Geometry read from \`${logo.mark.readFrom.path}\` (\`${logo.mark.readFrom.export}\`).`,
    '',
    ...logo.mark.appearances.map((appearance) => `- ${withSources(appearance.title, appearance)}`),
    ...logo.compositions.items.map((item) => `- Composition: ${withSources(item.title, item)}`),
    ...logo.compositions.usage.map((rule) => `- ${ruled(rule)}`),
    `- Product sizes: mark ${Object.values(product.mark.pixelSizes).join(' / ')} px; horizontal mark ${Object.values(product.logoSizes.horizontalMark).join(' / ')} px with wordmark ${Object.values(product.logoSizes.wordmark).join(' / ')} px ${tag('observed')}.`,
    '',
    `### Wordmark ${tag(wordmark.status)}`,
    '',
    `${typeface.outcome} Every lockup file uses **${selected.family} ${selected.weight}** for "nevo" and **${productWord.family} ${productWord.weight}** for "${wordmark.productWord.text}". All lettering is outlined, so no font is needed to use the logo.`,
    '',
    `Licence notes: ${brand.legal.note} ${brand.legal.references.map((reference) => `[${reference.title}](${reference.url})`).join(', ')}.`,
    '',
    `- Geometry ${tag(wordmark.geometry.status)}: ${wordmark.geometry.basis} — ${sourceText(wordmark.geometry.sources)}`,
    `- ${wordmark.xHeightAlignment.rule} ${tag(wordmark.xHeightAlignment.status)}`,
    `- Stacked: ${wordmark.stacked.basis} ${tag(wordmark.stacked.status)}`,
    '',
    '### Files',
    '',
    table(['File', 'Composition', 'Variant', 'Kind'], files),
    '',
    `PNG exports: \`logos/png/<name>@{${logo.exports.pngScales.join(',')}}x.png\`; 1x heights: ${Object.entries(
      logo.exports.pngHeight,
    )
      .map(([composition, height]) => `${composition} ${height} px`)
      .join(', ')}.`,
    '',
    '### Usage',
    '',
    ...logo.usage.map((rule) => `- ${ruled(rule)}`),
    `- Clear space in numbers: one band = ${product.mark.bandWidth} of ${product.mark.field.width} mark units = ${clearSpace.toFixed(2)} × the mark width.`,
    '',
    `Don't ${tag(logo.donts.status)}: ${logo.donts.items.join('; ')}.`,
  ];
}

function typographySection({ brand, product }) {
  const { typography } = brand;

  return [
    '## Typography',
    '',
    `- **${typography.family.name}** (${typography.family.licence}) for ${typography.family.use.charAt(0).toLowerCase()}${typography.family.use.slice(1)} ${tag(typography.family.status)} — ${sourceText(typography.family.sources)}. Font files: \`fonts/\`.`,
    `- ${ruled(typography.family.extendedUse)}`,
    `- ${withSources(typography.family.productWord.fact, typography.family.productWord)}`,
    `- UI mono stack (code samples): \`${product.css.fontMono}\`.`,
    ...typography.rules.map((rule) => `- ${ruled(rule)}`),
    '',
    `### Communication scale ${tag(typography.communicationScale.status)}`,
    '',
    typography.communicationScale.summary,
    '',
    table(
      ['Style', 'Size / line', 'Weight', 'Tracking', 'Note'],
      typography.communicationScale.styles.map((style) => [
        style.id,
        `${style.size}/${style.lineHeight}`,
        style.weight,
        style.tracking,
        [style.note, style.transform, style.equals && `= ${style.equals}`]
          .filter(Boolean)
          .join(', '),
      ]),
    ),
    '',
    `### Type sizes per format ${tag(typography.formatRanges.status)}`,
    '',
    typography.formatRanges.summary,
    '',
    ...typography.formatRanges.formats.flatMap((format) => [
      `**${format.format}** (px)`,
      '',
      table(
        ['Element', 'Size'],
        format.sizes.map((entry) => [entry.element, entry.size]),
      ),
      '',
      ...(format.note ? [format.note, ''] : []),
    ]),
    `### Product UI scale (reference) ${tag(typography.productScale.status)}`,
    '',
    `Read from \`${typography.productScale.readFrom.path}\`.`,
    '',
    table(
      ['Token', 'Size', 'Line height', 'Weight', 'Tracking'],
      product.css.textScale.map((style) => [
        `--text-${style.id}`,
        `${style.size}px`,
        `${style.lineHeight}px`,
        style.weight,
        style.tracking,
      ]),
    ),
    '',
    `Radii: ${product.css.radii.map((radius) => `${radius.id} ${radius.value}px`).join(', ')}.`,
  ];
}

function iconSection({ brand, product }) {
  const { iconography } = brand;

  return [
    '## Iconography',
    '',
    `- ${withSources(`${iconography.library.name} (${iconography.library.package} ${iconography.library.version}), ${iconography.library.style} icons.`, iconography.library)}`,
    `- Product icon sizes: ${product.css.iconSizes.map((size) => `${size.id} ${size.value}px`).join(', ')} ${tag(iconography.productSizes.status)} (read from \`${iconography.productSizes.readFrom.path}\`).`,
    ...iconography.rules.map((rule) => `- ${ruled(rule)}`),
  ];
}

/** Said in every generated file that may lead someone to describe a workflow. */
const WORKFLOWS_NOTE =
  'Each repository defines its own workflow steps, who may execute them, transitions, returns and escalations. The standard Specification and Task workflows are the starting points Nevo SpecFlow installs: describe them as examples ("in the standard Specification workflow, …"), never as how Nevo SpecFlow works. product-context.md separates what the Engine does for every workflow from what a definition chooses.';

/** The accepted visual language, shared by BRAND.md, SKILL.md and the AI image guide. */
export function visualLanguageLines(brand, { short = false } = {}) {
  const v = brand.visualLanguage;
  const lines = [
    v.summary,
    '',
    `- **Slanted edge.** ${v.diagonal.rule} ${v.diagonal.purpose} ${tag(v.diagonal.status)}`,
    ...(short ? [] : v.diagonal.uses.map((use) => `  - ${use}`)),
    `- **Placement.** ${v.diagonal.sides} ${tag(v.composition.status)}`,
    `- **Grounds.** ${v.grounds.rule} ${v.grounds.gradient} ${v.grounds.balance} ${tag(v.grounds.status)}`,
    `- **Margins.** ${v.layout.rule} ${tag(v.layout.status)}${short ? '' : ` ${v.layout.grid.rule} ${tag(v.layout.grid.status)}`}`,
    `- **Registers.** ${v.registers.summary} ${tag(v.registers.status)}`,
    ...v.registers.items.map((item) => `  - **${item.name}** (${item.where}): ${item.how}`),
    `  - ${v.registers.boundary}`,
  ];
  if (!short) {
    lines.push(
      '',
      `Composition ${tag(v.composition.status)}:`,
      '',
      ...v.composition.items.map((item) => `- ${item}`),
      '',
      `Illustration ${tag(v.illustration.status)}: ${v.illustration.style} Avoid ${v.illustration.avoid.join(', ')}.`,
    );
  }

  lines.push('', `Avoid ${tag(v.avoid.status)}:`, '', ...v.avoid.items.map((item) => `- ${item}`));

  return lines;
}

function visualSection({ brand }) {
  const { diagrams } = brand;

  return [
    '## Visual language',
    '',
    ...visualLanguageLines(brand),
    '',
    '## Diagrams',
    '',
    ...diagrams.existing.map((rule) => `- ${ruled(rule)}`),
    `- Designed diagrams ${tag(diagrams.designed.status)}: ${diagrams.designed.summary}`,
    ...diagrams.designed.rules.map((rule) => `  - ${rule}`),
  ];
}

function imagerySection({ brand, screenshots: provenance }) {
  const { designReferences: refs } = brand;
  const shots = refs.screenshots;

  return [
    `## Product screenshots ${tag(shots.status)}`,
    '',
    refs.summary,
    '',
    `Captured ${provenance.captured} from ${provenance.app}, app version ${provenance.appVersion}, source commit \`${provenance.sourceCommit.slice(0, 9)}\` (${provenance.sourceCommitDate}, "${provenance.sourceCommitSubject}"). ${shots.note}`,
    '',
    table(
      ['File', 'Shows', 'Theme', 'Size'],
      shots.items.map((item) => [
        `\`${shots.dir}/${item.file}\``,
        item.shows,
        item.theme,
        item.crop ? 'cropped' : `${item.viewport.join(' × ')} at 2x`,
      ]),
    ),
    '',
    `### Using and cropping screenshots ${tag(refs.status)}`,
    '',
    ...shots.rules.map((rule) => `- ${rule}`),
  ];
}

function voiceSection({ brand }) {
  const { voice } = brand;

  return [
    '## Voice and tone',
    '',
    ...voice.rules.map(
      (rule) =>
        `- ${rule.check ? `${rule.rule} ${tag(rule.status)} — verified: \`${rule.check.path}\` has no "${rule.check.absent}"` : ruled(rule)}`,
    ),
    '',
    `### We are / we are not ${tag(voice.weAre.status)}`,
    '',
    table(
      ['We are', 'We are not', 'Example'],
      voice.weAre.rows.map((row) => [row.are, row.areNot, row.example]),
    ),
    '',
    '### Product terminology',
    '',
    voice.terminology.summary,
    '',
    ...voice.terminology.rules.map((rule) => `- ${ruled(rule)}`),
    '',
    `### Vocabulary ${tag(voice.vocabulary.status)}`,
    '',
    `- Use: ${voice.vocabulary.use.join(', ')}.`,
    `- Avoid: ${voice.vocabulary.avoid.join(', ')}.`,
    '',
    `### Registers ${tag(voice.registers.status)}`,
    '',
    ...voice.registers.items.map(
      (register) =>
        `- **${register.name}** (${register.where}): ${register.how} Example: "${register.sample}"`,
    ),
    `- ${voice.registers.boundary}`,
  ];
}

function applicationsSection({ brand }, examples) {
  const { applications, icons, decisions, book } = brand;
  const link = (file) => `[${file.split('/').pop()}](${file})`;

  return [
    `## Applications ${tag(applications.status)}`,
    '',
    applications.summary,
    '',
    ...applications.rules.map((rule) => `- ${rule}`),
    '',
    ...applications.kinds.map((kind) => `- **${kind.title}.** ${kind.guidance}`),
    '',
    'Reference examples (attach them to AI image prompts as style references):',
    '',
    ...examples.map((example) => `- ${link(example.file)}: ${example.title}`),
    '',
    `Brand book: ${link(book.html)} (open in a browser; fonts and images are inside the file) and ${link(book.pdf)}, one ${book.page.join(' × ')} page per sheet.`,
    '',
    `Icons ${tag(icons.status)}: ${icons.summary} Files: ${icons.files.map((file) => `\`icons/${file.file}\``).join(', ')}.`,
    '',
    '## Owner decisions on the logo',
    '',
    ...decisions.flatMap((decision) => [
      `- **${decision.title}** ${tag(decision.status)} (${decision.decided}): ${decision.outcome}`,
    ]),
  ];
}

export function renderBrandMd(context, examples = []) {
  const { brand } = context;

  return [
    `<!-- ${GENERATED_HEADER}. -->`,
    '',
    `# ${brand.identity.name.value} — brand reference`,
    '',
    `Version ${brand.meta.version}, ${brand.meta.date}. Source of truth: \`brand.json\`. Product facts: \`product-context.md\`. Tokens: \`tokens/\`. Logos: \`logos/\`. Screenshots: \`screenshots/\`. Icons: \`icons/\`. Fonts: \`fonts/\`.`,
    '',
    ...readingSection(brand),
    '',
    ...identitySection(brand),
    '',
    ...architectureSection(brand),
    '',
    ...colourSection(context),
    '',
    ...logoSection(context),
    '',
    ...typographySection(context),
    '',
    ...iconSection(context),
    '',
    ...visualSection(context),
    '',
    ...imagerySection(context),
    '',
    ...voiceSection(context),
    '',
    ...applicationsSection(context, examples),
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

export function renderSkillMd(context) {
  const { brand } = context;
  const { book } = brand;

  return [
    '---',
    'name: nevo-specflow-brand',
    'description: >-',
    '  Nevo SpecFlow brand system: logo, colour, typography, visual language, product screenshots,',
    '  product facts, voice and AI-image prompts. Use when creating or reviewing anything that carries',
    '  the Nevo SpecFlow or Nevo brand — slides, diagrams, social cards, release notes, README',
    '  graphics, favicons, documentation visuals — or when the user says "on-brand", "Nevo SpecFlow',
    '  brand", "brand colours", "brand fonts", "brand tokens", "logo", "lockup", "wordmark", "brand',
    '  voice", "tone of voice", "make an image for SpecFlow" or "style this like Nevo SpecFlow".',
    '---',
    '',
    `<!-- ${GENERATED_HEADER}. -->`,
    '',
    '# Nevo SpecFlow brand',
    '',
    'This folder is self-contained: it works without the Nevo SpecFlow repository. Every value and rule lives in `brand.json`; everything else here is generated from it, from the product sources and from real screen captures.',
    '',
    '## Read first',
    '',
    '1. `BRAND.md`: the brand reference in one file (identity, colour with verified contrast, logo files and usage, typography with sizes per format, visual language, diagrams, screenshots, voice and terminology).',
    '2. `product-context.md` (or `product-context.json`): what the product does, what its Engine does for every workflow, the standard (example) workflows with who acts at each step, and its vocabulary. Keep every product claim within it.',
    `3. \`${book.html}\`: the brand book; open it in a browser to see the rules applied.`,
    '4. `brand.json`: the source of truth, when you need a value programmatically or the source of a fact.',
    '',
    `**Workflows are configurable.** ${WORKFLOWS_NOTE}`,
    '',
    '## Rules and recommendations',
    '',
    brand.meta.ruleKinds.summary,
    '',
    ...Object.entries(brand.meta.statusLegend).map(
      ([status, meaning]) => `- ${tag(status)} ${meaning}`,
    ),
    '',
    'Say which kind you applied when it matters, and never present a recommendation as an approved rule. The examples in `examples/` show the identity applied; they are not templates to copy. Compose each piece for its own content.',
    '',
    '## Visual language in short',
    '',
    ...visualLanguageLines(brand, { short: true }),
    '',
    '## Outside the repository',
    '',
    'When this folder is shared on its own (a zip, a chat attachment, a shared drive), treat it as a read-only reference: nothing needs installing and no `pnpm` command is needed.',
    '',
    '1. Read `BRAND.md` and `product-context.md`.',
    '2. Take files from `logos/`, `icons/`, `fonts/`, `tokens/` and `screenshots/` as they are.',
    '3. For ChatGPT, Gemini or another image model, open `ai-image-guide.md`, copy one prompt and attach exactly the files it lists.',
    "4. Paths such as `packages/...` or `docs/...` in a fact's sources are files in the Nevo SpecFlow repository; they are only needed to verify the fact.",
    '5. Do not edit the files. A change goes to the repository owner, who updates `brand.json` and rebuilds the package.',
    '',
    '## Which file for which job',
    '',
    table(
      ['Job', 'Use'],
      [
        [
          'Logo in a document, slide or page',
          '`logos/*.svg` (outlined, no font needed) or `logos/png/*@{1,2,4}x.png`; pick the variant for the ground as `BRAND.md` says',
        ],
        ['Colours and type in CSS or code', '`tokens/brand.css` or `tokens/brand.json`'],
        ['Fonts', '`fonts/` (Inter woff2 and its licence, `OFL.txt`)'],
        [
          'A real product screen',
          '`screenshots/` (capture date, app version and commit in `screenshots/provenance.json`)',
        ],
        [
          'Facts about the product and its workflows',
          '`product-context.md` or `product-context.json`',
        ],
        ['Favicon or app icon', '`icons/`'],
        [
          'Reference artwork (slides, diagrams, announcements)',
          '`examples/*.png`; `BRAND.md` § Applications lists them',
        ],
        ['An image made with Gemini, ChatGPT or another image model', '`ai-image-guide.md`'],
        [
          'The brand book',
          `\`${book.html}\` (self-contained) or \`${book.pdf}\`, one ${book.page.join(' × ')} page per sheet`,
        ],
      ],
    ),
    '',
    '## In the repository: rules for agents',
    '',
    '- Do not edit generated files (`BRAND.md`, `SKILL.md`, `ai-image-guide.md`, `product-context.*`, `tokens/`, `logos/`, `icons/`, `examples/`, `book/`). Change `brand.json` (or the product source) and run `pnpm brand:build`, then `pnpm brand:check`.',
    '- Screenshots are captured, not drawn: `tools/brand/capture-screenshots.mjs` against `nevo-specflow start --demo`.',
    '- Product UI colours belong to `@nevo/ui` themes, not to this package. Do not change product UI or its tokens to match the brand unless the owner asks.',
    '- Never redraw or retype the logo; use the files in `logos/`.',
    '- When a request conflicts with an approved rule, say which rule and offer the closest on-brand option. A recommendation may be set aside when the content gives a reason.',
  ].join('\n');
}

/** Resolves {colour:id}, {hex:id} and {tagline} in prompt text. */
function resolvePrompt(text, { brand, colours }) {
  return text.replace(/\{([\w-]+)(?::([\w-]+))?\}/g, (match, key, id) => {
    switch (key) {
      case 'colour':
        return `${colours.get(id).name} (${colours.hex(id)})`;
      case 'hex':
        return colours.hex(id);
      case 'tagline':
        return brand.identity.tagline.value;
      default:
        throw new Error(`brand: unknown prompt placeholder ${match}`);
    }
  });
}

export function renderAiImageGuide(context) {
  const { brand, colours } = context;
  const guide = brand.aiImageGuide;
  const swatch = (id) => `${colours.get(id).name} ${colours.hex(id)}`;
  const communication = brand.colour.communication.colours;
  const light = communication.filter((entry) => entry.theme === 'light').map((entry) => entry.id);
  const dark = communication.filter((entry) => entry.theme === 'dark').map((entry) => entry.id);

  return [
    `<!-- ${GENERATED_HEADER}. -->`,
    '',
    `# Making images for ${brand.identity.name.value} with an AI image model`,
    '',
    `For: ${guide.audience} Everything here is a ${tag(guide.status)} unless marked as approved.`,
    '',
    '## Files to attach',
    '',
    guide.attachRule,
    '',
    guide.referenceRule,
    '',
    guide.perPromptRule,
    '',
    'For claims about the product, use `product-context.md`; for real screens, use `screenshots/`.',
    '',
    `**Workflows are configurable.** ${WORKFLOWS_NOTE}`,
    '',
    '## Colours (use only these)',
    '',
    `- Brand: ${brand.colour.brand.colours.map((entry) => swatch(entry.id)).join(', ')}.`,
    `- Light images: ${light.map(swatch).join(', ')}.`,
    `- Dark images: ${dark.map(swatch).join(', ')}.`,
    `- ${fillColours(guide.colourByFunction.information, colours)}`,
    `- ${guide.colourByFunction.decorative} ${brand.colour.brand.gradients
      .find((gradient) => gradient.id === 'ribbon')
      .stops.map((stop) => swatch(stop.colour))
      .join(' → ')}.`,
    `- Text contrast: ${swatch('ink')} on ${swatch('paper')} ${formatRatio(contrastRatio(colours.hex('ink'), colours.hex('paper')))}; ${swatch('snow')} on ${swatch('night')} ${formatRatio(contrastRatio(colours.hex('snow'), colours.hex('night')))}.`,
    '',
    '## Visual language',
    '',
    ...visualLanguageLines(brand, { short: true }),
    '',
    '## Composition',
    '',
    ...guide.composition.map((rule) => `- ${rule}`),
    '',
    '## Do',
    '',
    ...guide.do.map((rule) => `- ${rule}`),
    '',
    "## Don't",
    '',
    ...guide.dont.map((rule) => `- ${rule}`),
    '',
    '## Prompts',
    '',
    'Copy a block, attach the files it names, and edit only the words in quotes.',
    '',
    ...guide.prompts.flatMap((prompt) => [
      `### ${prompt.title}`,
      '',
      `Attach: ${prompt.attach.map((file) => `\`${file.split('/').pop()}\` (\`${file}\`)`).join(', ')}`,
      '',
      '```text',
      resolvePrompt(prompt.prompt, context),
      '```',
      '',
    ]),
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

export function registerMarkdown(outputs, context) {
  const shipped = (file) =>
    outputs.binary.has(file) ||
    outputs.text.has(file) ||
    context.brand.designReferences.screenshots.items.some(
      (item) => `${context.brand.designReferences.screenshots.dir}/${item.file}` === file,
    );
  for (const prompt of context.brand.aiImageGuide.prompts) {
    for (const file of prompt.attach) {
      if (!shipped(file)) {
        throw new Error(
          `brand: ai prompt ${prompt.id} attaches ${file}, which the package does not contain`,
        );
      }
    }
  }

  const examples = (context.examples ?? []).filter((example) => outputs.binary.has(example.file));
  outputs.addText('BRAND.md', renderBrandMd(context, examples));
  outputs.addText('SKILL.md', renderSkillMd(context));
  outputs.addText('ai-image-guide.md', renderAiImageGuide(context));
}

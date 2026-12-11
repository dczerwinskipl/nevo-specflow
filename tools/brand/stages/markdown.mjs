// BRAND.md (agent-facing brand reference) and ai-image-guide.md (for people using Gemini or
// ChatGPT without the repository). Both are rendered from brand.json and the product values the
// build reads; the templates below hold headings and layout only.
import { workflowChain } from '../artwork/common.mjs';
import { contrastPairs, fillColours, seriesContrast } from '../lib/brand.mjs';
import { formatRatio, contrastRatio } from '../lib/colour.mjs';
import { GENERATED_HEADER } from '../lib/outputs.mjs';
import { logoFiles } from './logos.mjs';
import { tokenModel } from './tokens.mjs';

const tags = {
  existing: '`existing`',
  proposal: '`proposal`',
  'pending-decision': '`decision pending`',
  'owner-decision': '`owner decision`',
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
    ...identity.naming.rules.map((rule) => `- ${withSources(rule.rule, rule)}`),
    '',
    table(
      ['Term', 'Meaning', 'Status'],
      identity.naming.family.map((entry) => [
        entry.term,
        entry.meaning,
        `${tag(entry.status)} ${sourceText(entry.sources)}`,
      ]),
    ),
    '',
    'Known gaps in the product (documented, not fixed):',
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
    entry.role + (entry.recommended ? ' Recommended.' : ''),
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
    'Four separate layers. Only the first two are brand identity.',
    '',
    `### 1. Brand colours ${tag('existing')}`,
    '',
    colour.brand.summary,
    '',
    table(['Name', 'Hex', 'OKLCH', 'Role', 'Status'], brandRows),
    '',
    ...colour.brand.gradients.map(
      (gradient) =>
        `- **${gradient.name} gradient:** ${gradient.stops.map((stop) => `${name(stop.colour)} ${stop.offset}`).join(' → ')}. ${gradient.direction} ${tag(gradient.status)} — ${sourceText(gradient.sources)}`,
    ),
    `- ${withSources(colour.brand.markPalette.fact, colour.brand.markPalette)}`,
    '',
    '### 2. Product colour (Nevo SpecFlow)',
    '',
    table(['Name', 'Hex', 'OKLCH', 'Role', 'Status'], productRows),
    '',
    ...colour.product.rules.map((rule) => `- ${rule.rule} ${tag(rule.status)}`),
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
    ...colour.ui.rules.map((rule) => `- ${withSources(rule.rule, rule)}`),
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
    ...colour.communication.rules.map((rule) => `- ${rule.rule}`),
    `- ${colour.communication.logoContrastNote.rule}`,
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
  const { brand, product, colours } = context;
  const { logo } = brand;
  const { wordmark } = logo;
  const selected = wordmark.candidates.find((candidate) => candidate.id === wordmark.selected);
  const productWord = wordmark.productWord.candidates.find(
    (candidate) => candidate.id === wordmark.productWord.selected,
  );
  const files = [...logoFiles(brand)].map(([fileName, { composition, variant }]) => [
    `logos/${fileName}.svg`,
    composition,
    composition === 'mark' && variant.mark !== 'monochrome'
      ? 'Colour (every allowed ground)'
      : variant.title,
    tag(composition === 'mark' && variant.mark !== 'monochrome' ? 'existing' : variant.status),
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
    ...logo.compositions.usage.map((rule) => `- ${withSources(rule.rule, rule)}`),
    `- Product sizes: mark ${Object.values(product.mark.pixelSizes).join(' / ')} px; horizontal mark ${Object.values(product.logoSizes.horizontalMark).join(' / ')} px with wordmark ${Object.values(product.logoSizes.wordmark).join(' / ')} px ${tag('existing')}.`,
    '',
    `### Wordmark ${tag(wordmark.status)}`,
    '',
    `**Decided (owner, ${wordmark.decided}): ${brand.decisions.find((entry) => entry.id === 'wordmark-typeface').outcome}** Every lockup file uses **${selected.id.toUpperCase()} — ${selected.family} ${selected.weight}** for "nevo" and **${productWord.family} ${productWord.weight}** for "${wordmark.productWord.text}". All lettering is outlined.`,
    '',
    ...brand.decisions
      .find((entry) => entry.id === 'wordmark-typeface')
      .reasons.map((reason) => `- ${reason}`),
    '',
    brand.decisions.find((entry) => entry.id === 'wordmark-typeface').runnerUp,
    '',
    table(
      ['Candidate', 'Typeface', 'Licence', 'Note'],
      [...wordmark.candidates, ...wordmark.productWord.candidates].map((candidate) => [
        candidate.id.startsWith('w')
          ? candidate.id.toUpperCase()
          : `"${wordmark.productWord.text}" ${candidate.weight}`,
        `${candidate.family} ${candidate.weight}`,
        candidate.licence,
        candidate.note,
      ]),
    ),
    '',
    `Licence notes: ${brand.legal.note} ${brand.legal.references.map((reference) => `[${reference.title}](${reference.url})`).join(', ')}.`,
    '',
    `- Geometry ${tag(wordmark.geometry.status)}: ${wordmark.geometry.basis} — ${sourceText(wordmark.geometry.sources)}`,
    `- ${wordmark.xHeightAlignment.rule} ${tag(wordmark.xHeightAlignment.status)}`,
    `- Stacked: ${wordmark.stacked.basis} ${tag(wordmark.stacked.status)}`,
    '',
    '### Files',
    '',
    table(['File', 'Composition', 'Variant', 'Status'], files),
    '',
    `PNG exports: \`logos/png/<name>@{${logo.exports.pngScales.join(',')}}x.png\`; 1x heights: ${Object.entries(
      logo.exports.pngHeight,
    )
      .map(([composition, height]) => `${composition} ${height} px`)
      .join(', ')}.`,
    fillColours(brand.colour.communication.lockupWord.summary, colours),
    '',
    '### Usage',
    '',
    ...logo.usage.map((rule) => `- ${withSources(rule.rule, rule)}`),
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
    `- ${withSources(typography.family.extendedUse.rule, typography.family.extendedUse)}`,
    `- ${withSources(typography.family.productWord.fact, typography.family.productWord)}`,
    `- UI mono stack (code samples): \`${product.css.fontMono}\`.`,
    ...typography.rules.map((rule) => `- ${withSources(rule.rule, rule)}`),
    '',
    `### Product UI scale ${tag(typography.productScale.status)}`,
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
        [style.transform, style.equals && `= ${style.equals}`].filter(Boolean).join(', '),
      ]),
    ),
  ];
}

function iconSection({ brand, product }) {
  const { iconography } = brand;

  return [
    '## Iconography',
    '',
    `- ${withSources(`${iconography.library.name} (${iconography.library.package} ${iconography.library.version}), ${iconography.library.style} icons.`, iconography.library)}`,
    `- Product icon sizes: ${product.css.iconSizes.map((size) => `${size.id} ${size.value}px`).join(', ')} ${tag(iconography.productSizes.status)} (read from \`${iconography.productSizes.readFrom.path}\`).`,
    ...iconography.rules.map((rule) => `- ${withSources(rule.rule, rule)}`),
  ];
}

function geometrySection({ brand, product }) {
  const { geometry, diagrams } = brand;

  return [
    `## Geometry and visual language ${tag(geometry.status)}`,
    '',
    `**${geometry.motif}.** ${geometry.summary}`,
    '',
    `- Measured: band ${product.mark.bandWidth} units wide, corner radius ${product.mark.bandRadius} (radius = ${(product.mark.bandRadius / product.mark.bandWidth).toFixed(2)} × band width) ${tag(geometry.bandRadiusRatio.status)}.`,
    ...geometry.meanings.map((meaning) => `- **${meaning.shape}:** ${meaning.means}`),
    ...geometry.rules.map((rule) => `- ${rule.rule}`),
    `- Layout ${tag(geometry.layout.status)}: ${geometry.layout.rule}`,
    `- Illustration: ${geometry.illustration.style} Avoid: ${geometry.illustration.avoid.join(', ')}.`,
    '',
    '## Diagrams',
    '',
    ...diagrams.existing.map((rule) => `- ${withSources(rule.rule, rule)}`),
    `- Designed diagrams ${tag(diagrams.designed.status)}: ${diagrams.designed.rules.join(' ')}`,
  ];
}

function voiceSection({ brand }) {
  const { voice } = brand;

  return [
    '## Voice and tone',
    '',
    ...voice.rules.map(
      (rule) =>
        `- ${rule.check ? `${rule.rule} ${tag(rule.status)} — verified: \`${rule.check.path}\` has no "${rule.check.absent}"` : withSources(rule.rule, rule)}`,
    ),
    '',
    `### We are / we are not ${tag(voice.weAre.status)}`,
    '',
    table(
      ['We are', 'We are not', 'Example'],
      voice.weAre.rows.map((row) => [row.are, row.areNot, row.example]),
    ),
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

function applicationsSection({ brand, colours }, examples) {
  const { applications, icons, decisions, book } = brand;
  const link = (file) => `[${file.split('/').pop()}](${file})`;

  return [
    `## Applications ${tag(applications.status)}`,
    '',
    applications.summary,
    '',
    ...applications.rules.map((rule) => `- ${rule}`),
    '',
    'Reference artwork, rendered from brand.json (attach these to AI image prompts):',
    '',
    ...applications.items.map(
      (item) =>
        `- **${item.title}**: ${examples
          .filter((file) => file.startsWith(`examples/${item.id}`))
          .map(link)
          .join(', ')}`,
    ),
    '',
    `Brand book ${tag(book.status)}: ${link(book.html)} (open in a browser) and ${link(book.pdf)}, one ${book.spread.join(' × ')} spread per page.`,
    '',
    `Icons ${tag(icons.status)}: ${icons.summary} Files: ${icons.files.map((file) => `\`icons/${file.file}\``).join(', ')}.`,
    '',
    '## Decisions',
    '',
    ...decisions.flatMap((decision) => [
      `### ${decision.title} ${tag(decision.status)}${decision.decided ? ` (decided ${decision.decided})` : ''}`,
      '',
      `${decision.question}`,
      '',
      ...(decision.outcome ? [`- Decided: ${fillColours(decision.outcome, colours)}`] : []),
      ...(decision.reasons ? decision.reasons.map((reason) => `- Why: ${reason}`) : []),
      ...(decision.runnerUp ? [`- ${decision.runnerUp}`] : []),
      ...(decision.context ? [`- Context: ${decision.context}`] : []),
      ...(decision.recommendation
        ? [`- Recommendation: ${fillColours(decision.recommendation, colours)}`]
        : []),
      ...(decision.evidence
        ? [`- Compare: ${decision.evidence.map((file) => `\`${file}\``).join(', ')}`]
        : []),
      '',
    ]),
  ];
}

export function renderBrandMd(context, examples = []) {
  const { brand } = context;
  const legend = Object.entries(brand.meta.statusLegend)
    .map(([status, meaning]) => `${tag(status)} ${meaning}`)
    .join(' ');

  return [
    `<!-- ${GENERATED_HEADER}. -->`,
    '',
    `# ${brand.identity.name.value} — brand reference`,
    '',
    `Version ${brand.meta.version}, ${brand.meta.date}. Source of truth: \`brand.json\`. Tokens: \`tokens/brand.css\`, \`tokens/brand.json\`. Logos: \`logos/\`. Icons: \`icons/\`. Fonts: \`fonts/\`.`,
    '',
    legend,
    '',
    brand.meta.sourceNote,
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
    ...geometrySection(context),
    '',
    ...voiceSection(context),
    '',
    ...applicationsSection(context, examples),
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

/** Resolves {colour:id}, {hex:id}, {tagline}, {processSteps}, {featureHeadline}, {featureClaim}. */
function resolvePrompt(text, { brand, colours, product }) {
  const app = (id) => brand.applications.items.find((item) => item.id === id);

  return text.replace(/\{([\w-]+)(?::([\w-]+))?\}/g, (match, key, id) => {
    switch (key) {
      case 'colour':
        return `${colours.get(id).name} (${colours.hex(id)})`;
      case 'hex':
        return colours.hex(id);
      case 'tagline':
        return brand.identity.tagline.value;
      case 'processSteps':
        return workflowChain(product.workflows.specification)
          .steps.map((step) => step.title)
          .join(' → ');
      case 'featureHeadline':
        return app('feature-announcement').headline;
      case 'featureClaim':
        return app('feature-announcement').lead;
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
    `For: ${guide.audience} Status: ${tag(guide.status)}.`,
    '',
    '## Files to attach',
    '',
    guide.attachRule,
    '',
    guide.referenceRule,
    '',
    guide.perPromptRule,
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
    .trimEnd();
}

export function registerMarkdown(outputs, context) {
  for (const prompt of context.brand.aiImageGuide.prompts) {
    for (const file of prompt.attach) {
      if (!outputs.binary.has(file) && !outputs.text.has(file)) {
        throw new Error(
          `brand: ai prompt ${prompt.id} attaches ${file}, which the build does not produce`,
        );
      }
    }
  }

  const examples = [...outputs.binary.keys()].filter((file) => file.startsWith('examples/')).sort();
  outputs.addText('BRAND.md', renderBrandMd(context, examples));
  outputs.addText('ai-image-guide.md', renderAiImageGuide(context));
}

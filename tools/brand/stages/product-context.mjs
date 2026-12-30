// product-context.md and product-context.json: what Nevo SpecFlow is, what the Engine does for every
// workflow and how the standard (example) workflows run, for people and agents who make material about the product without the repository.
// Nothing here is written by hand: the prose is extracted from the README and the product docs,
// the tables are parsed from them, and the workflow sections are derived from the workflow YAML the
// product ships. `pnpm brand:check` compares both files byte for byte, so a change in any source
// that is not rebuilt fails the check. Product knowledge stays out of brand.json.
import { readFileSync } from 'node:fs';
import { fromRepo, productSources } from '../lib/paths.mjs';

const sources = {
  readme: 'README.md',
  overview: 'docs/product/specflow/overview.md',
  vocabulary: 'docs/product/shared/vocabulary.md',
  architecture: 'docs/architecture/overview.md',
  tasks: 'docs/architecture/workflow/workflow-tasks.md',
  attention: 'docs/architecture/workflow/workflow-continuation-and-attention.md',
  definitions: 'docs/architecture/workflow/workflow-definitions-and-gates.md',
};

const read = (file) => readFileSync(fromRepo(file), 'utf8').replaceAll('\r\n', '\n');

/** The lines of a section: from its heading to the next heading of the same or a higher level. */
function section(file, heading) {
  const lines = read(file).split('\n');
  const level = heading.match(/^#+/)[0].length;
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) {
    throw new Error(`brand: ${file} has no section "${heading}" (product context source changed)`);
  }

  const end = lines.findIndex(
    (line, index) => index > start && /^#+ /.test(line) && line.match(/^#+/)[0].length <= level,
  );

  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/** Markdown links become their text; repository paths mean nothing outside the repository. */
const plain = (text) => text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();

/**
 * The prose paragraphs of a section, without HTML (images), code blocks, tables and sub-sections
 * (unless `subsections`). `limit` keeps the first paragraphs only.
 */
function prose(file, heading, { limit, subsections = false } = {}) {
  const paragraphs = [];
  let current = [];
  let inCode = false;
  let inSub = false;
  let inDetails = false;
  const flush = () => {
    if (current.length) {
      paragraphs.push(plain(current.join(' ').replaceAll(' \n', '\n')));
    }

    current = [];
  };

  for (const line of section(file, heading)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inCode = !inCode;
      flush();
      continue;
    }

    if (trimmed.startsWith('<details')) {
      inDetails = true;
    }

    if (trimmed.startsWith('</details')) {
      inDetails = false;
      continue;
    }

    if (/^#+ /.test(trimmed)) {
      flush();
      inSub = !subsections;
      if (subsections) {
        paragraphs.push(trimmed);
      }

      continue;
    }

    if (inCode || inSub || inDetails || trimmed.startsWith('<') || trimmed.startsWith('|')) {
      flush();
      continue;
    }

    if (!trimmed) {
      flush();
      continue;
    }

    current.push(trimmed.startsWith('- ') ? `\n${trimmed}` : trimmed);
  }

  flush();

  return limit ? paragraphs.slice(0, limit) : paragraphs;
}

/** The first table of a section as objects keyed by its header cells (bold and code kept). */
function table(file, heading) {
  const rows = section(file, heading)
    .filter((line) => line.trim().startsWith('|'))
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => plain(cell.trim())),
    );
  if (rows.length < 3) {
    throw new Error(`brand: ${file} § ${heading} has no table (product context source changed)`);
  }

  const [head, , ...body] = rows;

  return body.map((cells) => Object.fromEntries(head.map((key, index) => [key, cells[index]])));
}

/** The bullet items of a section (continuation lines joined). */
function bullets(file, heading) {
  const items = [];
  for (const line of section(file, heading)) {
    if (/^- /.test(line)) {
      items.push(line.slice(2).trim());
    } else if (items.length && /^\s+\S/.test(line)) {
      items[items.length - 1] += ` ${line.trim()}`;
    }
  }

  return items.map(plain);
}

/** The numbered layers of the logical layer diagram (Mermaid block titles and their parts). */
function layers() {
  const text = section(sources.architecture, '## Logical layers').join('\n');
  const blocks = [...text.matchAll(/block:\w+\n([\s\S]*?)\n\s*end/g)].map((match) =>
    [...match[1].matchAll(/\w+\["([^"]+)"\]/g)].map((label) => label[1]),
  );
  if (blocks.length < 2) {
    throw new Error(`brand: ${sources.architecture} layer diagram changed shape`);
  }

  return blocks.map(([title, ...parts]) => ({ title, parts }));
}

const executorText = (step) => {
  if (step.kind === 'wait-for-tasks') {
    return 'No one: waits for the Tasks';
  }

  const who = new Set(step.executors);
  if (who.has('agent') && who.has('human')) {
    return 'An agent or a person';
  }

  if (who.has('human')) {
    return 'A person only';
  }

  return 'An agent only';
};

const continuationText = {
  auto: 'continues automatically when an agent can be started',
  'owner-action': 'waits until the owner starts the next step',
};

/** One workflow, derived from its YAML. */
function workflowFacts(workflow, file) {
  const titles = new Map(workflow.steps.map((step) => [step.id, step.title]));
  const target = (to) =>
    to?.startsWith('terminal:') ? `end: ${to.slice('terminal:'.length)}` : titles.get(to);

  return {
    id: workflow.id,
    title: workflow.title,
    subject: workflow.subject,
    description: workflow.description,
    source: file,
    entryStep: titles.get(workflow.entryStep),
    steps: workflow.steps.map((step) => ({
      id: step.id,
      title: step.title,
      kind: step.kind,
      executors: step.executors,
      who: executorText(step),
      purpose: step.purpose ?? null,
      archetype: step.archetype ?? null,
      gate: step.transitions.some((transition) => transition.result),
      transitions: step.transitions.map((transition) => ({
        label: transition.label,
        to: target(transition.to),
        result: transition.result ?? null,
        on: transition.on ?? null,
        feedbackRequired: transition.feedback === 'required',
        continuation: transition.continuation ?? null,
        escalates: transition.escalate,
      })),
    })),
    returns: (workflow.returns ?? []).map((entry) => ({
      to: titles.get(entry.step),
      label: entry.label,
    })),
  };
}

/** The hand-offs between the Specification and its Tasks, read from both definitions. */
function handOffs(specification, tasks) {
  const facts = [];
  const escalations = [];
  const wait = specification.steps.find((step) => step.kind === 'wait-for-tasks');
  const producer = specification.steps.find((step) => step.produces === 'tasks');
  const titleOf = (workflow, id) => workflow.steps.find((step) => step.id === id)?.title;
  if (producer) {
    const approve = specification.steps
      .flatMap((step) => step.transitions.map((transition) => ({ step, transition })))
      .find(({ transition }) => (transition.effects ?? []).includes('approve-draft-tasks'));
    facts.push({
      id: 'tasks-created',
      text: `"${producer.title}" proposes the draft Tasks.${approve ? ` They are approved when "${approve.step.title}" ends with "${approve.transition.label}"; the Specification then moves to "${titleOf(specification, approve.transition.to)}".` : ''}`,
    });
  }

  if (wait) {
    const finished = wait.transitions.find((transition) => transition.on === 'tasks-finished');
    if (finished) {
      facts.push({
        id: 'tasks-finished',
        text: `While the Specification is at "${wait.title}", each Task runs its own workflow. When all Tasks are finished ("${finished.label}"), the Specification moves to "${titleOf(specification, finished.to)}".`,
      });
    }

    const escalated = wait.transitions.find((transition) => transition.on === 'task-escalated');
    for (const { workflow, transition, step } of tasks.flatMap((workflow) =>
      workflow.steps.flatMap((step) =>
        step.transitions
          .filter((candidate) => candidate.escalate)
          .map((transition) => ({ workflow, transition, step })),
      ),
    )) {
      escalations.push({
        id: `escalation-${workflow.id}`,
        title: workflow.title,
        text: [
          `"${step.title}" can end with "${transition.label}"${transition.feedback === 'required' ? ', with required feedback' : ''}. The Task is then put on hold; when it is resumed, it continues at "${titleOf(workflow, transition.to)}" with the escalation feedback.`,
          escalated
            ? `The Specification, at "${wait.title}", takes "${escalated.label}" back to "${titleOf(specification, escalated.to)}"${escalated.feedback === 'required' ? ' with the feedback' : ''}; this ${continuationText[escalated.continuation] ?? 'needs a person to start the next step'}. That step decides the held Task (resume or cancel) and can add or change Tasks.`
            : 'The Specification workflow declares no transition for an escalated Task.',
        ].join(' '),
      });
    }
  }

  // Workflows whose escalation reads the same are described once.
  const merged = new Map();
  for (const escalation of escalations) {
    merged.set(escalation.text, [...(merged.get(escalation.text) ?? []), escalation]);
  }

  for (const [text, group] of merged) {
    facts.push({
      id: group[0].id,
      text: `${group.map((entry) => entry.title).join(' and ')}: ${text}`,
    });
  }

  return facts;
}

/** Framing for every reader: the standard workflows are examples of configured workflows. */
const configurableStatement = [
  'Workflows are configurable. Every step, who may execute it, every transition, return and escalation is defined per workflow in YAML files under `.nevo/definitions/workflow/` in each repository.',
  'The Engine has no development process built in: it runs whatever a valid definition says. The standard Specification and Task workflows below are the definitions Nevo SpecFlow installs as starting points, and a repository can change or replace them.',
  'In material about the product, present them as examples ("in the standard Specification workflow, only a person can accept the result"), never as how Nevo SpecFlow works. A statement about a step, an executor or an acceptance point is true of a definition, not of the product.',
];

/** What the Engine does for every workflow, in plain words. The schema is in the definitions doc. */
const engineRules = [
  'The Engine rejects an invalid definition when it loads it.',
  'Only Task workflows can escalate, and escalation needs feedback.',
  'Wait steps are entered only by the Engine.',
  'Only document gates exist today.',
];

/** Naming rules for product prose, as plain instructions. */
const namingRules = [
  'Use **Nevo SpecFlow** as the product name. Do not use the pre-rebrand name, or "dashboard", as the product name.',
  'Call the whole interactive application **Nevo SpecFlow UI** (or **UI** when the context is clear). "Dashboard" may name one screen.',
  'Call the long-lived backend **Nevo SpecFlow Runtime** (or **Runtime**). "Server" may describe a specific server or transport adapter, not the whole backend.',
  'The executable is `nevo-specflow`. Do not introduce `nevo-spec` in new commands, examples, scripts or documentation.',
  'Lifecycle commands act on the product at the executable root, for example `nevo-specflow start`.',
  'For resources with several operations, use `<noun> <verb>`, for example `nevo-specflow specs create` or `nevo-specflow documents list`.',
  'Name the repository `nevo-specflow`. Name published product packages in the `@nevo/specflow*` family.',
];

/** Wording fixes for text taken from the repository docs. Each one must match, or the build stops. */
const wording = [
  [
    'A single sign-on Specification includes',
    'In the standard workflows, a single sign-on Specification includes',
  ],
  ['The engine records the result', 'The Engine records the result'],
  ['Its engine records', 'Its Engine records'],
  ['SpecFlow installs starting points under', 'Nevo SpecFlow installs starting points under'],
  [
    'Once review passes, the Task can complete. When all linked Tasks are done, the Specification can move to owner acceptance.',
    'In the standard Task workflow, the Task completes once review passes. In the standard Specification workflow, the Specification moves to Acceptance when all its Tasks are finished.',
  ],
  [
    'run through commands that produce stable, machine-readable output — safe for agents to drive.',
    'run through commands that produce stable, machine-readable output, so agents can run them reliably.',
  ],
];

function applyWording(text, { strict }) {
  return wording.reduce((result, [from, to]) => {
    if (strict && !result.includes(from)) {
      throw new Error(`brand: product-context wording no longer matches the source: "${from}"`);
    }

    return result.replaceAll(from, to);
  }, text);
}

const standardNote =
  'The definitions Nevo SpecFlow installs as starting points, derived from their YAML. They are examples of configured workflows: every step, executor, result, return and escalation below is a choice of that definition.';

function mdTable(head, rows) {
  const cell = (value) => String(value ?? '').replaceAll('|', '\\|');

  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n');
}

export function productContext(context) {
  const { product } = context;
  const readmeLines = read(sources.readme).split('\n');
  // The brand tagline (brand.json); the README line is only its quoted source.
  const tagline = context.brand.identity.tagline.value;
  const description = plain(readmeLines.find((line) => line.startsWith('**Nevo SpecFlow** runs')));
  const workflowFiles = productSources.workflows;
  const specification = product.workflows.specification;
  const taskWorkflows = [product.workflows.task, product.workflows.taskUi];
  const workflows = [
    workflowFacts(specification, workflowFiles.specification),
    workflowFacts(product.workflows.task, workflowFiles.task),
    workflowFacts(product.workflows.taskUi, workflowFiles.taskUi),
  ];

  const data = {
    $comment: `Generated by tools/brand/build.mjs — do not edit. Product facts for communication, extracted from the sources listed in "sources"; product-context.md is the same content as text.`,
    sources: [...Object.values(sources), ...Object.values(workflowFiles)],
    product: {
      name: 'Nevo SpecFlow',
      tagline,
      description,
      whatItIs: prose(sources.overview, '## What it is'),
      surfaces: table(sources.overview, '## Surfaces'),
    },
    work: {
      orchestration: prose(sources.readme, '## Orchestrating development work'),
      workflows: prose(sources.readme, '## Workflows defined in your repository', { limit: 2 }),
      workbench: prose(sources.readme, '## The workbench'),
      runWithAgent: prose(sources.readme, '### Run with agent'),
      // The first sentence only: the rest of the paragraph introduces commands that are not copied.
      availability: prose(sources.readme, '## Getting started', { limit: 1 }).map(
        (paragraph) => paragraph.split(/(?<=\.) /)[0],
      ),
    },
    vocabulary: {
      productFamily: table(sources.vocabulary, '## Product family'),
      namingRules,
      workflow: table(sources.vocabulary, '## Workflow vocabulary'),
      screens: table(sources.vocabulary, '## Screen names'),
    },
    configurable: {
      statement: configurableStatement,
      // Without the closing sentence, which introduces a YAML sample that is not copied.
      gates: prose(sources.definitions, '## Gates', { limit: 1 })[0].replace(/ [^.]*:$/, ''),
      engineRules,
    },
    standardWorkflows: {
      note: standardNote,
      workflows,
      handOffs: handOffs(specification, taskWorkflows),
    },
    architecture: {
      layers: layers(),
      layersNote: prose(sources.architecture, '## Logical layers', { limit: 1 })[0],
      processes: bullets(sources.architecture, '## System and process boundaries'),
    },
  };

  return {
    data: JSON.parse(applyWording(JSON.stringify(data), { strict: false })),
    markdown: applyWording(renderMarkdown(data), { strict: true }),
  };
}

function renderMarkdown(data) {
  const { product, work, vocabulary, configurable, standardWorkflows, architecture } = data;
  const paragraphs = (items) => items.flatMap((item) => [item, '']);
  const workflowSection = (workflow) => [
    `### ${workflow.title}`,
    '',
    `${workflow.description} Starts at "${workflow.entryStep}". Source: \`${workflow.source}\`.`,
    '',
    mdTable(
      ['Step', 'Who executes it', 'Purpose', 'How it ends'],
      workflow.steps.map((step) => [
        `${step.title}${step.gate ? ' (result: pass or fail)' : ''}`,
        step.who,
        step.purpose ?? '',
        step.transitions
          .map((transition) =>
            [
              `"${transition.label}" → ${transition.to}`,
              transition.result && `result ${transition.result}`,
              transition.feedbackRequired && 'feedback required',
              transition.continuation && continuationText[transition.continuation],
              transition.escalates && 'escalates the Task',
            ]
              .filter(Boolean)
              .join(', '),
          )
          .join('; '),
      ]),
    ),
    '',
    ...(workflow.returns.length
      ? [
          `Steps the owner can return the work to: ${workflow.returns.map((entry) => `${entry.to} ("${entry.label}")`).join(', ')}.`,
          '',
        ]
      : []),
  ];

  return [
    `<!-- Generated by tools/brand/build.mjs from the product sources listed below — do not edit. -->`,
    '',
    '# Nevo SpecFlow: product context',
    '',
    'What the product is, what its Engine does for every workflow, and how the standard (example) workflows run, for anyone making material about Nevo SpecFlow. Every statement here is extracted from the repository (README, product docs, vocabulary, architecture overview and the workflow definitions); `product-context.json` holds the same content as data. Use it to keep claims true. Brand rules are in `BRAND.md`.',
    '',
    `Sources: ${data.sources.map((file) => `\`${file}\``).join(', ')}.`,
    '',
    '## The product',
    '',
    `**${product.name}.** ${product.tagline}`,
    '',
    product.description,
    '',
    ...paragraphs(product.whatItIs),
    mdTable(
      Object.keys(product.surfaces[0]),
      product.surfaces.map((row) => Object.values(row)),
    ),
    '',
    '## How work runs',
    '',
    ...paragraphs(work.orchestration),
    ...paragraphs(work.workflows),
    '### The workbench',
    '',
    ...paragraphs(work.workbench),
    '### Run with agent',
    '',
    ...paragraphs(work.runWithAgent),
    '### Availability',
    '',
    ...paragraphs(work.availability),
    '## Workflows are configurable',
    '',
    ...paragraphs(configurable.statement),
    configurable.gates,
    '',
    '### What the Engine does for every workflow',
    '',
    'These rules hold for any definition:',
    '',
    ...configurable.engineRules.map((rule) => `- ${rule}`),
    '',
    `The full rules are in \`${sources.definitions}\`; escalation is described in \`${sources.tasks}\`.`,
    '',
    '## Example: the standard workflows',
    '',
    standardWorkflows.note,
    '',
    ...standardWorkflows.workflows.flatMap(workflowSection),
    '### Between the Specification and its Tasks (standard workflows)',
    '',
    ...standardWorkflows.handOffs.map((fact) => `- ${fact.text}`),
    '',
    `Escalation: \`${sources.tasks}\` (section Escalation); attention rules: \`${sources.attention}\`; definition schema: \`${sources.definitions}\`.`,
    '',
    '## Vocabulary',
    '',
    mdTable(
      Object.keys(vocabulary.productFamily[0]),
      vocabulary.productFamily.map((row) => Object.values(row)),
    ),
    '',
    ...vocabulary.namingRules.map((rule) => `- ${rule}`),
    '',
    mdTable(
      Object.keys(vocabulary.workflow[0]),
      vocabulary.workflow.map((row) => Object.values(row)),
    ),
    '',
    mdTable(
      Object.keys(vocabulary.screens[0]),
      vocabulary.screens.map((row) => Object.values(row)),
    ),
    '',
    '## Architecture',
    '',
    architecture.layersNote,
    '',
    ...architecture.layers.map((layer) => `- **${layer.title}:** ${layer.parts.join('; ')}`),
    '',
    'Process boundaries:',
    '',
    ...architecture.processes.map((item) => `- ${item}`),
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

export function registerProductContext(outputs, context) {
  const { data, markdown } = productContext(context);
  outputs.addText('product-context.md', markdown);
  outputs.addText('product-context.json', JSON.stringify(data, null, 2));
}

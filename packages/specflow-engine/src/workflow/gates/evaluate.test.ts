import { describe, expect, it } from 'vitest';

import type { DocumentGate, WorkStep } from '../definitions/model';
import {
  evaluateDocumentGate,
  evaluateDraftsGate,
  exitGatesFor,
  gateScope,
  markdownHeadings,
} from './evaluate';

const gate = (overrides: Partial<DocumentGate> = {}): DocumentGate => ({
  id: 'findings',
  type: 'document',
  documentType: 'research',
  scope: 'subject',
  requiredSections: ['Findings', 'Open questions'],
  ...overrides,
});

const scope = { kind: 'task', specId: 's', taskId: 't' } as const;

describe('markdownHeadings', () => {
  it('reads ATX headings of any level, trimmed and lowercased, outside fenced code', () => {
    const headings = markdownHeadings(
      [
        '# Research  ',
        '##   Open questions ##',
        '```md',
        '## Findings',
        '```',
        '#NoSpace',
        '    ## indented code',
        '~~~',
        '# fenced',
        '~~~',
        '###### *Risks*',
        'Setext',
        '======',
        '### Findings',
      ].join('\r\n'),
    );

    expect([...headings]).toEqual(['research', 'open questions', '*risks*', 'findings']);
  });

  it('keeps a fence open past a fence line with an info string or another character', () => {
    const headings = markdownHeadings(
      ['````', '```js', '~~~~', '## Inside', '````', '## After'].join('\n'),
    );

    expect([...headings]).toEqual(['after']);
  });

  it('ignores front matter and HTML comments', () => {
    const headings = markdownHeadings(
      [
        '---',
        '# not a heading: YAML',
        '---',
        '<!--',
        '## Commented out',
        '-->',
        '<!-- one line --> ',
        '## Kept <!-- inline -->',
      ].join('\n'),
    );

    expect([...headings]).toEqual(['kept <!-- inline -->']);
    // Without a closing line it is not front matter.
    expect([...markdownHeadings('---\n# Title')]).toEqual(['title']);
  });
});

describe('evaluateDocumentGate', () => {
  it('is satisfied by the first document with a file and every section', () => {
    expect(
      evaluateDocumentGate(gate(), scope, [
        { id: 'a', present: true, text: '## Findings\n' },
        { id: 'b', present: true, text: '## Findings\n## open questions\n' },
        { id: 'c', present: true, text: '## Findings\n## Open questions\n' },
      ]),
    ).toEqual({
      id: 'findings',
      type: 'document',
      label: 'A "research" document with Findings, Open questions',
      labelDeclared: false,
      documentType: 'research',
      requiredSections: ['Findings', 'Open questions'],
      scope,
      status: 'satisfied',
      documentId: 'b',
    });
  });

  it.each([
    ['no-document', [], {}],
    ['file-missing', [{ id: 'a', present: false }], {}],
    [
      'sections-missing',
      [
        { id: 'a', present: true },
        { id: 'b', present: true, text: '# Open questions' },
        { id: 'c', present: false },
      ],
      { documentId: 'b', missingSections: ['Findings'] },
    ],
    [
      'unreadable',
      [
        { id: 'a', present: false },
        { id: 'b', present: true, unreadable: true, text: '## Findings\n## Open questions' },
      ],
      { documentId: 'b' },
    ],
  ] as const)('reports %s', (reason, documents, details) => {
    expect(evaluateDocumentGate(gate(), scope, documents)).toMatchObject({
      status: 'unsatisfied',
      reason,
      ...details,
    });
  });

  it('needs only a file without required sections, and keeps a declared label', () => {
    expect(
      evaluateDocumentGate(gate({ requiredSections: [], label: 'Findings written' }), scope, [
        { id: 'pdf', present: true },
      ]),
    ).toMatchObject({ status: 'satisfied', label: 'Findings written', documentId: 'pdf' });
  });
});

describe('a gate on content past its initial content (content: non-baseline)', () => {
  const content = gate({ requiredSections: [], content: 'non-baseline' });

  const architecture = gate({ requiredSections: ['Decision'], content: 'non-baseline' });
  const decided = '# Architecture\n\n## Decision\n\nOne store.\n';

  it('is satisfied by one document that meets every condition, whatever the others hold', () => {
    // architecture.md is written; alternative-architecture.md is still at its initial content.
    expect(
      evaluateDocumentGate(architecture, scope, [
        { id: 'architecture', present: true, text: decided },
        { id: 'alternative-architecture', present: true, text: decided, baseline: true },
      ]),
    ).toMatchObject({ status: 'satisfied', documentId: 'architecture', content: 'non-baseline' });
    expect(
      evaluateDocumentGate(architecture, scope, [
        { id: 'alternative-architecture', present: true, text: decided, baseline: true },
        { id: 'architecture', present: true, text: decided },
      ]),
    ).toMatchObject({ status: 'satisfied', documentId: 'architecture' });
  });

  it('is content-baseline when the only document has the sections but is at its initial content', () => {
    expect(
      evaluateDocumentGate(architecture, scope, [
        { id: 'architecture', present: true, text: decided, baseline: true },
      ]),
    ).toMatchObject({
      status: 'unsatisfied',
      reason: 'content-baseline',
      documentId: 'architecture',
    });
  });

  it('never meets the conditions with two documents: sections in one, written content in another', () => {
    expect(
      evaluateDocumentGate(architecture, scope, [
        { id: 'a', present: true, text: decided, baseline: true },
        { id: 'b', present: true, text: '# Architecture\n\nNo decision yet.\n' },
      ]),
    ).toMatchObject({ status: 'unsatisfied', reason: 'content-baseline', documentId: 'a' });
  });

  it('keeps the other reasons: sections-missing, unreadable, no-document', () => {
    expect(
      evaluateDocumentGate(architecture, scope, [
        { id: 'a', present: true, text: '# A', baseline: true },
      ]),
    ).toMatchObject({ status: 'unsatisfied', reason: 'sections-missing', documentId: 'a' });
    expect(
      evaluateDocumentGate(content, scope, [{ id: 'b', present: true, unreadable: true }]),
    ).toMatchObject({ status: 'unsatisfied', reason: 'unreadable', documentId: 'b' });
    // A readable written document is enough; an unreadable one beside it does not refuse.
    expect(
      evaluateDocumentGate(content, scope, [
        { id: 'b', present: true, unreadable: true },
        { id: 'a', present: true, text: '# A' },
      ]),
    ).toMatchObject({ status: 'satisfied', documentId: 'a' });
    expect(evaluateDocumentGate(content, scope, [])).toMatchObject({ reason: 'no-document' });
  });

  it('changes nothing for a gate that does not declare it', () => {
    expect(
      evaluateDocumentGate(gate({ requiredSections: [] }), scope, [
        { id: 'a', present: true, text: '# A', baseline: true },
      ]),
    ).toEqual({
      id: 'findings',
      type: 'document',
      label: 'A "research" document',
      labelDeclared: false,
      documentType: 'research',
      requiredSections: [],
      scope,
      status: 'satisfied',
      documentId: 'a',
    });
  });
});

describe('a drafts gate', () => {
  const drafts = gate({
    documentType: 'task',
    scope: 'drafts',
    requiredSections: [],
    content: 'non-baseline',
  });

  it('judges each draft alone, naming every failing one, and is satisfied without drafts', () => {
    expect(evaluateDraftsGate(drafts, 's', [])).toMatchObject({
      status: 'satisfied',
      scope: { kind: 'drafts', specId: 's' },
      label: 'Each draft Task has a "task" document, written or its initial content accepted',
    });
    const status = evaluateDraftsGate(drafts, 's', [
      {
        taskId: 'api',
        title: 'API',
        documents: [{ id: 'task', present: true, text: '# API', baseline: true }],
      },
      {
        taskId: 'cli',
        title: 'CLI',
        documents: [{ id: 'task', present: true, text: '# CLI\n\n## Scope' }],
      },
      { taskId: 'ui', title: 'UI', documents: [{ id: 'task', present: false }] },
    ]);
    expect(status).toMatchObject({ status: 'unsatisfied', reason: 'content-baseline' });
    expect(status.documentId).toBeUndefined();
    expect(status.drafts).toEqual([
      { taskId: 'api', title: 'API', documentId: 'task', reason: 'content-baseline' },
      { taskId: 'ui', title: 'UI', reason: 'file-missing' },
    ]);
  });

  it('is satisfied when every draft is', () => {
    expect(
      evaluateDraftsGate(drafts, 's', [
        { taskId: 'api', title: 'API', documents: [{ id: 'task', present: true, text: '# API' }] },
      ]),
    ).toMatchObject({ status: 'satisfied' });
    expect(
      evaluateDraftsGate(drafts, 's', [
        { taskId: 'api', title: 'API', documents: [{ id: 'task', present: true, text: '# API' }] },
      ]).drafts,
    ).toBeUndefined();
  });
});

describe('gate scope and applicability', () => {
  it('looks in the Task or the Specification', () => {
    const subject = { kind: 'task', specId: 's', taskId: 't' } as const;
    expect(gateScope(subject, gate())).toEqual(scope);
    expect(gateScope(subject, gate({ scope: 'specification' }))).toEqual({
      kind: 'specification',
      specId: 's',
    });
    expect(gateScope({ kind: 'specification', specId: 's' }, gate())).toEqual({
      kind: 'specification',
      specId: 's',
    });
  });

  it('applies an exit gate with `when` only to the transitions of those results', () => {
    const step = {
      annotations: {
        interaction: 'autonomous',
        exitGates: [
          { ...gate(), id: 'always' },
          { ...gate(), id: 'on-pass', when: ['pass'] },
        ],
      },
    } as unknown as WorkStep;

    expect(exitGatesFor(step, 'pass').map((entry) => entry.id)).toEqual(['always', 'on-pass']);
    expect(exitGatesFor(step, 'fail').map((entry) => entry.id)).toEqual(['always']);
    expect(exitGatesFor(step, undefined).map((entry) => entry.id)).toEqual(['always']);
  });
});

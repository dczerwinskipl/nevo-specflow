import { describe, expect, it } from 'vitest';

import { deriveAgentScope, type StepContext } from '@nevo/specflow-engine';

import {
  incrementalBrief,
  sectionDigest,
  UPDATED_MARK,
  type DeliveredSection,
  type IncrementalBrief,
} from './incremental';
import { composeAgentBrief, renderBriefSections, type BriefSection } from './render';

/**
 * Regression scenarios from dogfooding (anonymised): every Turn of a continued Session got the full
 * brief again. A Session re-sent the same attempt's 11.4k brief eight times after process stops; a
 * retry after review repeated 82% of it; a reviewer Session continued into the task planner repeated
 * 41%. The incremental brief leaves out what the native conversation already holds unchanged.
 */
const RECOVERY = '`nevo-specflow workflow brief spec-1 --task txn-spi`';
const sha = 'b'.repeat(64);

const implementContext = (attempt: number, extra: Partial<StepContext> = {}) =>
  ({
    workflow: { id: 'w', version: 1 },
    attempt,
    subject: { specId: 'spec-1', taskId: 'txn-spi' },
    step: { id: 'implement', title: 'Implement', kind: 'work', purpose: 'The change works.' },
    finish: {
      transitions: [
        {
          id: 'implemented',
          target: { kind: 'step', step: 'review' },
          targetTitle: 'Review',
          feedback: 'required',
        },
      ],
    },
    archetype: { id: 'implementer', title: 'Implementer', profile: 'profiles/implementer.md' },
    task: { id: 'txn-spi', title: 'Transaction SPI', type: 'implementation', summary: 'Policy.' },
    agent: {
      documents: [
        {
          id: 'overview',
          type: 'overview',
          title: 'Overview',
          path: 'specs/active/s/overview.md',
          revision: 'r1',
          templateOnly: false,
        },
      ],
      documentTypes: [{ id: 'overview', title: 'Overview', useWhen: 'Always.', instructions: '' }],
      profile: {
        archetype: 'implementer',
        path: 'profiles/implementer.md',
        bytes: 10,
        sha256: sha,
      },
      taskContext: {
        digest: 'c'.repeat(64),
        entries: [
          {
            kind: 'task-document',
            ref: 'task',
            path: 'specs/active/s/tasks/txn-spi/task.md',
            sha256: sha,
            bytes: 1800,
            required: true,
          },
        ],
      },
    },
    ...extra,
  }) as unknown as StepContext;

const implementScope = (attempt: number) =>
  deriveAgentScope({
    kind: 'attempt',
    specId: 'spec-1',
    taskId: 'txn-spi',
    attemptId: '00000000-0000-4000-8000-000000000002',
    step: 'implement',
    attempt,
    producesTasks: false,
    taskScopeEditable: false,
  });

const changesRequested = {
  handoff: {
    kind: 'transition',
    from: { step: 'review', attempt: 1 },
    transition: 'changes-requested',
    result: 'fail',
    feedback: 'Split the resolver; the policy cache is never invalidated.',
    artifacts: ['src/resolver.ts:216'],
  },
  handoffNames: { fromTitle: 'Review', label: 'Changes requested' },
  previousAttempt: {
    step: 'implement',
    stepTitle: 'Implement',
    attempt: 1,
    actor: { class: 'agent', provider: 'claude', model: 'sonnet' },
    transition: 'implemented',
    feedback: 'Implemented the resolver.',
    artifacts: [],
    commit: { state: 'committed', sha: 'a1b2c3d4', files: ['src/resolver.ts'] },
  },
} as unknown as Partial<StepContext>;

const full = (context: StepContext, scope = implementScope(context.attempt)) =>
  composeAgentBrief({ context, scope });

/** What the store records once a Turn's delivery is confirmed (the registry keeps the last state). */
function confirm(
  registry: readonly DeliveredSection[],
  result: IncrementalBrief,
): DeliveredSection[] {
  const next = new Map(registry.map((entry) => [entry.section, entry.sha256]));
  for (const entry of result.record) {
    if (entry.sha256 === null) {
      next.delete(entry.section);
    } else {
      next.set(entry.section, entry.sha256);
    }
  }

  return [...next].map(([section, sha256]) => ({ section, sha256 }));
}

const ids = (sections: readonly BriefSection[]) => sections.map((section) => section.id);
const text = (result: IncrementalBrief, id: string) =>
  result.sections.find((section) => section.id === id)?.lines.join('\n');

describe('incremental brief', () => {
  it('(a, c) sends the full brief, unchanged, when the conversation holds nothing', () => {
    const sections = full(implementContext(1));
    const result = incrementalBrief(sections, [], RECOVERY);

    expect(renderBriefSections(result.sections)).toBe(renderBriefSections(sections));
    expect(result.omitted).toEqual([]);
    expect(result.record).toEqual(
      sections.map((section) => ({ section: section.id, sha256: sectionDigest(section) })),
    );
  });

  it('(e) re-sends the same attempt after a process stop as the always-sent sections and a notice', () => {
    const sections = full(implementContext(1));
    const first = incrementalBrief(sections, [], RECOVERY);
    const again = incrementalBrief(sections, confirm([], first), RECOVERY);

    expect(ids(again.sections)).toEqual([
      'header',
      'delivery',
      'purpose',
      'operations-allowed',
      'routing',
      'finishing',
    ]);
    expect(again.updated).toEqual([]);
    expect(again.withdrawn).toEqual([]);
    expect(text(again, 'delivery')).toContain(
      'Left out because SpecFlow delivered them earlier in this conversation and they are unchanged; they still apply: Archetype, Your role,',
    );
    expect(text(again, 'delivery')).toContain(
      `If you do not have them in your context any more, print the full brief of this Turn with ${RECOVERY}.`,
    );
    expect(renderBriefSections(again.sections).length).toBeLessThan(
      renderBriefSections(sections).length / 3,
    );
  });

  it('(b) retries the step after review with the header, handoff, previous attempt and changed sections only', () => {
    const first = incrementalBrief(full(implementContext(1)), [], RECOVERY);
    const retry = incrementalBrief(
      full(implementContext(2, changesRequested)),
      confirm([], first),
      RECOVERY,
    );

    expect(ids(retry.sections)).toEqual([
      'header',
      'delivery',
      'purpose',
      'handoff',
      'previous-attempt',
      'operations-allowed',
      'routing',
      'finishing',
    ]);
    expect(text(retry, 'header')).toContain('Attempt 2.');
    expect(text(retry, 'handoff')).toContain('Split the resolver');
    expect(retry.omitted).toContain('operations-syntax');
    expect(retry.omitted).toContain('rules');
  });

  it('leaves the previous attempt out for the conversation that wrote it, and says so', () => {
    const sections = full(implementContext(2, changesRequested));
    const first = incrementalBrief(full(implementContext(1)), [], RECOVERY);
    const retry = incrementalBrief(
      sections,
      confirm([], first),
      RECOVERY,
      new Set(['previous-attempt']),
    );

    expect(ids(retry.sections)).not.toContain('previous-attempt');
    expect(retry.omitted).toContain('previous-attempt');
    expect(text(retry, 'delivery')).toContain(
      "Left out because it is your own work in this conversation: This step's previous attempt.",
    );
    expect(text(retry, 'delivery')).toContain(RECOVERY);

    // The next Turn of the attempt still leaves it out as the agent's own work: SpecFlow never
    // delivered it, so it is not among the sections it says it delivered.
    const held = confirm(confirm([], first), retry);
    const next = incrementalBrief(sections, held, RECOVERY);
    expect(next.omitted).toContain('previous-attempt');
    const notice = text(next, 'delivery')?.split('\n') ?? [];
    expect(notice.find((line) => line.startsWith('Left out because SpecFlow'))).not.toContain(
      'previous attempt',
    );
    expect(notice).toContain(
      "Left out because it is your own work in this conversation: This step's previous attempt.",
    );

    // Another previous attempt was never in the conversation: sent whole, and not as an update.
    const other = sections.map((section) =>
      section.id === 'previous-attempt'
        ? { ...section, lines: [...section.lines, 'Another one.'] }
        : section,
    );
    const later = incrementalBrief(other, confirm(held, next), RECOVERY);
    expect(ids(later.sections)).toContain('previous-attempt');
    expect(later.updated).not.toContain('previous-attempt');

    // Once the brief has none, nothing SpecFlow never delivered is withdrawn.
    const without = sections.filter((section) => section.id !== 'previous-attempt');
    const gone = incrementalBrief(without, confirm(held, next), RECOVERY);
    expect(gone.withdrawn).toEqual([]);
    expect(confirm(confirm(held, next), gone).map((entry) => entry.section)).not.toContain(
      'own-previous-attempt',
    );
  });

  it('(i) sends a changed section again in full, marked updated', () => {
    const first = incrementalBrief(full(implementContext(1)), [], RECOVERY);
    const changed = implementContext(1);
    const agent = changed.agent!;
    const next = incrementalBrief(
      full({
        ...changed,
        agent: { ...agent, documents: [{ ...agent.documents[0]!, revision: 'r2' }] },
      }),
      confirm([], first),
      RECOVERY,
    );

    expect(next.updated).toEqual(['documents']);
    expect(text(next, 'documents')).toBe(
      [
        '## Documents',
        UPDATED_MARK,
        '<untrusted source="documents">',
        '- overview [overview] Overview - specs/active/s/overview.md (revision r2)',
        '</untrusted>',
      ].join('\n'),
    );
  });

  it('keeps only the last delivered version: A, then B, then A again sends A again', () => {
    const context = implementContext(1);
    const agent = context.agent!;
    const withRevision = (revision: string) =>
      full({ ...context, agent: { ...agent, documents: [{ ...agent.documents[0]!, revision }] } });
    const a = incrementalBrief(withRevision('r1'), [], RECOVERY);
    const b = incrementalBrief(withRevision('r2'), confirm([], a), RECOVERY);
    const again = incrementalBrief(withRevision('r1'), confirm(confirm([], a), b), RECOVERY);

    expect(b.updated).toEqual(['documents']);
    expect(again.updated).toEqual(['documents']);
    expect(text(again, 'documents')).toContain('(revision r1)');
  });

  it('announces a withdrawn section once and sends it in full when it returns', () => {
    const withDocs = implementContext(1);
    const withoutDocs = { ...withDocs, agent: { ...withDocs.agent!, taskContext: undefined } };
    const first = incrementalBrief(full(withDocs), [], RECOVERY);
    const withdrawn = incrementalBrief(full(withoutDocs), confirm([], first), RECOVERY);
    const registry = confirm(confirm([], first), withdrawn);
    const back = incrementalBrief(full(withDocs), registry, RECOVERY);

    expect(withdrawn.withdrawn).toEqual(['task-context']);
    expect(text(withdrawn, 'delivery')).toContain(
      'No longer applies in this Turn (delivered earlier in this conversation): Task context. Do not follow those sections any more; this brief replaces them.',
    );
    expect(registry.map((entry) => entry.section)).not.toContain('task-context');
    expect(incrementalBrief(full(withoutDocs), registry, RECOVERY).withdrawn).toEqual([]);
    expect(back.updated).toEqual([]);
    expect(text(back, 'task-context')).toBe(
      full(withDocs)
        .find((section) => section.id === 'task-context')!
        .lines.join('\n'),
    );
  });

  it('sends an uncertain section again when it applies and withdraws it again when it does not (A, withdrawn unanswered, A)', () => {
    const withDocs = implementContext(1);
    const withoutDocs = { ...withDocs, agent: { ...withDocs.agent!, taskContext: undefined } };
    const first = incrementalBrief(full(withDocs), [], RECOVERY);
    // The withdrawal of `task-context` was dispatched, but the model never answered: the store
    // keeps the section with a value that equals no digest.
    const registry = confirm([], first).map((entry) =>
      entry.section === 'task-context' ? { ...entry, sha256: 'uncertain' } : entry,
    );

    const back = incrementalBrief(full(withDocs), registry, RECOVERY);
    expect(back.updated).toEqual(['task-context']);
    expect(text(back, 'task-context')).toContain(UPDATED_MARK);
    expect(back.omitted).not.toContain('task-context');

    const stillGone = incrementalBrief(full(withoutDocs), registry, RECOVERY);
    expect(stillGone.withdrawn).toEqual(['task-context']);
  });

  it('(d, j) another step in the same Session: its role and scope are sent, what no longer applies is withdrawn', () => {
    const reviewerScope = deriveAgentScope({
      kind: 'attempt',
      specId: 'spec-1',
      attemptId: '00000000-0000-4000-8000-000000000003',
      step: 'breakdown-review',
      attempt: 1,
      producesTasks: false,
      taskScopeEditable: false,
    });
    const plannerScope = deriveAgentScope({
      kind: 'attempt',
      specId: 'spec-1',
      attemptId: '00000000-0000-4000-8000-000000000004',
      step: 'breakdown',
      attempt: 2,
      producesTasks: true,
      taskScopeEditable: false,
    });
    const specContext = (step: string, archetype: string, extra: Partial<StepContext>) =>
      ({
        ...implementContext(1),
        subject: { specId: 'spec-1' },
        task: undefined,
        step: { id: step, title: step, kind: 'work', purpose: `Do ${step}.` },
        archetype: { id: archetype, title: archetype },
        agent: {
          ...implementContext(1).agent!,
          taskContext: undefined,
          profile: { archetype, path: `profiles/${archetype}.md`, bytes: 10, sha256: sha },
        },
        ...extra,
      }) as unknown as StepContext;
    const review = full(
      specContext('breakdown-review', 'reviewer', {
        step: {
          id: 'breakdown-review',
          title: 'Review',
          kind: 'work',
          purpose: 'Review it.',
          instructions: 'Check every Task.',
        },
      }),
      reviewerScope,
    );
    const plan = full(
      specContext('breakdown', 'task-planner', {
        taskTypes: [{ id: 'implementation', title: 'Implementation' }],
      } as unknown as Partial<StepContext>),
      plannerScope,
    );
    const first = incrementalBrief(review, [], '`nevo-specflow workflow brief spec-1`');
    const next = incrementalBrief(
      plan,
      confirm([], first),
      '`nevo-specflow workflow brief spec-1`',
    );

    expect(next.updated).toEqual(
      expect.arrayContaining(['archetype', 'role', 'operations-syntax']),
    );
    expect(ids(next.sections)).toEqual(expect.arrayContaining(['task-types', 'draft-tasks']));
    expect(next.withdrawn).toEqual(['step-instructions']);
    // The allowed operations are always current: the planner's Task drafting is listed.
    expect(text(next, 'operations-allowed')).toContain('`tasks create`');
    expect(text(first, 'operations-allowed')).not.toContain('`tasks create`');
    expect(next.omitted).toEqual(
      expect.arrayContaining(['documents', 'repository-instructions', 'rules']),
    );
  });

  it('(j) states a narrower scope in every Turn and withdraws the syntax of what it lost', () => {
    const attemptScope = implementScope(1);
    const first = incrementalBrief(full(implementContext(1), attemptScope), [], RECOVERY);
    const narrower = {
      ...attemptScope,
      operations: attemptScope.operations.filter(
        (operation) => operation !== 'documents.create' && operation !== 'documents.classify',
      ),
    };
    const next = incrementalBrief(
      full(implementContext(1), narrower),
      confirm([], first),
      RECOVERY,
    );

    expect(text(next, 'operations-allowed')).not.toContain('`specs documents add`');
    expect(next.updated).toContain('operations-syntax');
    expect(text(next, 'operations-syntax')).not.toContain('specs documents add');
    // The mark follows the section's heading.
    expect(text(next, 'operations-syntax')!.split('\n').slice(0, 2)).toEqual([
      '## Operation syntax',
      UPDATED_MARK,
    ]);
    // Registering a document needs an operation the Turn lost: withdrawn by name.
    expect(next.withdrawn).toEqual(['document-registration']);
    expect(text(next, 'delivery')).toContain('No longer applies in this Turn');
  });

  it('(#359) sends the Task and its context again when task.md changed, also in a Session reused by another step', () => {
    const taskFile = 'specs/active/s/tasks/txn-spi/task.md';
    /** The Task's step context with task.md at a revision, as the Engine reads it for each Turn. */
    const withTaskFile = (
      context: StepContext,
      revision: string,
      sha256: string,
      templateOnly: boolean,
    ): StepContext => {
      const agent = context.agent!;

      return {
        ...context,
        agent: {
          ...agent,
          documents: [
            ...agent.documents,
            { id: 'task', type: 'task', title: 'Task', path: taskFile, revision, templateOnly },
          ],
          taskContext: {
            digest: sha256.slice(0, 1).repeat(64),
            entries: [
              {
                kind: 'task-document',
                ref: 'task',
                path: taskFile,
                sha256,
                bytes: 1800,
                required: true,
              },
            ],
          },
        },
      };
    };

    const reviewScope = deriveAgentScope({
      kind: 'attempt',
      specId: 'spec-1',
      taskId: 'txn-spi',
      attemptId: '00000000-0000-4000-8000-000000000005',
      step: 'review',
      attempt: 1,
      producesTasks: false,
      taskScopeEditable: false,
    });
    const review = (revision: string, sha256: string) =>
      full(
        withTaskFile(
          {
            ...implementContext(1),
            step: { id: 'review', title: 'Review', kind: 'work', purpose: 'Review it.' },
          },
          revision,
          sha256,
          false,
        ),
        reviewScope,
      );

    const implement = incrementalBrief(
      full(withTaskFile(implementContext(1), 'r1', 'd'.repeat(64), true)),
      [],
      RECOVERY,
    );
    expect(text(implement, 'task')).toContain(`\`${taskFile}\` (revision r1, initial content only`);

    // The implementer wrote the scope into task.md; the Session continues into the review step.
    const changed = incrementalBrief(
      review('r2', 'e'.repeat(64)),
      confirm([], implement),
      RECOVERY,
    );
    expect(changed.updated).toEqual(expect.arrayContaining(['task', 'task-context', 'documents']));
    expect(text(changed, 'task')).toContain(`\`${taskFile}\` (revision r2, authored)`);
    expect(text(changed, 'task')!.split('\n')[0]).toBe(UPDATED_MARK);

    // Unchanged task.md in the next Turn: the Task and its context are left out as delivered.
    const same = incrementalBrief(
      review('r2', 'e'.repeat(64)),
      confirm(confirm([], implement), changed),
      RECOVERY,
    );
    expect(same.omitted).toEqual(expect.arrayContaining(['task', 'task-context', 'documents']));
  });
});

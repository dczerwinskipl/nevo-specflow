import type {
  AbandonSpecificationResult,
  ActionProjection,
  FinishStepResult,
  StartResult,
} from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import {
  abandonKeepsLines,
  securedWorkLines,
  abandonLines,
  proposalLines,
  actionLines,
  gateLine,
  confirmLines,
  contextLines,
  exitLines,
  finishLines,
  positionLine,
  postActionLines,
  rejectLines,
  withdrawLines,
  startLines,
} from './present';

const subject = { kind: 'task', specId: 'spec', taskId: 'build' } as const;

describe('actionLines', () => {
  it('lists a first start with the pin the owner confirms', () => {
    const projection = {
      subject,
      workflow: { workflowId: 'task-standard', version: 1, revision: 'r1', title: 'Standard' },
      position: {
        kind: 'not-started',
        preview: {
          workflowId: 'task-standard',
          version: 1,
          revision: 'r1',
          title: 'Standard',
          firstStep: 'implement',
        },
        next: {
          step: { id: 'implement' },
          human: true,
          agent: {
            kind: 'available',
            launch: {
              archetype: 'implementer',
              provider: 'claude',
              model: 'claude-sonnet-5-5',
              session: { mode: 'fresh' },
            },
          },
        },
      },
      actions: { start: { step: 'implement', firstStart: true, expectedWorkflowRevision: 'r1' } },
    } as unknown as ActionProjection;

    expect(actionLines(projection)).toEqual([
      'Task build',
      'Workflow: task-standard (revision r1)',
      'State: not started; a first start pins task-standard (revision r1)',
      'Next step: implement',
      'Who acts: the owner takes the actions below; an agent only proposes the result of its own attempt.',
      'Start with an agent: Run with agent in the app (the provider and uncommitted files are checked then, not here)',
      'Action: start "implement" (--expected-workflow-revision r1)',
    ]);
  });

  it('lists each finish transition with its result and required feedback', () => {
    const projection = {
      subject,
      position: {
        kind: 'active',
        step: { id: 'review' },
        attempt: { number: 2, startedAt: 'now', actor: { class: 'human', details: {} } },
      },
      actions: {
        finish: {
          step: 'review',
          attempt: 2,
          transitions: [
            { id: 'approved', result: 'pass', feedback: 'optional' },
            { id: 'changes-requested', result: 'fail', feedback: 'required' },
          ],
        },
      },
    } as unknown as ActionProjection;

    const lines = actionLines(projection);
    expect(lines).toContain('Action: finish "review" attempt 2 --result pass (approved)');
    expect(lines).toContain(
      'Action: finish "review" attempt 2 --result fail (changes-requested, feedback required)',
    );
  });

  it('shows the result taken without --result and an escalation that is only taken by name', () => {
    const projection = {
      subject,
      position: {
        kind: 'active',
        step: { id: 'implement' },
        attempt: { number: 1, startedAt: 'now', actor: { class: 'human', details: {} } },
      },
      actions: {
        finish: {
          step: 'implement',
          attempt: 1,
          transitions: [
            {
              id: 'implemented',
              result: 'done',
              targetTitle: 'Review',
              feedback: 'optional',
              withoutResult: true,
            },
            {
              id: 'blocked-by-specification',
              result: 'needs-spec-change',
              targetTitle: 'Implement',
              feedback: 'required',
              escalates: true,
            },
          ],
        },
      },
    } as unknown as ActionProjection;

    const lines = actionLines(projection);
    expect(lines).toContain(
      'Action: finish "implement" attempt 1 (implemented, to Review, or --result done)',
    );
    expect(lines).toContain(
      'Action: finish "implement" attempt 1 --result needs-spec-change (blocked-by-specification, escalates to the Specification, feedback required)',
    );
  });

  it('names steps by title and id, and where a transition and a return lead', () => {
    const projection = {
      subject,
      position: {
        kind: 'active',
        step: { id: 'implement', title: 'Implement' },
        attempt: { number: 1, startedAt: 'now', actor: { class: 'human', details: {} } },
      },
      actions: {
        finish: {
          step: 'implement',
          attempt: 1,
          transitions: [{ id: 'implemented', targetTitle: 'Review', feedback: 'optional' }],
        },
        return: {
          targets: [{ step: 'implement', title: 'Implement', feedback: 'required' }],
        },
      },
    } as unknown as ActionProjection;

    expect(actionLines(projection)).toEqual([
      'Task build',
      'State: active on Implement (implement) (attempt 1)',
      'Worked by: human',
      'Who acts: the owner takes the actions below; an agent only proposes the result of its own attempt.',
      'Action: finish "implement" attempt 1 (implemented, to Review)',
      'Action: return to Implement (implement) (reason required)',
    ]);
  });

  it('lists the gates of a finish transition under it', () => {
    const projection = {
      subject,
      position: {
        kind: 'active',
        step: { id: 'implement' },
        attempt: { number: 1, startedAt: 'now', actor: { class: 'human', details: {} } },
      },
      actions: {
        finish: {
          step: 'implement',
          attempt: 1,
          transitions: [
            {
              id: 'implemented',
              feedback: 'optional',
              unavailable: 'gate-unsatisfied',
              gates: [
                {
                  id: 'findings',
                  type: 'document',
                  label: 'Findings written',
                  documentType: 'research',
                  scope: { kind: 'task', specId: 'spec', taskId: 'build' },
                  status: 'unsatisfied',
                  reason: 'sections-missing',
                  documentId: 'notes',
                  missingSections: ['Findings'],
                },
                {
                  id: 'notes',
                  type: 'notes',
                  label: 'No agent note about the whole Specification is open',
                  labelDeclared: false,
                  noteScope: 'specification',
                  scope: { kind: 'specification', specId: 'spec' },
                  status: 'unsatisfied',
                  openCount: 3,
                  notes: [
                    { noteId: 'n-1', kind: 'issue', title: 'One' },
                    { noteId: 'n-2', kind: 'idea', title: 'Two' },
                  ],
                },
              ],
            },
          ],
        },
      },
    } as unknown as ActionProjection;

    expect(actionLines(projection).slice(-3)).toEqual([
      'Action: finish "implement" attempt 1 (implemented, unavailable: gate-unsatisfied)',
      '  [ ] gate findings: Findings written, research in Task build (document notes lacks: Findings)',
      '  [ ] gate notes: No agent note about the whole Specification is open (3 open: n-1, n-2 and 1 more; see notes list --status open --specification)',
    ]);
  });

  it('names the note files a notes gate cannot read', () => {
    const gate = {
      id: 'notes',
      type: 'notes',
      label: 'Notes handled',
      labelDeclared: true,
      noteScope: 'all',
      scope: { kind: 'specification', specId: 'spec' },
      status: 'unsatisfied',
      openCount: 0,
      unreadable: ['docs/specs/one/.execution/notes/n-1.yaml'],
    } as const;

    expect(gateLine({ ...gate, notes: [] })).toBe(
      '[ ] gate notes: Notes handled (cannot read docs/specs/one/.execution/notes/n-1.yaml)',
    );
  });

  it('names the open Tasks under a completing transition they refuse', () => {
    const projection = {
      subject,
      position: {
        kind: 'active',
        step: { id: 'acceptance' },
        attempt: { number: 1, startedAt: 'now', actor: { class: 'human', details: {} } },
      },
      actions: {
        finish: {
          step: 'acceptance',
          attempt: 1,
          transitions: [
            {
              id: 'accepted',
              feedback: 'optional',
              unavailable: 'tasks-open',
              openTasks: [
                { taskId: 'api', cause: 'active' },
                { taskId: 'screen', cause: 'waiting' },
              ],
            },
          ],
        },
      },
    } as unknown as ActionProjection;

    expect(actionLines(projection).slice(-4)).toEqual([
      'Action: finish "acceptance" attempt 1 (accepted, unavailable: tasks-open)',
      '  open task api: active',
      '  open task screen: waiting',
      '  hint: finish or cancel these Tasks first, or finish with --task-decisions-file cancelling them (the finish then completes)',
    ]);
  });
});

describe('who may act, and why an action is unavailable', () => {
  const spec = { kind: 'specification', specId: 'spec' } as const;
  const waitStep = { step: { id: 'review' }, human: true, agent: { kind: 'available' } } as const;
  const allowed = { kind: 'allowed' } as const;
  const no = (reason: string) => ({ kind: 'unavailable', reason }) as const;

  it('says why each unavailable Task action is refused', () => {
    const lines = actionLines({
      subject,
      position: { kind: 'ready', next: waitStep },
      actions: { start: { step: 'review', firstStart: false } },
      task: {
        approve: no('status'),
        hold: allowed,
        resume: no('status'),
        cancel: no('attempt-commit'),
        remove: no('started'),
      },
    } as unknown as ActionProjection);

    expect(lines.slice(-5)).toEqual([
      'Task actions: hold',
      '  approve unavailable: the status of the Task does not allow it',
      '  resume unavailable: the status of the Task does not allow it',
      "  cancel unavailable: the commit of an agent's work has not run: retry it first",
      '  remove unavailable: the Task has started: cancel it instead',
    ]);
  });

  it('says that a held suspension keeps the start, the return and the Task actions closed', () => {
    const unavailable = { reason: 'held-suspension' };
    const lines = actionLines({
      subject,
      position: { kind: 'ready', next: waitStep },
      heldSuspension: {
        step: 'review',
        stepTitle: 'Review',
        attempt: 1,
        transition: { id: 'blocked' },
        paths: [],
        count: 0,
        confirmsDigest: 'd',
        findings: [
          { id: 'F1', change: 'addressed', text: 'Added a guard.' },
          { id: 'F2', change: 'raised', place: 'a.ts', severity: 'minor', text: 'Misleads.' },
        ],
      },
      actions: {
        start: { step: 'review', firstStart: false, unavailable },
        return: { targets: [{ step: 'implement', feedback: 'required' }], unavailable },
      },
      task: {
        approve: no('status'),
        hold: no('active-attempt'),
        resume: no('status'),
        cancel: no('active-attempt'),
        remove: no('started'),
      },
    } as unknown as ActionProjection);

    expect(lines).toContain(
      'Unavailable: start "review": an agent\'s suspension waits for the owner (held-suspension): confirm or reject it first',
    );
    expect(lines).toContain(
      "  hold unavailable: the agent's suspension waits: confirm or reject it first",
    );
    const also = lines.indexOf('Confirm also applies to the findings:');
    expect(lines.slice(also, also + 4)).toEqual([
      'Confirm also applies to the findings:',
      '  F1 addressed: Added a guard.',
      '  F2 new, minor, a.ts: Misleads.',
      expect.stringContaining('Action: confirm "review"'),
    ]);
    expect(lines.filter((line) => line.startsWith('Action: start'))).toEqual([]);
    expect(lines.filter((line) => line.startsWith('Action: return'))).toEqual([]);
  });

  const undecided = {
    subject: spec,
    position: {
      kind: 'active',
      step: { id: 'breakdown-review' },
      attempt: { number: 1, startedAt: 'now', actor: { class: 'human', details: {} } },
    },
    actions: {
      finish: {
        step: 'breakdown-review',
        attempt: 1,
        transitions: [
          {
            id: 'approved',
            feedback: 'optional',
            unavailable: 'tasks-undecided',
            resolvableByFinish: true,
            undecidedTasks: [
              { taskId: 'api', cause: 'draft', settledBy: ['approve', 'cancel'] },
              { taskId: 'screen', cause: 'escalated', settledBy: ['resume', 'cancel'] },
            ],
          },
        ],
      },
    },
  };

  it('names the undecided Tasks under the finish that enters a wait step', () => {
    expect(actionLines(undecided as unknown as ActionProjection).slice(-4)).toEqual([
      'Action: finish "breakdown-review" attempt 1 (approved, unavailable: tasks-undecided)',
      '  undecided task api: draft (approve it, cancel it)',
      '  undecided task screen: escalated (resume it, cancel it)',
      '  hint: decide these Tasks first (tasks status), or finish with --task-decisions-file carrying the decisions',
    ]);
  });

  it('keeps Reject and explains Confirm when the proposed result cannot enter its wait step', () => {
    const lines = actionLines({
      subject: spec,
      position: {
        kind: 'awaiting-confirmation',
        step: { id: 'breakdown-review' },
        attempt: { number: 1, startedAt: 'then', endedAt: 'now', actor: { class: 'agent' } },
        proposal: { transition: { id: 'approved', feedback: 'optional' }, artifacts: [] },
        confirms: {},
      },
      actions: {
        confirm: {
          step: 'breakdown-review',
          attempt: 1,
          unavailable: {
            reason: 'tasks-undecided',
            undecidedTasks: [{ taskId: 'api', cause: 'draft', settledBy: ['approve'] }],
          },
        },
        reject: { step: 'breakdown-review', attempt: 1 },
      },
    } as unknown as ActionProjection);

    expect(lines).toContain('  undecided task api: draft (approve it)');
    expect(lines.filter((line) => line.startsWith('Action: confirm'))).toEqual([]);
    expect(lines).toContain('Action: reject "breakdown-review" attempt 1 --feedback <text>');
  });

  it('offers no Confirm of a result whose Task decisions no longer apply', () => {
    const lines = actionLines({
      subject: { kind: 'specification', specId: 'spec' },
      position: { kind: 'ready', next: { step: { id: 'breakdown' } } },
      actions: {
        confirm: {
          step: 'breakdown',
          attempt: 2,
          unavailable: {
            reason: 'task-decisions-conflict',
            conflictingDecisions: [
              { taskId: 'api', status: 'ready', current: 'cancelled', cause: 'status' },
              { taskId: 'web', status: 'ready', current: 'on-hold', cause: 'held-again' },
            ],
          },
        },
        reject: { step: 'breakdown', attempt: 2 },
      },
    } as unknown as ActionProjection);

    expect(lines).toContain(
      '  conflicting decision api: cancelled → ready (its status does not allow it)',
    );
    expect(lines).toContain(
      '  conflicting decision web: on-hold → ready (it was put on hold again after the result)',
    );
    expect(lines.filter((line) => line.startsWith('Action: confirm'))).toEqual([]);
    expect(lines).toContain('Action: reject "breakdown" attempt 2 --feedback <text>');
  });

  it('tells an agent what it may do itself, by the scope of its Turn', () => {
    const own = {
      kind: 'attempt',
      specId: 'spec',
      attempt: { step: 'breakdown-review', attempt: 2 },
      operations: ['workflow.finish'],
    };
    const read = (scope: object | undefined) =>
      actionLines(undecided as unknown as ActionProjection, {
        kind: 'agent',
        scope: scope as never,
      }).join('\n');

    expect(read(own)).toContain('you cannot run them in this Turn');
    expect(read(own)).toContain('workflow finish spec --step breakdown-review --attempt 2');
    expect(read(own)).toContain('--task-decisions-file <file> with a list of');
    expect(read({ ...own, taskId: 'api' })).not.toContain('You may also propose');
    expect(read(undefined)).not.toContain('You may');
  });
});

describe('startLines', () => {
  it('says before the work that a step producing Tasks finishes with all its drafts', () => {
    const result = {
      kind: 'started',
      subject: { kind: 'specification', specId: 'spec' },
      context: {
        step: { id: 'breakdown', title: 'Break the solution down', purpose: 'Draft Tasks.' },
        attempt: 2,
        finish: {
          transitions: [{ id: 'proposed', feedback: 'optional', targetTitle: 'Review' }],
          tasks: { rule: 'List every draft Task.' },
        },
      },
    } as unknown as StartResult;

    expect(startLines(result).at(-1)).toBe(
      'Finish needs: --tasks-file <path>. List every draft Task.',
    );
  });

  it("states the step's drafts gates as the brief does: a Task only the list creates does not pass", () => {
    const result = {
      kind: 'started',
      subject: { kind: 'specification', specId: 'spec' },
      context: {
        step: { id: 'breakdown', title: 'Break the solution down', purpose: 'Draft Tasks.' },
        attempt: 1,
        finish: {
          transitions: [{ id: 'proposed', feedback: 'optional' }],
          tasks: {
            rule: 'List every draft Task.',
            draftGates: [
              {
                label: "Each draft Task's task.md is written, or its initial content accepted",
                documentType: 'task',
                requiredSections: [],
                content: 'non-baseline',
              },
            ],
          },
        },
      },
    } as unknown as StartResult;

    expect(startLines(result).slice(-4)).toEqual([
      'Finish needs: --tasks-file <path>. List every draft Task.',
      'This step finishes only when each draft Task it leaves meets these conditions; otherwise the finish is refused, nothing of it is applied, and the refusal names the Tasks to fix:',
      "- Each draft Task's task.md is written, or its initial content accepted.",
      'A Task that only the `--tasks-file` creates gets just the generated `task.md`, which does not count as written. An agent planner creates such a draft first (`tasks create --content-file`, or write or accept its `task.md`) and then lists it; an owner adds Tasks by hand (New task or `tasks create`) and leaves them out of the `--tasks-file` list, as Tasks created by hand are not judged.',
    ]);
  });
});

describe('finishLines', () => {
  it('says when a finish was a replay and what follows', () => {
    const result = {
      subject,
      transition: 'implemented',
      position: { state: 'ready', step: 'review' },
      continuation: { kind: 'attention', step: 'review', reason: 'owner-action' },
      createdTasks: [],
      replayed: true,
    } as unknown as FinishStepResult;

    expect(finishLines(result)).toEqual([
      'Already finished: Task build via "implemented"',
      'Position: ready to start "review"',
      'Next: needs the owner: "review" (owner-action)',
    ]);
  });

  it('shows a post action that failed', () => {
    const result = {
      subject,
      transition: 'implemented',
      position: { state: 'ready', step: 'review' },
      continuation: { kind: 'none', reason: 'on-hold' },
      createdTasks: [],
      postActions: [
        {
          action: 'commit-execution-state',
          status: 'failed',
          code: 'MANUAL_COMMIT_CONFLICT',
          message: 'A path was edited.',
        },
      ],
    } as unknown as FinishStepResult;

    expect(finishLines(result).at(-1)).toBe(
      'Post action commit-execution-state failed: MANUAL_COMMIT_CONFLICT A path was edited.',
    );
  });

  it('shows the workflow state a commit left uncommitted because it was edited', () => {
    const result = {
      subject,
      transition: 'implemented',
      position: { state: 'ready', step: 'review' },
      continuation: { kind: 'none', reason: 'on-hold' },
      createdTasks: [],
      postActions: [
        {
          action: 'commit-execution-state',
          status: 'completed',
          held: { edited: ['tasks/a/task.md'], paths: ['tasks/a/task.md', 'tasks/index.yaml'] },
        },
      ],
    } as unknown as FinishStepResult;

    expect(finishLines(result).at(-1)).toBe(
      'Workflow state left uncommitted (2 files), edited outside the Engine since it wrote them: ' +
        'tasks/a/task.md. Commit them with Git; Close takes them otherwise.',
    );
  });

  it('shows a held shared file and a commit not made for a replayed finish', () => {
    expect(
      postActionLines([
        {
          action: 'commit-execution-state',
          status: 'completed',
          held: { edited: [], paths: ['tasks/index.yaml'], shared: ['tasks/index.yaml'] },
        },
        { action: 'commit-execution-state', status: 'skipped', reason: 'no-operation' },
        {
          action: 'commit-execution-state',
          status: 'completed',
          held: { edited: [], paths: ['design.md', 'run.yaml'], inseparable: ['design.md'] },
        },
      ]),
    ).toEqual([
      "Kept uncommitted: tasks/index.yaml holds changes that are not this change's own, or " +
        'whose other files are not committed yet. Commit it on the Branch page (or ' +
        '`nevo-specflow commit`).',
      'No commit made now: this change was already recorded earlier, and SpecFlow no longer ' +
        'knows which files it saved. If they are still uncommitted, commit them on the Branch page ' +
        '(or `nevo-specflow commit`).',
      'Nothing of this change committed: earlier changes that cannot be separated from it also ' +
        'wrote design.md. Commit them together on the Branch page (or `nevo-specflow commit`).',
    ]);
  });
});

describe('exit lines', () => {
  const blocked = {
    subject: { kind: 'specification', specId: 'spec' },
    position: { kind: 'terminal', outcome: 'completed' },
    actions: {},
    specification: {
      createTask: { kind: 'allowed' },
      exit: {
        close: {
          kind: 'blocked',
          blockers: [
            { kind: 'draft-tasks', subjectIds: ['a', 'b'], message: 'Approve or cancel these.' },
          ],
        },
        abandon: { kind: 'allowed' },
      },
    },
  } as unknown as ActionProjection;

  it('lists Close with what holds it and Abandon with its command', () => {
    expect(actionLines(blocked).slice(-4)).toEqual([
      'State: ended (completed)',
      'Close: blocked',
      '  held by draft-tasks (a, b): Approve or cancel these.',
      'Abandon: allowed ("specs abandon <spec-id> --reason <text> --yes")',
    ]);
  });

  it('says why Abandon is unavailable or blocked', () => {
    const closeAllowed = 'Close: allowed (Git and workspace rules are checked by the close itself)';

    expect(
      exitLines({ close: { kind: 'allowed' }, abandon: { kind: 'unavailable', reason: 'ended' } }),
    ).toEqual([closeAllowed, 'Abandon: unavailable (ended)']);
    expect(
      exitLines({
        close: { kind: 'allowed' },
        abandon: {
          kind: 'blocked',
          blockers: [{ kind: 'broken-tasks', subjectIds: ['x'], message: 'Restore them.' }],
        },
      }),
    ).toEqual([closeAllowed, 'Abandon: blocked', '  held by broken-tasks (x): Restore them.']);
  });
});

describe('abandonLines', () => {
  it('lists the cancelled Tasks and the ended runs', () => {
    expect(
      abandonLines({
        specId: 'spec',
        abandonment: { reason: 'Not needed' },
        cancelledTasks: ['docs'],
        abandonedTaskRuns: [],
      } as unknown as AbandonSpecificationResult),
    ).toEqual([
      'Abandoned: Specification spec',
      'Reason: Not needed',
      'Cancelled Tasks: docs',
      'Ended Task runs: none',
    ]);
  });
});

describe('positionLine', () => {
  it('names the terminal outcome', () => {
    expect(positionLine({ state: 'terminal', outcome: 'completed' })).toBe('ended: completed');
  });
});

describe('contextLines', () => {
  it('lists documents, types and the Task context by digest', () => {
    const context = {
      subject,
      step: { id: 'implement', title: 'Implement' },
      attempt: 1,
      agent: {
        documents: [
          { id: 'overview', type: 'overview', path: 'specs/a/overview.md', templateOnly: true },
        ],
        documentTypes: [
          {
            id: 'decisions',
            title: 'Decisions',
            useWhen: 'a choice is made',
            defaultFilename: 'decisions.md',
          },
        ],
        taskContext: {
          digest: 'd1',
          entries: [
            {
              kind: 'path',
              ref: 'src/a.ts',
              path: 'src/a.ts',
              sha256: 'a'.repeat(64),
              bytes: 3,
              required: true,
            },
            { kind: 'instructions', text: 'Be brief.', required: false },
          ],
        },
      },
    } as unknown as Parameters<typeof contextLines>[0];

    expect(contextLines(context)).toEqual([
      'Context: Task build, step Implement (implement) (attempt 1)',
      'Documents (1):',
      '  overview [overview] specs/a/overview.md (template only)',
      'Document types you may register (documents add --type <id>):',
      '  decisions: Decisions. Use when a choice is made (default decisions.md)',
      'Task context (digest d1):',
      '  path src/a.ts -> src/a.ts sha256:aaaaaaaaaaaa 3 bytes',
      '  instructions (optional): Be brief.',
    ]);
  });

  it('shows the whole handoff: where it came from, its artifacts and every line of its feedback', () => {
    const base = { subject, step: { id: 'implement', title: 'Implement' }, attempt: 2 };
    const transition = {
      ...base,
      handoff: {
        kind: 'transition',
        from: { step: 'review', attempt: 1 },
        transition: 'changes',
        result: 'fail',
        feedback: 'Fix A.\nFix B.',
        artifacts: ['src/a.ts'],
      },
      handoffNames: { fromTitle: 'Review' },
    } as unknown as Parameters<typeof contextLines>[0];
    const returned = {
      ...base,
      handoff: { kind: 'return', at: 'T' },
    } as unknown as Parameters<typeof contextLines>[0];

    expect(contextLines(transition)).toEqual([
      'Context: Task build, step Implement (implement) (attempt 2)',
      'Handoff: from step Review (review) attempt 1, transition changes, result fail',
      'Artifacts:',
      '  src/a.ts',
      'Feedback:',
      '  Fix A.',
      '  Fix B.',
    ]);
    expect(contextLines(returned).slice(1)).toEqual([
      'Handoff: returned to this step at T',
      'Feedback: none',
    ]);
  });

  it('prints the prior work complete: the earlier handoff, the previous attempt and the dependencies', () => {
    const agentActor = { class: 'agent', provider: 'claude', model: 'opus' };
    const context = {
      subject,
      step: { id: 'implement', title: 'Implement' },
      attempt: 3,
      handoff: { kind: 'return', at: 'T', feedback: 'Not like this.' },
      handoffTrail: [
        {
          passedThroughBy: 'rejection',
          handoff: {
            kind: 'attempt',
            attempt: {
              step: 'review',
              stepTitle: 'Review',
              attempt: 1,
              actor: agentActor,
              transition: 'changes',
              result: 'fail',
              feedback: 'Fix A.\nFix B.',
              artifacts: [],
            },
          },
        },
      ],
      previousAttempt: {
        step: 'implement',
        attempt: 2,
        actor: agentActor,
        transition: 'done',
        feedback: 'Did A.',
        artifacts: [],
        confirmation: 'rejected',
        rejectedFindings: [
          { id: 'F4', change: 'raised', place: 'a.md', severity: 'minor', text: 'Vague.' },
        ],
        agentAttemptId: 'att-2',
        commit: { state: 'unknown' },
      },
      unconfirmedFindings: [
        {
          attempt: 3,
          ended: 'interrupted',
          refused: 'owner-rejected',
          findings: [{ change: 'raised', place: 'b.md', severity: 'blocking', text: 'Lost.' }],
        },
      ],
      dependencies: [
        {
          id: 'api',
          title: 'API',
          status: 'ready',
          state: 'terminal',
          outcome: 'completed',
          steps: [
            {
              step: 'implement',
              attempt: 1,
              actor: agentActor,
              transition: 'done',
              feedback: 'Added Api.cs',
              artifacts: [],
              commit: { state: 'committed', sha: 'abc', files: ['src/Api.cs'] },
            },
          ],
        },
      ],
    } as unknown as Parameters<typeof contextLines>[0];

    expect(contextLines(context).slice(4)).toEqual([
      'Earlier handoff (passed on by rejection):',
      '  Review (review) attempt 1 by agent claude/opus, transition changes, result fail',
      '  Feedback:',
      '    Fix A.',
      '    Fix B.',
      'Previous attempt of this step:',
      '  implement attempt 2 by agent claude/opus, transition done, rejected',
      '  Commit: not recorded here; git log --grep "Nevo-Attempt: att-2"',
      '  Feedback:',
      '    Did A.',
      '  Findings of this rejected result, not in effect:',
      '    F4 new, minor, a.md: Vague.',
      'Unconfirmed findings of attempt 3 (interrupted, its finish owner-rejected), never in effect:',
      '  new, blocking, b.md: Lost.',
      'Dependencies (1):',
      '  api API: ready, terminal (completed)',
      '    implement attempt 1 by agent claude/opus, transition done',
      '    Commit: abc',
      '      src/Api.cs',
      '    Feedback:',
      '      Added Api.cs',
    ]);
  });
});

describe('an agent result that waits for the owner (D17)', () => {
  const spec = { kind: 'specification', specId: 'spec' } as const;

  it('shows the proposal, what Confirm applies and both owner actions', () => {
    const projection = {
      subject: spec,
      position: {
        kind: 'awaiting-confirmation',
        step: { id: 'breakdown-review', title: 'Review the breakdown' },
        attempt: { number: 1, startedAt: 'then', endedAt: 'now', actor: { class: 'agent' } },
        proposal: {
          transition: {
            id: 'approved',
            result: 'pass',
            label: 'Approve',
            targetTitle: 'Implementation',
            feedback: 'optional',
          },
          feedback: 'Both Tasks are ready.',
          artifacts: [],
        },
        confirms: { approvesDrafts: ['api', 'screen'] },
        confirmsDigest: 'd'.repeat(64),
      },
      actions: {
        confirm: { step: 'breakdown-review', attempt: 1 },
        reject: { step: 'breakdown-review', attempt: 1 },
      },
    } as unknown as ActionProjection;

    expect(actionLines(projection)).toEqual([
      'Specification',
      'State: waiting for your confirmation of Review the breakdown (breakdown-review) (attempt 1)',
      'The agent proposes: Approve, to Implementation',
      'Feedback: Both Tasks are ready.',
      'Confirming approves 2 draft Tasks: api, screen',
      'Who acts: the owner takes the actions below; an agent only proposes the result of its own attempt.',
      `Action: confirm "breakdown-review" attempt 1 --confirms-digest ${'d'.repeat(64)}`,
      'Action: reject "breakdown-review" attempt 1 --feedback <text>',
    ]);
  });

  it('shows a saved answer with its withdrawal, and one that could not be applied (ADR 0049)', () => {
    const answered = (answer: object, actions: object) =>
      actionLines({
        subject: spec,
        position: {
          kind: 'awaiting-confirmation',
          step: { id: 'review', title: 'Review' },
          attempt: { number: 1, startedAt: 'then', endedAt: 'now', actor: { class: 'agent' } },
          proposal: { transition: { id: 'approved', feedback: 'optional' }, artifacts: [] },
          confirms: {},
          confirmsDigest: 'd'.repeat(64),
          answer: { requestId: 'request', savedAt: 'now', ...answer },
        },
        actions,
      } as unknown as ActionProjection);
    const ref = { step: 'review', attempt: 1 };

    const saved = answered(
      { state: 'saved', decision: 'reject', feedback: 'Add tests.', waitsFor: 'agent-turn' },
      { withdrawAnswer: { ...ref, requestId: 'request' } },
    );
    expect(saved.slice(1, 4)).toEqual([
      'State: your answer to the result of Review (review) (attempt 1) is saved',
      'Your answer: Reject; it is applied after the agent that works in this checkout',
      'Your feedback: Add tests.',
    ]);
    const refused = { code: 'WORKFLOW_TASK_BUSY', message: 'A document is not committed yet.' };
    expect(answered({ state: 'saved', decision: 'confirm', reason: refused }, {})[2]).toBe(
      'Your answer: Confirm; it is applied before the next agent starts; the last try was refused: A document is not committed yet.',
    );
    expect(saved.filter((line) => line.startsWith('Action:'))).toEqual([
      'Action: withdraw-answer "review" attempt 1 --request-id request',
    ]);

    const review = answered(
      {
        state: 'needs-review',
        decision: 'confirm',
        reason: { code: 'WORKFLOW_CONFIRMATION_CHANGED', message: 'It changed.' },
      },
      { confirm: ref, reject: ref },
    );
    expect(review.slice(1, 3)).toEqual([
      'State: waiting for your confirmation of Review (review) (attempt 1)',
      'Your answer (Confirm) could not be applied: It changed.',
    ]);
    expect(review.filter((line) => line.startsWith('Action:'))).toHaveLength(2);
  });

  it('says that an answer was saved, and when it is applied', () => {
    const answer = {
      state: 'saved',
      decision: 'confirm',
      requestId: 'request',
      savedAt: 'now',
      waitsFor: 'agent-turn',
    } as const;
    const lines = [
      'Saved: Confirm of the result of Specification; it is applied after the agent that works in this checkout',
      'Take it back until then: workflow withdraw-answer ("workflow actions" shows it).',
    ];

    expect(confirmLines({ subject: spec, answer })).toEqual(lines);
    expect(rejectLines({ subject: spec, answer, replayed: true })[0]).toMatch(/^Already saved: /u);
    expect(
      withdrawLines({
        subject: spec,
        withdrawnAt: 'now',
        answer: { decision: 'reject', feedback: 'Add tests.' },
      }),
    ).toEqual([
      'Withdrawn: the result of Specification waits for your Confirm or Reject again',
      'Your feedback was: Add tests.',
    ]);
  });

  it('says once that the workflow waits for an agent attempt’s commit, and how to retry it', () => {
    const waiting = (reason: string, code?: string, action?: string) => {
      const unavailable = { reason, ...(code ? { code } : {}) };

      return {
        subject: spec,
        position: {
          kind: 'ready',
          next: {
            step: { id: 'specification', title: 'Write the Specification' },
            human: true,
            agent: { kind: 'unavailable', reason },
          },
        },
        actions: {
          start: { step: 'specification', firstStart: false, unavailable },
          return: {
            targets: [{ step: 'requirements', title: 'Requirements', feedback: 'optional' }],
            unavailable,
          },
        },
        attemptCommit: {
          ...unavailable,
          ...(action ? { action } : {}),
          attemptId: 'attempt-1',
          subject: { specId: spec.specId, taskId: 'api' },
          step: 'implement',
          attempt: 2,
          stepTitle: 'Implement',
        },
      } as unknown as ActionProjection;
    };

    const failed = actionLines(waiting('attempt-commit-failed', 'MANUAL_COMMIT_CONFLICT'));
    expect(failed.filter((line) => line.startsWith('Action:'))).toEqual([]);
    expect(failed.at(-1)).toBe(
      `Nothing of this Specification's workflow changes until the commit of the agent's work in implement#2 of Task api ran (attempt-commit-failed, MANUAL_COMMIT_CONFLICT): it failed; fix the cause, then retry it. Action: retry-commit ${spec.specId} --task api --step implement --attempt 2`,
    );
    const git = waiting('attempt-commit-failed', 'COMMIT_BLOCKED');
    expect(
      actionLines({
        ...git,
        attemptCommit: {
          ...git.attemptCommit!,
          gitMessage: 'error: open("src/a.ts"): Filename too long\nfatal: updating files failed',
        },
      }).at(-1),
    ).toContain(
      'it failed, Git reported "error: open("src/a.ts"): Filename too long; fatal: updating files failed"; fix the cause',
    );
    expect(actionLines(waiting('attempt-commit-pending')).at(-1)).toBe(
      `Nothing of this Specification's workflow changes until the commit of the agent's work in implement#2 of Task api ran (attempt-commit-pending): it has not run (an interruption); retry it if it does not end by itself. Action: retry-commit ${spec.specId} --task api --step implement --attempt 2`,
    );
    // A set-aside's or discard's snapshot waits (ADR 0037): it and its retry, never commit.
    expect(
      actionLines(waiting('attempt-commit-failed', 'COMMIT_BLOCKED', 'work-discard')).at(-1),
    ).toBe(
      `Nothing of this Specification's workflow changes until the discard of the agent's work in implement#2 of Task api ran (attempt-commit-failed, COMMIT_BLOCKED): it failed; fix the cause, then retry it. Action: retry-discard ${spec.specId} --task api --step implement --attempt 2`,
    );
    expect(
      actionLines(waiting('attempt-commit-failed', 'COMMIT_BLOCKED', 'work-set-aside')).at(-1),
    ).toContain(
      `until the set-aside of the agent's work in implement#2 of Task api ran (attempt-commit-failed, COMMIT_BLOCKED): it failed; fix the cause, then retry it. Action: retry-set-aside ${spec.specId}`,
    );
  });

  it('reports a Confirm with the owner’s commit and a Reject of committed work', () => {
    expect(
      confirmLines({
        subject: spec,
        transition: 'approved',
        position: { state: 'active', step: 'implementation', attempt: 1 },
        continuation: { kind: 'none', reason: 'waiting-for-tasks' },
        postActions: [
          {
            action: 'commit-execution-state',
            status: 'completed',
            commit: { sha: 'abc123', paths: ['a', 'b'] },
          },
        ],
      }),
    ).toEqual([
      'Confirmed: Specification via "approved"',
      'Position: active on "implementation" (attempt 1)',
      'Next: nothing follows (waiting-for-tasks)',
    ]);
    expect(
      rejectLines({
        subject: spec,
        position: { state: 'ready', step: 'breakdown-review' },
        continuation: { kind: 'attention', step: 'breakdown-review', reason: 'owner-action' },
        replayed: true,
        postActions: [],
      }),
    ).toEqual([
      "Already rejected: Specification; the agent's work was committed with its attempt",
      'Position: ready to start "breakdown-review"',
      'Next: needs the owner: "breakdown-review" (owner-action)',
    ]);
    // A rejected suspension (#328): nothing committed, the same attempt continues.
    expect(
      rejectLines({
        subject,
        position: { state: 'active', step: 'implement', attempt: 1 },
        continues: { step: 'implement', attempt: 1 },
        postActions: [],
      }),
    ).toEqual([
      "Rejected: the agent's suspension of Task build; nothing was committed",
      "The agent's attempt implement#1 continues: your reason waits for its next Turn (Continue in the Runtime).",
    ]);
    expect(
      positionLine({ state: 'awaiting-confirmation', step: 'breakdown-review', attempt: 1 }),
    ).toBe('waiting for the owner to confirm the result of "breakdown-review" (attempt 1)');
  });
});

describe('proposalLines', () => {
  const changes = { source: 'detected' as const, paths: ['src/a.ts'], gitEnabled: true };

  it('says an ordinary proposal commits its files once the Turn ends', () => {
    const lines = proposalLines({
      kind: 'recorded',
      transition: 'implemented',
      changes,
      notices: [],
    });
    expect(lines).toContain(
      'Changed files outside SpecFlow (detected), committed with this attempt:',
    );
    expect(lines.at(-1)).toMatch(/^It is applied once this Turn ends/);
  });

  it('says an escalating proposal suspends the Task and commits nothing before the owner decides', () => {
    const lines = proposalLines({
      kind: 'recorded',
      transition: 'blocked-by-specification',
      escalates: true,
      changes,
      notices: [],
    });
    expect(lines).toContain('Changed files outside SpecFlow (detected), not committed now:');
    expect(lines.join(' ')).toContain('the Task is suspended and escalated to the Specification');
    expect(lines.join(' ')).toContain('nothing is committed yet');
    expect(lines.join(' ')).not.toContain('committed with this attempt');
  });

  it('names the proposed work and whether the workflow applies it without the owner', () => {
    const owner = proposalLines({
      kind: 'recorded',
      transition: 'blocked-by-specification',
      escalates: true,
      work: { proposed: 'set-aside' },
      changes,
      notices: [],
    }).join(' ');
    expect(owner).toContain('Your proposal for the work: set-aside.');
    expect(owner).toContain('starting from your proposal: sets the work aside');
    const delegated = proposalLines({
      kind: 'recorded',
      transition: 'blocked-by-specification',
      escalates: true,
      work: { proposed: 'discard', applies: 'discard' },
      changes,
      notices: [],
    }).join(' ');
    expect(delegated).toContain('The workflow delegates it');
    expect(delegated).toContain('discards the work');
  });
});

describe('abandonKeepsLines', () => {
  const item = {
    attemptId: 'a1',
    disposition: 'set-aside',
    subject: { kind: 'task', specId: 'spec', taskId: 't-04' },
    step: 'implement',
    stepTitle: 'Implement',
    attempt: 2,
    ended: 'interrupted',
    at: '2026-12-16T10:00:00Z',
    sha: 'a'.repeat(40),
    base: 'b'.repeat(40),
    paths: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
    count: 3,
  } as const;

  it('lists the kept work with what it means for the Close', () => {
    expect(
      abandonKeepsLines({
        items: [item, { ...item, attemptId: 'a2', disposition: 'discard', attempt: 1, count: 1 }],
      }),
    ).toEqual([
      'Kept agent work of 2 attempts (abandon never deletes it):',
      '- t-04: Implement attempt 2 (3 files), set aside',
      '- t-04: Implement attempt 1 (1 file), discarded',
      'Set-aside work keeps the Specification from closing until it is restored or dropped ("workflow work restore" or "work drop").',
      'Discarded work is deleted for good when the Specification closes.',
    ]);
    expect(abandonKeepsLines({ items: [] })).toEqual(['Kept agent work: none.']);
  });

  it('says that some of the work cannot be read, with and without readable work', () => {
    const line =
      'Some set-aside or discarded work cannot be read. It is kept, and may keep the Specification from closing.';
    expect(abandonKeepsLines({ items: [], unreadable: true })).toEqual([line]);
    expect(abandonKeepsLines({ items: [item], unreadable: true }).at(-1)).toBe(line);
    expect(securedWorkLines({ items: [], unreadable: true })).toEqual([line]);
    expect(securedWorkLines({ items: [] })).toEqual(['No set-aside or discarded work.']);
  });
});

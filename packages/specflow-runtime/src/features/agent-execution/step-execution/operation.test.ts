import type {
  ActionProjection,
  AgentAttemptJournal,
  AppliedTurnSettings,
  CheckoutHold,
  RecommendationFacts,
  WorkflowSubject,
  AgentOwnerMessage,
} from '@nevo/specflow-engine';
import { taskChangeOf, type TakeOverAgentAttemptResult } from '@nevo/specflow-engine';
import { describe, expect, it, vi } from 'vitest';

import { renderBriefSections, type BriefSection } from '../brief/render';
import type { RequestAuthorization } from '../../auth';
import type { AgentRuntimeFacts } from './availability';
import type { ActiveAgentAttempt, AgentStepEngine } from './engine-port';
import { SessionError, type SessionReferenceOwner } from '../../sessions';
import {
  createAgentStepExecution,
  derivedId,
  requestOriginOf,
  type AgentStepSessions,
} from './operation';

const NOW = '2026-12-24T12:00:00.000Z';
const RESETS = '2026-12-24T17:00:00.000Z';

/** The stored limits of a provider's account with this percent used, read just now. */
const limitsAt = (used: number) => ({
  status: 'available' as const,
  freshness: 'fresh' as const,
  observedAt: NOW,
  staleAt: '2026-12-24T12:05:00.000Z',
  refreshable: false,
  value: {
    windows: [
      {
        windowId: 'five-hour',
        scope: 'account' as const,
        unit: 'percent' as const,
        used: String(used),
        windowSeconds: 18_000,
        resetsAt: RESETS,
      },
    ],
  },
});

/** A brief made of these sections, with its text. */
const briefOf = (sections: BriefSection[]) => ({ sections, text: renderBriefSections(sections) });

const SPEC = 'spec-1';
const subject: WorkflowSubject = { kind: 'specification', specId: SPEC };
const ATTEMPT = '00000000-0000-4000-8000-0000000000a1';
const WORKSPACE = '00000000-0000-4000-8000-0000000000b1';
const launch = {
  archetype: 'task-planner',
  provider: 'controlled',
  model: 'm',
};
const ready: ActionProjection = {
  subject,
  position: {
    kind: 'ready',
    next: {
      step: { id: 'breakdown', title: 'Break it down' },
      human: true,
      agent: { kind: 'available', launch },
    },
  },
  actions: {},
} as unknown as ActionProjection;
const active: ActionProjection = {
  subject,
  position: {
    kind: 'active',
    step: { id: 'breakdown', title: 'Break it down' },
    attempt: { number: 1, startedAt: 't', actor: { class: 'agent', details: { provider: 'x' } } },
    exits: [],
  },
  actions: {},
} as unknown as ActionProjection;

/** The owner holds attempt 1 of the step; Hand to agent is offered. */
const ownerHolds: ActionProjection = {
  subject,
  position: {
    kind: 'active',
    step: { id: 'breakdown', title: 'Break it down' },
    attempt: {
      number: 1,
      startedAt: 't',
      actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
    },
    exits: [],
  },
  actions: {
    handToAgent: { step: 'breakdown', attempt: 1, agent: { kind: 'available', launch } },
  },
} as unknown as ActionProjection;

/**
 * A fake Engine: `start` records the attempt the way the Engine's journal does (one Turn per
 * invocation), so a retry of the same request finds it.
 */
function fakes(
  options: {
    failFirstTurnStart?: boolean;
    refuseStart?: boolean;
    failFirstCreate?: boolean;
    /** The Session is made, or the Turn sent, only once this settles; no Turn is claimed before. */
    slowCreate?: Promise<void>;
    slowTurn?: Promise<void>;
    hold?: CheckoutHold;
    busyWriter?: AgentRuntimeFacts['busy'];
    gitOperation?: AgentRuntimeFacts['gitOperation'];
    projectId?: string;
    sessionOwners?: SessionReferenceOwner;
    /** The agents' claims taking slots, the ones this Runtime runs, and the project's limit. */
    slots?: {
      readonly claims: readonly string[];
      readonly live: readonly string[];
      readonly max: number;
    };
    /** The provider's reason refusing every selection. */
    refuseSelection?: string;
    /** The Engine runs work as one operation: `operations` records the calls made inside each. */
    operation?: true;
    /** The archetype's own tool rules (default: it names none). */
    allowlist?: readonly string[];
    /** What the subject's projection is before an agent attempt exists (default: ready). */
    before?: ActionProjection;
    /** The active attempt has no journal in this Project. */
    unrecorded?: true | 'working' | 'unknown';
    /** The checkout's baseline refusal. */
    baseline?: Awaited<ReturnType<AgentStepEngine['baseline']>>;
    /** The model ids the provider lists. */
    models?: readonly string[];
    /** The model an alias of `models` runs (Claude's `opus` runs `claude-opus-5-5`). */
    resolved?: Readonly<Record<string, string>>;
    /** Sessions that exist already, and the model and effort every Session runs. */
    existing?: readonly string[];
    sessionModel?: {
      readonly modelId?: string;
      readonly effort?: string;
      readonly providerModeId?: string;
    };
    /** The models the provider runs in its auto mode (it lists auto and accept edits then). */
    autoFor?: string[];
    /** The Turn keeps running and its Session asks the owner this (a pending interaction). */
    waiting?: 'question' | 'permission';
    /** Every Turn keeps running until `endTurn` (no pending interaction). */
    running?: boolean;
    /** The provider's running Turns take no owner message. */
    noLiveInput?: boolean;
    /** The answers the owner gave in a Turn that never reached its agent, by Turn id. */
    undelivered?: Readonly<
      Record<string, Awaited<ReturnType<AgentStepSessions['undeliveredAnswers']>>>
    >;
    /** The Runtime has not finished its first check of the provider (it just started). */
    providerUnchecked?: boolean;
    /** Sessions a Turn runs in now (the owner's own chat in them, for one). */
    busy?: Set<string>;
    /** Archived Sessions. */
    archived?: Set<string>;
    /** Sessions deleted between the check that they exist and the read of them. */
    deletedMeanwhile?: Set<string>;
    /** How full each Session's context is, when known. */
    context?: Record<string, { occupiedTokens: number; capacityTokens: number }>;
    /** Providers that are not ready (signed out, not installed). */
    notReady?: readonly string[];
    /** The full brief's sections the Engine renders now (each start and retry). */
    briefSections?: () => BriefSection[];
    /** The Turns of the step's previous attempt (`AgentBrief.previousAttemptTurnIds`). */
    previousAttemptTurnIds?: string[];
    /** How every ended Turn ended, as its Session recorded it (default: no record). */
    turnEnding?: Awaited<ReturnType<AgentStepSessions['turnEnding']>>['ending'];
    /** The used percent of each provider's stored limits, resetting at `RESETS`; read at `NOW`. */
    used?: Record<string, number>;
    /** The Turns the providers stopped on their own limit. */
    limitStops?: { providerId: string; at: string; resetsAt: string }[];
    /** Runs when the start asks once more, after the option was judged. */
    beforeAttempt?: () => void;
    /** The providers enabled here (default: those of `offers`). */
    enabled?: readonly string[];
    /** The efforts of every model of the providers named, in place of `models`. */
    offers?: Record<string, readonly string[]>;
  } = {},
) {
  const live: {
    running: boolean;
    /** Where SpecFlow lost track of the running Turn: its claim, or its Session's Turn. */
    unknown?: 'claim' | 'session';
    /** The owner stopped the running Turn, and its process has not ended yet. */
    stopping?: true;
  } = { running: options.running === true || options.waiting !== undefined };
  /** Owner messages written into running Turns, in order, and what runs once each was read. */
  const delivered: { turnId: string; text: string; origin?: unknown; read: () => Promise<void> }[] =
    [];
  /** A running Turn refuses input (it is ending). */
  const input: { refused: boolean; failure?: Error } = { refused: false };
  const endings = new Map<string, (value: { stopped: boolean }) => void>();
  /** The Session's conversation entries (an owner message's delivery is its id). */
  const entries = new Set<string>();
  /** The Session's home Specification. */
  const home = { specId: SPEC };
  /** The checkout's baseline refusal now (`options.baseline` at first). */
  const baselineNow = { value: options.baseline };
  /** The journal of the attempt once it ended (`closeAttempt`). */
  let ended: AgentAttemptJournal | undefined;
  const created = new Set<string>(options.existing);
  let failCreate = options.failFirstCreate === true;
  const unclaimed = (options.slowCreate ?? options.slowTurn) !== undefined;
  const calls: string[] = [];
  /** The Sessions whose snapshot was read. */
  const reads: string[] = [];
  /** The message of every Turn the Sessions started, in order. */
  const messages: string[] = [];
  /** What the Engine was told each Turn is started with, in order. */
  const applied: AppliedTurnSettings[] = [];
  const startedModes: { readonly mode?: string; readonly providerModeId?: string }[] = [];
  /**
   * The Session's brief delivery registry; `confirm`: each started Turn's provider answers it (else
   * its delivery is never confirmed, as after a process stopped before the model answered).
   */
  const delivery = {
    confirm: true,
    registry: new Map<string, string>(),
    lastTurnId: undefined as string | undefined,
  };
  /** The provider mode of every Session created, in order. */
  const createdModes: (string | undefined)[] = [];
  const createdTitles: (string | undefined)[] = [];
  /** The tool rules every Turn was started with, in order. */
  const startedRules: (readonly string[] | undefined)[] = [];
  const origins: unknown[] = [];
  /** The origins of the owner's messages each started Turn carried. */
  const carriedOrigins: unknown[] = [];
  /** What an open page reads at each announcement of a changed attempt. */
  const announced: { read?: () => Promise<void> } = {};
  let selectedSessionMode: 'read-only' | 'workspace-write' | 'unrestricted' = 'workspace-write';
  /** `contextChanged`: the Task context changed since the Turn was bound (the brief refuses). */
  const context = { changed: false };
  let attempt: ActiveAgentAttempt | undefined;
  const turns = new Set<string>();
  let failTurnStart = options.failFirstTurnStart === true;
  const operations: string[][] = [];
  const engine: AgentStepEngine = {
    ...(options.operation
      ? {
          async operation<T>(work: () => Promise<T>) {
            const from = calls.length;
            const result = await work();
            operations.push(calls.slice(from));

            return result;
          },
        }
      : {}),
    actions: () => Promise.resolve(attempt ? active : (options.before ?? ready)),
    activeAttempt: () => Promise.resolve(attempt),
    unrecordedAttempt: () =>
      Promise.resolve(
        options.unrecorded && {
          attemptId: 'attempt-elsewhere',
          step: 'breakdown',
          attempt: 1,
          startedAt: '2026-12-01T10:00:00.000Z',
          actor: { class: 'agent', details: { provider: 'x', sessionId: 'elsewhere' } },
          ...(options.unrecorded === true
            ? {}
            : { claim: { phase: options.unrecorded, sessionId: 'elsewhere' } }),
        },
      ),
    claimPhase: () =>
      Promise.resolve(
        live.unknown === 'claim'
          ? 'unknown'
          : live.running
            ? 'dispatched'
            : unclaimed
              ? undefined
              : 'settled',
      ),
    unfinishedGitOperation: () => Promise.resolve(options.gitOperation),
    busyWriter: () => Promise.resolve(options.busyWriter),
    runningAgents: () => Promise.resolve(options.slots?.claims ?? []),
    checkoutHold: () => Promise.resolve(options.hold),
    archetypeAllowlist: () => Promise.resolve(options.allowlist),
    archetypeWebAccess: () => Promise.resolve(true),
    webOffer: () => Promise.resolve(undefined),
    profileProblem: () => Promise.resolve(undefined),
    workspaceIdOf: () => Promise.resolve(WORKSPACE),
    baseline: (_subject, _workspaceId, expected) => {
      calls.push(expected.handOver ? 'baseline hand-over' : 'baseline');

      return Promise.resolve(baselineNow.value);
    },
    async start(input) {
      await input.stillWanted?.();
      calls.push(
        `engine.start ${input.expected.handOver ? 'hand-over' : input.expected.attempt === undefined ? 'new' : 'continue'}`,
      );
      if (options.refuseStart) {
        return Promise.reject(new Error('refused'));
      }

      applied.push(input.applied);

      const { ownerMessages: carried = [], ...bound } = input.turn;
      const turn = { ...bound, boundAt: 't' + String((attempt?.journal.turns.length ?? 0) + 1) };
      const journal = (attempt?.journal ?? {
        operationId: ATTEMPT,
        subject,
        step: 'breakdown',
        attempt: 1,
        actor: input.actor,
        workspaceId: WORKSPACE,
        turns: [],
      }) as unknown as AgentAttemptJournal;
      attempt = {
        attemptId: ATTEMPT,
        workspaceId: WORKSPACE,
        step: 'breakdown',
        attempt: 1,
        ...(input.launch
          ? { launch: { ...input.launch, session: input.launch.session.kind } }
          : attempt?.launch
            ? { launch: attempt.launch }
            : {}),
        journal: {
          ...journal,
          turns: [
            ...journal.turns,
            live.running || unclaimed ? turn : { ...turn, finalizedAt: 'tf' },
          ],
          ...(journal.ownerMessages
            ? {
                ownerMessages: journal.ownerMessages.map((entry) =>
                  carried.includes(entry.messageId)
                    ? {
                        ...entry,
                        state: 'delivered' as const,
                        invocationId: turn.invocationId,
                        deliveredAt: turn.boundAt,
                      }
                    : entry,
                ),
              }
            : {}),
        },
      };

      return Promise.resolve({
        attemptId: ATTEMPT,
        brief: {
          step: { id: 'breakdown', title: 'Break it down' },
          attempt: 1,
          ...(options.briefSections
            ? briefOf(options.briefSections())
            : briefOf([{ id: 'header', lines: ['started'] }])),
          ...(options.previousAttemptTurnIds
            ? { previousAttemptTurnIds: options.previousAttemptTurnIds }
            : {}),
        },
      });
    },
    brief(_subject, _attemptId, invocationId, settings) {
      if (context.changed) {
        return Promise.reject(new Error('WORKFLOW_STATE_CONFLICT'));
      }

      applied.push(settings);

      return Promise.resolve({
        step: { id: 'breakdown', title: 'Break it down' },
        attempt: 1,
        ...(options.briefSections
          ? briefOf(options.briefSections())
          : briefOf([{ id: 'header', lines: [`retried ${invocationId}`] }])),
      });
    },
    work: () =>
      Promise.resolve({
        documents: [],
        mixed: [],
        tasks: [],
        declared: [],
        commit: { state: 'none' },
      }),
    returnStep: (input) =>
      Promise.resolve({
        kind: 'return-requested',
        subject: input.subject,
        to: input.step,
        attemptId: ATTEMPT,
        step: 'breakdown',
        attempt: 1,
        sessionId: attempt?.journal.actor.details.sessionId ?? '',
        turnId: attempt?.journal.turns.at(-1)?.turnId ?? '',
        requestedAt: 't3',
      }),
    takeOver: ({ actor }) => {
      ended = { ...attempt!.journal, takeOver: { actor, at: 'x', attempt: 2 } };
      attempt = undefined;

      return Promise.resolve({} as TakeOverAgentAttemptResult);
    },
    interrupt: () => Promise.reject(new Error('not used')),
    interruptCheck: () => Promise.reject(new Error('not used')),
    secureCheck: () => Promise.reject(new Error('not used')),
    securedWork: () => Promise.resolve({ items: [] }),
    restoreSecuredWork: () => Promise.reject(new Error('not used')),
    dropSecuredWork: () => Promise.reject(new Error('not used')),
    interruptOption: () =>
      Promise.resolve({ kind: 'available', work: 'none', count: 0, digest: 'f'.repeat(64) }),
    interruptedAttempt: () => Promise.resolve(undefined),
    recordOwnerMessage(record) {
      const journal = attempt!.journal;
      const current = journal.turns.at(-1)!;
      const message = {
        messageId: record.messageId,
        text: record.text,
        ...(record.mode !== undefined ? { mode: record.mode } : {}),
        ...(record.providerModeId !== undefined ? { providerModeId: record.providerModeId } : {}),
        sentAt: 's' + String((journal.ownerMessages?.length ?? 0) + 1),
        ...(record.live?.invocationId === current.invocationId
          ? { state: 'sent' as const, invocationId: current.invocationId }
          : { state: 'queued' as const }),
      };
      attempt = {
        ...attempt!,
        journal: { ...journal, ownerMessages: [...(journal.ownerMessages ?? []), message] },
      };

      return Promise.resolve({ message, created: true });
    },
    markOwnerMessage({ messageId, state }) {
      const journal = attempt!.journal;
      attempt = {
        ...attempt!,
        journal: {
          ...journal,
          ownerMessages: journal.ownerMessages!.map((entry) =>
            entry.messageId !== messageId || entry.state !== 'sent'
              ? entry
              : state === 'delivered'
                ? { ...entry, state, deliveredAt: 'r' }
                : { ...entry, state },
          ),
        },
      };

      return Promise.resolve();
    },
    answerTaskChange({ proposalId, answer, live: into }) {
      const journal = attempt!.journal;
      const record = journal.taskChanges!.find((change) => change.proposalId === proposalId)!;
      const sent = journal.ownerMessages?.find((entry) => entry.messageId === record.messageId);
      if (sent) {
        return Promise.resolve({
          change: taskChangeOf(journal, record),
          message: sent,
          created: false,
        });
      }

      const message: AgentOwnerMessage = {
        messageId: `answer-${proposalId}`,
        text: `The owner said ${answer}.`,
        sentAt: 's',
        ...(into
          ? { state: 'sent' as const, invocationId: into.invocationId }
          : { state: 'queued' as const }),
      };
      const answered = {
        ...record,
        state: answer === 'allow' ? ('allowed' as const) : ('denied' as const),
        messageId: message.messageId,
      };
      attempt = {
        ...attempt!,
        journal: {
          ...journal,
          taskChanges: [answered],
          ownerMessages: [...(journal.ownerMessages ?? []), message],
        },
      };

      return Promise.resolve({ change: taskChangeOf(journal, answered), message, created: true });
    },
    recordContinueRefusal({ reason, message }) {
      attempt = {
        ...attempt!,
        journal: { ...attempt!.journal, continueRefusal: { reason, message, at: 'x' } },
      };

      return Promise.resolve();
    },
    journalOf: () => Promise.resolve(ended ?? attempt?.journal),
    lastAttemptJournal: () => Promise.resolve(ended ?? attempt?.journal),
  };
  const sessions: AgentStepSessions = {
    // No provider is called '' (an agent role that names none, #317).
    available: (provider) =>
      options.providerUnchecked !== true &&
      provider !== '' &&
      options.notReady?.includes(provider) !== true,
    runsInvocation: (invocationId) => options.slots?.live.includes(invocationId) ?? true,
    limitStops: () => Promise.resolve(options.limitStops ?? []),
    telemetry: {
      providerLimits: () =>
        Promise.resolve(
          Object.entries(options.used ?? {}).map(([providerId, used]) => ({
            providerId,
            limits: limitsAt(used),
          })),
        ),
    },
    providerIds: () => options.enabled ?? Object.keys(options.offers ?? { claude: [] }),
    provider: (id) =>
      options.offers
        ? options.offers[id] &&
          ({
            providerId: id,
            title: id,
            readiness: 'ready',
            models: [{ modelId: 'm', title: 'M', efforts: options.offers[id] }],
          } as never)
        : options.providerUnchecked
          ? ({ providerId: 'claude', title: 'Claude Code', readiness: 'unknown' } as never)
          : options.models || options.autoFor
            ? ({
                title: 'Controlled',
                models: (options.models ?? []).map((modelId) => ({
                  modelId,
                  title: modelId,
                  efforts: ['low', 'high'],
                  ...(options.resolved?.[modelId]
                    ? { resolvedModelId: options.resolved[modelId] }
                    : {}),
                })),
                providerModes: [
                  {
                    modeId: 'acceptEdits',
                    title: 'Accept edits',
                    nativeMode: 'acceptEdits',
                    mode: 'workspace-write',
                    readiness: 'ready',
                  },
                  {
                    modeId: 'auto',
                    title: 'Auto',
                    nativeMode: 'auto',
                    mode: 'workspace-write',
                    readiness: 'ready',
                    modelIds: options.autoFor ?? [],
                  },
                ],
              } as never)
            : undefined,
    validate(selection) {
      calls.push(`session.validate ${selection.providerId} ${selection.modelId ?? ''}`);

      return options.refuseSelection
        ? Promise.reject(new SessionError('MODEL_UNSUPPORTED', options.refuseSelection))
        : Promise.resolve();
    },
    assertStartable: (providerId) => {
      options.beforeAttempt?.();

      return options.limitStops?.some((stop) => stop.providerId === providerId)
        ? Promise.reject(
            new SessionError('PROVIDER_UNAVAILABLE', 'This agent is unavailable now.', {
              reason: 'agent-unavailable',
            }),
          )
        : Promise.resolve();
    },
    async create(_actor, input, _association, chosen) {
      calls.push(`session.create ${input.requestId}`);
      createdModes.push(input.providerModeId);
      createdTitles.push(input.title);
      await options.slowCreate;
      if (failCreate) {
        failCreate = false;

        throw new Error('create failed');
      }

      created.add(chosen!.sessionId!);

      return { sessionId: chosen!.sessionId! };
    },
    async start(_actor, sessionId, input, turnOptions) {
      calls.push(`session.start ${sessionId}`);
      messages.push(input.message);
      startedModes.push({
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.providerModeId !== undefined ? { providerModeId: input.providerModeId } : {}),
      });
      origins.push(turnOptions?.origin);
      carriedOrigins.push(turnOptions?.ownerMessages?.map((message) => message.origin));
      startedRules.push(turnOptions?.agentPermissions?.allow);
      await options.slowTurn;
      if (failTurnStart) {
        failTurnStart = false;

        throw new Error('lost');
      }

      if (delivery.confirm) {
        // The provider answered the Turn: what it delivered is recorded (the store's rule).
        delivery.lastTurnId = turnOptions!.ids!.turnId;
        for (const entry of turnOptions?.briefDelivery?.sections ?? []) {
          if (entry.sha256 === null) {
            delivery.registry.delete(entry.section);
          } else {
            delivery.registry.set(entry.section, entry.sha256);
          }
        }
      }

      turns.add(turnOptions!.ids!.turnId);

      return { turnId: turnOptions!.ids!.turnId };
    },
    cancel(_actor, sessionId, turnId) {
      calls.push(`session.cancel ${sessionId} ${turnId}`);

      return Promise.resolve({ turnId });
    },
    snapshot: (sessionId) => {
      reads.push(sessionId);
      if (options.deletedMeanwhile?.has(sessionId)) {
        return Promise.reject(new SessionError('SESSION_NOT_FOUND', 'Session not found.'));
      }

      const turnId = attempt?.journal.turns.at(-1)?.turnId;

      return Promise.resolve({
        activeTurn: options.busy?.has(sessionId)
          ? { turnId: 'chat', state: 'running' }
          : live.stopping && turnId
            ? { turnId, state: 'cancelling' }
            : live.unknown === 'session' && turnId
              ? { turnId, state: 'unknown' }
              : options.waiting && turnId
                ? { turnId, state: 'waitingForUser' }
                : undefined,
        ...(options.waiting && turnId
          ? { interaction: { kind: options.waiting, interactionId: 'interaction-1', turnId } }
          : {}),
        session: {
          providerId: 'controlled',
          mode: selectedSessionMode,
          ...(options.sessionModel ?? { modelId: 'm' }),
          ...(options.archived?.has(sessionId) ? { archivedAt: 't0' } : {}),
        },
      } as never);
    },
    associateTasks: () => Promise.resolve(),
    hasSession: (sessionId) => Promise.resolve(created.has(sessionId)),
    contextFill: (sessionId) => {
      calls.push(`session.context ${sessionId}`);

      return Promise.resolve(options.context?.[sessionId]);
    },
    hasTurn: (_sessionId, turnId) => Promise.resolve(turns.has(turnId)),
    undeliveredAnswers: (_sessionId, turnId) =>
      Promise.resolve(options.undelivered?.[turnId] ?? []),
    briefDeliveries: () =>
      Promise.resolve({
        basis: 'b'.repeat(64),
        sections: [...delivery.registry].map(([section, sha256]) => ({ section, sha256 })),
        ...(delivery.lastTurnId !== undefined ? { lastTurnId: delivery.lastTurnId } : {}),
      }),
    acceptsTurnInput: () => options.noLiveInput !== true,
    hasEntry: (_sessionId, entryId) => Promise.resolve(entries.has(entryId)),
    homeSpecOf: () => Promise.resolve(home.specId),
    async attemptChanged(sessionId, taskChangeOpen) {
      calls.push(`session.attemptChanged ${sessionId} ${String(await taskChangeOpen())}`);
      await announced.read?.();
    },
    deliver(_sessionId, turnId, message, read) {
      calls.push(`session.deliver ${turnId}`);
      if (input.failure) {
        return Promise.reject(input.failure);
      }

      if (input.refused) {
        return Promise.reject(
          new SessionError('TURN_CONFLICT', 'closed', { reason: 'turn-input-closed' }),
        );
      }

      delivered.push({ turnId, text: message.text, origin: message.origin, read });

      return Promise.resolve();
    },
    turnEnding: (sessionId) =>
      Promise.resolve({
        session: created.has(sessionId),
        ...(options.turnEnding ? { ending: options.turnEnding } : {}),
      }),
    turnAdmitted: () => Promise.resolve(),
    turnEnded: (turnId) =>
      live.running
        ? new Promise((resolve) => {
            endings.set(turnId, resolve);
          })
        : undefined,
  };

  /** The running Turn ends (its finalize ran), stopped by the owner or not. */
  async function endTurn(stopped = false) {
    live.running = false;
    const journal = attempt!.journal;
    const turnId = journal.turns.at(-1)!.turnId;
    attempt = {
      ...attempt!,
      journal: {
        ...journal,
        turns: journal.turns.map((turn, index) =>
          index === journal.turns.length - 1 ? { ...turn, finalizedAt: 'tf' } : turn,
        ),
      },
    };
    endings.get(turnId)?.({ stopped });
    // The continuation runs after the Turn's end is observed.
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  return {
    calls,
    reads,
    operations,
    messages,
    startedModes,
    applied,
    setSessionMode(mode: typeof selectedSessionMode) {
      selectedSessionMode = mode;
    },
    delivery,
    createdModes,
    startedRules,
    createdTitles,
    origins,
    carriedOrigins,
    announced,
    context,
    execution: createAgentStepExecution({
      engine,
      sessions: () => sessions,
      now: () => Date.parse(NOW),
      ...(options.projectId !== undefined ? { projectId: () => options.projectId } : {}),
      ...(options.sessionOwners ? { sessionOwners: () => options.sessionOwners } : {}),
      ...(options.slots ? { maxConcurrentAgents: options.slots.max } : {}),
    }),
    /** The same Engine and Sessions after a Runtime restart: nothing of this process is kept. */
    restarted: () => createAgentStepExecution({ engine, sessions: () => sessions }),
    attempt: () => attempt,
    live,
    input,
    delivered,
    endTurn,
    entries,
    home,
    baselineNow,
    /** The Engine changed the attempt's journal (a suspension held, then rejected). */
    editJournal: (
      change: (journal: ActiveAgentAttempt['journal']) => ActiveAgentAttempt['journal'],
    ) => {
      attempt = { ...attempt!, journal: change(attempt!.journal) };
    },
    /** The provider no longer has this Session (lost with its native state). */
    loseSession: (sessionId: string) => {
      created.delete(sessionId);
    },
    /** The attempt ended (finished, returned or taken over) with its journal kept. */
    closeAttempt() {
      ended = attempt!.journal;
      attempt = undefined;
    },
  };
}

const request = (requestId: string, overrides: { attempt?: number } = {}) => ({
  subject,
  principal: 'owner',
  requestId,
  expected: {
    step: 'breakdown',
    ...(overrides.attempt !== undefined ? { attempt: overrides.attempt } : {}),
  },
  // A new attempt names its Session; Continue works in its own.
  ...(overrides.attempt === undefined ? { session: { kind: 'fresh' as const } } : {}),
});

/**
 * The run is ready for the next step, which may continue these Sessions, newest first (ADR 0030);
 * `role`: those the step's role worked in, newest first; `facts`: what the definitions and the
 * history say about the agent; `providers`: the provider of a Session, where it is not the launch's.
 */
const continuableFor = (
  role: readonly string[],
  sessionIds: readonly string[],
  facts: Partial<RecommendationFacts> = {},
  providers: Record<string, string> = {},
  /** The model the attempt that ran the Session recorded; empty when it recorded none. */
  recordedModel = 'configured',
): ActionProjection => {
  const reuse = sessionIds.map((sessionId, index) => ({
    sessionId,
    source: index === 0 ? 'current' : 'earlier',
    origin: { step: 'plan', stepTitle: 'Plan', attempt: 1, at: 't1' },
    available: true,
    launch: {
      ...launch,
      model: recordedModel,
      provider: providers[sessionId] ?? launch.provider,
    },
  }));

  return {
    subject,
    position: {
      kind: 'ready',
      next: {
        step: { id: 'breakdown', title: 'Break it down' },
        human: true,
        agent: {
          kind: 'available',
          launch,
          session: {
            preferred: role[0] ? { kind: 'reuse', sessionId: role[0] } : { kind: 'fresh' },
            canStartFresh: true,
            canReuseCurrent: true,
            reuse: reuse.slice(0, 20),
            candidates: reuse.map((option) => ({
              sessionId: option.sessionId,
              provider: option.launch.provider,
              ...(role.includes(option.sessionId)
                ? { roleOrder: role.indexOf(option.sessionId) }
                : {}),
              option,
            })),
            facts: {
              archetype: launch.archetype,
              launches: [],
              authors: [],
              stepSessions: [],
              ...facts,
            },
          },
        },
      },
    },
    actions: {},
  } as unknown as ActionProjection;
};

/** The same, the role's Session being the last of them. */
const continuable = (...sessionIds: readonly string[]): ActionProjection =>
  continuableFor(sessionIds.slice(-1), sessionIds);

/** A new attempt that continues `sessionId`. */
const reusing = (requestId: string, sessionId: string) => ({
  ...request(requestId),
  session: { kind: 'reuse' as const, sessionId },
});

describe('agent step execution', () => {
  it('creates the fresh Session only after the Engine admitted the start, with the id the actor names', async () => {
    const { calls, execution, attempt } = fakes();
    const id = '00000000-0000-4000-8000-000000000001';

    const result = await execution.startAgentStepExecution(request(id));

    expect(calls).toEqual([
      'baseline',
      'session.validate controlled m',
      'engine.start new',
      `session.create ${derivedId(ATTEMPT, 'session-request')}`,
      `session.start ${derivedId(id, 'session')}`,
    ]);
    expect(result).toMatchObject({
      kind: 'started',
      session: 'fresh',
      sessionId: derivedId(id, 'session'),
    });
    expect(attempt()?.journal.actor.details.sessionId).toBe(derivedId(id, 'session'));
    expect(attempt()?.launch).toMatchObject({ session: 'fresh' });
  });

  it('runs a start and a Continue each as one Engine operation, from the first check to the Turn', async () => {
    const { calls, operations, execution } = fakes({ operation: true });

    await execution.startAgentStepExecution(request('00000000-0000-4000-8000-000000000021'));
    await execution.startAgentStepExecution(
      request('00000000-0000-4000-8000-000000000022', { attempt: 1 }),
    );

    expect(operations).toHaveLength(2);
    expect(operations.flat()).toEqual(calls);
    expect(operations[1]).toContain('engine.start continue');
  });

  it('refuses a selection the provider cannot run before the Engine starts an attempt', async () => {
    const reason =
      'The installed Claude has no auto mode for this model; choose another model or mode.';
    const { calls, execution, attempt } = fakes({ refuseSelection: reason });

    await expect(
      execution.startAgentStepExecution(request('00000000-0000-4000-8000-00000000000c')),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      message: reason,
      option: { kind: 'unavailable', reason: 'provider-not-ready', detail: reason },
    });
    expect(calls).toEqual(['baseline', 'session.validate controlled m']);
    expect(attempt()).toBeUndefined();
  });

  it('checks a Continue with the Session it reuses before binding another Turn', async () => {
    const { calls, execution } = fakes();
    await execution.startAgentStepExecution(request('00000000-0000-4000-8000-00000000000d'));
    calls.length = 0;

    await execution.startAgentStepExecution(
      request('00000000-0000-4000-8000-00000000000e', { attempt: 1 }),
    );

    expect(calls.indexOf('session.validate controlled m')).toBeLessThan(
      calls.indexOf('engine.start continue'),
    );
  });

  it('leaves no Session when the Engine refuses the start', async () => {
    const { calls, execution } = fakes({ refuseStart: true });

    await expect(
      execution.startAgentStepExecution(request('00000000-0000-4000-8000-000000000002')),
    ).rejects.toThrow('refused');
    expect(calls.filter((call) => /^session.(create|start)/.test(call))).toEqual([]);
  });

  it('starts nothing when the caller takes the start back before the attempt is recorded', async () => {
    const { calls, execution } = fakes();
    const backed = new Error('taken back');

    await expect(
      execution.startAgentStepExecution({
        ...request('00000000-0000-4000-8000-000000000002'),
        stillWanted: () => Promise.reject(backed),
      }),
    ).rejects.toBe(backed);
    expect(calls.filter((call) => /^(engine.start|session.(create|start))/.test(call))).toEqual([]);
  });

  it('completes a retried start without a second attempt, Session or Turn', async () => {
    const { calls, messages, execution } = fakes({ failFirstTurnStart: true });
    const id = '00000000-0000-4000-8000-000000000003';
    await expect(execution.startAgentStepExecution(request(id))).rejects.toThrow('lost');

    const retried = await execution.startAgentStepExecution(request(id));
    const again = await execution.startAgentStepExecution(request(id));

    expect(retried).toEqual(again);
    expect(calls.filter((call) => call.startsWith('engine.start'))).toHaveLength(1);
    // The Session create replays (same request id); the Turn starts once it was not admitted.
    expect(calls.filter((call) => call.startsWith('session.start'))).toHaveLength(2);
    // The start briefs with the context it recorded; the retry asks the Engine for the bound Turn's.
    expect(messages).toEqual(['started\n', `retried ${derivedId(id, 'invocation')}\n`]);

    expect(await execution.startedBy(retried.attemptId, id)).toBe(true);
    expect(await execution.startedBy(retried.attemptId, 'by-hand')).toBe(false);
  });

  it('proves for no request that it started an attempt without a journal', async () => {
    expect(await fakes().execution.startedBy('attempt-elsewhere', 'any')).toBe(false);
  });

  it('refuses the same request id with another payload instead of finishing the earlier choice', async () => {
    const { calls, execution } = fakes({ failFirstTurnStart: true });
    const id = '00000000-0000-4000-8000-00000000000b';
    await expect(execution.startAgentStepExecution({ ...request(id), model: 'm' })).rejects.toThrow(
      'lost',
    );

    await expect(
      execution.startAgentStepExecution({ ...request(id), model: 'other' }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
    expect(calls.filter((call) => call.startsWith('session.start'))).toHaveLength(1);

    // The identical payload is the retry: it completes the Turn the first request bound.
    await expect(
      execution.startAgentStepExecution({ ...request(id), model: 'm' }),
    ).resolves.toMatchObject({ kind: 'started', turnId: derivedId(id, 'turn') });
  });

  it('replays a dispatched Turn without briefing it again, after its agent changed files', async () => {
    const { execution, context } = fakes();
    const id = '00000000-0000-4000-8000-00000000000a';
    const started = await execution.startAgentStepExecution(request(id));

    context.changed = true;

    await expect(execution.startAgentStepExecution(request(id))).resolves.toEqual(started);
  });

  it('continues in the attempt Session and replays a retried Continue', async () => {
    const { calls, execution, origins } = fakes();
    await execution.startAgentStepExecution(request('00000000-0000-4000-8000-000000000004'));
    const id = '00000000-0000-4000-8000-000000000005';

    const continued = await execution.startAgentStepExecution(request(id, { attempt: 1 }));
    const retried = await execution.startAgentStepExecution(request(id, { attempt: 1 }));

    expect(continued).toMatchObject({ kind: 'continued', session: 'reuse' });
    expect(retried).toEqual(continued);
    expect(calls.filter((call) => call === 'engine.start continue')).toHaveLength(1);
    expect(calls.filter((call) => call.startsWith('session.create'))).toHaveLength(1);
    // The Continue's request says it continues the attempt; the start's does not.
    expect(origins.map((origin) => (origin as { continuation?: true }).continuation)).toEqual([
      undefined,
      true,
    ]);
  });

  it('continues queued owner messages in the mode captured when they were sent', async () => {
    const f = fakes({ waiting: 'question', noLiveInput: true });
    const startId = '00000000-0000-4000-8000-0000000000e5';
    const started = await f.execution.startAgentStepExecution(request(startId));
    const sessionId = started.sessionId;

    await f.execution.ownerMessage({
      subject,
      sessionId,
      principal: 'owner',
      requestId: '00000000-0000-4000-8000-0000000000e6',
      message: 'Continue in Plan mode.',
      mode: 'read-only',
      providerModeId: 'plan',
    });
    expect(f.attempt()?.journal.ownerMessages?.[0]).toMatchObject({
      mode: 'read-only',
      providerModeId: 'plan',
      state: 'queued',
    });

    f.setSessionMode('unrestricted');
    await f.endTurn();
    await f
      .restarted()
      .startAgentStepExecution(request('00000000-0000-4000-8000-0000000000e7', { attempt: 1 }));

    expect(f.startedModes[1]).toEqual({ mode: 'read-only', providerModeId: 'plan' });
  });

  it('(e) re-sends the attempt after a process stop incrementally once its delivery was confirmed, whole when it never was', async () => {
    const sections = (): BriefSection[] => [
      { id: 'header', lines: ['# Brief: Break it down', 'Attempt 1.'] },
      { id: 'purpose', lines: ['Purpose: split it.'] },
      { id: 'rules', lines: ['## Rules', '- Ask the owner.'] },
      { id: 'operations-allowed', lines: ['## Operations you may call in this Turn'] },
    ];
    const f = fakes({ briefSections: sections });
    // The provider never answered the first Turn (it stopped first): nothing counts as delivered.
    f.delivery.confirm = false;
    await f.execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000e1'));
    await f.execution.startAgentStepExecution(
      request('00000000-0000-4000-8000-0000000000e2', { attempt: 1 }),
    );
    // This Turn's provider answers it: from now on the conversation holds the brief.
    f.delivery.confirm = true;
    for (const id of ['e3', 'e4']) {
      await f.execution.startAgentStepExecution(
        request(`00000000-0000-4000-8000-0000000000${id}`, { attempt: 1 }),
      );
    }

    const full = renderBriefSections(sections());
    expect(f.messages.slice(0, 3)).toEqual([full, full, full]);
    expect(f.messages[3]).not.toContain('## Rules');
    expect(f.messages[3]).toContain('## Delivered earlier in this conversation');
    expect(f.messages[3]).toContain('they still apply: Rules.');
    expect(f.messages[3]).toContain('`nevo-specflow workflow brief spec-1`');
    expect(f.messages[3]).toContain('Purpose: split it.');
    expect(
      f.origins.map((origin) => (origin as { omittedSections?: string[] }).omittedSections),
    ).toEqual([undefined, undefined, undefined, ['rules']]);
  });

  it.each([
    ['the conversation that wrote it gets no copy', '00000000-0000-4000-8000-0000000000f1', false],
    ['another conversation gets it', '00000000-0000-4000-8000-0000000000ff', true],
  ])('sends the previous attempt of the step: %s', async (_label, writer, sent) => {
    let previous: BriefSection[] = [];
    const f = fakes({
      briefSections: () => [{ id: 'header', lines: ['# Brief'] }, ...previous],
      previousAttemptTurnIds: [derivedId(writer, 'turn')],
    });
    await f.execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f1'));
    previous = [{ id: 'previous-attempt', lines: ['## Your previous attempt', 'Feedback.'] }];
    await f.execution.startAgentStepExecution(
      request('00000000-0000-4000-8000-0000000000f2', { attempt: 1 }),
    );

    expect(f.messages[1]!.includes('Feedback.')).toBe(sent);
  });

  it('carries the answers the owner gave that never reached the agent, and only those, into a Continue', async () => {
    const startId = '00000000-0000-4000-8000-0000000000b1';
    const { execution, messages } = fakes({
      undelivered: {
        [derivedId(startId, 'turn')]: [
          {
            text: 'Where should the tooltip go?',
            options: [
              { id: '0', label: 'Info button on reason line' },
              { id: '1', label: 'Native title' },
            ],
            answer: { optionIds: ['0'] },
          },
          {
            header: 'Language',
            text: 'Both languages?',
            options: [{ id: '0', label: 'EN + PL' }],
            answer: { optionIds: ['0'], text: 'and keep the wording plain' },
          },
        ],
      },
    });
    await execution.startAgentStepExecution(request(startId));

    await execution.startAgentStepExecution(
      request('00000000-0000-4000-8000-0000000000b2', { attempt: 1 }),
    );

    expect(messages[0]).not.toContain('## Answers the owner gave');
    expect(messages[1]).toContain('## Answers the owner gave before your Turn ended');
    expect(messages[1]).toContain('Questions not listed here were not answered.');
    expect(messages[1]).toContain(
      'Your question: Where should the tooltip go?\nThe owner chose (from your options): Info button on reason line',
    );
    expect(messages[1]).toContain(
      'Your question: Both languages?\nThe owner chose (from your options): EN + PL\nThe owner wrote:\n> and keep the wording plain',
    );

    // The next Continue reads the Turn before it, which left no answers behind.
    await execution.startAgentStepExecution(
      request('00000000-0000-4000-8000-0000000000b3', { attempt: 1 }),
    );
    expect(messages[2]).not.toContain('## Answers the owner gave');
  });

  it("sends a Continue's note in the attempt's own Turn, records it on the Turn and marks it for the transcript", async () => {
    const { execution, origins, messages, attempt } = fakes();
    await execution.startAgentStepExecution(request('00000000-0000-4000-8000-00000000000e'));
    const note = 'You timed out twice: run the tests one file at a time.';

    await execution.startAgentStepExecution({
      ...request('00000000-0000-4000-8000-00000000000f', { attempt: 1 }),
      message: note,
    });

    // The same attempt Turn, with the attempt's own brief and permissions: no separate chat Turn.
    expect(messages).toHaveLength(2);
    // The note is the owner's last message: an instruction, never an untrusted fence (D23).
    expect(messages[1]).toContain('## Messages from the owner (instructions, in order)');
    expect(messages[1]).toContain(`Message 1 (sent with this request):\n> ${note}`);
    expect(messages[1]).not.toContain('<untrusted source="owner">');
    expect(attempt()!.journal.turns.at(-1)).toMatchObject({ ownerNote: note });
    expect(origins[1]).toMatchObject({ continuation: true, ownerNote: note });
    expect((origins[0] as { ownerNote?: string }).ownerNote).toBeUndefined();
  });

  it('stops the running Turn of the attempt the owner was shown', async () => {
    const { calls, execution, attempt } = fakes();
    await execution.startAgentStepExecution(request('00000000-0000-4000-8000-000000000006'));
    const turnId = attempt()!.journal.turns.at(-1)!.turnId;

    await expect(
      execution.stopAgentStepExecution({
        subject,
        principal: 'owner',
        requestId: 'r',
        attemptId: 'other',
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });
    await expect(
      execution.stopAgentStepExecution({
        subject,
        principal: 'owner',
        requestId: 'r',
        attemptId: ATTEMPT,
      }),
    ).resolves.toMatchObject({ attemptId: ATTEMPT, turnId });
    expect(calls.at(-1)).toBe(
      `session.cancel ${derivedId('00000000-0000-4000-8000-000000000006', 'session')} ${turnId}`,
    );
  });

  it('never reads the checkout for the projection; the explicit check does', async () => {
    const { calls, execution } = fakes();

    const projected = await execution.decorate(subject, ready);
    expect(projected.position).toMatchObject({
      next: { agent: { kind: 'available', baseline: 'unchecked' } },
    });
    expect(calls).toEqual([]);

    const checked = await execution.check(subject);
    expect(checked).toEqual({
      position: { step: 'breakdown' },
      agent: { kind: 'available', launch },
    });
    expect(calls).toEqual(['baseline']);
  });

  it('counts a crashed attempt awaiting recovery in the limit and says it holds a slot', async () => {
    const full = fakes({ slots: { claims: ['live-1', 'crashed-1'], live: ['live-1'], max: 2 } });
    const next = (await full.execution.decorate(subject, ready)).position;
    const agent = next.kind === 'ready' ? next.next?.agent : undefined;
    expect(agent).toMatchObject({ kind: 'unavailable', reason: 'agent-limit' });
    expect(agent && 'detail' in agent ? agent.detail : '').toContain(
      'One of them is an attempt awaiting recovery after a crash',
    );

    const free = fakes({ slots: { claims: ['crashed-1'], live: [], max: 2 } });
    const shown = (await free.execution.decorate(subject, ready)).position;
    expect(shown.kind === 'ready' ? shown.next?.agent.kind : undefined).toBe('available');
  });

  it('tells Create with an agent the project limit before anything exists, as a start judges it', async () => {
    const full = fakes({
      slots: { claims: ['live-1', 'live-2'], live: ['live-1', 'live-2'], max: 2 },
    });
    await expect(full.execution.admission()).resolves.toMatchObject({
      blocker: { kind: 'unavailable', reason: 'agent-limit' },
    });
    expect(full.calls).toEqual([]);

    const free = fakes({ slots: { claims: ['live-1'], live: ['live-1'], max: 2 } });
    await expect(free.execution.admission()).resolves.toEqual({});
  });

  it('checks an agent for a Session outside the steps as a start does, without reading Git', async () => {
    const free = fakes();
    await expect(free.execution.checkSession(SPEC, launch)).resolves.toMatchObject({
      kind: 'available',
      launch,
      baseline: 'unchecked',
    });
    expect(free.calls).toEqual([]);

    const full = fakes({ slots: { claims: ['live-1'], live: ['live-1'], max: 1 } });
    await expect(full.execution.checkSession(SPEC, launch)).resolves.toMatchObject({
      kind: 'unavailable',
      reason: 'agent-limit',
    });
  });

  it('refuses every start and a message to the attempt in the middle of a Git operation, writing nothing', async () => {
    const gitOperation = { kind: 'merge', startedBy: 'git' } as const;
    const options: { gitOperation?: AgentRuntimeFacts['gitOperation'] } = {};
    const f = fakes(options);
    const { sessionId } = await f.execution.startAgentStepExecution(
      request('00000000-0000-4000-8000-0000000000d1'),
    );
    await f.endTurn();
    f.calls.length = 0;
    options.gitOperation = gitOperation;
    const option = { kind: 'unavailable', reason: 'git-operation-in-progress', gitOperation };
    const refusal = { code: 'WORKFLOW_AGENT_UNAVAILABLE', option };

    await expect(
      f.execution.startAgentStepExecution(
        request('00000000-0000-4000-8000-0000000000d2', { attempt: 1 }),
      ),
    ).rejects.toMatchObject(refusal);
    await expect(
      f.execution.ownerMessage({
        subject,
        sessionId,
        principal: 'owner',
        requestId: '00000000-0000-4000-8000-0000000000d3',
        message: 'Go on.',
      }),
    ).rejects.toMatchObject(refusal);
    expect(f.attempt()?.journal.ownerMessages ?? []).toEqual([]);
    // The agent of a decision.
    expect(await f.execution.checkSession(SPEC, launch)).toMatchObject(option);

    for (const before of [undefined, ownerHolds]) {
      const fresh = fakes({ gitOperation, ...(before ? { before } : {}) });
      expect((await fresh.execution.check(subject)).agent).toMatchObject(option);
      await expect(
        fresh.execution.startAgentStepExecution({
          ...request('00000000-0000-4000-8000-0000000000d4'),
          ...(before ? { expected: { step: 'breakdown', attempt: 1, handOver: true } } : {}),
        }),
      ).rejects.toMatchObject(refusal);
      expect(fresh.calls).toEqual([]);
    }

    expect(f.calls.filter((call) => call.includes('.start'))).toEqual([]);
  });

  it("names the agent holding the checkout for another subject, never for the subject's own", async () => {
    const hold: CheckoutHold = {
      kind: 'agent-outcome-unknown',
      subject: { specId: SPEC, taskId: 'api', title: 'API' },
      sessionId: 'session-b',
    };
    const allowAll = { can: () => true } as unknown as RequestAuthorization;
    const { execution } = fakes({ hold });

    expect((await execution.decorate(subject, ready, allowAll)).checkoutHold).toEqual(hold);
    expect(
      (await execution.decorate({ kind: 'task', specId: SPEC, taskId: 'api' }, ready, allowAll))
        .checkoutHold,
    ).toBeUndefined();
    expect(
      (await fakes().execution.decorate(subject, ready, allowAll)).checkoutHold,
    ).toBeUndefined();

    // A Session's own Turn (no attempt) holds the checkout on the Specification's own projection.
    const turn: CheckoutHold = {
      kind: 'agent-working',
      subject: { specId: SPEC, title: 'Spec' },
      sessionId: 'session-adhoc',
      sessionTurn: true,
    };
    const spec = { kind: 'specification', specId: SPEC } as const;
    const adhocOwners: SessionReferenceOwner = {
      resolve: () => Promise.resolve(null),
      resolveMany: (ids) =>
        Promise.resolve(
          new Map(
            ids.includes('session-adhoc')
              ? [
                  [
                    'session-adhoc',
                    {
                      projectId: 'proj-1',
                      sessionId: 'session-adhoc',
                      specId: SPEC,
                      workspaceId: WORKSPACE,
                    },
                  ],
                ]
              : [],
          ),
        ),
    };
    expect(
      (
        await fakes({ hold: turn, sessionOwners: adhocOwners }).execution.decorate(
          spec,
          ready,
          allowAll,
        )
      ).checkoutHold,
    ).toEqual(turn);
  });

  it('redacts checkout holds and 409/check busy holders when the caller lacks view rights (#257)', async () => {
    const otherHold: CheckoutHold = {
      kind: 'agent-working',
      subject: { specId: 'secret-spec', taskId: 'secret-task', title: 'Secret Feature' },
      sessionId: 'secret-session',
    };
    const busy = {
      detail:
        "The agent working on Secret Feature is working in this checkout; wait until it stops. Agents in other Specifications' worktrees do not block this one.",
      holder: otherHold,
    };
    const denyAll = { can: () => false } as unknown as RequestAuthorization;
    const allowSpec = {
      can: (target: { capability: string; scope?: Record<string, unknown> }) =>
        target.capability === 'spec.view' && target.scope?.specId === 'secret-spec',
    } as unknown as RequestAuthorization;

    const { execution } = fakes({ hold: otherHold, busyWriter: busy, projectId: 'proj-1' });

    expect((await execution.decorate(subject, ready, denyAll)).checkoutHold).toEqual({
      kind: 'agent-working',
      redacted: true,
    });
    expect((await execution.decorate(subject, ready, allowSpec)).checkoutHold).toEqual(otherHold);

    const checkedDenied = await execution.check(subject, denyAll);
    expect(checkedDenied.agent).toMatchObject({
      kind: 'unavailable',
      reason: 'checkout-busy',
      holder: { kind: 'agent-working', redacted: true },
    });
    expect(
      checkedDenied.agent.kind === 'unavailable' ? checkedDenied.agent.detail : '',
    ).not.toContain('Secret Feature');

    const checkedAllowed = await execution.check(subject, allowSpec);
    expect(checkedAllowed.agent).toMatchObject({
      kind: 'unavailable',
      reason: 'checkout-busy',
      holder: otherHold,
    });

    await expect(
      execution.startAgentStepExecution({
        ...request('00000000-0000-4000-8000-000000000257'),
        authz: denyAll,
      }),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      option: {
        kind: 'unavailable',
        reason: 'checkout-busy',
        holder: { kind: 'agent-working', redacted: true },
      },
    });

    // A Session's own Turn requires session.view on that Session.
    const turnHold: CheckoutHold = {
      kind: 'agent-outcome-unknown',
      subject: { specId: SPEC, title: 'Spec' },
      sessionId: 'session-private',
      sessionTurn: true,
    };
    const sessionOwners: SessionReferenceOwner = {
      resolve: () => Promise.resolve(null),
      resolveMany: (ids) =>
        Promise.resolve(
          new Map(
            ids.includes('session-private')
              ? [
                  [
                    'session-private',
                    {
                      projectId: 'proj-1',
                      sessionId: 'session-private',
                      specId: SPEC,
                      workspaceId: WORKSPACE,
                    },
                  ],
                ]
              : [],
          ),
        ),
    };
    const allowSession = {
      can: (target: { capability: string; scope?: Record<string, unknown> }) =>
        target.capability === 'session.view' && target.scope?.sessionId === 'session-private',
    } as unknown as RequestAuthorization;
    const specSubject = { kind: 'specification', specId: SPEC } as const;
    const turnExecution = fakes({
      hold: turnHold,
      projectId: 'proj-1',
      sessionOwners,
    }).execution;

    expect((await turnExecution.decorate(specSubject, ready, denyAll)).checkoutHold).toEqual({
      kind: 'agent-outcome-unknown',
      redacted: true,
    });
    expect((await turnExecution.decorate(specSubject, ready, allowSession)).checkoutHold).toEqual(
      turnHold,
    );

    // interruptCheck also passes authz to judged() for successor.agent (#257).
    const interruptCheckHold = async (authz?: RequestAuthorization) => {
      const f = fakes({ hold: otherHold, busyWriter: busy, projectId: 'proj-1' });
      const checked = await f.execution.check(subject, allowSpec);
      expect(checked.agent.kind).toBe('unavailable');
      const engineWithInterrupt: AgentStepEngine = {
        ...({} as AgentStepEngine),
        activeAttempt: () => Promise.resolve(undefined),
        workspaceIdOf: () => Promise.resolve(WORKSPACE),
        unfinishedGitOperation: () => Promise.resolve(undefined),
        busyWriter: () => Promise.resolve(busy),
        runningAgents: () => Promise.resolve([]),
        interruptCheck: () =>
          Promise.resolve({
            interrupt: {
              kind: 'available',
              work: 'none',
              paths: [],
              count: 0,
              digest: 'a'.repeat(64),
            },
            successor: {
              step: 'review',
              agent: { kind: 'available', launch },
            },
          }),
      };
      const exec = createAgentStepExecution({
        engine: engineWithInterrupt,
        sessions: () =>
          ({
            available: () => true,
            provider: () => undefined,
            create: () => Promise.reject(new Error('unused')),
            validate: () => Promise.resolve({ ok: true as const, model: 'm' }),
            startTurn: () => Promise.reject(new Error('unused')),
            read: () => Promise.resolve(undefined),
            stop: () => Promise.resolve({ stopped: true as const }),
            turnEnding: () => Promise.resolve(undefined),
            listBySpec: () => Promise.resolve([]),
            limitStops: () => Promise.resolve([]),
          }) as unknown as AgentStepSessions,
        projectId: () => 'proj-1',
      });

      return exec.interruptCheck({ subject, step: 'breakdown', attempt: 1 }, authz);
    };

    const deniedInterrupt = await interruptCheckHold(denyAll);
    expect(deniedInterrupt.successor?.agent).toMatchObject({
      kind: 'unavailable',
      reason: 'checkout-busy',
      holder: { kind: 'agent-working', redacted: true },
    });
    const allowedInterrupt = await interruptCheckHold(allowSpec);
    expect(allowedInterrupt.successor?.agent).toMatchObject({
      kind: 'unavailable',
      reason: 'checkout-busy',
      holder: otherHold,
    });
  });

  it('tells the owner a fresh Session is missing and creates it before Continue binds a Turn', async () => {
    const { calls, execution, attempt } = fakes({ failFirstCreate: true });
    await expect(
      execution.startAgentStepExecution(request('00000000-0000-4000-8000-000000000007')),
    ).rejects.toThrow('create failed');

    // The attempt started, its Session does not exist: a state of its own, Continue is the retry.
    const projected = await execution.decorate(subject, active);
    expect(projected.agentAttempt).toMatchObject({
      turn: { state: 'session-missing' },
      continue: { kind: 'available' },
    });

    calls.length = 0;
    const id = '00000000-0000-4000-8000-000000000008';
    const continued = await execution.startAgentStepExecution(request(id, { attempt: 1 }));

    expect(calls).toEqual([
      'baseline',
      `session.create ${derivedId(ATTEMPT, 'session-request')}`,
      'session.validate controlled m',
      'engine.start continue',
      `session.start ${derivedId('00000000-0000-4000-8000-000000000007', 'session')}`,
    ]);
    expect(continued).toMatchObject({ kind: 'continued', session: 'reuse' });
    expect(attempt()?.journal.turns).toHaveLength(2);
  });

  it.each([
    ['makes the Session', 'slowCreate', 'session.create', 'session-missing'],
    ['sends the Turn', 'slowTurn', 'session.start', 'ended'],
  ] as const)(
    'shows an agent at work while its start %s, and what is recorded once that failed',
    async (_name, slow, reached, recorded) => {
      let go: () => void = () => undefined;
      const f = fakes({
        failFirstCreate: slow === 'slowCreate',
        failFirstTurnStart: slow === 'slowTurn',
        [slow]: new Promise<void>((resolve) => {
          go = resolve;
        }),
      });
      const start = f.execution.startAgentStepExecution(
        request('00000000-0000-4000-8000-000000000009'),
      );
      const failed = expect(start).rejects.toThrow();
      await vi.waitFor(() => expect(f.calls.some((call) => call.startsWith(reached))).toBe(true));

      expect((await f.execution.decorate(subject, active)).agentAttempt).toMatchObject({
        turn: { state: 'working' },
        continue: { kind: 'unavailable', cause: 'attempt-working' },
        takeOver: { kind: 'unavailable', reason: 'agent-working' },
        interrupt: { kind: 'unavailable', reason: 'agent-working' },
      });
      expect(await f.execution.turnActivity(subject, { waiting: true })).toMatchObject({
        turn: 'working',
        starting: true,
      });

      go();
      await failed;

      // No start runs any more, as after a crash: the owner can go on.
      expect((await f.execution.decorate(subject, active)).agentAttempt).toMatchObject({
        turn: { state: recorded },
        continue: { kind: 'available' },
      });
      expect(await f.execution.turnActivity(subject)).not.toHaveProperty('starting');
    },
  );

  it.each([
    ['makes the Session', 'slowCreate', 'session.create'],
    ['sends the Turn', 'slowTurn', 'session.start'],
  ] as const)(
    'stops an agent whose start still %s: only once that start is through',
    async (_name, slow, reached) => {
      let go: () => void = () => undefined;
      const f = fakes({
        [slow]: new Promise<void>((resolve) => {
          go = resolve;
        }),
      });
      const id = '00000000-0000-4000-8000-000000000009';
      const start = f.execution.startAgentStepExecution(request(id));
      await vi.waitFor(() => expect(f.calls.some((call) => call.startsWith(reached))).toBe(true));

      const stop = f.execution.stopAgentStepExecution({
        subject,
        principal: 'p1',
        requestId: '00000000-0000-4000-8000-00000000000a',
        attemptId: f.attempt()!.attemptId,
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(f.calls.filter((call) => call.startsWith('session.cancel'))).toEqual([]);

      go();
      const { turnId } = await start;
      await stop;

      const started = f.calls.findIndex((call) => call.startsWith('session.start'));
      const cancelled = f.calls.indexOf(`session.cancel ${derivedId(id, 'session')} ${turnId}`);
      expect(started).toBeGreaterThan(-1);
      expect(cancelled).toBeGreaterThan(started);
    },
  );

  it('after a Reject of a held suspension, a lost Session is said and Continue recreates it; the attempt and its work stay', async () => {
    const { execution, attempt, editJournal, loseSession } = fakes();
    const id = '00000000-0000-4000-8000-00000000000c';
    await execution.startAgentStepExecution(request(id));
    const proposal = {
      requestDigest: 'd'.repeat(64),
      invocationId: derivedId(id, 'invocation'),
      actor: attempt()!.journal.actor,
      input: { result: 'needs-spec-change', feedback: 'Undecided.' },
      transition: 'blocked-by-specification',
      submittedAt: 'x',
    };
    editJournal(
      (journal) =>
        ({
          ...journal,
          proposal: { ...proposal, state: 'held', judged: { declared: [] } },
          suspension: { state: 'held', stepTitle: 'Implement', heldAt: 'x' },
        }) as never,
    );
    loseSession(derivedId(id, 'session'));

    // Held: the owner's decision comes first, whatever became of the Session.
    expect((await execution.decorate(subject, active)).agentAttempt?.continue).toMatchObject({
      kind: 'unavailable',
      reason: 'held-suspension',
    });

    // Rejected: the same attempt continues. Its Session is gone: the attempt says so, and Continue
    // creates the attempt's Session again before it binds the next Turn (the recovery of a lost
    // Session); nothing of the attempt is dropped.
    editJournal(
      (journal) =>
        ({
          ...journal,
          proposal: {
            ...proposal,
            state: 'refused',
            refusal: { code: 'WORKFLOW_SUSPENSION_REJECTED', message: 'Rejected.' },
          },
          suspension: {
            state: 'rejected',
            stepTitle: 'Implement',
            heldAt: 'x',
            decision: { requestDigest: 'e'.repeat(64), actor: { class: 'human' }, at: 'y' },
          },
        }) as never,
    );
    expect((await execution.decorate(subject, active)).agentAttempt).toMatchObject({
      turn: { state: 'session-missing' },
      continue: { kind: 'available' },
    });
    await expect(
      execution.startAgentStepExecution(
        request('00000000-0000-4000-8000-00000000000d', { attempt: 1 }),
      ),
    ).resolves.toMatchObject({ kind: 'continued' });
    expect(attempt()?.journal).toMatchObject({
      proposal: { state: 'refused' },
      suspension: { state: 'rejected' },
    });
    expect(attempt()?.journal.turns).toHaveLength(2);
  });

  it("stops the agent's Turn when the owner's Return is recorded on the attempt", async () => {
    const { calls, execution, attempt } = fakes();
    await execution.startAgentStepExecution(request('00000000-0000-4000-8000-000000000009'));
    const turnId = attempt()!.journal.turns.at(-1)!.turnId;

    const returned = await execution.returnStep(
      {
        subject,
        step: 'solution',
        actor: { class: 'human', details: { actorId: 'o', trust: 'local' } },
      },
      'owner',
    );

    expect(returned.kind).toBe('return-requested');
    expect(calls.at(-1)).toBe(
      `session.cancel ${derivedId('00000000-0000-4000-8000-000000000009', 'session')} ${turnId}`,
    );
  });
});

describe('Hand to agent', () => {
  const hand = (requestId: string) => ({
    subject,
    principal: 'owner',
    requestId,
    expected: { step: 'breakdown', attempt: 1, handOver: true as const },
    session: { kind: 'fresh' as const },
  });

  it("checks the owner's attempt and starts the agent's next attempt in a fresh Session", async () => {
    const { calls, execution } = fakes({ before: ownerHolds });
    const id = '00000000-0000-4000-8000-0000000000e1';

    expect(await execution.check(subject)).toEqual({
      position: { step: 'breakdown', attempt: 1, handOver: true },
      agent: { kind: 'available', launch },
    });
    const result = await execution.startAgentStepExecution(hand(id));

    expect(calls).toEqual([
      'baseline hand-over',
      'baseline hand-over',
      'session.validate controlled m',
      'engine.start hand-over',
      `session.create ${derivedId(ATTEMPT, 'session-request')}`,
      `session.start ${derivedId(id, 'session')}`,
    ]);
    expect(result).toMatchObject({ kind: 'started', session: 'fresh' });
  });

  it("says the owner's uncommitted work blocks it before anything starts", async () => {
    const baseline = {
      reason: 'owner-work-uncommitted' as const,
      paths: ['src/a.ts'],
      count: 1,
    };
    const { calls, execution } = fakes({ before: ownerHolds, baseline });

    expect((await execution.check(subject)).agent).toMatchObject({
      kind: 'unavailable',
      reason: 'owner-work-uncommitted',
      paths: ['src/a.ts'],
    });
    await expect(
      execution.startAgentStepExecution(hand('00000000-0000-4000-8000-0000000000e2')),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      option: { reason: 'owner-work-uncommitted' },
    });
    expect(calls).not.toContain('engine.start hand-over');
  });

  it('leaves an attempt without a journal to the owner, and never says that its agent works', async () => {
    const { calls, execution } = fakes({ before: active, unrecorded: true, existing: [] });

    expect((await execution.decorate(subject, active)).agentAttempt).toMatchObject({
      attemptId: 'attempt-elsewhere',
      turn: { turnId: '', state: 'unrecorded', boundAt: '2026-12-01T10:00:00.000Z' },
      continue: { kind: 'unavailable', reason: 'session-unavailable' },
      takeOver: { kind: 'available' },
      interrupt: { kind: 'unavailable', reason: 'outcome-unknown' },
    });
    expect(await execution.turnActivity(subject)).toEqual({
      step: 'breakdown',
      attempt: 1,
      turn: 'unrecorded',
      startedAt: '2026-12-01T10:00:00.000Z',
    });
    await expect(execution.check(subject)).rejects.toThrow('has no record here');
    expect(calls.filter((call) => call.startsWith('engine.start'))).toEqual([]);
  });

  it.each([
    ['working', 'agent-working', 'attempt-working'],
    ['unknown', 'outcome-unknown', 'attempt-outcome-unknown'],
  ] as const)(
    'reads an attempt without a journal whose claim is %s as any such agent',
    async (unrecorded, reason, cause) => {
      const { calls, execution } = fakes({
        before: active,
        unrecorded,
        existing: ['elsewhere'],
        busy: new Set(['elsewhere']),
      });

      // The Turn is the one its Session runs: Stop agent and Check outcome name it.
      expect((await execution.decorate(subject, active)).agentAttempt).toMatchObject({
        sessionId: 'elsewhere',
        turn: { state: unrecorded, turnId: 'chat' },
        continue: { kind: 'unavailable', reason: 'checkout-busy', cause },
        takeOver: { kind: 'unavailable', reason },
        interrupt: { kind: 'unavailable', reason },
      });
      expect(await execution.turnActivity(subject)).toMatchObject({ turn: unrecorded });
      await execution.stopAgentStepExecution({
        subject,
        principal: 'owner',
        requestId: 'r',
        attemptId: 'attempt-elsewhere',
      });
      expect(calls.at(-1)).toBe('session.cancel elsewhere chat');
    },
  );

  it('reads an attempt whose journal and Session are both gone without a Turn to name', async () => {
    const { execution } = fakes({ before: active, unrecorded: 'unknown', existing: [] });

    expect((await execution.decorate(subject, active)).agentAttempt).toMatchObject({
      turn: { state: 'unknown', turnId: '' },
      takeOver: { kind: 'unavailable', reason: 'outcome-unknown' },
    });
  });

  it('says a provider the Runtime is still checking passes by itself, not as a fault', async () => {
    const { execution } = fakes({ providerUnchecked: true });

    expect((await execution.check(subject)).agent).toMatchObject({
      kind: 'unavailable',
      reason: 'provider-not-ready',
      checking: true,
      detail: expect.stringMatching(/still checking/) as string,
    });
  });

  it('refuses a stale attempt', async () => {
    const { execution } = fakes({ before: ownerHolds });

    await expect(
      execution.startAgentStepExecution({
        ...hand('00000000-0000-4000-8000-0000000000e3'),
        expected: { step: 'breakdown', attempt: 2, handOver: true },
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });
  });

  it('reports a configured model the provider does not offer as no model, and needs the owner to choose', async () => {
    const { execution, calls } = fakes({ models: ['opus', 'sonnet'] });

    const projected = await execution.decorate(subject, ready);
    const agent = projected.position.kind === 'ready' ? projected.position.next.agent : undefined;
    expect(agent).toEqual({
      kind: 'available',
      launch: { ...launch, model: '' },
      modelRequired: true,
      baseline: 'unchecked',
    });
    expect((await execution.check(subject)).agent).toMatchObject({
      kind: 'available',
      modelRequired: true,
      launch: { model: '' },
    });

    await expect(
      execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f1')),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    expect(calls).not.toContain('engine.start new');
    // The owner's choice from the provider's list starts it.
    await expect(
      execution.startAgentStepExecution({
        ...request('00000000-0000-4000-8000-0000000000f2'),
        model: 'opus',
      }),
    ).resolves.toMatchObject({ kind: 'started' });
  });

  // #317: the agent settings name the provider but no model; the Engine already asks for one.
  it("keeps a model the agent settings do not name as the owner's choice, and starts with it", async () => {
    const withoutModel = {
      subject,
      position: {
        kind: 'ready',
        next: {
          step: { id: 'breakdown', title: 'Break it down' },
          human: true,
          agent: {
            kind: 'available',
            launch: { ...launch, model: '', effort: 'high' },
            modelRequired: true,
          },
        },
      },
      actions: {},
    } as unknown as ActionProjection;
    const { execution, calls } = fakes({ models: ['opus', 'sonnet'], before: withoutModel });

    const projected = await execution.decorate(subject, withoutModel);
    expect(projected.position.kind === 'ready' && projected.position.next.agent).toEqual({
      kind: 'available',
      launch: { ...launch, model: '', effort: 'high' },
      modelRequired: true,
      baseline: 'unchecked',
    });
    await expect(
      execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f5')),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    expect(calls).not.toContain('engine.start new');
    await expect(
      execution.startAgentStepExecution({
        ...request('00000000-0000-4000-8000-0000000000f6'),
        model: 'sonnet',
      }),
    ).resolves.toMatchObject({ kind: 'started', session: 'fresh' });
    expect(calls).toContain('session.validate controlled sonnet');
  });

  // #317: the agent settings name no agent for the role; the owner chooses one and its model.
  it('judges no provider while none is chosen, and starts with the agent the owner chose', async () => {
    const noAgent = {
      subject,
      position: {
        kind: 'ready',
        next: {
          step: { id: 'breakdown', title: 'Break it down' },
          human: true,
          agent: {
            kind: 'available',
            launch: { ...launch, provider: '', model: '' },
            providerRequired: true,
            modelRequired: true,
          },
        },
      },
      actions: {},
    } as unknown as ActionProjection;
    const { execution, calls } = fakes({ models: ['opus', 'sonnet'], before: noAgent });

    // Not "provider not ready": there is no provider to judge yet.
    expect((await execution.check(subject)).agent).toMatchObject({
      kind: 'available',
      providerRequired: true,
      launch: { provider: '', model: '' },
    });
    await expect(
      execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f7')),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
      message: expect.stringMatching(/Choose an agent/) as string,
    });
    expect(calls).not.toContain('engine.start new');
    await expect(
      execution.startAgentStepExecution({
        ...request('00000000-0000-4000-8000-0000000000f8'),
        provider: 'controlled',
        model: 'opus',
      }),
    ).resolves.toMatchObject({ kind: 'started', session: 'fresh' });
    expect(calls).toContain('session.validate controlled opus');
  });

  it('proposes the alias that runs the configured model, with its effort, and starts with it', async () => {
    const withEffort = {
      subject,
      position: {
        kind: 'ready',
        next: {
          step: { id: 'breakdown', title: 'Break it down' },
          human: true,
          agent: { kind: 'available', launch: { ...launch, effort: 'high' } },
        },
      },
      actions: {},
    } as unknown as ActionProjection;
    const { execution, calls, attempt } = fakes({
      models: ['default', 'opus'],
      resolved: { default: 'm', opus: 'm' },
      before: withEffort,
    });

    const projected = await execution.decorate(subject, withEffort);
    expect(projected.position.kind === 'ready' && projected.position.next.agent).toMatchObject({
      kind: 'available',
      launch: { model: 'opus', effort: 'high' },
    });
    expect(projected.position.kind === 'ready' && projected.position.next.agent).not.toHaveProperty(
      'modelRequired',
    );
    await expect(
      execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f4')),
    ).resolves.toMatchObject({ kind: 'started' });
    expect(calls).toContain('session.validate controlled opus');
    expect(attempt()?.journal.actor.details).toMatchObject({
      providerTitle: 'Controlled',
      model: 'opus',
      modelTitle: 'opus',
    });
  });

  it('names the model, effort and work mode a continued Session runs, not the agent settings', async () => {
    const { execution } = fakes({
      existing: ['earlier'],
      autoFor: ['opus'],
      sessionModel: { modelId: 'opus', effort: 'high', providerModeId: 'acceptEdits' },
    });

    const projected = await execution.decorate(subject, continuable('earlier'));
    // The Session's own mode, even where a fresh Session would run in auto.
    expect(projected.position.kind === 'ready' && projected.position.next.agent).toMatchObject({
      kind: 'available',
      session: {
        reuse: [
          {
            sessionId: 'earlier',
            available: true,
            launch: { model: 'opus', effort: 'high' },
            workMode: { providerModeId: 'acceptEdits', title: 'Accept edits' },
          },
        ],
      },
    });
  });

  it('keeps an offered model as it is', async () => {
    const projected = await fakes({ models: ['m'] }).execution.decorate(subject, ready);
    expect(projected.position.kind === 'ready' && projected.position.next.agent).not.toHaveProperty(
      'modelRequired',
    );
  });

  it('says the agent waits for the owner while its Session asks a question or a permission', async () => {
    const { execution } = fakes({ waiting: 'permission' });
    await execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f3'));

    const projected = await execution.decorate(subject, active);
    expect(projected.agentAttempt?.turn).toMatchObject({
      state: 'working',
      waitingForOwner: { kind: 'permission', interactionId: 'interaction-1' },
    });
  });

  it('says why the ended Turn stopped, from its Session record, in the view and the activity', async () => {
    const viewer = (limits: boolean) => ({ can: () => limits }) as unknown as RequestAuthorization;
    const limit = { kind: 'usage' as const, resetsAt: '2026-12-15T18:00:00.000Z' };
    const f = fakes({
      projectId: 'project',
      running: true,
      turnEnding: {
        outcome: 'failed',
        error: { code: 'PROVIDER_FAILED', message: 'm', reason: 'provider-limit', limit },
      },
    });
    await f.execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f6'));
    await f.endTurn();

    const projected = await f.execution.decorate(subject, active, viewer(true));
    expect(projected.agentAttempt?.turn).toMatchObject({
      state: 'ended',
      end: { cause: 'provider-limit', limit },
    });
    // Who may not see limits is told an ordinary error.
    const hidden = await f.execution.decorate(subject, active, viewer(false));
    expect(hidden.agentAttempt?.turn.end).toEqual({ cause: 'provider-error' });
    // Continue stays as admission judges it: the stop's cause never blocks it.
    expect(projected.agentAttempt?.continue.kind).toBe('available');
    expect(await f.execution.turnActivity(subject)).toMatchObject({
      turn: 'ended',
      end: { cause: 'provider-limit', limit },
    });
  });

  it('says that the agent ended its Turn without a result, and a message then continues the attempt', async () => {
    const f = fakes({ running: true, turnEnding: { outcome: 'completed' } });
    await f.execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f8'));
    await f.endTurn();
    expect(await f.execution.turnActivity(subject)).toMatchObject({
      turn: 'ended',
      end: { cause: 'no-result' },
    });

    // The refused result of an earlier Turn is what the owner has to know then, as on the Task.
    const refusedBefore = {
      transition: 'done',
      state: 'refused',
      submittedAt: 's',
      invocationId: 'an-earlier-turn',
    } as never;
    f.editJournal((journal) => ({ ...journal, proposal: refusedBefore }));
    const activity = await f.execution.turnActivity(subject);
    expect(activity).toMatchObject({ turn: 'ended', endedAt: expect.any(String) as string });
    expect(activity).not.toHaveProperty('end');

    // Not while the Turn is not finalized: without its end it would read as never sent.
    const finalized = f.attempt()!.journal.turns;
    f.editJournal((journal) => ({
      ...journal,
      turns: journal.turns.map(({ finalizedAt: _finalizedAt, ...turn }) => turn),
    }));
    expect(await f.execution.turnActivity(subject)).toMatchObject({ end: { cause: 'no-result' } });
    f.editJournal(({ proposal: _proposal, ...journal }) => ({ ...journal, turns: finalized }));

    const answered = await f.execution.ownerMessage({
      subject,
      sessionId: f.attempt()!.journal.actor.details.sessionId!,
      principal: 'owner',
      requestId: '00000000-0000-4000-8000-0000000000f9',
      message: 'Eight hours.',
      expectedAttempt: ATTEMPT,
    });
    expect(answered?.delivery).toBe('continued');
    expect(f.attempt()?.journal.turns).toHaveLength(2);
  });

  it('keeps Continue to the owner after a refused resume: the cause is said, Resume stays possible', async () => {
    const f = fakes({
      running: true,
      turnEnding: {
        outcome: 'failed',
        error: { code: 'PROVIDER_UNAVAILABLE', message: 'm', reason: 'native-resume-refused' },
      },
    });
    await f.execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f7'));
    await f.endTurn();

    const projected = await f.execution.decorate(subject, active);
    expect(projected.agentAttempt?.turn.end).toEqual({ cause: 'native-resume-refused' });
    // The owner's explicit Resume agent may try again (owner decision, PR 2): only the automatic
    // continuation stops at the refusal.
    expect(projected.agentAttempt?.continue.kind).toBe('available');
  });

  it('runs a fresh agent Session in auto when the provider runs its model in auto, and says so first', async () => {
    const auto = fakes({ autoFor: ['m'] });
    const projected = await auto.execution.decorate(subject, ready);
    expect(projected.position.kind === 'ready' && projected.position.next.agent).toMatchObject({
      workMode: { providerModeId: 'auto', title: 'Auto' },
    });
    await auto.execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f4'));
    expect(auto.createdModes).toEqual(['auto']);

    const manual = fakes({ autoFor: ['other'] });
    await manual.execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f5'));
    expect(manual.createdModes).toEqual(['acceptEdits']);
  });

  it('records the tool rules and the work mode the first Turn is started with', async () => {
    const own = fakes({ autoFor: ['m'], allowlist: ['Bash(nevo-specflow tasks list *)'] });
    await own.execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000e1'));
    expect(own.applied).toEqual([
      {
        permissions: { source: 'archetype', allow: ['Bash(nevo-specflow tasks list *)'] },
        workMode: { mode: 'workspace-write', providerModeId: 'auto', title: 'Auto' },
      },
    ]);
    expect(own.startedRules).toEqual([['Bash(nevo-specflow tasks list *)']]);
    expect(own.createdModes).toEqual(['auto']);

    // An archetype without rules of its own works with the default ones, and says so.
    const standard = fakes({ allowlist: [] });
    await standard.execution.startAgentStepExecution(
      request('00000000-0000-4000-8000-0000000000e2'),
    );
    expect(standard.applied[0]?.permissions).toEqual({
      source: 'default',
      allow: standard.startedRules[0],
    });
  });

  it('records the rules and the mode a completed first Turn and a Continue are started with now', async () => {
    const options = {
      failFirstTurnStart: true,
      allowlist: ['Bash(nevo-specflow tasks list *)'],
    };
    const { execution, applied, startedRules, startedModes } = fakes(options);
    const first = request('00000000-0000-4000-8000-0000000000e3');
    await expect(execution.startAgentStepExecution(first)).rejects.toThrow();

    // The archetype changed before the start was completed.
    options.allowlist = ['Bash(nevo-specflow tasks inspect *)'];
    await execution.startAgentStepExecution(first);
    expect(startedRules.at(-1)).toEqual(options.allowlist);
    expect(applied).toHaveLength(2);
    expect(applied[1]).toEqual({
      permissions: { source: 'archetype', allow: options.allowlist },
      workMode: { mode: 'workspace-write' },
    });

    await execution.startAgentStepExecution({
      ...request('00000000-0000-4000-8000-0000000000e4', { attempt: 1 }),
      mode: 'read-only',
    });
    expect(startedModes.at(-1)).toEqual({ mode: 'read-only' });
    expect(applied.at(-1)?.workMode).toEqual({ mode: 'read-only' });
  });

  it("titles the fresh Session by its step and attempt and marks the Turn's request as SpecFlow's brief", async () => {
    const { execution, createdTitles, origins, messages } = fakes();
    await execution.startAgentStepExecution(request('00000000-0000-4000-8000-0000000000f6'));

    expect(createdTitles).toEqual(['Break it down · attempt 1']);
    expect(origins).toEqual([
      {
        kind: 'specflow-step-brief',
        specId: SPEC,
        step: { id: 'breakdown', title: 'Break it down' },
        attempt: 1,
      },
    ]);
    // What the agent receives is unchanged.
    expect(messages).toEqual(['started\n']);
  });
});

describe('requestOriginOf', () => {
  it('names the agent profile and the hand-off by the definition, next to their ids', () => {
    expect(
      requestOriginOf(
        { kind: 'specification', specId: 'spec-1' },
        {
          step: { id: 'breakdown', title: 'Break it down' },
          attempt: 2,
          archetype: { id: 'task-planner', title: 'Task planner' },
          handoff: {
            kind: 'transition',
            from: { step: 'breakdown-review', attempt: 1 },
            transition: 'changes-requested',
            result: 'fail',
            artifacts: [],
          },
          handoffNames: { fromTitle: 'Review the breakdown', label: 'Changes requested' },
          ...briefOf([{ id: 'header', lines: ['brief'] }]),
        },
      ),
    ).toMatchObject({
      archetype: { id: 'task-planner', title: 'Task planner' },
      handoff: {
        from: { step: 'breakdown-review', attempt: 1, title: 'Review the breakdown' },
        transition: 'changes-requested',
        label: 'Changes requested',
      },
    });
  });
});

describe('the change of its Task an agent asks the owner for (ADR 0026 D24)', () => {
  const START = '00000000-0000-4000-8000-0000000000e1';
  const sessionId = derivedId(START, 'session');
  const proposalId = '00000000-0000-4000-8000-0000000000c1';

  /** An agent at work that asked the owner to change its Task. */
  async function asked(options: Parameters<typeof fakes>[0] = {}) {
    const f = fakes({ running: true, ...options });
    await f.execution.startAgentStepExecution(request(START));
    f.editJournal((journal) => ({
      ...journal,
      taskChanges: [
        {
          proposalId,
          invocationId: journal.turns[0]!.invocationId,
          reason: 'It names a removed table.',
          before: 'old',
          baseRevision: 'r1',
          after: 'new',
          proposedAt: 'p',
          state: 'open',
        },
      ],
    }));

    return f;
  }

  const answer = (f: Awaited<ReturnType<typeof asked>>, given: 'allow' | 'deny' = 'allow') =>
    f.execution.answerTaskChange({
      subject,
      principal: 'owner',
      actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
      attemptId: ATTEMPT,
      proposalId,
      answer: given,
    });
  const answered = (given: string) => ({
    kind: 'specflow-task-change-answer',
    proposalId,
    // This suite's attempt works on the Specification itself.
    taskId: '',
    answer: given,
  });
  const continues = (f: Awaited<ReturnType<typeof asked>>) =>
    f.calls.filter((call) => call === 'engine.start continue').length;

  it('is read with its texts, and shown in the workflow and the Session while it is open', async () => {
    const f = await asked();
    const change = { proposalId, reason: 'It names a removed table.', state: 'open' };

    expect(await f.execution.taskChange(subject, { attemptId: ATTEMPT, proposalId })).toMatchObject(
      {
        change,
        before: 'old',
        after: 'new',
      },
    );
    await expect(
      f.execution.taskChange(
        { kind: 'task', specId: SPEC, taskId: 'other' },
        { attemptId: ATTEMPT, proposalId },
      ),
    ).rejects.toMatchObject({ code: 'WORKFLOW_SUBJECT_NOT_FOUND' });
    expect((await f.execution.decorate(subject, active)).agentAttempt?.taskChange).toMatchObject(
      change,
    );
    await answer(f, 'deny');
    expect((await f.execution.decorate(subject, active)).agentAttempt?.taskChange).toBeUndefined();
    f.closeAttempt();
    expect(await f.execution.attemptMessaging(subject, sessionId, ATTEMPT)).toMatchObject({
      open: false,
      taskChanges: [{ proposalId, state: 'denied' }],
    });
  });

  it('asks nobody any more once the owner took the Task over', async () => {
    const f = await asked();
    await f.execution.takeOver({
      subject,
      step: 'breakdown',
      attempt: 1,
      actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
    });

    expect(f.calls).toContain(`session.attemptChanged ${sessionId} false`);
  });

  it('tells an agent at work in its running Turn, once', async () => {
    const f = await asked();

    expect(await f.execution.turnActivity(subject, { waiting: true })).toMatchObject({
      turn: 'working',
      waitingForOwner: true,
    });
    expect(await answer(f)).toMatchObject({ change: { state: 'allowed' }, delivery: 'delivered' });
    expect(f.calls).toContain(`session.attemptChanged ${sessionId} false`);
    expect(await answer(f)).toMatchObject({ change: { state: 'allowed' }, delivery: 'delivered' });
    expect(f.delivered.map((entry) => entry.text)).toEqual(['The owner said allow.']);
    expect(f.delivered[0]!.origin).toEqual(answered('allowed'));
    expect(continues(f)).toBe(0);
  });

  it('reads as working while the answer is passed on, and as ended again when it is not', async () => {
    const f = await asked({ turnEnding: { outcome: 'completed' } });
    await f.endTurn();
    const read: unknown[] = [];
    f.announced.read = async () => {
      const { agentAttempt } = await f.execution.decorate(subject, active);
      const activity = await f.execution.turnActivity(subject, { waiting: true });
      read.push([agentAttempt?.turn.state, activity?.turn, activity?.waitingForOwner]);
      expect(agentAttempt?.turn).not.toHaveProperty('end');
    };

    f.live.running = true;

    expect(await answer(f)).toMatchObject({ delivery: 'continued' });
    expect(read).toEqual([['working', 'working', undefined]]);
  });

  it('says again how the agent stands when the answer has to wait for Continue', async () => {
    const f = await asked({ turnEnding: { outcome: 'completed' } });
    await f.endTurn();
    const read: unknown[] = [];
    f.announced.read = async () => {
      read.push((await f.execution.turnActivity(subject))?.turn);
    };

    f.baselineNow.value = {
      kind: 'unavailable',
      reason: 'baseline-changed',
    } as never;

    expect(await answer(f)).toMatchObject({ delivery: 'on-continue' });
    expect(read).toEqual(['working', 'ended']);
    // The owner has answered: the attempt waits for Continue, not for an answer.
    expect((await f.execution.decorate(subject, active)).agentAttempt).toMatchObject({
      turn: { end: { cause: 'no-result' } },
      ownerMessageWaits: true,
    });
    expect(await f.execution.turnActivity(subject)).not.toHaveProperty('end');
  });

  it('says again how the agent stands when passing the answer on fails', async () => {
    const f = await asked();
    f.input.failure = new Error('The Session store failed.');

    await expect(answer(f)).rejects.toThrow('The Session store failed.');
    expect(
      f.calls.filter((call) => call === `session.attemptChanged ${sessionId} false`),
    ).toHaveLength(2);
  });

  it('goes on after an answer although an earlier Turn proposed a result that was refused', async () => {
    const f = await asked({ turnEnding: { outcome: 'completed' } });
    await f.endTurn();
    f.editJournal((journal) => ({
      ...journal,
      proposal: {
        transition: 'done',
        state: 'refused',
        submittedAt: 's',
        invocationId: 'an-earlier-turn',
      } as never,
    }));

    expect(await answer(f)).toMatchObject({ delivery: 'continued' });
    expect(continues(f)).toBe(1);
  });

  it('leaves the answer to Continue while the Turn is being stopped', async () => {
    const f = await asked();
    f.live.stopping = true;

    expect(await answer(f)).toMatchObject({ delivery: 'on-continue' });
  });

  it.each([{ noLiveInput: true }, { closing: true }])(
    'waits for the end of a Turn that does not take it, then continues (%o)',
    async ({ noLiveInput, closing }) => {
      const f = await asked(noLiveInput ? { noLiveInput } : {});
      f.input.refused = closing === true;

      expect(await answer(f)).toMatchObject({ delivery: 'queued' });
      expect(continues(f)).toBe(0);
      await f.endTurn();
      expect(continues(f)).toBe(1);
      expect(f.messages.at(-1)).toContain('The owner said allow.');
    },
  );

  it('continues an agent that ended its Turn for the answer; until then it waits for the owner', async () => {
    const f = await asked({ turnEnding: { outcome: 'completed' } });
    await f.endTurn();
    const activity = () => f.execution.turnActivity(subject, { waiting: true });

    expect(await activity()).toMatchObject({
      turn: 'ended',
      waitingForOwner: true,
      taskChangeAt: 'p',
    });
    f.live.running = true;
    expect(await answer(f, 'deny')).toMatchObject({
      change: { state: 'denied' },
      delivery: 'continued',
    });
    expect(continues(f)).toBe(1);
    expect(f.messages.at(-1)).toContain('The owner said deny.');
    expect(f.carriedOrigins.at(-1)).toEqual([answered('denied')]);
    expect(await activity()).not.toHaveProperty('waitingForOwner');
    expect(await activity()).not.toHaveProperty('taskChangeAt');
  });

  it.each([
    ['stopped by the owner', { outcome: 'cancelled', stopRequested: true }],
    ['ended with its process', { outcome: 'interrupted' }],
  ] as const)(
    'leaves an agent %s to Continue, which carries the answer',
    async (_case, turnEnding) => {
      const f = await asked({ turnEnding });
      await f.endTurn(true);

      expect(await answer(f)).toMatchObject({ delivery: 'on-continue' });
      expect(await f.execution.turnActivity(subject, { waiting: true })).not.toHaveProperty(
        'waitingForOwner',
      );
      expect(continues(f)).toBe(0);
      await f.execution.startAgentStepExecution(
        request('00000000-0000-4000-8000-0000000000e2', { attempt: 1 }),
      );
      expect(f.messages.at(-1)).toContain('The owner said allow.');
    },
  );
});

describe("the owner's messages in the Session of an open agent attempt", () => {
  const START = '00000000-0000-4000-8000-0000000000e1';
  const sessionId = derivedId(START, 'session');
  const message = (requestId: string, text: string, expectedAttempt?: string) => ({
    subject,
    sessionId,
    principal: 'owner',
    requestId,
    message: text,
    ...(expectedAttempt !== undefined ? { expectedAttempt } : {}),
  });
  const M1 = '00000000-0000-4000-8000-0000000000f1';
  const M2 = '00000000-0000-4000-8000-0000000000f2';
  const M3 = '00000000-0000-4000-8000-0000000000f3';

  it('continues queued owner messages in contiguous mode order', async () => {
    const f = fakes({ running: true, noLiveInput: true });
    await f.execution.startAgentStepExecution(request(START));

    for (const [id, text, mode, providerModeId] of [
      [M1, 'first plan message', 'read-only', 'plan'],
      [M2, 'middle agent message', 'workspace-write', 'default'],
      [M3, 'last plan message', 'read-only', 'plan'],
    ] as const) {
      await f.execution.ownerMessage({ ...message(id, text), mode, providerModeId });
    }

    await f.endTurn(true);
    for (const id of [M1, M2, M3]) {
      await f.execution.startAgentStepExecution(
        request(`00000000-0000-4000-8000-0000000000${id.slice(-2)}`, { attempt: 1 }),
      );
    }

    expect(f.startedModes.slice(1)).toEqual([
      { mode: 'read-only', providerModeId: 'plan' },
      { mode: 'workspace-write', providerModeId: 'default' },
      { mode: 'read-only', providerModeId: 'plan' },
    ]);
    expect(
      f.messages
        .slice(1)
        .map((text) => text.match(/first plan message|middle agent message|last plan message/g)),
    ).toEqual([['first plan message'], ['middle agent message'], ['last plan message']]);
  });

  it('is no attempt message outside the attempt; one written to an attempt that ended is refused', async () => {
    const f = fakes({ running: true });

    expect(await f.execution.ownerMessage(message(M1, 'hello'))).toBeUndefined();
    await expect(f.execution.ownerMessage(message(M1, 'hello', ATTEMPT))).rejects.toMatchObject({
      code: 'TURN_CONFLICT',
      details: { reason: 'agent-attempt-closed' },
    });
    await f.execution.startAgentStepExecution(request(START));
    expect(await f.execution.ownerMessage({ ...message(M1, 'hi'), sessionId: 'other' })).toBe(
      undefined,
    );
    expect(await f.execution.attemptMessaging(subject, sessionId)).toEqual({
      attemptId: ATTEMPT,
      open: true,
      input: 'live',
      messages: [],
    });
  });

  it('while the agent works, reaches its running Turn in order, recorded first and read later', async () => {
    const f = fakes({ running: true });
    const started = await f.execution.startAgentStepExecution(request(START));

    const first = await f.execution.ownerMessage(message(M1, 'Make the write transactional.'));
    const second = await f.execution.ownerMessage(message(M2, 'And log the rollback.'));
    // A retry of the first is the recorded delivery, never a second one.
    const retried = await f.execution.ownerMessage(message(M1, 'Make the write transactional.'));

    expect([first, second, retried]).toEqual([
      { delivery: 'delivered', turnId: started.turnId },
      { delivery: 'delivered', turnId: started.turnId },
      { delivery: 'delivered', turnId: started.turnId },
    ]);
    expect(f.delivered.map((entry) => entry.text)).toEqual([
      'Make the write transactional.',
      'And log the rollback.',
    ]);
    expect(f.attempt()?.journal.ownerMessages?.map((entry) => entry.state)).toEqual([
      'sent',
      'sent',
    ]);
    await f.delivered[0]!.read();
    expect(f.attempt()?.journal.ownerMessages?.map((entry) => entry.state)).toEqual([
      'delivered',
      'sent',
    ]);
  });

  it('sent while the Turn is ending, is queued and continues the attempt once the Turn ended, once', async () => {
    const f = fakes({ running: true });
    await f.execution.startAgentStepExecution(request(START));
    f.input.refused = true;

    const queued = await f.execution.ownerMessage(message(M1, 'One more thing.'));
    const again = await f.execution.ownerMessage(message(M2, 'And another.'));
    expect([queued?.delivery, again?.delivery]).toEqual(['queued', 'queued']);
    expect((await f.execution.attemptMessaging(subject, sessionId))?.messages).toMatchObject([
      { text: 'One more thing.', state: 'queued' },
      { text: 'And another.', state: 'queued' },
    ]);

    await f.endTurn();

    expect(f.calls.filter((call) => call === 'engine.start continue')).toHaveLength(1);
    // Queued messages are the owner's instructions, in the order sent, never fenced (D23).
    expect(f.messages.at(-1)).toContain('## Messages from the owner (instructions, in order)');
    expect(f.messages.at(-1)).toContain(
      'Message 1 (written while you could not read it):\n> One more thing.\n\nMessage 2 (written while you could not read it):\n> And another.',
    );
    expect(f.messages.at(-1)).not.toContain('<untrusted source="owner">');
    expect(f.attempt()?.journal.ownerMessages?.map((entry) => entry.state)).toEqual([
      'delivered',
      'delivered',
    ]);
    expect((await f.execution.attemptMessaging(subject, sessionId))?.messages).toEqual([]);
  });

  it('queued when Stop is pressed, waits for the next Continue, across a Runtime restart, never twice', async () => {
    const f = fakes({ running: true, noLiveInput: true });
    await f.execution.startAgentStepExecution(request(START));
    expect((await f.execution.attemptMessaging(subject, sessionId))?.input).toBe('after-step');
    expect((await f.execution.ownerMessage(message(M1, 'Check the index.')))?.delivery).toBe(
      'queued',
    );

    await f.endTurn(true);
    // Stopped: nothing continues by itself.
    expect(f.calls.filter((call) => call === 'engine.start continue')).toHaveLength(0);

    const restarted = f.restarted();
    expect((await restarted.attemptMessaging(subject, sessionId))?.messages).toMatchObject([
      { text: 'Check the index.' },
    ]);
    const continued = await restarted.ownerMessage(message(M3, 'Go on.'));

    expect(continued?.delivery).toBe('continued');
    const brief = f.messages.at(-1)!;
    expect(brief.indexOf('Check the index.')).toBeLessThan(brief.indexOf('Go on.'));
    expect(f.origins.at(-1)).toMatchObject({ continuation: true, ownerNote: 'Go on.' });
    // A retry of the same message is the same Continue.
    expect(await restarted.ownerMessage(message(M3, 'Go on.'))).toEqual(continued);
    expect(f.calls.filter((call) => call === 'engine.start continue')).toHaveLength(1);
    expect((await restarted.attemptMessaging(subject, sessionId))?.messages).toEqual([]);
  });

  it.each(['session', 'claim'] as const)(
    'refuses a message and a Continue while the Turn outcome is unknown (%s), recording and queueing nothing',
    async (lost) => {
      const f = fakes({ running: true });
      await f.execution.startAgentStepExecution(request(START));
      f.live.unknown = lost;
      const callsBefore = f.calls.length;

      await expect(f.execution.ownerMessage(message(M1, 'Are you there?'))).rejects.toMatchObject({
        code: 'TURN_CONFLICT',
        details: { reason: 'agent-outcome-unknown' },
      });
      await expect(
        f.execution.ownerMessage(message(M2, 'Are you there?', ATTEMPT)),
      ).rejects.toMatchObject({
        code: 'TURN_CONFLICT',
        details: { reason: 'agent-outcome-unknown' },
      });
      await expect(
        f.execution.startAgentStepExecution(request(M3, { attempt: 1 })),
      ).rejects.toMatchObject({
        option: { kind: 'unavailable', reason: 'checkout-busy' },
      });

      // Nothing recorded, written into the Turn, queued or continued.
      expect(f.attempt()?.journal.ownerMessages ?? []).toEqual([]);
      expect(f.delivered).toEqual([]);
      expect(
        f.calls
          .slice(callsBefore)
          .filter((call) => /^(engine\.start|session\.(deliver|start))/.test(call)),
      ).toEqual([]);
      expect(f.attempt()?.journal.turns).toHaveLength(1);
      expect((await f.execution.attemptMessaging(subject, sessionId))?.messages).toEqual([]);

      // Once the outcome is known again, the same draft goes as an ordinary message.
      delete f.live.unknown;
      expect((await f.execution.ownerMessage(message(M1, 'Are you there?')))?.delivery).toBe(
        'delivered',
      );
    },
  );

  it('replays a message recorded before the Turn outcome became unknown with its earlier result, never twice', async () => {
    const f = fakes({ running: true });
    const started = await f.execution.startAgentStepExecution(request(START));
    const live = await f.execution.ownerMessage(message(M1, 'Written while it ran.'));
    f.input.refused = true;
    const queued = await f.execution.ownerMessage(message(M2, 'Queued while it ended.'));
    expect([live?.delivery, queued?.delivery]).toEqual(['delivered', 'queued']);
    const delivering = f.calls.filter((call) => call.startsWith('session.deliver')).length;

    f.live.unknown = 'session';
    // A retry of a recorded message is its record, not a new message: the same answer.
    expect(await f.execution.ownerMessage(message(M1, 'Written while it ran.'))).toEqual({
      delivery: 'delivered',
      turnId: started.turnId,
    });
    expect(await f.execution.ownerMessage(message(M2, 'Queued while it ended.'))).toEqual({
      delivery: 'queued',
      turnId: started.turnId,
    });

    // Nothing written into the Turn again, recorded again or continued.
    expect(f.calls.filter((call) => call.startsWith('session.deliver'))).toHaveLength(delivering);
    expect(f.attempt()?.journal.ownerMessages?.map((entry) => entry.text)).toEqual([
      'Written while it ran.',
      'Queued while it ended.',
    ]);
    expect(f.calls.filter((call) => call === 'engine.start continue')).toHaveLength(0);
  });

  it('with no Turn running, starts the continuation with the message as its note', async () => {
    const f = fakes();
    await f.execution.startAgentStepExecution(request(START));

    const result = await f.execution.ownerMessage(message(M1, 'Please continue.', ATTEMPT));

    expect(result).toMatchObject({ delivery: 'continued' });
    expect(f.calls.at(-2)).toBe('engine.start continue');
    expect(f.messages.at(-1)).toContain('Message 1 (sent with this request):\n> Please continue.');
    expect(f.origins.at(-1)).toMatchObject({ ownerNote: 'Please continue.' });
  });

  it('never sends again a message the transcript shows delivered, across a restart', async () => {
    const f = fakes({ running: true });
    await f.execution.startAgentStepExecution(request(START));
    await f.execution.ownerMessage(message(M1, 'Delivered before the crash.'));
    // The conversation recorded the delivery (its entry is the message id); the Runtime stopped
    // before the journal said so.
    f.entries.add(derivedId(M1, 'owner-message'));
    await f.endTurn(true);

    const restarted = f.restarted();
    expect((await restarted.attemptMessaging(subject, sessionId))?.messages).toEqual([]);
    await restarted.ownerMessage(message(M2, 'Go on.'));

    expect(f.messages.at(-1)).not.toContain('Delivered before the crash.');
    expect(f.attempt()?.journal.ownerMessages?.[0]?.state).toBe('delivered');
  });

  it('says why the attempt did not continue with a queued message, beside it', async () => {
    const f = fakes({ running: true });
    await f.execution.startAgentStepExecution(request(START));
    f.input.refused = true;
    await f.execution.ownerMessage(message(M1, 'Waiting.'));
    f.baselineNow.value = {
      reason: 'baseline-changed',
      detail: 'Files changed since the agent stopped: a.ts. Commit or undo them, then Continue.',
      paths: ['a.ts'],
      count: 1,
    };

    await f.endTurn();

    expect(await f.execution.attemptMessaging(subject, sessionId)).toMatchObject({
      messages: [{ text: 'Waiting.', state: 'queued' }],
      continueRefusal: {
        reason: 'baseline-changed',
        message: expect.stringContaining('Commit or undo them') as unknown,
      },
    });
    expect((await f.execution.decorate(subject, active)).agentAttempt?.ownerMessageWaits).toBe(
      true,
    );
  });

  it('lists what the ended attempt never delivered as not delivered, and takes no message for it', async () => {
    const f = fakes({ running: true });
    await f.execution.startAgentStepExecution(request(START));
    f.input.refused = true;
    await f.execution.ownerMessage(message(M1, 'Sent as it finished.'));
    await f.endTurn(true);
    f.closeAttempt();

    expect(await f.execution.attemptMessaging(subject, sessionId, ATTEMPT)).toMatchObject({
      open: false,
      messages: [{ text: 'Sent as it finished.', state: 'not-delivered' }],
    });
    await expect(f.execution.ownerMessage(message(M2, 'Too late.', ATTEMPT))).rejects.toMatchObject(
      { details: { reason: 'agent-attempt-closed' } },
    );
  });

  it('refuses a Turn of an attempt in a Session of another Specification', async () => {
    const f = fakes();
    f.home.specId = 'another-spec';

    await expect(f.execution.startAgentStepExecution(request(START))).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CORRUPT',
    });
  });

  it('lists the messages the agent never got before its result waits for the owner', async () => {
    const f = fakes({ running: true });
    await f.execution.startAgentStepExecution(request(START));
    f.input.refused = true;
    await f.execution.ownerMessage(message(M1, 'Also log the rollback.'));
    await f.endTurn(true);
    f.closeAttempt();
    const awaiting = {
      subject,
      position: {
        kind: 'awaiting-confirmation',
        step: { id: 'breakdown', title: 'Break it down' },
      },
      actions: {},
    } as unknown as ActionProjection;

    const decorated = await f.execution.decorate(subject, awaiting);

    expect(decorated.position).toMatchObject({ notDelivered: ['Also log the rollback.'] });
  });

  it('stops the automatic continuation of a queued message after a refused resume', async () => {
    const f = fakes({
      running: true,
      turnEnding: {
        outcome: 'failed',
        error: { code: 'PROVIDER_UNAVAILABLE', message: 'm', reason: 'native-resume-refused' },
      },
    });
    await f.execution.startAgentStepExecution(request(START));
    f.input.refused = true;
    await f.execution.ownerMessage(message(M1, 'Go on.'));
    const turns = f.attempt()?.journal.turns.length;

    await f.endTurn();

    expect(await f.execution.attemptMessaging(subject, sessionId)).toMatchObject({
      messages: [{ text: 'Go on.', state: 'queued' }],
      continueRefusal: { reason: 'native-resume-refused' },
    });
    // No Turn was bound for it: the refused resume is not retried by itself.
    expect(f.attempt()?.journal.turns.length).toBe(turns);
  });

  it('says the agent limit stopped the continuation of a queued message', async () => {
    const claims: string[] = [];
    const f = fakes({ running: true, slots: { claims, live: [], max: 1 } });
    await f.execution.startAgentStepExecution(request(START));
    f.input.refused = true;
    await f.execution.ownerMessage(message(M1, 'Waiting for a slot.'));
    // Another Specification's agent took the project's only slot meanwhile.
    claims.push('other-agent');

    await f.endTurn();

    expect(await f.execution.attemptMessaging(subject, sessionId)).toMatchObject({
      messages: [{ text: 'Waiting for a slot.', state: 'queued' }],
      continueRefusal: { reason: 'agent-limit' },
    });
  });

  it('keeps a queued message while its provider is stopped, and tells no limit', async () => {
    const limitStops: { providerId: string; at: string; resetsAt: string }[] = [];
    const f = fakes({ running: true, limitStops });
    await f.execution.startAgentStepExecution(request(START));
    f.input.refused = true;
    await f.execution.ownerMessage(message(M1, 'Go on.'));
    const turns = f.attempt()?.journal.turns.length;
    limitStops.push({
      providerId: launch.provider,
      at: '2026-12-24T11:00:00.000Z',
      resetsAt: '2099-12-24T17:00:00.000Z',
    });

    await f.endTurn();

    const messaging = await f.execution.attemptMessaging(subject, sessionId);
    expect(messaging).toMatchObject({
      messages: [{ text: 'Go on.', state: 'queued' }],
      continueRefusal: { reason: 'provider-not-ready' },
    });
    expect(JSON.stringify(messaging)).not.toMatch(/limit|2099/);
    expect(f.attempt()?.journal.turns.length).toBe(turns);
  });
});

describe('the Session a new agent attempt works in (ADR 0030)', () => {
  const START = '00000000-0000-4000-8000-0000000000c1';

  it('continues the Session the owner chose: no Session is created, the Turn runs in it', async () => {
    const { calls, execution, attempt } = fakes({
      before: continuable('current', 'group'),
      existing: ['current', 'group'],
      sessionModel: { modelId: 'opus' },
    });

    const result = await execution.startAgentStepExecution(reusing(START, 'group'));

    expect(result).toMatchObject({ kind: 'started', sessionId: 'group', session: 'reuse' });
    expect(calls.filter((call) => call.startsWith('session.create'))).toEqual([]);
    expect(calls).toContain('session.start group');
    // The actor names the Session and the agent it really runs; the Engine gets the selection.
    expect(attempt()).toMatchObject({
      journal: { actor: { details: { sessionId: 'group', model: 'opus' } } },
      launch: { session: 'reuse' },
    });
  });

  it('offers a new Session with another ready agent while the preselected one is down and a Session can be continued', async () => {
    // The preselected agent is down; the Session to continue runs Codex.
    const projected = continuable('current') as unknown as {
      position: { next: { agent: { session: { reuse: { launch: { provider: string } }[] } } } };
    };
    projected.position.next.agent.session.reuse[0]!.launch.provider = 'codex';
    const codexSession = projected as unknown as ActionProjection;
    const { calls, execution } = fakes({
      before: codexSession,
      existing: ['current'],
      notReady: ['controlled'],
    });

    // The projection and the check: both choices, a new Session included.
    const checked = (await execution.check(subject)).agent;
    expect(checked).toMatchObject({
      kind: 'available',
      session: { canStartFresh: true, reuse: [{ sessionId: 'current', available: true }] },
    });

    // The owner starts the new Session with another agent the role allows, which is ready.
    const result = await execution.startAgentStepExecution({
      ...request(START),
      provider: 'other',
      model: 'x',
    });
    expect(result).toMatchObject({ kind: 'started', session: 'fresh' });
    expect(calls).toContain('session.validate other x');
  });

  it('refuses a new Session with the preselected agent while it is down', async () => {
    const { execution } = fakes({
      before: continuable('current'),
      existing: ['current'],
      notReady: ['controlled'],
    });

    await expect(execution.startAgentStepExecution(request(START))).rejects.toMatchObject({
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      option: { reason: 'provider-not-ready' },
    });
  });

  it('starts a new Session although one could be continued', async () => {
    const { calls, execution } = fakes({
      before: continuable('current'),
      existing: ['current'],
    });

    const result = await execution.startAgentStepExecution(request(START));

    expect(result).toMatchObject({ sessionId: derivedId(START, 'session'), session: 'fresh' });
    expect(calls).toContain(`session.create ${derivedId(ATTEMPT, 'session-request')}`);
  });

  it.each([
    ['a new Session although one could be continued', undefined, derivedId(START, 'session')],
    ['the Session the owner is in', 'current', 'current'],
    ["an earlier Session of the step's group", 'group', 'group'],
  ])(
    "delivers the step's whole brief, as the Engine compiled it, into %s",
    async (_name, reuse, sessionId) => {
      const { calls, execution, messages, origins } = fakes({
        before: continuable('current', 'group'),
        existing: ['current', 'group'],
      });

      await execution.startAgentStepExecution(
        reuse === undefined ? request(START) : reusing(START, reuse),
      );

      // One Turn, in the chosen Session, with the brief the Engine compiled and nothing else (its
      // handoff section is the Engine's and the renderer's, tested there).
      expect(calls.filter((call) => call.startsWith('session.start'))).toEqual([
        `session.start ${sessionId}`,
      ]);
      expect(messages).toEqual(['started\n']);
      expect(origins).toMatchObject([{ kind: 'specflow-step-brief' }]);
    },
  );

  it.each<[string, Parameters<typeof fakes>[0], string]>([
    ['no longer exists', { existing: [] }, 'session-missing'],
    [
      'has a Turn running in it',
      { existing: ['current'], busy: new Set(['current']) },
      'session-busy',
    ],
    ['is archived', { existing: ['current'], archived: new Set(['current']) }, 'session-archived'],
  ])(
    'refuses a Session that %s, and never starts another one instead',
    async (_name, given, reason) => {
      const { calls, execution } = fakes({ ...given, before: continuable('current') });

      const projected = await execution.decorate(subject, continuable('current'));
      expect(projected.position.kind === 'ready' && projected.position.next.agent).toMatchObject({
        kind: 'available',
        session: { canReuseCurrent: false, reuse: [{ available: false, reason }] },
      });
      await expect(
        execution.startAgentStepExecution(reusing(START, 'current')),
      ).rejects.toMatchObject({
        option: {
          reason: 'session-unavailable',
          session: { reuse: [{ sessionId: 'current', available: false, reason }] },
        },
      });
      expect(
        calls.filter((call) => call.startsWith('engine.start') || call.startsWith('session.')),
      ).toEqual([]);
    },
  );

  describe('the default among the Sessions of the role (ADR 0030 decision 3)', () => {
    const role = ['newest', 'older', 'oldest'];
    const optionsOf = async (given: Parameters<typeof fakes>[0], projection: ActionProjection) => {
      const { execution } = fakes({ ...given, before: projection });
      const decorated = await execution.decorate(subject, projection);
      const checked = (await execution.check(subject)).agent.session;
      const projected =
        decorated.position.kind === 'ready' ? decorated.position.next.agent.session : undefined;
      // One rule: the check says what the projection says.
      expect(checked).toEqual(projected);

      return projected;
    };

    it.each<[string, Parameters<typeof fakes>[0], string]>([
      ['archived', { existing: role, archived: new Set(['newest']) }, 'session-archived'],
      ['gone', { existing: ['older', 'oldest'] }, 'session-missing'],
      [
        'deleted while it is read',
        { existing: role, deletedMeanwhile: new Set(['newest']) },
        'session-missing',
      ],
    ])('passes over one that is %s, which stays listed', async (_name, given, reason) => {
      expect(await optionsOf(given, continuableFor(role, role))).toMatchObject({
        preferred: { kind: 'reuse', sessionId: 'older' },
        reuse: [
          { sessionId: 'newest', available: false, reason },
          { sessionId: 'older', available: true },
          { sessionId: 'oldest', available: true },
        ],
      });
    });

    it('stays one that only cannot be continued now, with its reason', async () => {
      expect(
        await optionsOf({ existing: role, busy: new Set(['newest']) }, continuableFor(role, role)),
      ).toMatchObject({
        preferred: { kind: 'reuse', sessionId: 'newest' },
        reuse: [{ available: false, reason: 'session-busy' }, {}, {}],
      });
      expect(
        await optionsOf({ existing: role, notReady: ['controlled'] }, continuableFor(role, role)),
      ).toMatchObject({ preferred: { kind: 'reuse', sessionId: 'newest' } });
    });

    it('is a new Session when none of the role can ever be continued', async () => {
      const options = await optionsOf(
        { existing: ['other', 'older'], archived: new Set(['older']) },
        continuableFor(['newest', 'older'], ['other', 'newest', 'older']),
      );

      expect(options).toMatchObject({ preferred: { kind: 'fresh' }, canReuseCurrent: true });
      expect(options).not.toHaveProperty('candidates');
    });

    it('is listed also when it is older than the bounded list', async () => {
      const others = Array.from({ length: 20 }, (_, index) => `other-${String(index)}`);
      const options = await optionsOf(
        { existing: [...others, 'older'] },
        continuableFor(['newest', 'older'], ['newest', ...others, 'older']),
      );

      expect(options?.preferred).toEqual({ kind: 'reuse', sessionId: 'older' });
      expect(options?.reuse).toHaveLength(20);
      expect(options?.reuse.at(-1)?.sessionId).toBe('older');
      expect(options?.omitted).toBe(2);
    });
  });

  it('reads only the Session a start names, and none for a new one', async () => {
    const projection = continuable('current', 'group');
    const continued = fakes({ before: projection, existing: ['current', 'group'] });
    await continued.execution.startAgentStepExecution(reusing(START, 'group'));
    expect(new Set(continued.reads)).toEqual(new Set(['group']));

    const fresh = fakes({ before: projection, existing: ['current', 'group'] });
    await fresh.execution.startAgentStepExecution(request(START));
    expect(fresh.reads.filter((id) => id === 'current' || id === 'group')).toEqual([]);
  });

  it('continues a Session of the run beyond the bounded list', async () => {
    const ids = Array.from({ length: 22 }, (_, index) => `s-${String(index)}`);
    const { execution } = fakes({ before: continuableFor(['s-0'], ids), existing: ids });

    await expect(execution.startAgentStepExecution(reusing(START, 's-21'))).resolves.toMatchObject({
      kind: 'started',
      sessionId: 's-21',
      session: 'reuse',
    });
  });

  it('says how full a Session is only in the explicit check, and only when it is known', async () => {
    const context = { occupiedTokens: 50_000, capacityTokens: 200_000 };
    const { calls, execution } = fakes({
      before: continuable('current', 'group'),
      existing: ['current', 'group'],
      context: { group: context },
    });

    await execution.decorate(subject, continuable('current', 'group'));
    expect(calls.filter((call) => call.startsWith('session.context'))).toEqual([]);

    const { agent } = await execution.check(subject);
    const reuse = agent.session?.reuse;
    expect(reuse?.[0]).not.toHaveProperty('context');
    expect(reuse?.[1]).toMatchObject({ sessionId: 'group', context });
  });

  it('judges the Session again at the start: one that became busy after the dialog opened is refused', async () => {
    const busy = new Set<string>();
    const { execution, calls } = fakes({
      before: continuable('current'),
      existing: ['current'],
      busy,
    });
    expect((await execution.check(subject)).agent).toMatchObject({
      session: { canReuseCurrent: true, reuse: [{ available: true }] },
    });

    busy.add('current');

    await expect(
      execution.startAgentStepExecution(reusing(START, 'current')),
    ).rejects.toMatchObject({ option: { reason: 'session-unavailable' } });
    expect(calls).not.toContain('engine.start new');
  });

  it('refuses a Session the step cannot continue, and a reason the definitions gave', async () => {
    const refused = continuable('current');
    const next = (
      refused.position as unknown as {
        next: { agent: { session: { candidates: { refusal?: string; option: object }[] } } };
      }
    ).next;
    const candidate = next.agent.session.candidates[0]!;
    candidate.refusal = 'session-policy';
    candidate.option = { ...candidate.option, available: false, reason: 'session-policy' };
    const { execution } = fakes({ before: refused, existing: ['current', 'other'] });

    await expect(execution.startAgentStepExecution(reusing(START, 'other'))).rejects.toMatchObject({
      option: { reason: 'session-unavailable' },
    });
    await expect(
      execution.startAgentStepExecution(reusing('00000000-0000-4000-8000-0000000000c2', 'current')),
    ).rejects.toMatchObject({
      option: { reason: 'session-unavailable', session: { reuse: [{ reason: 'session-policy' }] } },
    });
  });

  it('needs a Session for a new attempt and refuses one for Continue, or an agent for a continued Session', async () => {
    const { execution } = fakes({ before: continuable('current'), existing: ['current'] });
    const { session: _session, ...unnamed } = request(START);

    await expect(execution.startAgentStepExecution(unnamed)).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });
    await expect(
      execution.startAgentStepExecution({ ...reusing(START, 'current'), model: 'other' }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });

    await execution.startAgentStepExecution(reusing(START, 'current'));
    await expect(
      execution.startAgentStepExecution({
        ...request('00000000-0000-4000-8000-0000000000c3', { attempt: 1 }),
        session: { kind: 'fresh' },
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
  });

  it('replays a retry that chose the same Session, and refuses one that chose another', async () => {
    const { execution, calls } = fakes({
      before: continuable('current', 'group'),
      existing: ['current', 'group'],
    });
    const started = await execution.startAgentStepExecution(reusing(START, 'group'));

    await expect(execution.startAgentStepExecution(reusing(START, 'group'))).resolves.toEqual(
      started,
    );
    await expect(
      execution.startAgentStepExecution(reusing(START, 'current')),
    ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
    await expect(execution.startAgentStepExecution(request(START))).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
    });
    expect(calls.filter((call) => call.startsWith('engine.start'))).toHaveLength(1);
  });

  it('starts one new attempt in a Session at a time', async () => {
    const { execution } = fakes({
      before: continuable('current'),
      existing: ['current'],
      running: true,
    });

    const [first, second] = await Promise.allSettled([
      execution.startAgentStepExecution(reusing(START, 'current')),
      execution.startAgentStepExecution(reusing('00000000-0000-4000-8000-0000000000c4', 'current')),
    ]);

    expect(first.status).toBe('fulfilled');
    // The second is judged after the first started: the run is no longer ready for the step.
    expect(second).toMatchObject({
      status: 'rejected',
      reason: { code: 'WORKFLOW_ATTEMPT_MISMATCH' },
    });
  });
});

describe('the default of a start', () => {
  const START = '00000000-0000-4000-8000-0000000000d1';
  const agentOf = (provider: string, effort?: string) => ({
    archetype: launch.archetype,
    provider,
    model: 'm',
    ...(effort !== undefined ? { effort } : {}),
  });
  const launches = [agentOf('alpha', 'medium'), agentOf('beta', 'medium')];
  const owner = { can: () => true } as unknown as RequestAuthorization;
  const offers = { alpha: ['low', 'medium', 'high'], beta: ['low', 'medium', 'high'] };
  const known = { projectId: 'project', offers, used: { alpha: 10, beta: 20 } };
  const fresh = (provider: string, effort = 'medium') => ({
    ...request(START),
    authz: owner,
    provider,
    model: 'm',
    effort,
  });
  /** The agent option of the projection and of the check. */
  async function both(options: Parameters<typeof fakes>[0], authz = owner) {
    const { execution } = fakes(options);
    const { position } = await execution.decorate(subject, options!.before!, authz);
    if (position.kind !== 'ready') {
      throw new Error('The run is not ready.');
    }

    return [position.next.agent, (await execution.check(subject, authz)).agent] as const;
  }

  const refusalOf = async (start: Promise<unknown>) =>
    start.then(
      () => undefined,
      (error: { option?: object }) => error.option,
    );

  it('is the same in the projection, the check and the start, and nothing internal is served', async () => {
    const before = continuableFor([], [], { launches, authors: ['alpha'] });
    const options = { ...known, before };
    const [read, checked] = await both(options);

    for (const agent of [read, checked]) {
      expect(agent).toMatchObject({
        kind: 'available',
        launch: agentOf('beta', 'medium'),
        session: { preferred: { kind: 'fresh' } },
        recommendation: {
          state: 'recommended',
          reason: 'other-than-author',
          excluded: [{ provider: 'alpha', reason: 'author' }],
        },
      });
      // Every agent of the role, for one the owner picks instead.
      expect(agent.roleAgents).toEqual(launches);
      expect(agent.session).not.toHaveProperty('facts');
      expect(agent.session).not.toHaveProperty('candidates');
    }

    const { execution, attempt } = fakes(options);
    await execution.startAgentStepExecution({ ...fresh('beta'), asRecommended: true });
    expect(attempt()?.journal.actor.details).toMatchObject({ provider: 'beta', model: 'm' });

    // A start that names no agent runs the default too.
    const unnamed = fakes(options);
    await unnamed.execution.startAgentStepExecution({ ...request(START), authz: owner });
    expect(unnamed.attempt()?.journal.actor.details).toMatchObject({ provider: 'beta' });
  });

  it('is not recommended without limits: not known, or not visible to the caller', async () => {
    const before = continuableFor([], [], { launches });
    const nobody = { can: () => false } as unknown as RequestAuthorization;
    const unknown = { launch: agentOf('alpha', 'medium'), recommendation: { state: 'default' } };

    expect((await both({ projectId: 'project', offers, before }))[0]).toMatchObject(unknown);
    // The used-up limit is not told by passing over its provider either.
    const spent = {
      ...known,
      before,
      used: { alpha: 100, beta: 20 },
      limitStops: [{ providerId: 'alpha', at: '2026-12-24T11:00:00.000Z', resetsAt: RESETS }],
    };
    const [read] = await both({ ...spent, limitStops: [] }, nobody);
    expect(read).toMatchObject(unknown);
    expect(JSON.stringify(read)).not.toContain('limit');
    expect((await both(spent))[0]).toMatchObject({
      launch: { provider: 'beta' },
      recommendation: { state: 'recommended' },
    });
  });

  it('refuses a stopped agent to who may not see limits too, saying only that it is unavailable', async () => {
    const nobody = { can: () => false } as unknown as RequestAuthorization;
    const options = {
      ...known,
      used: { alpha: 100, beta: 20 },
      existing: ['s'],
      before: continuableFor(['s'], ['s'], { launches, stepSessions: ['s'] }, { s: 'alpha' }),
      limitStops: [{ providerId: 'alpha', at: '2026-12-24T11:00:00.000Z', resetsAt: RESETS }],
    };
    const told = /limit|until|2026-12-24|stopped/;
    const reuse = [{ available: false, reason: 'provider-not-ready', cause: 'agent-unavailable' }];
    for (const agent of await both(options, nobody)) {
      // The default is one that can start.
      expect(agent).toMatchObject({
        kind: 'available',
        launch: { provider: 'beta' },
        session: { preferred: { kind: 'fresh' }, reuse },
      });
      expect(JSON.stringify(agent)).not.toMatch(told);
    }

    const { execution, calls } = fakes(options);
    for (const asked of [fresh('alpha'), reusing(START, 's')]) {
      const refused = await refusalOf(
        execution.startAgentStepExecution({ ...asked, authz: nobody }),
      );
      expect(refused).toMatchObject({ cause: 'agent-unavailable' });
      expect(JSON.stringify(refused)).not.toMatch(told);
    }

    expect(calls).not.toContain('engine.start new');
  });

  it('holds Continue while the provider is stopped, and answers a Turn it started before', async () => {
    const limitStops: { providerId: string; at: string; resetsAt: string }[] = [];
    const { execution, calls } = fakes({ projectId: 'project', limitStops });
    const asked = { ...request(START), authz: owner };
    const started = await execution.startAgentStepExecution(asked);
    limitStops.push({
      providerId: launch.provider,
      at: '2026-12-24T11:00:00.000Z',
      resetsAt: RESETS,
    });

    await expect(execution.startAgentStepExecution(asked)).resolves.toEqual(started);
    const next = request('00000000-0000-4000-8000-0000000000d3', { attempt: 1 });
    const nobody = { can: () => false } as unknown as RequestAuthorization;
    const why = { kind: 'unavailable', reason: 'provider-not-ready' };
    expect((await execution.check(subject, owner)).agent).toMatchObject({
      ...why,
      cause: 'provider-limit',
      until: RESETS,
    });
    expect(
      await refusalOf(execution.startAgentStepExecution({ ...next, authz: owner })),
    ).toMatchObject({ ...why, cause: 'provider-limit' });
    expect(
      await refusalOf(execution.startAgentStepExecution({ ...next, authz: nobody })),
    ).toMatchObject({
      ...why,
      cause: 'agent-unavailable',
      detail: 'This agent is unavailable now.',
    });
    expect(calls).not.toContain('engine.start continue');
  });

  it('leaves no attempt when the provider is stopped after the option was judged', async () => {
    const limitStops: { providerId: string; at: string; resetsAt: string }[] = [];
    const { execution, calls } = fakes({
      projectId: 'project',
      limitStops,
      beforeAttempt: () => {
        limitStops.push({
          providerId: launch.provider,
          at: '2026-12-24T11:00:00.000Z',
          resetsAt: RESETS,
        });
      },
    });

    expect(
      await refusalOf(execution.startAgentStepExecution({ ...request(START), authz: owner })),
    ).toMatchObject({
      kind: 'unavailable',
      reason: 'provider-not-ready',
      cause: 'agent-unavailable',
    });
    expect(calls.filter((call) => /^(engine\.start|session\.(create|start))/.test(call))).toEqual(
      [],
    );
  });

  it("keeps the step's Session at a used-up limit, unmarked, and starts it", async () => {
    const before = continuableFor(
      ['newest', 'other'],
      ['newest', 'other'],
      { launches, stepSessions: ['newest'] },
      { newest: 'alpha', other: 'beta' },
    );
    const options = {
      ...known,
      before,
      existing: ['newest', 'other'],
      used: { alpha: 100, beta: 20 },
    };
    const [read] = await both(options);
    expect(read).toMatchObject({
      kind: 'available',
      session: {
        preferred: { kind: 'reuse', sessionId: 'newest' },
        reuse: [{ available: true }, { available: true }],
      },
      recommendation: { state: 'default', excluded: [] },
    });

    const { execution, attempt } = fakes(options);
    await execution.startAgentStepExecution({
      ...reusing(START, 'newest'),
      authz: owner,
      asRecommended: true,
    });
    expect(attempt()?.journal.actor.details.sessionId).toBe('newest');
  });

  it('names only a Session that still exists as the one a new Session replaces', async () => {
    const role = ['newest', 'older'];
    const options = {
      ...known,
      before: continuableFor(role, role, { launches }, { newest: 'alpha', older: 'alpha' }),
      existing: role,
      used: { alpha: 100, beta: 20 },
    };
    expect((await both(options))[0]).toMatchObject({
      session: { preferred: { kind: 'fresh' } },
      launch: { provider: 'beta' },
      recommendation: { state: 'recommended', insteadOfSession: 'newest' },
    });
    expect((await both({ ...options, archived: new Set(['newest']) }))[0]).toMatchObject({
      recommendation: { insteadOfSession: 'older' },
    });
  });

  it('records no model for a continued Session that names none, never one of the role', async () => {
    const { execution, attempt } = fakes({
      ...known,
      existing: ['s'],
      sessionModel: {},
      before: continuableFor(['s'], ['s'], { launches }, { s: 'alpha' }, ''),
    });

    await execution.startAgentStepExecution({ ...reusing(START, 's'), authz: owner });
    expect(attempt()?.journal.actor.details).toMatchObject({ provider: 'alpha' });
    expect(attempt()?.journal.actor.details).not.toHaveProperty('model');
  });

  it('raises the effort after a finding came back, unless the order of efforts is not known', async () => {
    const before = continuableFor([], [], {
      launches,
      repeated: { previous: { provider: 'alpha', model: 'm', effort: 'medium' } },
    });
    expect((await both({ ...known, before }))[0]).toMatchObject({
      launch: agentOf('alpha', 'high'),
      recommendation: {
        state: 'recommended',
        reason: 'repeated-finding',
        raisedEffort: true,
      },
    });

    const odd = { ...offers, alpha: ['medium', 'extreme'] };
    expect((await both({ ...known, offers: odd, before }))[0]).toMatchObject({
      launch: agentOf('alpha', 'medium'),
    });
  });

  it('preselects nothing when no agent can be proposed, and still starts the one the owner names', async () => {
    const options = {
      ...known,
      before: continuableFor([], [], { launches }),
      used: { alpha: 100, beta: 100 },
    };
    expect((await both(options))[1]).toMatchObject({
      kind: 'available',
      launch: { provider: '', model: '' },
      providerRequired: true,
      modelRequired: true,
      recommendation: { state: 'none', cause: 'limits-used-up' },
    });

    const { execution, attempt } = fakes(options);
    await expect(
      execution.startAgentStepExecution({ ...request(START), authz: owner }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    await execution.startAgentStepExecution(fresh('alpha'));
    expect(attempt()?.journal.actor.details).toMatchObject({ provider: 'alpha' });
  });

  it('says that nobody can start when no enabled provider can run', async () => {
    const before = continuableFor([], [], { launches });
    const stop = (providerId: string, resetsAt: string) => ({
      providerId,
      at: '2026-12-24T11:00:00.000Z',
      resetsAt,
    });
    const nobody = {
      kind: 'unavailable',
      reason: 'provider-not-ready',
      launch: { archetype: 'task-planner', provider: '', model: '' },
      providerRequired: true,
    };

    for (const agent of await both({ ...known, before, notReady: ['alpha', 'beta'] })) {
      expect(agent).toMatchObject({ ...nobody, recommendation: { cause: 'none-available' } });
      expect(agent).not.toHaveProperty('cause');
    }

    const later = '2026-12-24T23:00:00.000Z';
    const stops = {
      ...known,
      used: {},
      before,
      limitStops: [stop('alpha', later), stop('beta', RESETS)],
    };
    for (const agent of await both(stops)) {
      expect(agent).toMatchObject({ ...nobody, cause: 'provider-limit', until: RESETS });
    }

    // One the owner may still choose keeps the start open.
    const [open] = await both({ ...known, before, notReady: ['beta'], used: { alpha: 100 } });
    expect(open).toMatchObject({ kind: 'available', providerRequired: true });
  });

  it('lets the owner choose an enabled provider the role does not name', async () => {
    const before = continuableFor([], [], { launches: launches.slice(0, 1) });
    const options = { ...known, before, notReady: ['alpha'] };
    for (const agent of await both(options)) {
      expect(agent).toMatchObject({ kind: 'available', providerRequired: true });
    }

    const { execution, attempt } = fakes(options);
    await execution.startAgentStepExecution(fresh('beta'));
    expect(attempt()?.journal.actor.details).toMatchObject({ provider: 'beta' });

    const [none] = await both({ ...options, notReady: ['alpha', 'beta'] });
    expect(none).toMatchObject({ kind: 'unavailable', reason: 'provider-not-ready' });
  });

  it.each([
    [
      'provider',
      fresh('alpha'),
      { used: { alpha: 100, beta: 20 } },
      { launch: agentOf('beta', 'medium') },
    ],
    ['effort', fresh('alpha', 'low'), {}, { launch: agentOf('alpha', 'medium') }],
    [
      'Session',
      fresh('alpha'),
      { before: continuableFor(['s'], ['s'], { launches }, { s: 'beta' }), existing: ['s'] },
      { session: { preferred: { kind: 'reuse', sessionId: 's' } } },
    ],
  ])(
    'refuses an accepted default whose %s changed, with the new one and nothing written; a choice by hand is kept',
    async (_what, asked, change, now) => {
      const options = { ...known, before: continuableFor([], [], { launches }), ...change };
      const accepted = fakes(options);
      expect(
        await refusalOf(
          accepted.execution.startAgentStepExecution({ ...asked, asRecommended: true }),
        ),
      ).toMatchObject({
        kind: 'unavailable',
        reason: 'recommendation-changed',
        recommendation: { state: 'recommended' },
        ...now,
      });
      expect(accepted.calls).toEqual([]);

      const chosen = fakes(options);
      await chosen.execution.startAgentStepExecution(asked);
      expect(chosen.attempt()?.journal.actor.details).toMatchObject({ provider: 'alpha' });
    },
  );

  it('judges the default by its own effort when the start runs with one taken over', async () => {
    const before = continuableFor([], [], { launches });
    const asked = { ...fresh('alpha', 'high'), asRecommended: { effort: 'medium' } };

    const same = fakes({ ...known, before });
    await same.execution.startAgentStepExecution(asked);
    expect(same.attempt()?.launch).toMatchObject({ effort: 'high' });

    for (const [accepted, used] of [
      // Another agent by now, and another effort of the same one.
      [asked, { alpha: 100, beta: 20 }],
      [{ ...asked, asRecommended: { effort: 'low' } }, known.used],
      [{ ...asked, asRecommended: {} }, known.used],
    ] as const) {
      const changed = fakes({ ...known, before, used });
      expect(await refusalOf(changed.execution.startAgentStepExecution(accepted))).toMatchObject({
        reason: 'recommendation-changed',
      });
      expect(changed.calls).toEqual([]);
    }
  });

  it('finds the first start of a repeated request although the default changed since', async () => {
    const used = { alpha: 10, beta: 20 };
    const { execution, calls } = fakes({
      ...known,
      used,
      before: continuableFor([], [], { launches }),
    });
    const asked = { ...fresh('alpha'), asRecommended: true as const };
    const started = await execution.startAgentStepExecution(asked);
    used.alpha = 100;

    await expect(execution.startAgentStepExecution(asked)).resolves.toEqual(started);
    expect(calls.filter((call) => call.startsWith('engine.start'))).toHaveLength(1);
  });

  it('needs the agent accepted for a new Session, and accepts nothing for Continue', async () => {
    const { execution } = fakes({ ...known, before: continuableFor([], [], { launches }) });
    const invalidInput = { code: 'WORKFLOW_INPUT_INVALID' };

    await expect(
      execution.startAgentStepExecution({ ...request(START), asRecommended: true }),
    ).rejects.toMatchObject(invalidInput);
    await execution.startAgentStepExecution(fresh('alpha'));
    await expect(
      execution.startAgentStepExecution({
        ...request('00000000-0000-4000-8000-0000000000d2', { attempt: 1 }),
        asRecommended: true,
      }),
    ).rejects.toMatchObject(invalidInput);
  });

  it('does not start an agent whose provider stopped on its limit, and says until when', async () => {
    const stopped = { reason: 'provider-not-ready', cause: 'provider-limit', until: RESETS };
    const options = {
      ...known,
      used: {},
      existing: ['s'],
      before: continuableFor(['s'], ['s'], { launches, stepSessions: ['s'] }, { s: 'alpha' }),
      limitStops: [{ providerId: 'alpha', at: '2026-12-24T11:00:00.000Z', resetsAt: RESETS }],
    };
    expect((await both(options))[0]).toMatchObject({
      launch: { provider: 'beta' },
      session: { preferred: { kind: 'fresh' }, reuse: [{ available: false, ...stopped }] },
      stoppedProviders: [{ provider: 'alpha', until: RESETS }],
      recommendation: {
        state: 'default',
        excluded: [{ provider: 'alpha', reason: 'provider-limit', until: RESETS }],
        insteadOfSession: 's',
      },
    });

    const { execution, calls } = fakes(options);
    expect(await refusalOf(execution.startAgentStepExecution(fresh('alpha')))).toMatchObject({
      ...stopped,
      stoppedProviders: [{ provider: 'alpha', until: RESETS }],
    });
    expect(
      await refusalOf(execution.startAgentStepExecution({ ...reusing(START, 's'), authz: owner })),
    ).toMatchObject({ ...stopped, reason: 'session-unavailable' });
    expect(calls).not.toContain('engine.start new');
  });
});

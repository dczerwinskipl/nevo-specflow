import { createHash } from 'node:crypto';

import { GitCapabilityError } from '../../../git/errors';
import type { ResolvedProjectHome } from '../../../project/home/home';
import { isCloseJournal } from '../journal/codec';
import type { CloseJournal } from '../model';
import { advance } from './advance';
import type { ArchiveOnMain } from './archive-tree';
import { startCancel } from './cancel';
import { FakeHost } from './host.test-support';
import type { LevelObstacle, LevelRequest } from '../../branch-remote';
import type { MainFolder } from './main-folder';
import type { ClosingRepository, Fetched } from './repository';
import { MAIN_FOLDER, requestJournal, WORK_BRANCH } from './request-journal.test-support';
import { JournalMovedError, type ClosingWorld, type Step } from './step';

const context = {
  project: {
    projectId: '11111111-1111-4111-8111-111111111111',
    gitInstanceId: '22222222-2222-4222-8222-222222222222',
  },
} as ResolvedProjectHome;

interface Commit {
  readonly parents: readonly string[];
  /** On main: it brought the archive. */
  readonly archives?: true;
  /** On main: the archive has to be made on it again. */
  readonly touchesSpecification?: true;
  /** The archive commit SpecFlow makes. */
  readonly prepared?: true;
  /** On the branch of the archive: a change of something else. */
  readonly foreign?: true;
}

/** The process stopped here. */
export class Stopped extends Error {}

type Write =
  | 'move'
  | 'rebind'
  | 'push'
  | 'publish'
  | 'withdraw'
  | 'keep'
  | 'release'
  | 'create'
  | 'merge'
  | 'close';

/**
 * One closing with a remote and a host in memory. Commits know their parents and what they are, not
 * their files: what Git does with files has tests of its own.
 */
export class ClosingInMemory {
  readonly commits = new Map<string, Commit>();
  readonly host: FakeHost;
  main = '1'.repeat(40);
  branch: string | undefined;
  /** The head of the branch of the Specification on the remote. */
  worked = '5'.repeat(40);
  /** The ref that keeps the archive commit. */
  kept: string | undefined;
  journal: CloseJournal | undefined;
  now = Date.parse('2026-12-30T10:16:00.000Z');
  onMain: ArchiveOnMain = 'to-archive';
  isSourceUnchanged = true;
  fetchFails: Extract<Fetched, { readonly ok: false }>['reason'] | undefined;
  pushAnswers: Awaited<ReturnType<ClosingRepository['push']>> | undefined;
  /** What keeps the main folder from its new main; it stays there after the merge. */
  obstacle: LevelObstacle | undefined = { reason: 'dirty', paths: ['notes.txt'] };
  /** The move of the main folder fails once it has begun: before its end, before its start, or in Git. */
  moveFails: 'halfway' | 'at-once' | 'in-git' | undefined;
  localMain = this.main;
  isDetached = false;
  archiveProblem: Awaited<ReturnType<MainFolder['archiveProblem']>>;
  rebindFails: 'busy' | 'binding-changed' | undefined;
  reboundRevision: number | undefined;
  /** Done before the next write of its kind, by somebody else. */
  before: Partial<Record<Write, () => void>> = {};
  mergedChanges: Awaited<ReturnType<LevelRequest['mergedChanges']>> | undefined;
  readonly writes: Write[] = [];
  /** Stops at the write with this number, before or after it is done. */
  stop: { readonly at: number; readonly when: 'before' | 'after' } | undefined;

  constructor() {
    this.commits.set(this.main, { parents: [] });
    this.journal = requestJournal(context.project, 'reserved');
    this.host = new FakeHost({
      headOf: (branch) => (branch === WORK_BRANCH ? this.worked : this.branch),
      merge: ({ headCommit }) => this.mergeToMain(headCommit),
    });
  }

  /** One look, now or later; `asked` by a person. */
  async look({ after = 0, asked = false } = {}): Promise<Step> {
    this.now += after;

    return advance(this.world(asked), this.journal!);
  }

  async cancel(): Promise<Step> {
    const world = this.world(true);
    const step = await startCancel(world, this.journal!, 'local:other');

    return step.then === 'go-on' ? advance(world, step.journal) : step;
  }

  /** Starts it with an open change request of the branch of the Specification: number 80. */
  proposeBranch(): void {
    const { number, url, headCommit } = this.host.open({ branch: WORK_BRANCH, base: 'main' });
    const journal = this.journal!;
    this.journal = {
      ...journal,
      request: { ...journal.request!, branchRequest: { number, url, headCommit } },
    };
  }

  get stage() {
    return this.journal?.stage;
  }

  get standing() {
    return this.journal?.request?.standing;
  }

  /** Somebody pushes to main. */
  moveMain(commit: Omit<Commit, 'parents'> = {}): string {
    this.main = this.commit([this.main], commit);

    return this.main;
  }

  /** Somebody pushes to the branch of the archive: "Update branch" with main as another parent. */
  moveBranch(commit: Omit<Commit, 'parents'> & { readonly withMain?: true }): string {
    const { withMain, ...rest } = commit;
    this.branch = this.commit([this.branch!, ...(withMain ? [this.main] : [])], rest);

    return this.branch;
  }

  /** How many commits of main brought the archive. */
  get archivedTimes(): number {
    return [...this.commits.values()].filter(({ archives }) => archives).length;
  }

  mergeToMain(head: string): string {
    return this.moveMain(this.isForeign(head) ? {} : { archives: true });
  }

  world(asked = false): ClosingWorld {
    const { host } = this;
    const write = <T>(name: Write, effect: () => T | Promise<T>): Promise<T> =>
      this.write(name, effect);

    const publish = (expected: CloseJournal, next: CloseJournal) =>
      write('publish', () => {
        this.compare(expected);
        if (!isCloseJournal(context, next, next.plan.operationId)) {
          throw new Error(`Not a journal: ${JSON.stringify(next)}`);
        }

        this.journal = JSON.parse(JSON.stringify(next)) as CloseJournal;

        return this.journal;
      });

    return {
      port: {
        mayClose: host.mayClose,
        host: () =>
          Promise.resolve({
            capabilities: host.capabilities,
            requests: host.requests,
            merged: host.merged,
            create: (input) => write('create', () => host.create(input)),
            merge: (input) => write('merge', () => host.merge(input)),
            close: (input) => write('close', () => host.close(input)),
          }),
      },
      repository: this.repository(write),
      mainFolder: this.mainFolder(write),
      journal: {
        publish,
        publishUnderLock: publish,
        withdraw: (expected) =>
          write('withdraw', () => {
            this.compare(expected);
            this.journal = undefined;
          }),
        confirm: (expected) => Promise.resolve().then(() => this.compare(expected)),
      },
      now: () => this.now,
      ...(asked ? { askedAt: this.now } : {}),
    };
  }

  private mainFolder(
    write: <T>(name: Write, effect: () => T | Promise<T>) => Promise<T>,
  ): MainFolder {
    return {
      workspaceId: () => Promise.resolve(MAIN_FOLDER),
      level: async ({ interrupted, beforeMove, mergedChanges }) => {
        this.mergedChanges = await mergedChanges(['main']);
        if (this.isDetached && interrupted?.to === this.localMain) {
          this.isDetached = false;
        }

        if (this.localMain === this.main) {
          return { level: true, commit: this.main };
        }

        if (this.obstacle !== undefined) {
          return { level: false, ...this.obstacle };
        }

        await beforeMove({ from: this.localMain, to: this.main });
        if (this.moveFails === 'at-once') {
          return { level: false, reason: 'changed-meanwhile' };
        }

        if (this.moveFails === 'in-git') {
          throw new GitCapabilityError('GIT_OPERATION_FAILED', 'Git failed.');
        }

        await write('move', () => {
          this.localMain = this.main;
          this.isDetached = this.moveFails === 'halfway';
        });

        return this.isDetached
          ? { level: false, reason: 'changed-meanwhile' }
          : { level: true, commit: this.main };
      },
      isDetachedAt: (commit) => Promise.resolve(this.isDetached && this.localMain === commit),
      archiveProblem: () => Promise.resolve(this.archiveProblem),
      rebind: () =>
        this.rebindFails !== undefined
          ? Promise.resolve(this.rebindFails)
          : write('rebind', () => {
              this.reboundRevision ??= 7;

              return this.reboundRevision;
            }),
    };
  }

  private repository(
    write: <T>(name: Write, effect: () => T | Promise<T>) => Promise<T>,
  ): ClosingRepository {
    const answer = <T>(value: T) => Promise.resolve(value);

    return {
      fetch: () =>
        answer<Fetched>(
          this.fetchFails !== undefined
            ? { ok: false, reason: this.fetchFails }
            : {
                ok: true,
                main: this.main,
                ...(this.branch !== undefined ? { head: this.branch } : {}),
              },
        ),
      isSourceUnchanged: () => answer(this.isSourceUnchanged),
      onMain: () => answer(this.onMain),
      findArchive: (main) =>
        answer(this.historyOf(main).find((id) => this.commits.get(id)?.archives)),
      contains: (head, commit) => answer(this.historyOf(head).includes(commit)),
      prepare: ({ base, previous }) =>
        answer(this.commit(previous === undefined ? [base] : [previous, base], { prepared: true })),
      keep: (commit) =>
        write('keep', () => {
          this.kept = commit;
        }),
      release: () =>
        write('release', () => {
          this.kept = undefined;
        }),
      holdsOnlyArchive: ({ main, head }) =>
        answer(
          !this.isForeign(head) &&
            this.historyOf(main).every(
              (id) =>
                this.commits.get(id)?.touchesSpecification !== true ||
                this.historyOf(head).includes(id),
            ),
        ),
      heldOnlyArchive: ({ head }) => answer(!this.isForeign(head)),
      push: (commit) =>
        write('push', () => {
          if (this.pushAnswers !== undefined && this.pushAnswers.kind !== 'failed') {
            return this.pushAnswers;
          }

          if (this.branch !== undefined && !this.historyOf(commit).includes(this.branch)) {
            return { kind: 'non-fast-forward' as const };
          }

          this.branch = commit;

          return this.pushAnswers ?? { kind: 'pushed' as const };
        }),
    };
  }

  private async write<T>(name: Write, effect: () => T | Promise<T>): Promise<T> {
    const number = this.writes.length;
    const stopsNow = (when: 'before' | 'after') => {
      if (this.stop?.at === number && this.stop.when === when) {
        throw new Stopped();
      }
    };

    this.writes.push(name);
    stopsNow('before');
    const interfere = this.before[name];
    delete this.before[name];
    interfere?.();
    const value = await effect();
    stopsNow('after');

    return value;
  }

  private compare(expected: CloseJournal): void {
    if (JSON.stringify(this.journal) !== JSON.stringify(expected)) {
      throw new JournalMovedError();
    }
  }

  private commit(parents: readonly string[], commit: Omit<Commit, 'parents'>): string {
    const made: Commit = { parents, ...commit };
    const id = createHash('sha1').update(JSON.stringify(made)).digest('hex');
    this.commits.set(id, made);

    return id;
  }

  private historyOf(commit: string): readonly string[] {
    const parents = this.commits.get(commit)?.parents ?? [];

    return [commit, ...parents.flatMap((parent) => this.historyOf(parent))];
  }

  private isForeign(head: string): boolean {
    return this.historyOf(head).some((id) => this.commits.get(id)?.foreign);
  }
}

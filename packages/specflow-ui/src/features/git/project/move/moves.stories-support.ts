import type {
  CommitsMoveObstacle,
  CommitsMovePreview,
  CommitsMoveRequest,
  CommitsMoveResult,
  ProjectCommit,
} from '@nevo/specflow-contracts/specs';
import { ApiError } from '../../../../api';

const HEAD = 'a1'.repeat(20);
const TARGET = 'b2'.repeat(20);
const NAME = 'fix/booking-example-readme';

const commitOf = (subject: string, index: number): ProjectCommit => {
  const sha = (0xc0ffee1 + index * 0x1357).toString(16).padEnd(40, '0');

  return {
    sha,
    shortSha: sha.slice(0, 7),
    subject,
    author: { name: 'Anna Nowak', email: 'anna@example.invalid' },
    authoredAt: '2026-12-29T09:00:00.000Z',
    parents: [],
    merge: false,
  };
};

const preview: CommitsMovePreview = {
  branch: 'main',
  head: HEAD,
  target: { ref: 'origin/main', head: TARGET },
  ahead: 2,
  behind: 0,
  commits: [
    'docs(readme): fix the link to the booking example',
    'chore: ignore the local database of the booking example',
  ].map(commitOf),
  name: NAME,
};
const { name: _name, ...withoutName } = preview;
const interrupted = { ...preview, interrupted: true } as const;

interface Move {
  /** `'unread'`: it cannot be read; absent: it is being read. */
  readonly preview?: CommitsMovePreview | 'unread';
  /** Absent: moved. */
  readonly refused?: CommitsMoveObstacle;
  readonly fails?: 'not-applied' | 'unknown';
}

const stopped = (obstacle: CommitsMoveObstacle): Move => ({ preview: { ...preview, obstacle } });
const files = ['examples/booking/README.md', 'examples/booking/src/calendar/openingHours.ts'];

const moves = {
  usual: { preview },
  one: { preview: { ...preview, ahead: 1, commits: preview.commits.slice(0, 1) } },
  many: {
    preview: {
      ...preview,
      ahead: 23,
      commits: Array.from({ length: 20 }, (_, index) =>
        commitOf(`feat(booking): step ${23 - index} of the calendar`, index),
      ),
    },
  },
  'active-again': { preview: { ...preview, activeAgain: 2 } },
  'no-name': { preview: withoutName },
  'name-refused': { preview, refused: { reason: 'name-refused' } },
  'name-taken': { preview, refused: { reason: 'name-taken', where: 'local' } },
  'name-taken-on-remote': { preview, refused: { reason: 'name-taken', where: 'remote' } },
  interrupted: { preview: interrupted },
  'interrupted-dirty': {
    preview: { ...interrupted, obstacle: { reason: 'dirty', paths: files, count: 2 } },
    refused: { reason: 'dirty', paths: files, count: 2 },
  },
  'interrupted-dirty-one': {
    preview: { ...interrupted, obstacle: { reason: 'dirty', paths: files.slice(0, 1), count: 1 } },
  },
  'interrupted-other-branch': {
    preview: { ...interrupted, obstacle: { reason: 'changed-meanwhile' } },
  },
  'interrupted-name-taken': {
    preview: interrupted,
    refused: { reason: 'name-taken', where: 'local' },
  },
  'changed-meanwhile': { preview, refused: { reason: 'changed-meanwhile' } },
  'not-on-remote': {
    preview: {
      branch: 'main',
      head: HEAD,
      ahead: 0,
      behind: 0,
      commits: [],
      obstacle: { reason: 'not-on-remote' },
    },
  },
  'no-local-branch': stopped({ reason: 'no-local-branch' }),
  'nothing-to-move': {
    preview: { ...withoutName, ahead: 0, commits: [], obstacle: { reason: 'nothing-to-move' } },
  },
  busy: stopped({ reason: 'busy' }),
  'unfinished-operation': stopped({ reason: 'unfinished-operation' }),
  'no-configuration-there': stopped({ reason: 'no-configuration-there' }),
  'checkout-missing': stopped({ reason: 'checkout-unavailable', cause: 'missing' }),
  'checkout-locked': stopped({ reason: 'checkout-unavailable', cause: 'locked' }),
  'checkout-several': stopped({ reason: 'checkout-unavailable', cause: 'several' }),
  'git-lock': stopped({ reason: 'git-lock', file: 'index.lock' }),
  'interrupted-git-lock': {
    preview: {
      ...interrupted,
      obstacle: { reason: 'git-lock', file: 'worktrees/main/index.lock' },
    },
  },
  dirty: stopped({ reason: 'dirty', paths: files, count: 53 }),
  'ignored-file': {
    preview,
    refused: { reason: 'ignored-file-in-the-way', paths: ['.env.local'], count: 1 },
  },
  'active-specifications': stopped({ reason: 'active-specifications', count: 1 }),
  'archived-specifications': stopped({ reason: 'archived-specifications', count: 3 }),
  'by-hand-without-name': {
    preview: { ...withoutName, obstacle: { reason: 'archived-specifications', count: 1 } },
  },
  loading: {},
  unread: { preview: 'unread', refused: { reason: 'busy' } },
  failed: { preview, fails: 'not-applied' },
  unknown: { preview, fails: 'unknown' },
} satisfies Record<string, Move>;

export type MoveStateName = keyof typeof moves;
export const moveStateNames = Object.keys(moves) as MoveStateName[];

const failure = (outcome: 'not-applied' | 'unknown') =>
  new ApiError({
    kind: outcome === 'unknown' ? 'unavailable' : 'forbidden',
    operation: 'git.project.move-commits',
    outcome,
    retryable: outcome === 'unknown',
    status: outcome === 'unknown' ? 503 : 403,
  });

/** The Runtime's answers about a move; `onMoved` changes the repository behind them. */
export function fakeMove(
  current: { readonly name: MoveStateName },
  {
    wait,
    onRead,
    onRequest,
    onMoved,
  }: {
    readonly wait: () => Promise<unknown>;
    readonly onRead: () => void;
    readonly onRequest: (request: CommitsMoveRequest) => void;
    readonly onMoved: () => void;
  },
) {
  const now = (): Move => moves[current.name];

  return {
    commitsMove: async (): Promise<CommitsMovePreview> => {
      onRead();
      const { preview: shown } = now();
      await wait();

      return shown === undefined
        ? new Promise<never>(() => undefined)
        : shown === 'unread'
          ? Promise.reject(failure('unknown'))
          : shown;
    },
    moveCommits: async (request: CommitsMoveRequest): Promise<CommitsMoveResult> => {
      onRequest(request);
      const { refused, fails } = now();
      await wait();
      if (fails) {
        throw failure(fails);
      }

      if (refused) {
        return { moved: false, obstacle: refused };
      }

      onMoved();

      return {
        moved: true,
        branch: request.branch,
        name: request.name,
        from: request.head,
        to: request.target,
      };
    },
  };
}

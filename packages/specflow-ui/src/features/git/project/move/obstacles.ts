import type {
  CommitsMoveObstacle,
  CommitsMovePreview,
  HostingProvider,
} from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';

export interface ObstacleText {
  readonly title: Message;
  readonly detail: Message;
  readonly paths?: { readonly shown: readonly string[]; readonly more: number };
  /** SpecFlow cannot do it here, and a person can. */
  readonly isByHand?: true;
  /** Nothing to check again. */
  readonly isOver?: true;
}

export interface ObstacleNames {
  readonly branch: string;
  /** `origin/main`. */
  readonly target: string;
  /** `origin`. */
  readonly remote: string;
  /** Of the new branch. */
  readonly name: string;
}

/** The names that stand as they are in every shell. */
const isPlain = (name: string) => /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(name);

/** What is in the way of the move, and what to do about it. */
export function obstacleText(
  obstacle: CommitsMoveObstacle,
  names: ObstacleNames,
  {
    isInterrupted,
    isOtherBranchSet,
  }: {
    /** Some files may have moved already: a commit or a stash would take them too. */
    readonly isInterrupted: boolean;
    readonly isOtherBranchSet: boolean;
  },
): ObstacleText {
  const values = { ...names };
  const plain = (
    reason: Exclude<CommitsMoveObstacle['reason'], 'checkout-unavailable' | 'git-lock'>,
  ) => ({
    title: message(`git.project.move.obstacle.${reason}.title`, values),
    detail: message(`git.project.move.obstacle.${reason}.text`, values),
  });

  switch (obstacle.reason) {
    case 'nothing-to-move':
      return { ...plain(obstacle.reason), isOver: true };
    case 'changed-meanwhile':
      return isOtherBranchSet
        ? {
            title: message('git.project.move.obstacle.other-branch-set.title', values),
            detail: message('git.project.move.obstacle.other-branch-set.text', values),
          }
        : plain(obstacle.reason);
    case 'no-configuration-there':
      return { ...plain(obstacle.reason), isByHand: true };
    case 'checkout-unavailable':
      return {
        title: message(`git.project.move.obstacle.checkout.${obstacle.cause}.title`, values),
        detail: message(`git.project.move.obstacle.checkout.${obstacle.cause}.text`, values),
      };
    case 'git-lock': {
      const named = { ...values, file: obstacle.file };

      return {
        title: message('git.project.move.obstacle.git-lock.title', named),
        detail: message('git.project.move.obstacle.git-lock.text', named),
      };
    }

    case 'dirty':
    case 'ignored-file-in-the-way': {
      const { reason, paths, count } = obstacle;

      return {
        title: message(`git.project.move.obstacle.${reason}.title`, { ...values, count }),
        detail:
          reason === 'dirty' && isInterrupted
            ? message('git.project.move.obstacle.dirty.interrupted', { ...values, count })
            : message(`git.project.move.obstacle.${reason}.text`, { ...values, count }),
        ...(paths.length > 0 ? { paths: { shown: paths, more: count - paths.length } } : {}),
      };
    }

    case 'active-specifications':
    case 'archived-specifications': {
      const { reason, count } = obstacle;

      return {
        title: message(`git.project.move.obstacle.${reason}.title`, { ...values, count }),
        detail: message(`git.project.move.obstacle.${reason}.text`, { ...values, count }),
        isByHand: true,
      };
    }

    default:
      return plain(obstacle.reason);
  }
}

/** One step of the move by hand: what to do, and the command that does it. */
export interface HandStep {
  readonly text: Message;
  readonly command?: string;
}

/**
 * The same move in a terminal, for commits with files that the main folder needs: the folder stays on
 * the new branch until the integration branch has them.
 */
export function stepsByHand(
  { branch, target }: Pick<CommitsMovePreview, 'branch' | 'target'>,
  remote: string,
  name: string,
  /** Where the pull request is made: SpecFlow makes none of a branch with files of a Specification. */
  host?: HostingProvider['id'],
): readonly HandStep[] {
  const named = (one: string) => (isPlain(one) ? one : `'${one}'`);
  const main = named(branch);

  return [
    {
      text: message('git.project.move.byHand.create', { branch }),
      command: `git switch -c ${named(name)}`,
    },
    {
      text: message('git.project.move.byHand.back', { branch }),
      command: `git branch -f ${main} ${named(target?.ref ?? `${remote}/${branch}`)}`,
    },
    {
      text: message(`git.project.move.byHand.push.${host ?? 'anywhere'}`, { branch }),
      command: `git push -u ${named(remote)} ${named(name)}`,
    },
    { text: message('git.project.move.byHand.pull') },
    { text: message('git.project.move.byHand.return', { branch }), command: `git switch ${main}` },
  ];
}

/** The name for the commands: SpecFlow accepts only names that need no quotes. */
export const nameForCommands = (name: string): string | undefined =>
  isPlain(name) ? name : undefined;

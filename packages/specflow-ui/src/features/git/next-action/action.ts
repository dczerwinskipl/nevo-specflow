import type { Message } from '../../../i18n/message';
import type { OpenRequestStep } from '../repository/model/nextStep';

/** What finished work waits for. The names of a refused Close lead to one of these too (`kindOfRefusal`). */
export type NextKind =
  | 'closing'
  | 'main-not-level'
  | 'git-operation'
  | 'agent-working'
  | 'uncommitted'
  /** Files that something else than a commit of the owner settles. */
  | 'checkout-waits'
  | 'close-here'
  /** The place is held. */
  | 'reading'
  | 'unread'
  | 'host-unread'
  | 'integrated'
  /** The integration branch has the work of the open pull request, which is still to be closed. */
  | 'request-integrated'
  | 'pull-first'
  | 'push-first'
  | 'request-open'
  | 'update-first'
  | 'request-missing'
  | 'merge-by-hand'
  /** Nobody can tell what of the branch is merged. */
  | 'unknown'
  | 'taken-back'
  | 'records-missing';

/** The one thing to do. Whoever shows it decides only how: here, or on the page that has it. */
export type NextStep =
  | {
      readonly do:
        | 'commit'
        | 'push'
        | 'pull'
        | 'update'
        | 'create'
        | 'open-branch'
        /** The page of the whole project, where the unpushed commits of the integration branch are moved. */
        | 'open-project'
        | 'read-again'
        /** Fetches first: somebody merges on a host that SpecFlow cannot ask. */
        | 'fetch-again'
        | 'close'
        | 'resume-closing'
        /** Somebody who may close goes on with what another person started. */
        | 'take-closing'
        | 'cancel-closing';
    }
  | {
      readonly do: 'open-ci' | 'mark-ready' | 'merge' | 'close-request';
      readonly number: number;
    }
  /** The page of the pull request on the host. */
  | { readonly do: 'open-request'; readonly number: number; readonly url: string };

/** Where the line leads for more. */
export type LineTarget =
  | 'branch'
  /** The CI/CD page, of one pull request or of whatever there is. */
  | { readonly ci: number | undefined }
  | { readonly url: string };

export interface NextLine {
  readonly text: Message;
  readonly to?: LineTarget | undefined;
}

/**
 * The same as the Branch page names it: a button in the branch's state, or what to do with the open
 * pull request.
 */
export type BranchStep = OpenRequestStep | 'pull' | 'close-request' | 'close';

/**
 * How a closing stands: it goes on by itself, waits for the part of a person, or stopped because
 * something went wrong. Every place that says it has the same icon and colour for each.
 */
export type ClosingTone = 'going-on' | 'waits' | 'failed';

export interface NextAction {
  readonly kind: NextKind;
  /** Only of a closing. */
  readonly tone?: ClosingTone | undefined;
  readonly line?: NextLine | undefined;
  readonly action?: NextStep | undefined;
  /** Absent where the Branch page has nothing more to name. */
  readonly waitsFor?: BranchStep | undefined;
}

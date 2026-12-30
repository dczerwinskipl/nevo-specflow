import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { Trans, useTranslation } from 'react-i18next';
import type { MessageKey } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { leftOutOf, type LeftOut } from '../../remote/leftOut';
import type { ActionId } from '../model/actions';
import type { PullRequestList } from '../model/model';
import { nextStepOf, type NextStep } from '../model/nextStep';
import type { BranchPageState } from '../page/useRepositoryPage';

/**
 * What the pull request leaves out, or `undefined` while nobody knows: after an operation, until the
 * branch is read again, the counts are the ones of before it, and so they are when that read failed.
 */
export const knownLeftOut = (
  {
    model,
    waiting,
  }: Pick<BranchPageState, 'waiting'> & {
    readonly model: Pick<BranchPageState['model'], 'isRemoteKnown' | 'remoteBranch'>;
  },
  pull: Pick<ChangeRequest, 'state'>,
): LeftOut | undefined =>
  model.isRemoteKnown && !waiting.has('push') ? leftOutOf(model.remoteBranch, pull) : undefined;

/** The next step of the open pull request, from what the page knows now. */
export function pullStepOf(
  page: BranchPageState,
  { can, failure }: PullRequestList,
  pull: ChangeRequest,
  /** The host answers about another commit. */
  isOutdated: boolean,
): NextStep | undefined {
  const { model, reads, actions, update, upstream, remote } = page;

  return nextStepOf({
    isBusy:
      model.merge !== undefined ||
      update.view !== undefined ||
      update.isRunning ||
      upstream.isRunning ||
      remote?.running !== undefined ||
      reads.git?.operation !== undefined ||
      (actions.cause !== undefined && actions.cause.kind !== 'access'),
    files: model.areFilesKnown ? model.files.length : undefined,
    isDiverged: upstream.isDiverged,
    leftOut: knownLeftOut(page, pull)?.code,
    target: model.target,
    pull: isOutdated || failure || !model.arePullsRead ? undefined : pull,
    canMerge: can.merge,
  });
}

/** The steps whose button stands with what they are about, in the branch's state. */
const IN_STATE = {
  commit: { action: 'commit', section: 'uncommitted', label: 'git.page.action.commit' },
  'pull-and-merge': { action: 'pull', section: 'origin', label: 'git.page.action.pullAndMerge' },
  push: { action: 'push', section: 'unpushed', label: 'git.page.action.push' },
  update: { action: 'update', section: 'incoming', label: 'git.page.action.update' },
} as const satisfies Partial<
  Record<NextStep, { action: ActionId; section: string; label: MessageKey }>
>;

/** Set on the button that reads the remote again. */
export const FETCH_MARKER = { 'data-fetch-action': '' };

/**
 * "Next step: Commit", which leads to that button in the branch's state and starts nothing: one step
 * has one button. Of one that waits its row says why, and nothing stands here.
 */
export function NextStepLink({
  page: { actions, remote },
  step,
}: {
  readonly page: BranchPageState;
  readonly step: NextStep | undefined;
}) {
  const { t } = useTranslation();
  if (step === undefined || !(step in IN_STATE)) {
    return null;
  }

  const { action, section, label } = IN_STATE[step as keyof typeof IN_STATE];
  const state = actions.states[action];
  // The host knows of commits in the base that the last fetch did not bring.
  const isFetch = state === undefined && step === 'update' && remote?.fetch.run !== undefined;
  if (!isFetch && state?.kind !== 'ready') {
    return null;
  }

  return (
    <TextAction
      // What to press has the colour of an action; the words before it only name it.
      className="group font-normal text-content-primary hover:text-content-primary"
      data-next-step={isFetch ? 'fetch' : step}
      onClick={({ currentTarget }) =>
        currentTarget
          .closest('[data-repository-page]')
          ?.querySelector<HTMLElement>(
            isFetch
              ? '[data-fetch-action]'
              : `[data-repository-section="${section}"] [data-section-action] button`,
          )
          ?.focus({ focusVisible: true })
      }
    >
      <Trans
        i18nKey="git.page.nextStep"
        values={{ action: t(isFetch ? 'git.page.fetch' : label) }}
        components={{
          action: (
            <span className="font-medium text-content-link group-hover:text-content-link-hover" />
          ),
        }}
      />
    </TextAction>
  );
}

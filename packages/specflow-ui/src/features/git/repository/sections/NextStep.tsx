import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { Trans, useTranslation } from 'react-i18next';
import { message, type Message, type MessageKey } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import type { BranchStep } from '../../next-action/action';
import { isNamed } from '../../read-model';
import { leftOutOf, type LeftOut } from '../../remote/leftOut';
import type { ActionId } from '../model/actions';
import { openPullOf } from '../model/model';
import { bringsNothing, isIntegrated } from '../model/pulls';
import type { BranchPageState } from '../page/branchPageState';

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

/**
 * That the integration branch has all of it, said of the open pull request in place of what it waits for: it has
 * nothing more to bring there. One into another branch can have, so it keeps its own state.
 */
export function allInText({
  next,
  model,
  reads: { requests },
}: Pick<BranchPageState, 'next' | 'model' | 'reads'>): Message | undefined {
  const integration = requests?.status === 'available' ? requests.integration : undefined;
  // Of a branch by its name nothing is closed after it, so its own one into the target is judged.
  if (isNamed(model.ref)) {
    const open = openPullOf(model);

    return open && isIntegrated(model, open)
      ? message('git.next.requestIn', { target: model.target ?? open.base })
      : open && bringsNothing(model, open)
        ? message('git.next.allIn', { target: model.target ?? '' })
        : undefined;
  }

  return next.kind === 'integrated' && openPullOf(model)?.base === (integration ?? model.target)
    ? next.line?.text
    : undefined;
}

/** What the page names as the next step, unless an operation of its own is on the way. */
export function stepOf({
  next,
  isWorkFinished,
  update,
  namedUpdate,
  upstream,
  remote,
}: BranchPageState): BranchStep | undefined {
  const isBusy =
    update?.view !== undefined ||
    update?.isRunning === true ||
    namedUpdate?.isRunning === true ||
    upstream?.isRunning === true ||
    remote?.running !== undefined;

  return isBusy || (next.waitsFor === 'close' && !isWorkFinished) ? undefined : next.waitsFor;
}

/** The steps whose button stands with what they are about, in the branch's state. */
const IN_STATE = {
  commit: { action: 'commit', section: 'uncommitted', label: 'git.page.action.commit' },
  pull: { action: 'pull', section: 'origin', label: 'git.page.action.pull' },
  'pull-and-merge': { action: 'pull', section: 'origin', label: 'git.page.action.pullAndMerge' },
  push: { action: 'push', section: 'unpushed', label: 'git.page.action.push' },
  update: { action: 'update', section: 'incoming', label: 'git.page.action.update' },
} as const satisfies Partial<
  Record<BranchStep, { action: ActionId; section: string; label: MessageKey }>
>;

/** Set on the button that reads the remote again. */
export const FETCH_MARKER = { 'data-fetch-action': '' };

/**
 * "Next step: Commit", which leads to that button in the branch's state and starts nothing: one step
 * has one button. Of one that waits its row says why, and nothing stands here. The button of a Close is
 * in Now, on the Overview.
 */
export function NextStepLink({
  page: { model, actions, remote, links },
  step,
}: {
  readonly page: BranchPageState;
  readonly step: BranchStep | undefined;
}) {
  const { t } = useTranslation();
  if (step === 'close') {
    return (
      <NamedStep
        step={step}
        label={t('workflowExecution.close.action')}
        onClick={() => links?.onOpenOverview()}
      />
    );
  }

  if (step === undefined || !(step in IN_STATE)) {
    return null;
  }

  const { action, section, label } = IN_STATE[step as keyof typeof IN_STATE];
  const state = actions.states[action];
  // The host knows of commits in the base that the last fetch did not bring.
  const isFetch =
    state === undefined &&
    step === 'update' &&
    model.incoming.total === 0 &&
    remote?.fetch.run !== undefined;
  if (!isFetch && state?.kind !== 'ready') {
    return null;
  }

  return (
    <NamedStep
      step={isFetch ? 'fetch' : step}
      label={t(isFetch ? 'git.page.fetch' : label)}
      onClick={(button) =>
        button
          .closest('[data-repository-page]')
          ?.querySelector<HTMLElement>(
            isFetch
              ? '[data-fetch-action]'
              : `[data-repository-section="${section}"] [data-section-action] button`,
          )
          ?.focus({ focusVisible: true })
      }
    />
  );
}

function NamedStep({
  step,
  label,
  onClick,
}: {
  readonly step: BranchStep | 'fetch';
  readonly label: string;
  readonly onClick: (button: HTMLElement) => void;
}) {
  return (
    <TextAction
      // What to press has the colour of an action; the words before it only name it.
      className="group font-normal text-content-primary hover:text-content-primary"
      data-next-step={step}
      onClick={({ currentTarget }) => onClick(currentTarget)}
    >
      <Trans
        i18nKey="git.page.nextStep"
        values={{ action: label }}
        components={{
          action: (
            <span className="font-medium text-content-link group-hover:text-content-link-hover" />
          ),
        }}
      />
    </TextAction>
  );
}

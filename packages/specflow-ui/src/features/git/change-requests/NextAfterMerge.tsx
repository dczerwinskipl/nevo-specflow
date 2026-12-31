import { Button } from '@nevo/ui';
import type { HostingProvider } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { useSpecificationActions } from '../../tasks/read-model';
import { NamedStep } from '../next-action/NamedStep';
import { NextStepButton } from '../next-action/NextStepButton';
import { useIsWorkFinished, useNextAction } from '../next-action/useNextAction';
import { useOpenOverview } from '../next-action/useOpenOverview';
import { useRemoteState } from '../remote/queries';
import { useFetchOfMerge } from '../remote/useFetchOfMerge';
import { ClosingLine } from './ClosingLine';
import { StatusLine } from './merge/StatusLine';
import type { AfterMerge } from './useCiPage';

interface AfterMergeProps {
  readonly specId: string;
  readonly provider: HostingProvider;
  readonly next: AfterMerge;
  readonly onUpdateBranch: () => void;
  readonly onCreate: () => void;
  readonly onOpenRepository: () => void;
}

/**
 * What is next after the merge: what Now says of finished work, or what goes on with the rest. Of a
 * closed Specification nothing is, and until it is known which of these it is, nothing is said.
 */
export function NextAfterMerge(props: AfterMergeProps) {
  const { data: workspace, isPending } = useSpecificationWorkspace(props.specId);
  const isPositionPending = useSpecificationActions(props.specId).isPending;
  const isFinished = useIsWorkFinished(props.specId) || workspace?.closing !== undefined;
  const isClosed = workspace?.closedAt !== undefined || workspace?.hasCheckout === false;
  if (!isFinished && (isPending || isPositionPending || isClosed)) {
    return null;
  }

  return isFinished ? <NextOfFinishedWork specId={props.specId} /> : <NextOfOpenWork {...props} />;
}

/** Close is on the Overview, and so is what a closing asks for: here is the way to it. */
function NextOfFinishedWork({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const say = useMessage();
  const openOverview = useOpenOverview(specId);
  const title = useSpecificationWorkspace(specId).data?.title ?? specId;
  const { next, isHeld, provider } = useNextAction(specId);

  function shown() {
    if (next.tone) {
      return <ClosingLine specId={specId} next={next} />;
    }

    if (next.action?.do === 'close') {
      return (
        <div className="flex items-center pl-5.5 text-body-sm pointer-coarse:min-h-11 pointer-coarse:text-body-md">
          <NamedStep
            step="close"
            label={t('workflowExecution.close.action')}
            onClick={openOverview}
          />
        </div>
      );
    }

    return next.line && next.action ? (
      <StatusLine
        tone="info"
        title={say(next.line.text)}
        end={
          <NextStepButton
            specId={specId}
            step={next.action}
            title={title}
            provider={provider}
            variant="secondary"
            isHeld={isHeld}
          />
        }
      />
    ) : null;
  }

  const line = shown();

  return line ? <div data-next-after-merge={next.kind}>{line}</div> : null;
}

/** The work goes on: bring the merge into the branch, or propose what is new since. */
function NextOfOpenWork({
  specId,
  provider,
  next: { create, behind = 0, base },
  onUpdateBranch,
  onCreate,
  onOpenRepository,
}: AfterMergeProps) {
  const { t } = useTranslation();
  const remote = useRemoteState(specId)?.remote.name ?? 'origin';
  const updateFirst = create === 'update-first';
  const fetching = useFetchOfMerge(specId, updateFirst && behind === 0);

  function line() {
    if (create === 'available') {
      return (
        <StatusLine
          tone="info"
          title={t('git.changeRequests.next.newWork')}
          end={
            <Button size="sm" variant="secondary" onClick={onCreate}>
              {t(`git.changeRequests.create.action.${provider.term}`)}
            </Button>
          }
        />
      );
    }

    if (create === 'pull-first') {
      return (
        <StatusLine
          tone="info"
          title={t('git.changeRequests.next.pullFirst', { remote })}
          end={
            <Button size="sm" variant="secondary" onClick={onOpenRepository}>
              {t('git.repository.openRepository')}
            </Button>
          }
        />
      );
    }

    if (fetching) {
      return <StatusLine tone="busy" title={t('git.remote.fetching', { remote })} />;
    }

    return behind > 0 || updateFirst ? (
      <StatusLine
        tone="info"
        title={
          behind > 0
            ? t('git.changeRequests.next.behind', { count: behind, base })
            : t('git.changeRequests.next.withoutMerge', { base })
        }
        end={
          <Button size="sm" variant="secondary" onClick={onUpdateBranch}>
            {t('git.branchUpdate.update')}
          </Button>
        }
      />
    ) : null;
  }

  const shown = line();

  return shown ? <div data-next-after-merge={create ?? 'unknown'}>{shown}</div> : null;
}

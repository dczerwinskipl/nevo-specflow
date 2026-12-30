import { Button } from '@nevo/ui';
import type { HostingProvider } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { NextStepButton } from '../next-action/NextStepButton';
import { useIsWorkFinished, useNextAction } from '../next-action/useNextAction';
import { useRemoteState } from '../remote/queries';
import { useFetchOfMerge } from '../remote/useFetchOfMerge';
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

/** What is next after the merge: what Now says of finished work, or what goes on with the rest. */
export function NextAfterMerge(props: AfterMergeProps) {
  return useIsWorkFinished(props.specId) ? (
    <NextOfFinishedWork specId={props.specId} />
  ) : (
    <NextOfOpenWork {...props} />
  );
}

/** Close is on the Overview: with everything integrated, or closing, there is nothing to do here. */
function NextOfFinishedWork({ specId }: { readonly specId: string }) {
  const say = useMessage();
  const title = useSpecificationWorkspace(specId).data?.title ?? specId;
  const { next, isHeld, provider } = useNextAction(specId);
  if (!next.line || !next.action || next.action.do === 'close' || next.kind === 'closing') {
    return null;
  }

  return (
    <div className="mt-4" data-next-after-merge={next.kind}>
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
    </div>
  );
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
            <Button variant="secondary" onClick={onCreate}>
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
            <Button variant="secondary" onClick={onOpenRepository}>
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
          <Button variant="secondary" onClick={onUpdateBranch}>
            {t('git.branchUpdate.update')}
          </Button>
        }
      />
    ) : null;
  }

  const shown = line();

  return shown ? (
    <div className="mt-4" data-next-after-merge={create ?? 'unknown'}>
      {shown}
    </div>
  ) : null;
}

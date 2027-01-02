import { Button } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import type { MergeJudge } from '../../repository/model/pulls';
import { ExternalLink } from '../ExternalLink';
import type { OutsideList } from '../LeftOutList';
import { useListFromDialog } from '../useListFromDialog';
import { MergeDialog } from './MergeDialog';
import { nextAfter } from './mergeTexts';
import { StatusLine } from './StatusLine';
import type { PullRequestMerge } from './usePullRequestMerge';

interface Props {
  readonly merge: PullRequestMerge;
}

/** A merge that was asked for and has not shown yet, in the place of the state of its pull request. */
function RunLine({
  merge: { progress, provider, changeRequest, reading, canMerge, retry, check },
}: Props) {
  const { t } = useTranslation();
  const { reference } = changeRequest;
  const again = (label: string, onClick: () => void) => (
    <Button size="sm" variant="secondary" disabled={reading} aria-busy={reading} onClick={onClick}>
      {label}
    </Button>
  );

  switch (progress?.kind) {
    case 'sending':
      return <StatusLine tone="busy" title={t('git.changeRequests.mergeDialog.merging')} />;
    case 'checking':
      return (
        <StatusLine tone="busy" title={t('git.changeRequests.mergeRun.checking', { reference })} />
      );
    case 'other':
      return (
        <StatusLine tone="busy" title={t('git.changeRequests.mergeRun.other', { reference })} />
      );
    case 'merged':
      return (
        <StatusLine
          tone="success"
          title={t('git.changeRequests.mergeRun.merged', { reference })}
          detail={
            progress.commit === undefined
              ? undefined
              : t('git.changeRequests.mergeRun.otherCommit', {
                  commit: progress.commit.slice(0, 7),
                })
          }
        />
      );
    case 'queued':
      return <StatusLine tone="waits" title={t('git.changeRequests.headline.queued')} />;
    case 'not-confirmed':
      return (
        <StatusLine
          tone="attention"
          title={t('git.changeRequests.mergeRun.notConfirmed', { provider: provider.name })}
          detail={t('git.changeRequests.mergeRun.stillOpen', { reference })}
          end={canMerge ? again(t('common.retry'), retry) : undefined}
        />
      );
    case 'unknown':
      return (
        <StatusLine
          tone="attention"
          // Who does not answer stands over the band.
          title={t('git.changeRequests.mergeRun.unknown')}
          end={again(t('git.changeRequests.checkAgain'), check)}
        />
      );
    default:
      return null;
  }
}

/** A merge that did not happen, in the place of "Ready to merge". Here it always goes on. */
function RefusalLine({
  merge: { refusal, provider, changeRequest, reading, canMerge, retry, decideAnew },
}: Props) {
  const { t } = useTranslation();
  const say = useMessage();
  if (!refusal) {
    return null;
  }

  const isRetry = nextAfter(refusal.cause) === 'retry' && canMerge;

  return (
    <StatusLine
      tone="attention"
      title={say(refusal.title)}
      detail={
        refusal.cause.reason === 'refused' ? (
          <ExternalLink href={changeRequest.url}>
            {t(`git.changeRequests.mergeRun.seeReason.${provider.id}`)}
          </ExternalLink>
        ) : (
          refusal.details.map((part) => <div key={part.key}>{say(part)}</div>)
        )
      }
      end={
        <Button
          size="sm"
          variant="secondary"
          disabled={reading}
          aria-busy={reading}
          onClick={isRetry ? retry : () => void decideAnew()}
        >
          {t(isRetry ? 'common.retry' : 'git.changeRequests.checkAgain')}
        </Button>
      }
    />
  );
}

/** What is known of the merge, while `merge.line` says that the pull request does not show it. */
export const MergeRunLine = ({ merge }: Props) =>
  merge.line === 'run' ? <RunLine merge={merge} /> : <RefusalLine merge={merge} />;

/** What a merge does not take, by the rules of the page that has the dialog. */
export interface StaysOut {
  /** Absent until the page has them. */
  readonly facts: MergeJudge | undefined;
  /** To the whole list on the Branch page; absent where it cannot be opened. */
  readonly onOpenList: ((list: OutsideList) => void) | undefined;
}

export function MergeRunDialog({
  merge,
  staysOut,
  onCloseAutoFocus,
}: Props & {
  readonly staysOut: StaysOut;
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const { dialog } = merge;
  const leaving = useListFromDialog({
    onOpenList: staysOut.onOpenList,
    close: merge.close,
    onCloseAutoFocus,
  });

  return (
    <MergeDialog
      open={dialog.open}
      of={merge.of}
      opening={dialog.opening}
      provider={merge.provider}
      shown={dialog.shown}
      progress={merge.progress}
      facts={
        staysOut.facts?.ofMerge(dialog.shown) ?? {
          leftOut: 'reading',
          outdated: undefined,
          readiness: undefined,
        }
      }
      isAgentWorking={staysOut.facts?.isAgentWorking === true}
      onOpenList={leaving.openList}
      rebasing={merge.rebasing}
      reading={merge.reading}
      unread={merge.unread}
      onRenew={merge.renew}
      onMerge={merge.send}
      onRetry={merge.retry}
      onCheck={merge.check}
      onAnew={() => void merge.decideAnew()}
      onClose={merge.close}
      onCloseAutoFocus={leaving.onCloseAutoFocus}
    />
  );
}

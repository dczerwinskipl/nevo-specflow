import type { ReactNode } from 'react';
import { InlineNote, cn } from '@nevo/ui';
import { Trans, useTranslation } from 'react-i18next';
import { message } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import type { MergeView } from '../../branch-update/statusView';
import { isFolded } from '../model/lists';
import { finishState, leftOf, phaseOf, type FinishState } from '../model/merge';
import type { OpenMerge } from '../model/model';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { entryOf, type PageNavigation } from '../sections/navigation';
import { More, Said } from '../sections/Row';
import { Note, Section, type SectionAction } from '../sections/Section';
import { Choice, ConflictRow, OutsideRow } from './MergeFileRows';

interface Props {
  readonly merge: OpenMerge;
  readonly view: MergeView;
  readonly page: RepositoryPageState;
  readonly navigation: PageNavigation;
  readonly shown: number;
  readonly refusal: ReactNode;
}

/**
 * An update that stopped on its conflicts, from the first unresolved file to the merge commit. The
 * heading has the one way forward, and the line under it what that waits for; the way back stands
 * quiet at the end.
 */
export function MergeSection({ merge, view, page, navigation, shown, refusal }: Props) {
  const { t } = useTranslation();
  const { update, mergeDiff } = page;
  const { actions } = update;
  const phase = phaseOf(merge, view);
  const finish = finishState(merge, view, mergeDiff.shown);
  const isFinishing = view.isFinishing === true;
  const canAct = merge.canAnswer && !isFinishing;

  return (
    <Section
      marker="conflict"
      title={t('git.page.title.conflict', { target: merge.target })}
      action={merge.canAnswer ? actionOf() : undefined}
      lead={
        <>
          {refusal}
          <Lead merge={merge} view={view} finish={finish} page={page} />
        </>
      }
    >
      <Conflicts merge={merge} view={view} page={page} navigation={navigation} shown={shown} />
      <Outside merge={merge} view={view} page={page} navigation={navigation} shown={shown} />
      {phase === 'finishing' && merge.canAnswer ? (
        <div
          className={cn('grid gap-1', merge.outside.length > 0 ? 'pt-3' : 'pt-1')}
          data-merge-review=""
        >
          <Choice
            label={t('git.page.merge.reviewed')}
            checked={view.reviewed || isFinishing}
            disabled={!finish.canReview}
            onChange={(isReviewed) => actions.onReviewed(isReviewed ? mergeDiff.files : undefined)}
          />
          {isFinishing ? null : (
            // The row of the tick is as high as a finger needs: its sentence still belongs to it.
            <div className="pointer-coarse:-mt-2">
              <Note>
                {t(
                  page.model.canViewWorktree
                    ? 'git.page.merge.notChecked'
                    : 'git.page.merge.reviewInEditor',
                )}
              </Note>
            </div>
          )}
        </div>
      ) : null}
      {canAct ? (
        <div className="flex flex-wrap gap-x-6 pt-1">
          {phase === 'finishing' ? (
            <More onPress={actions.onResolveWithAgent}>
              {t('git.branchUpdate.resolveWithAgent')}
            </More>
          ) : null}
          {phase !== 'agent' && view.resolver ? (
            <More onPress={() => actions.onOpenSession(view.resolver!.sessionId)}>
              {t('git.page.merge.agentSession')}
            </More>
          ) : null}
          {phase === 'agent' ? (
            <More onPress={actions.onStopAndAbort}>{t('git.branchUpdate.stopAndAbort')}</More>
          ) : (
            <More onPress={actions.onAbort}>{t('git.branchUpdate.abort')}</More>
          )}
        </div>
      ) : null}
    </Section>
  );

  function actionOf(): SectionAction {
    const waits = { kind: 'held' } as const;
    if (phase === 'agent') {
      return {
        label: t(
          view.stop === 'failed' ? 'git.page.merge.stopAgain' : 'git.branchUpdate.stopAgent',
        ),
        state:
          view.stop === 'stopping'
            ? { kind: 'running', label: message('git.page.merge.stopping') }
            : view.busy
              ? waits
              : { kind: 'ready' },
        onPress: actions.onStopAgent,
      };
    }

    return phase === 'solving'
      ? {
          label: t('git.branchUpdate.resolveWithAgent'),
          state: view.busy ? waits : { kind: 'ready' },
          onPress: actions.onResolveWithAgent,
        }
      : {
          label: t('git.page.merge.finish'),
          state: finish.action,
          onPress: actions.onContinue,
        };
  }
}

/** What happens with the merge now, in one line; why it cannot be finished yet is the heading's. */
function Lead({
  merge,
  view,
  finish,
  page: { actions, mergeDiff, update },
}: Pick<Props, 'merge' | 'view' | 'page'> & { readonly finish: FinishState }) {
  const { t } = useTranslation();
  const phase = phaseOf(merge, view);
  const left = leftOf(merge, view);
  // A page that nobody but its owner can change says so once, above.
  const noRight =
    merge.canAnswer || actions.cause?.kind === 'access' ? null : (
      <Note>{t('git.page.noRight.merge')}</Note>
    );
  if (phase === 'agent') {
    return (
      <>
        {view.stop === 'failed' ? (
          <InlineNote tone="danger" announce="status">
            {t('git.page.merge.stopFailed')}
          </InlineNote>
        ) : null}
        <div className="grid justify-items-start gap-1 pointer-coarse:gap-3 pointer-coarse:pb-2">
          {view.stop === 'failed' ? null : (
            <Said isInSection icon={productIcons.agent} tone="text-content-primary">
              {t('git.page.merge.agentResolves')}
            </Said>
          )}
          {view.resolver ? (
            <TextAction
              chevron="navigate"
              className="ml-5 text-body-sm pointer-coarse:text-body-md"
              onClick={() => update.actions.onOpenSession(view.resolver!.sessionId)}
            >
              {t('git.page.merge.session')}
            </TextAction>
          ) : null}
        </div>
        {noRight}
      </>
    );
  }

  const stopped = view.stoppedByOwner
    ? t('git.page.merge.stoppedByYou')
    : view.agentStopped
      ? t('git.page.merge.stoppedItself', { cause: view.agentStopped })
      : undefined;

  return (
    <>
      {stopped ? (
        <div role="status">
          <Said isInSection icon={productIcons.agent} tone="text-content-primary">
            {stopped}
          </Said>
        </div>
      ) : null}
      {phase === 'solving' ? (
        <Note>
          {t(
            !merge.canAnswer
              ? 'git.page.merge.leftToResolve'
              : left.choices > 0
                ? 'git.page.merge.toResolveAndChoose'
                : 'git.page.merge.toResolve',
            { open: left.open, count: merge.conflicts.length, choices: left.choices },
          )}
        </Note>
      ) : finish.action.kind === 'ready' ? (
        <Note>{t('git.page.merge.willFinish')}</Note>
      ) : null}
      {phase === 'finishing' && finish.canReadAgain && merge.canAnswer ? (
        <div className="text-body-sm pointer-coarse:text-body-md">
          <TextAction onClick={mergeDiff.readAgain}>{t('common.refresh')}</TextAction>
        </div>
      ) : null}
      {view.readiness?.rerereResolved ? <Note>{t('git.page.merge.remembered')}</Note> : null}
      {noRight}
    </>
  );
}

function Conflicts({ merge, view, page, navigation, shown }: Omit<Props, 'refusal'>) {
  const { t } = useTranslation();
  const { conflicts } = merge;
  const isLong = isFolded(conflicts.length);

  return conflicts.length === 0 ? null : (
    <div>
      {(isLong ? conflicts.slice(0, shown) : conflicts).map((file) => (
        <ConflictRow
          key={file.path}
          file={file}
          answer={{
            isChosen: view.accepted.has(file.path),
            isFinal: view.isFinishing === true,
            onChange: merge.canAnswer ? page.update.actions.onAccept : undefined,
          }}
          {...entryOf(navigation, { show: 'conflict', item: file.path })}
        />
      ))}
      {isLong && navigation.beside !== 'conflict' ? (
        <More list="conflict" onPress={() => navigation.onShow({ list: 'conflict' })}>
          {t('git.page.showAll', { count: conflicts.length })}
        </More>
      ) : null}
    </div>
  );
}

function Outside({ merge, view, page, navigation, shown }: Omit<Props, 'refusal'>) {
  const { t } = useTranslation();
  const { outside } = merge;
  if (outside.length === 0) {
    return null;
  }

  const isLong = isFolded(outside.length);
  const left = leftOf(merge, view);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1 pt-3" data-merge-outside="">
      <h3 className="text-body-sm font-semibold text-content-primary pointer-coarse:text-body-md">
        {t('git.page.merge.outside')}
      </h3>
      {merge.canAnswer ? (
        <>
          {outside.length > left.staged ? <Note>{t('git.page.merge.outsideHint')}</Note> : null}
          {left.staged > 0 ? (
            <Note>
              <Trans
                i18nKey="git.page.merge.stagedHint"
                components={{ command: <span className="whitespace-nowrap" /> }}
              />
            </Note>
          ) : null}
        </>
      ) : null}
      <div>
        {(isLong ? outside.slice(0, shown) : outside).map((file) => (
          <OutsideRow
            key={file.path}
            file={file}
            answer={{
              isChosen: view.included.has(file.path),
              isFinal: view.isFinishing === true,
              onChange: merge.canAnswer ? page.update.actions.onInclude : undefined,
            }}
            {...entryOf(navigation, { show: 'outside', item: file.path })}
          />
        ))}
        {isLong && navigation.beside !== 'outside' ? (
          <More list="outside" onPress={() => navigation.onShow({ list: 'outside' })}>
            {t('git.page.showAll', { count: outside.length })}
          </More>
        ) : null}
      </div>
    </div>
  );
}

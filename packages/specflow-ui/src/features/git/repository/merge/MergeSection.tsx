import type { ReactNode } from 'react';
import { InlineNote, cn } from '@nevo/ui';
import { Trans, useTranslation } from 'react-i18next';
import { message, useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { isWithoutConflicts, WHOLE_MERGE } from '../../branch-update/reviewedFiles';
import type { ConflictFile, MergeView } from '../../branch-update/statusView';
import {
  areConflictsDone,
  finishState,
  leftOf,
  mergeRows,
  phaseOf,
  type FinishState,
} from '../model/merge';
import type { OpenMerge, OutsideFile } from '../model/model';
import { firstToAnswer, reviewFiles, unreadFirst, type ReviewState } from '../model/review';
import { statusOf } from '../model/selection';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { Counted, inPlace, type BranchPart } from '../sections/BranchState';
import { entryOf } from '../sections/navigation';
import { More, Said } from '../sections/Row';
import { Note, Section, type SectionAction } from '../sections/Section';
import { StateRow } from '../sections/StateRow';
import { Choice, ConflictRow, OutsideRow, type RowChoice } from './MergeFileRows';

interface Props extends BranchPart {
  readonly page: RepositoryPageState;
  readonly merge: OpenMerge;
  readonly view: MergeView;
  readonly refusal: ReactNode;
}

/** A list of the merge on the page: only its first rows, when there are too many. */
type ListProps<File> = Omit<Props, 'refusal'> & {
  readonly files: readonly File[];
  readonly shown: number;
  readonly states: ReadonlyMap<string, ReviewState>;
  /** The answer in a row, where no diff can be opened to answer under. */
  readonly choiceOf: ((path: string) => RowChoice) | undefined;
};

/**
 * An update that stopped on its conflicts, from the first unresolved file to the merge commit. The
 * heading has the one way forward, and the line under it what that waits for; the way back stands
 * quiet at the end.
 */
export function MergeSection({ refusal, ...part }: Props) {
  const { merge, view, page, navigation, rows } = part;
  const { t } = useTranslation();
  const { update, mergeDiff } = page;
  const { actions } = update;
  const phase = phaseOf(merge, view);
  const canOpenFiles = page.model.canViewWorktree;
  const finish = finishState(merge, view, mergeDiff.shown, canOpenFiles);
  const isFinishing = view.isFinishing === true;
  const left = leftOf(merge, view);
  // One word about all files, only where none is marked beside its diff: they cannot be opened, or there
  // is no conflict among them. It is there from the last answer on.
  const files = reviewFiles(merge, view);
  const states = new Map(files.map(({ item, state }) => [item, state]));
  const isWhole = isWithoutConflicts(view.readiness);
  const together = [
    ...(canOpenFiles ? [] : files.map(({ item }) => item)),
    ...(isWhole ? [WHOLE_MERGE] : []),
  ];
  const isReviewed = together.every((path) => view.reviewed.has(path));
  const asksForReview =
    (!canOpenFiles || (isWhole && finish.does === 'finish')) &&
    areConflictsDone(left) &&
    left.outside + left.staged === 0 &&
    finish.canReadAgain !== true;
  const canAct = merge.canAnswer && !isFinishing;
  const isStopped = view.stoppedByOwner === true || view.agentStopped !== undefined;
  // What was read makes room for what was not, in a list that is cut.
  const ordered = {
    conflicts: unreadFirst(merge.conflicts, view.reviewed),
    outside: unreadFirst(merge.outside, view.reviewed),
  };
  // The rest is among the changes; for somebody who may not see them there is only the page.
  const shown = canOpenFiles
    ? mergeRows(ordered, {
        left,
        isOneColumn: !navigation.isSplit,
        isOutsideOpen: rows.isOpen('outside'),
        linesAbove: [refusal, phase !== 'agent' && isStopped, isWhole, !merge.canAnswer].filter(
          Boolean,
        ).length,
      })
    : { conflicts: merge.conflicts.length, outside: merge.outside.length };

  return (
    <Section
      marker="conflict"
      title={t(isWhole ? 'git.page.title.merge' : 'git.page.title.conflict', {
        target: merge.target,
      })}
      action={merge.canAnswer ? actionOf() : undefined}
      lead={
        <>
          {refusal}
          <Lead merge={merge} view={view} finish={finish} page={page} />
        </>
      }
    >
      {/* Every row brings its own space. */}
      <div>
        <Conflicts
          {...part}
          files={ordered.conflicts}
          shown={shown.conflicts}
          states={states}
          choiceOf={choiceBy(view.accepted, actions.onAccept)}
        />
        {isWhole && canOpenFiles ? (
          // On a phone nothing stands beside the page, and no row leads to them.
          <More onPress={() => navigation.onShow({ show: 'uncommitted' })}>
            {t('git.page.merge.mergedFiles')}
          </More>
        ) : null}
        <Outside
          {...part}
          files={ordered.outside}
          shown={shown.outside}
          states={states}
          choiceOf={choiceBy(view.included, actions.onInclude)}
        />
      </div>
      {phase === 'finishing' && merge.canAnswer && asksForReview ? (
        <div className="grid gap-1 pt-1" data-merge-review="">
          <Choice
            label={t(isWhole ? 'git.page.merge.reviewedWhole' : 'git.page.merge.reviewed')}
            checked={isReviewed}
            disabled={!finish.canReview}
            onChange={confirmAll}
          />
          {isFinishing || canOpenFiles ? null : (
            // The row of the tick is as high as a finger needs: its sentence still belongs to it.
            <div className="pointer-coarse:-mt-2">
              <Note>{t('git.page.merge.reviewInEditor')}</Note>
            </div>
          )}
        </div>
      ) : null}
      {canAct ? (
        <div className="flex flex-wrap gap-x-6 pointer-coarse:-mt-2">
          {phase === 'finishing' && !isWhole ? (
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

  function choiceBy(chosen: ReadonlySet<string>, onChange: NonNullable<RowChoice['onChange']>) {
    return canOpenFiles
      ? undefined
      : (path: string): RowChoice => ({
          isChosen: chosen.has(path),
          onChange: merge.canAnswer ? onChange : undefined,
          isFinal: isFinishing,
        });
  }

  function confirmAll(isConfirmed: boolean) {
    if (isConfirmed) {
      actions.onReview(
        together.flatMap((path) => {
          const content = mergeDiff.shownOf(path);

          return content === undefined ? [] : [{ path, shown: content }];
        }),
      );
    } else {
      actions.onUndoReview(together);
    }
  }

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
      : finish.does === 'review'
        ? {
            label: t('git.page.merge.reviewFiles'),
            state: finish.action,
            onPress: () => {
              const next = firstToAnswer(files, mergeDiff.kindOf);
              if (next) {
                navigation.onShow(next);
              }
            },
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
  const say = useMessage();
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
      ) : finish.note && merge.canAnswer ? (
        <Note>{say(finish.note)}</Note>
      ) : null}
      {phase === 'finishing' && finish.canReadAgain && merge.canAnswer ? (
        <div className="text-body-sm pointer-coarse:text-body-md">
          <TextAction onClick={mergeDiff.readAgain}>{t('common.refresh')}</TextAction>
        </div>
      ) : null}
      {isWithoutConflicts(view.readiness) ? <Note>{t('git.page.merge.unconfirmed')}</Note> : null}
      {noRight}
    </>
  );
}

function Conflicts({
  merge,
  page,
  navigation,
  files,
  shown,
  states,
  choiceOf,
}: ListProps<ConflictFile>) {
  const { t } = useTranslation();
  const conflicts = shown < files.length ? files : merge.conflicts;
  const status = statusOf(page.model);

  return conflicts.length === 0 ? null : (
    <div>
      <div className="-mx-2">
        {conflicts.slice(0, shown).map((file) => (
          <ConflictRow
            key={file.path}
            file={file}
            status={status(file.path)}
            state={states.get(file.path)!}
            choice={choiceOf?.(file.path)}
            {...entryOf(navigation, { show: 'conflict', item: file.path })}
          />
        ))}
      </div>
      {shown < conflicts.length ? (
        <More list="conflict" onPress={() => navigation.onShow({ show: 'conflict' })}>
          {t('git.page.showAll', { count: conflicts.length })}
        </More>
      ) : null}
    </div>
  );
}

/** Changed since the merge stopped: closed until nothing else is left to answer. */
function Outside({
  merge,
  view,
  page,
  navigation,
  rows,
  files,
  shown,
  states,
  choiceOf,
}: ListProps<OutsideFile>) {
  const { t } = useTranslation();
  const outside = shown < files.length ? files : merge.outside;
  if (outside.length === 0) {
    return null;
  }

  const status = statusOf(page.model);
  const isCut = shown < outside.length;

  const left = leftOf(merge, view);
  // Above the panel and not in it: the panel cuts what comes up to the heading.
  const hint =
    rows.isOpen('outside') && merge.canAnswer ? (
      <div className="grid gap-1">
        {outside.length > left.staged ? <Note>{t('git.page.merge.outsideHint')}</Note> : null}
        {left.staged > 0 ? (
          <Note>
            <Trans
              i18nKey="git.page.merge.stagedHint"
              components={{ command: <span className="whitespace-nowrap" /> }}
            />
          </Note>
        ) : null}
      </div>
    ) : undefined;

  return (
    <StateRow
      marker="outside"
      lead={hint}
      label={<Counted i18nKey="git.page.row.outside" count={outside.length} />}
      {...inPlace(rows, 'outside')}
    >
      {/* The next row stands as close as to a closed one. */}
      <div className="-mb-3">
        <div className={cn('-mx-2', choiceOf && '[&>:last-child]:pb-0')}>
          {outside.slice(0, shown).map((file) => (
            <OutsideRow
              key={file.path}
              file={file}
              status={status(file.path)}
              state={states.get(file.path)!}
              choice={choiceOf?.(file.path)}
              {...entryOf(navigation, { show: 'outside', item: file.path })}
            />
          ))}
        </div>
        {isCut ? (
          <More list="outside" onPress={() => navigation.onShow({ show: 'outside' })}>
            {t('git.page.showAll', { count: outside.length })}
          </More>
        ) : null}
      </div>
    </StateRow>
  );
}

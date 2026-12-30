import type { ReactNode } from 'react';
import { Collapsible } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../../shared/product-icons';
import { endedText } from '../../change-requests/changeRequestView';
import { ChangeRequestIcon } from '../../change-requests/stateIcons';
import { branchState } from '../model/integration';
import { earlierPullsOf, openPullOf } from '../model/model';
import { rowOf } from '../model/rows';
import { inPlace, type BranchPart } from './BranchState';
import { entryOf } from './navigation';
import { PullName } from './PullRequest';
import { LabelRow, Row } from './Row';

/** All commits of the branch and everything they change together, as one list in full. */
function WholeBranch({ page: { model, unread }, navigation }: Omit<BranchPart, 'rows'>) {
  const { t } = useTranslation();
  const { history, canView } = model;
  const state = branchState(model, { isRead: !unread.has('comparison') });
  // Merged work can be gone from the target although the target has every commit.
  if (history.total === 0 && !state?.changes && !state?.takenBack) {
    return null;
  }

  const { selected, beside } = navigation;
  // Of a branch with merged work the files are not the ones of its commits.
  const files = state?.changes?.label ? undefined : state?.changes?.total;

  return (
    <LabelRow
      icon={productIcons.history}
      label={t('git.page.section.history')}
      detail={
        // The numbers of an open pull request stand with it: two sets of them would be compared.
        openPullOf(model)
          ? undefined
          : [
              ...(history.total > 0 ? [t('git.page.commits', { count: history.total })] : []),
              ...(files === undefined ? [] : [t('git.page.files', { count: files })]),
            ].join(', ')
      }
      list="history"
      selected={
        beside === 'history' ||
        selected?.show === 'branch' ||
        selected?.show === 'history' ||
        // A commit that no other row has was opened from here.
        (selected?.show === 'commit' && rowOf(model, selected, navigation.from) === undefined)
      }
      // Without the right to see the changes there is the history alone, by names.
      onOpen={() => navigation.onShow(canView ? { list: 'history' } : { show: 'history' })}
    />
  );
}

function EarlierPulls({ page: { model, reads }, navigation, rows }: BranchPart) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const earlier = earlierPullsOf(model);
  const integration =
    reads.requests?.status === 'available' ? reads.requests.integration : undefined;
  if (earlier.length === 0) {
    return null;
  }

  const { isOpen, isMarked, onToggle } = inPlace(rows, 'earlier');
  const isCurrent = isMarked && !isOpen;

  return (
    <Collapsible
      className="-ml-2.5"
      isExpanded={isOpen}
      onExpandedChange={onToggle}
      data-repository-section="earlier"
    >
      <Collapsible.Trigger
        className={`text-body-sm pointer-coarse:min-h-11 pointer-coarse:text-body-md ${isCurrent ? 'bg-surface-selected' : ''}`}
        {...(isCurrent ? { 'aria-current': true } : {})}
      >
        {t('git.page.row.earlier', { count: earlier.length })}
      </Collapsible.Trigger>
      <Collapsible.Content>
        {isOpen
          ? earlier.map((pull) => (
              <Row
                key={pull.number}
                {...entryOf(navigation, { show: 'pull', item: String(pull.number) })}
                data-pull-request={pull.number}
              >
                <span className="grid min-w-0 flex-1">
                  <PullName pull={pull} />
                  <span className="flex items-center gap-2 text-body-sm text-content-secondary">
                    <ChangeRequestIcon changeRequest={pull} size="sm" />
                    {pull.state === 'open'
                      ? t('git.changeRequests.open')
                      : say(endedText(pull, integration, now, i18n.language))}
                  </span>
                </span>
              </Row>
            ))
          : null}
      </Collapsible.Content>
    </Collapsible>
  );
}

/** What is looked up and not acted on, at the end of the page. */
export const History = ({
  details,
  ...part
}: BranchPart & {
  /** Where the branch is checked out, which only its owner knows. */
  readonly details: ReactNode;
}) => (
  <div className="border-t border-divider-section py-3" data-repository-section="history">
    <WholeBranch page={part.page} navigation={part.navigation} />
    <EarlierPulls {...part} />
    {details}
  </div>
);

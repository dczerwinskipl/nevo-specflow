import { Skeleton } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { productIcons } from '../../../../shared/product-icons';
import { TAKEN_BACK } from '../address';
import { branchState } from '../model/integration';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { entryOf, type PageNavigation } from './navigation';
import { LabelRow, Said } from './Row';
import { Section } from './Section';

/**
 * The branch against the integration branch: how many commits its history has, and what of its content
 * is not there. Two answers: after a squash merge the commits stay and the changes are in.
 */
export function Branch({
  page: { model, unread, update },
  navigation,
}: {
  readonly page: RepositoryPageState;
  readonly navigation: PageNavigation;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const isReading = unread.has('comparison');
  const state = branchState(model, { isRead: !isReading });
  // While an update is open there is nothing to compare with.
  if (update.view || (!state && !(isReading && model.ahead > 0))) {
    return null;
  }

  return (
    <Section marker="branch" title={t('git.page.section.branch', { target: model.target ?? '' })}>
      {!state ? (
        <div className="grid gap-3 py-1" role="status" aria-label={t('git.page.loading')}>
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-4 w-48" />
        </div>
      ) : (
        // The rows are as high as a finger; the text of the first stands near its heading.
        <div className="pointer-coarse:-mt-2">
          {state.history ? (
            <LabelRow
              icon={productIcons.commit}
              label={say(state.history)}
              {...entryOf(navigation, { show: 'history' })}
            />
          ) : null}
          {state.changes ? (
            <LabelRow
              icon={productIcons.changes}
              label={say(state.changes.label)}
              {...entryOf(navigation, { show: 'branch' })}
            />
          ) : null}
          {state.takenBack ? (
            <LabelRow
              icon={productIcons.changes}
              label={say(state.takenBack.label)}
              {...entryOf(navigation, { show: 'branch', item: TAKEN_BACK })}
            />
          ) : null}
          {state.said ? (
            <div className="py-1 pointer-coarse:py-2" data-branch-said={state.said.kind}>
              <Said isInSection icon={state.said.kind === 'integrated' ? 'check' : 'info'}>
                {say(state.said.text)}
              </Said>
            </div>
          ) : null}
          {state.whole ? (
            <LabelRow
              icon={productIcons.changes}
              label={t('git.page.branch.whole')}
              {...entryOf(navigation, { show: 'branch' })}
            />
          ) : null}
        </div>
      )}
    </Section>
  );
}

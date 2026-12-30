import { IconButton, InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { productIcons } from '../../../../shared/product-icons';
import { OpenUpdate } from '../../branch-update/OpenUpdate';
import { Aborted, Refused } from '../../branch-update/StatusResults';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { entryOf, type PageNavigation } from './navigation';
import { LabelRow } from './Row';
import { Section } from './Section';

/**
 * The branch update that is open, or why there can be none. How an aborted one ended is said here too:
 * Git may have left files behind.
 */
export function OpenUpdateSection({
  page: { model, update },
  navigation,
}: {
  readonly page: RepositoryPageState;
  readonly navigation: PageNavigation;
}) {
  const { t } = useTranslation();
  const { view, ended, refusal, integration } = update;
  if (view?.kind === 'refused') {
    return (
      <Section
        marker="target"
        title={t('git.page.section.target')}
        lead={<Refused view={view} integration={integration} />}
      />
    );
  }

  if (!view) {
    return ended?.kind === 'aborted' ? (
      <div className="flex min-w-0 items-start gap-2 pb-4" data-repository-section="aborted">
        <div className="min-w-0 flex-1" role="status">
          <Aborted report={ended.report} />
        </div>
        <IconButton
          icon="close"
          size="sm"
          variant="ghost"
          aria-label={t('git.branchUpdate.dismiss')}
          onClick={update.onEndedRead}
        />
      </div>
    ) : null;
  }

  const outside = model.merge?.outside ?? [];

  return (
    <Section
      marker="merge"
      title={t('git.page.section.merge', { target: model.merge?.target ?? integration })}
      lead={
        refusal ? (
          <div role="alert">
            <InlineNote tone="danger">{refusal}</InlineNote>
          </div>
        ) : null
      }
    >
      <OpenUpdate
        view={view}
        integration={integration}
        actions={update.actions}
        isReadOnly={update.isReadOnly}
        files={{
          selected: navigation.selected?.show === 'conflict' ? navigation.selected.item : undefined,
          onOpen: (path) => navigation.onShow({ show: 'conflict', item: path }),
        }}
      />
      {outside.length > 0 ? (
        <LabelRow
          icon={productIcons.changes}
          label={t('git.page.merge.outside')}
          detail={t('git.page.files', { count: outside.length })}
          {...entryOf(navigation, { show: 'outside' })}
        />
      ) : null}
    </Section>
  );
}

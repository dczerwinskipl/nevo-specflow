import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions';
import type { WayOut } from '../model/actions';
import type { BranchPageState } from '../page/branchPageState';

/** After a reason: the way to what it names. */
export function WayOutLink({
  to,
  page: { links, upstream },
}: {
  readonly to: WayOut | undefined;
  readonly page: Pick<BranchPageState, 'links' | 'upstream'>;
}) {
  const { t } = useTranslation();
  if (!links) {
    return null;
  }

  switch (to?.kind) {
    case 'session':
      return (
        <TextAction onClick={() => links.onOpenSession(to.sessionId)}>
          {t('git.branchUpdate.openSession')}
        </TextAction>
      );
    case 'documents':
      return (
        <TextAction onClick={links.onOpenDocuments}>
          {t('git.branchUpdate.openDocuments')}
        </TextAction>
      );
    case 'overview':
      return <TextAction onClick={links.onOpenOverview}>{t('git.page.openOverview')}</TextAction>;
    case 'compare':
      return <TextAction onClick={upstream?.onRefresh}>{t('common.refresh')}</TextAction>;
    case undefined:
      return null;
  }
}

import { InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { Details } from '../../../shared/actions';
import type { RefusedView } from './statusView';

/** Why there can be no update, and what to set for one. */
export function Refused({
  view,
  integration,
}: {
  readonly view: RefusedView;
  readonly integration: string;
}) {
  const { t } = useTranslation();
  const [title, fix, details] =
    view.reason === 'not-configured'
      ? [
          t('git.branchUpdate.notConfigured'),
          t('git.branchUpdate.notConfiguredFix'),
          view.candidates && view.candidates.length > 0
            ? t('git.branchUpdate.candidates', { branches: view.candidates.join(', ') })
            : undefined,
        ]
      : [
          t('git.branchUpdate.missingRef', { integration }),
          t('git.branchUpdate.missingRefFix'),
          undefined,
        ];

  return (
    <InlineNote
      tone="attention"
      title={title}
      details={
        details ? (
          <Details label={t('git.branchUpdate.details')}>
            <p>{details}</p>
          </Details>
        ) : undefined
      }
      data-branch-status="refused"
      data-branch-update-refused=""
    >
      {fix}
    </InlineNote>
  );
}

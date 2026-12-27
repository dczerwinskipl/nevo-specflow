import type { GitOperation } from '@nevo/specflow-contracts/documents';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { TextAction } from '../../../shared/actions';
import { gitOperationKey } from './gitOperation';

/** "Rebase in progress · Open repository", in the text around it (inside a sentence or a status). */
export function GitOperationText({
  specId,
  operation,
  onOpenRepository,
}: {
  /** Absent for a Session of no Specification: there is no Repository screen to open. */
  readonly specId?: string | undefined;
  readonly operation: Partial<GitOperation> | undefined;
  /** What a dialog does instead of only navigating (it closes first). */
  readonly onOpenRepository?: (() => void) | undefined;
}) {
  const { t } = useTranslation();

  return (
    <>
      {t(gitOperationKey(operation))}
      {specId === undefined ? null : (
        <>
          {' · '}
          <OpenRepository specId={specId} onOpen={onOpenRepository} />
        </>
      )}
    </>
  );
}

/** The link to the Repository screen of a Specification, in the text around it. */
export function OpenRepository({
  specId,
  onOpen,
}: {
  readonly specId: string;
  readonly onOpen?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();

  return (
    <TextAction
      onClick={
        onOpen ??
        (() =>
          void navigate({
            to: '/specs/$specId/repository',
            params: { specId },
            search: { collection },
          }))
      }
    >
      {t('git.repository.openRepository')}
    </TextAction>
  );
}

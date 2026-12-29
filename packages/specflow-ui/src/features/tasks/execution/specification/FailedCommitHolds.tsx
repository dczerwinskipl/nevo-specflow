import type { HoldOperation } from '@nevo/specflow-contracts/documents';
import { Trans, useTranslation } from 'react-i18next';
import { MONO } from './close/PathList';
import { Row, Rows } from '../../../../shared/dialog-status';
import { CopyAction } from './CopyAction';

const CODE = <code className={MONO} />;

/** The command that resolves a manual commit (manual commits are recovered with the CLI only). */
export const manualCommitRecoverCommand = (operationId: string) =>
  `nevo-specflow specs documents recover ${operationId} --resume`;

interface SpecificationHold {
  readonly specId: string;
  readonly title?: string;
  readonly count: number;
}

/**
 * The failed document commits that refuse a Close (`DOCUMENT_COMMITS_PENDING`, `commit-failed`), each
 * led to where it is resolved: this Specification's changes to its Documents, another
 * Specification's (the checkout is shared) to that Specification's Documents, and a manual commit to
 * the command that recovers it.
 */
export function FailedCommitHolds({
  operations,
  total,
  specId,
  onOpenDocuments,
}: {
  readonly operations: readonly HoldOperation[];
  /** How many operations hold the checkout; the rest of `operations` is counted ("and N more"). */
  readonly total: number;
  /** The Specification being closed. */
  readonly specId: string;
  /** Opens a Specification's Documents; without it the Specifications are only named. */
  readonly onOpenDocuments?: (specId: string) => void;
}) {
  const { t } = useTranslation();
  const specifications: SpecificationHold[] = [];
  for (const operation of operations) {
    if (operation.kind !== 'document-change' || operation.specId === undefined) {
      continue;
    }

    const known = specifications.find((entry) => entry.specId === operation.specId);
    if (known) {
      specifications[specifications.indexOf(known)] = { ...known, count: known.count + 1 };
    } else {
      specifications.push({
        specId: operation.specId,
        ...(operation.title !== undefined ? { title: operation.title } : {}),
        count: 1,
      });
    }
  }

  // This Specification first, then the others in the order the refusal names them.
  specifications.sort(
    (left, right) => Number(right.specId === specId) - Number(left.specId === specId),
  );

  return (
    <Rows label={t('workflowExecution.close.failedCommits.label')}>
      {specifications.map((entry) => (
        <Row
          key={entry.specId}
          name={t('workflowExecution.close.failedCommits.changes', {
            name:
              entry.specId === specId
                ? t('workflowExecution.close.uncommitted.thisSpecification')
                : (entry.title ?? t('workflowExecution.close.uncommitted.otherSpecification')),
            count: entry.count,
          })}
          action={
            onOpenDocuments && {
              label: t('workflowExecution.close.openDocuments'),
              onSelect: () => onOpenDocuments(entry.specId),
            }
          }
        />
      ))}
      {operations
        .filter(({ kind }) => kind === 'manual-commit')
        .map(({ operationId }) => (
          <Row
            key={operationId}
            name={t('workflowExecution.close.failedCommits.manual')}
            show={t('workflowExecution.close.whatToDo')}
          >
            <p>
              <Trans
                i18nKey="workflowExecution.close.failedCommits.manualCommit"
                values={{ command: manualCommitRecoverCommand(operationId) }}
                components={{ code: CODE }}
              />{' '}
              <CopyAction
                text={manualCommitRecoverCommand(operationId)}
                label={t('workflowExecution.close.failedCommits.copyCommand')}
              />
            </p>
          </Row>
        ))}
      {total > operations.length ? (
        <li className="text-body-sm text-content-muted">
          {t('workflowExecution.exit.more', { count: total - operations.length })}
        </li>
      ) : null}
    </Rows>
  );
}

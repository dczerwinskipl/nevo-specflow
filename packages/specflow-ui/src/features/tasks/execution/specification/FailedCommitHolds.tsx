import type { HoldOperation } from '@nevo/specflow-contracts/documents';
import { Trans, useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions';
import { CopyAction } from './CopyAction';

const CODE = <code className="font-mono break-all text-content-primary" />;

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
  const manual = operations.filter((operation) => operation.kind === 'manual-commit');

  return (
    <ul
      className="mt-2 grid list-disc gap-2 pl-4"
      aria-label={t('workflowExecution.close.failedCommits.label')}
    >
      {specifications.map((entry) => {
        const own = entry.specId === specId;

        return (
          <li key={entry.specId}>
            {own
              ? t('workflowExecution.close.failedCommits.thisSpecification', { count: entry.count })
              : t('workflowExecution.close.failedCommits.otherSpecification', {
                  count: entry.count,
                  name:
                    entry.title ??
                    t('workflowExecution.close.failedCommits.unnamedSpecification', {
                      id: entry.specId.slice(0, 8),
                    }),
                })}
            {onOpenDocuments ? (
              <>
                {' '}
                <TextAction onClick={() => onOpenDocuments(entry.specId)}>
                  {t(
                    own
                      ? 'workflowExecution.close.openDocuments'
                      : 'workflowExecution.close.failedCommits.openOtherDocuments',
                  )}
                </TextAction>
              </>
            ) : null}
          </li>
        );
      })}
      {manual.map((operation) => (
        <li key={operation.operationId} className="min-w-0">
          <Trans
            i18nKey="workflowExecution.close.failedCommits.manualCommit"
            values={{ command: manualCommitRecoverCommand(operation.operationId) }}
            components={{ code: CODE }}
          />{' '}
          <CopyAction
            text={manualCommitRecoverCommand(operation.operationId)}
            label={t('workflowExecution.close.failedCommits.copyCommand')}
          />
        </li>
      ))}
      {total > operations.length ? (
        <li className="list-none text-content-muted">
          {t('workflowExecution.exit.more', { count: total - operations.length })}
        </li>
      ) : null}
    </ul>
  );
}

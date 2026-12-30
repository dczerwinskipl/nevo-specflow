import { Icon } from '@nevo/ui';
import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { Link } from '@tanstack/react-router';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { textActionClassName } from '../../../shared/actions';

/** The numbers in one row, each the way to its checks. */
export function MergedPullRequestLinks({
  specId,
  merged,
}: {
  readonly specId: string;
  readonly merged: readonly ChangeRequest[];
}) {
  const collection = useApplicationCollection();

  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {merged.map(({ number, reference }) => (
        <Link
          key={number}
          to="/specs/$specId/ci"
          params={{ specId }}
          search={{ collection, number }}
          className={`${textActionClassName} inline-flex w-fit items-center gap-1`}
        >
          {reference}
          <Icon name="chevron-right" size="sm" aria-hidden="true" className="shrink-0" />
        </Link>
      ))}
    </span>
  );
}

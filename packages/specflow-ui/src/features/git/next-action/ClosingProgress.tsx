import { Icon, Spinner } from '@nevo/ui';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { message } from '../../../i18n/message';
import { OperationProgress } from '../../../shared/operations/progress/OperationProgress';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { closingSteps, hasClosingFailed, isClosingStopped } from './closing';
import { NextLineText } from './NextLine';
import { useNextAction } from './useNextAction';

/** How far a closing got and what it waits for, the same in Now and in the Close dialog. */
export function ClosingProgress({
  specId,
  closing,
}: {
  readonly specId: string;
  readonly closing: SpecificationClosing;
}) {
  const now = useNow();
  const { line } = useNextAction(specId, closing).next;

  return (
    <OperationProgress
      steps={closingSteps(closing, now)}
      label={message('git.next.closing.title')}
      className="max-w-content-standard"
    >
      {line ? (
        <div className="flex min-w-0 items-start gap-2" data-closing-line="">
          <span className="flex h-[1lh] shrink-0 items-center text-body-sm" aria-hidden="true">
            {hasClosingFailed(closing, now) ? (
              <Icon name="circle-alert" size="sm" className="text-status-danger" />
            ) : isClosingStopped(closing, now) ? (
              <Icon name="triangle-alert" size="sm" className="text-status-attention" />
            ) : (
              <Spinner size="sm" className="text-status-info" />
            )}
          </span>
          <NextLineText specId={specId} line={line} />
        </div>
      ) : null}
    </OperationProgress>
  );
}

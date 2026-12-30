import { CLOSING_STEPS, type SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
import { message, useMessage } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { closingAction, isClosingStopped } from '../../../git';
import { positionTrack } from '../presentation';
import { StepProgress } from './StepProgress';

const LEFT = {
  'files-in-use': 'workflowExecution.close.pending.inUse',
  'files-need-decision': 'workflowExecution.close.pending.worktreeLeft',
  interrupted: 'workflowExecution.close.pending.worktreeLeft',
  'worktree-changed': 'workflowExecution.close.pending.onDisk',
} as const satisfies Record<NonNullable<SpecificationClosing['cleanup']>, string>;

/** What a closing waits for; a list does not know the names of the host and of the branch. */
function useClosingLine(closing: SpecificationClosing) {
  const say = useMessage();
  const now = useNow();
  const { i18n } = useTranslation();
  const { line } = closingAction(closing, {
    host: message('git.next.host'),
    target: message('git.next.target'),
    now,
    locale: i18n.language,
  });

  return { text: line ? say(line.text) : undefined, isStopped: isClosingStopped(closing, now) };
}

function Stopped({ text }: { readonly text: string | undefined }) {
  return (
    <span className="font-medium text-status-attention" data-closing-stopped="">
      <Icon name="triangle-alert" size="sm" className="mr-1 inline-block align-text-bottom" />
      {text}
    </span>
  );
}

/**
 * Where the closing of a Specification stands on its row of the list, in the words of its Overview.
 * One that waits for somebody says that first, as every other attention of the list.
 */
export function ClosingSituation({ closing }: { readonly closing: SpecificationClosing }) {
  const { t } = useTranslation();
  const { text, isStopped } = useClosingLine(closing);
  const title = t('git.next.closing.short');

  return (
    <>
      {isStopped ? <Stopped text={text} /> : null}
      <StepProgress
        variant="compact"
        title={title}
        track={positionTrack(t, {
          kind: 'current',
          position: CLOSING_STEPS.indexOf(closing.step) + 1,
          total: CLOSING_STEPS.length,
          title,
        })}
        {...(isStopped ? {} : { detail: text })}
      />
    </>
  );
}

/** What is left to do of a closed Specification; nothing while SpecFlow does it by itself. */
export function ClosingLeft({ closing }: { readonly closing: SpecificationClosing }) {
  const { t } = useTranslation();
  const { text, isStopped } = useClosingLine(closing);
  if (closing.cleanup !== undefined) {
    return <Stopped text={t(LEFT[closing.cleanup])} />;
  }

  return isStopped ? <Stopped text={text} /> : null;
}

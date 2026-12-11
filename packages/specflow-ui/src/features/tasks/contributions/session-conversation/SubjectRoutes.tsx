import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import { TextAction } from '../../../../shared/actions';
import { openSubjectLabel, useShowStep } from './sessionStepState';

/**
 * How the ways on from a Session whose step attempt is over are weighted (spec §5.7):
 * - `specification`: the attempt ended in the ordinary way and nothing waits here, so the
 *   Specification is the way on (button-styled, first) and its Task a link;
 * - `subject`: what is left to do is on the subject's own NOW (Retry commit after a save failed),
 *   so its route stays the button and the Specification follows as a link;
 * - `links`: a decision or resume action is the notice's own, or a viewer only reads: both links.
 */
export type SubjectRoutesEmphasis = 'specification' | 'subject' | 'links';

/**
 * The ways on from a Session's attempt, each landing on its subject's NOW heading: for a Task
 * attempt "Open the Specification" and "Open the Task", for a Specification attempt "Open the
 * Specification" only.
 */
export function SubjectRoutes({
  specId,
  taskId,
  collection,
  emphasis,
}: {
  readonly specId: string;
  readonly taskId: string | undefined;
  readonly collection: 'current' | 'archive';
  readonly emphasis: SubjectRoutesEmphasis;
}) {
  const { t } = useTranslation();
  const openSpecification = useShowStep(specId, undefined, collection);
  const openTask = useShowStep(specId, taskId, collection);
  const route = (to: 'specification' | 'task', button: boolean) => {
    const label = openSubjectLabel(t, to === 'task' ? taskId : undefined);
    const onClick = to === 'task' ? openTask : openSpecification;

    return button ? (
      <Button key={to} size="sm" variant="secondary" onClick={onClick}>
        {label}
      </Button>
    ) : (
      <TextAction key={to} className="w-auto! text-body-sm" onClick={onClick}>
        {label}
      </TextAction>
    );
  };

  if (taskId === undefined) {
    return route('specification', emphasis !== 'links');
  }

  return emphasis === 'subject'
    ? [route('task', true), route('specification', false)]
    : [route('specification', emphasis === 'specification'), route('task', false)];
}

import { SegmentedControl } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { answered, tooLong, type Draft, type Question } from './draft';

interface Props {
  questions: readonly Question[];
  draft: Draft;
  validate: boolean;
  current: string;
  onSelect: (index: number) => void;
  busy: boolean;
}

export function QuestionSteps({
  questions,
  draft: { answers, index },
  validate,
  current,
  onSelect,
  busy,
}: Props) {
  const { t } = useTranslation();

  // Progress.position assumes every preceding step is complete. Keep the system's
  // roving keyboard selection, but derive each track independently from the draft.
  return (
    <SegmentedControl
      aria-label={current}
      value={questions[index]!.id}
      onValueChange={(id) => {
        onSelect(questions.findIndex((q) => q.id === id));
      }}
      className="mx-3 flex shrink-0 gap-1.5 rounded-none bg-transparent p-0"
    >
      {questions.map((q, i) => {
        const done = answered(answers[i]!) && !tooLong(answers[i]!);
        const error = !done && (validate || tooLong(answers[i]!));
        const active = i === index;
        const status = error
          ? t('managedSession.questions.invalid')
          : done
            ? t('managedSession.questions.answered')
            : t('managedSession.questions.unanswered');
        const label = t('managedSession.questions.step', { number: i + 1, status });
        const tone = active
          ? 'bg-status-info'
          : error
            ? 'bg-status-danger'
            : done
              ? 'bg-status-success'
              : 'bg-progress-track';

        return (
          <SegmentedControl.Item
            value={q.id}
            key={q.id}
            disabled={busy}
            aria-current={active ? 'step' : undefined}
            aria-label={label}
            title={label}
            className="relative h-7 rounded-control bg-transparent p-0 shadow-none outline-offset-0 hover:bg-transparent md:h-6"
          >
            <span
              aria-hidden="true"
              className={
                'absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full transition-colors hover:brightness-110 ' +
                tone
              }
            />
          </SegmentedControl.Item>
        );
      })}
    </SegmentedControl>
  );
}

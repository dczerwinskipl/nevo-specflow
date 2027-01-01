import { useId } from 'react';
import { ChoiceList, IconButton, Typography } from '@nevo/ui';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Question, Answer } from './draft';
import { preview } from './QuestionText';

interface Props {
  question: Question;
  answer: Answer;
  busy: boolean;
  onChange: (ids: string[]) => void;
}

export function QuestionChoices({ question, answer, busy, onChange }: Props) {
  const { t } = useTranslation();
  const countId = useId();
  const max = question.maxSelections ?? 1;
  const multi = max > 1;
  const capped = multi && max < (question.options?.length ?? 0);
  const clearLabel = t('managedSession.questions.clear');
  const options = question.options?.map((option) => {
    const selected = answer.optionIds.includes(option.id);
    const clear = selected && !multi;

    return {
      value: option.id,
      label: option.label,
      ariaDisabled: multi && !selected && answer.optionIds.length >= max,
      description:
        option.description || clear ? (
          <>
            {option.description && (
              <span className="text-content-secondary">{option.description}</span>
            )}
            {clear && (
              <IconButton
                className="absolute end-0 top-0 size-target-touch text-content-secondary"
                size="sm"
                disabled={busy}
                icon={X}
                title={clearLabel}
                aria-label={clearLabel}
                onClick={(event) => {
                  event.stopPropagation();
                  event.currentTarget
                    .closest('[data-selected]')
                    ?.querySelector<HTMLElement>('[role="radio"]')
                    ?.focus({ preventScroll: true });
                  onChange([]);
                }}
              />
            )}
          </>
        ) : undefined,
    };
  });
  if (!options?.length) {
    return null;
  }

  return (
    <div className="-mx-2">
      {multi ? (
        <ChoiceList
          className="gap-0 [&_.min-h-target-touch]:py-1.5 [&>.grid]:gap-0"
          aria-label={preview(question.text)}
          aria-describedby={capped ? countId : undefined}
          mode="multiple"
          disabled={busy}
          options={options}
          value={answer.optionIds}
          onValueChange={onChange}
        />
      ) : (
        <ChoiceList
          className="gap-0 [&_.min-h-target-touch]:py-1.5 [&>.grid]:gap-0 [&_[data-selected]]:relative [&_[data-selected]]:pe-11"
          aria-label={preview(question.text)}
          mode="single"
          disabled={busy}
          options={options}
          value={answer.optionIds[0] ?? ''}
          onValueChange={(value) => onChange([value])}
        />
      )}
      {capped && (
        <Typography
          as="p"
          variant="body-sm"
          className="px-2 text-content-secondary"
          id={countId}
          aria-live="polite"
        >
          {t('managedSession.selectionCount', { count: answer.optionIds.length, max })}
        </Typography>
      )}
    </div>
  );
}

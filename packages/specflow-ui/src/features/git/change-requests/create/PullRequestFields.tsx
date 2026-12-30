import { useEffect, useRef, type ComponentRef, type RefObject } from 'react';
import { CheckboxField, Field, Skeleton, TextArea } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { DescriptionField } from './DescriptionField';

/** The limit of the request (the contract's `CreateChangeRequestRequest`). */
const TITLE_MAX = 256;

const columnClassName = 'flex min-w-0 flex-[1_0_auto] flex-col gap-4';
/** One line is as tall as a `TextInput`; the text of both forms of the title breaks alike. */
const titleTextClassName = 'text-body-md leading-5';
const titleClassName = `${titleTextClassName} py-[0.4375rem]`;
const labelClassName = 'font-sans text-label-sm text-content-secondary';

/** The places of the title and the description while the form is read. */
export function FieldsPlaceholder() {
  const { t } = useTranslation();

  return (
    <div className={columnClassName} data-create-fields="loading">
      <div className="grid gap-1.5">
        <span className={labelClassName}>{t('git.changeRequests.create.title')}</span>
        <Skeleton className="h-9 w-full" />
      </div>
      <div className="flex flex-[1_0_auto] flex-col gap-1.5">
        <span className={labelClassName}>{t('git.changeRequests.create.description')}</span>
        <Skeleton className="min-h-28 w-full flex-1" />
      </div>
    </div>
  );
}

/** One value that shows whole: it grows with its lines, and has no line breaks of its own. */
function TitleInput({
  value,
  onChange,
  focusOnce,
}: {
  readonly value: string;
  readonly onChange: (title: string) => void;
  readonly focusOnce: RefObject<boolean>;
}) {
  const ref = useRef<ComponentRef<typeof TextArea>>(null);
  // The form comes after the dialog has opened with the focus on what was there: Close, Check again.
  // Later the focus is the user's, such as on the button after a refusal.
  useEffect(() => {
    if (!focusOnce.current) {
      focusOnce.current = true;
      ref.current?.focus();
    }
  }, [focusOnce]);

  return (
    <TextArea
      ref={ref}
      className={titleClassName}
      value={value}
      maxLength={TITLE_MAX}
      autoGrow
      minRows={1}
      maxRows={TITLE_MAX}
      onKeyDown={(event) => {
        // As in a field of one line: it sends the form.
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (!event.repeat) {
            event.currentTarget.form?.requestSubmit();
          }
        }
      }}
      onChange={({ currentTarget: field }) => {
        if (field.value.includes('\n')) {
          // Pasted; the caret stays where it was.
          const caret = field.selectionStart;
          field.value = field.value.replaceAll('\n', ' ');
          field.setSelectionRange(caret, caret);
        }

        onChange(field.value);
      }}
    />
  );
}

/**
 * The texts of a new pull request: fields, and text in the same places while they cannot be changed
 * (`readOnly`: a request has them, or it is not known what came of it).
 */
export function PullRequestFields({
  formId,
  title,
  isTitleMissing,
  description,
  draft,
  readOnly,
  onTitle,
  onDescription,
  onDraft,
  onSubmit,
}: {
  readonly formId: string;
  readonly title: string;
  readonly isTitleMissing: boolean;
  readonly description: string;
  readonly draft: boolean;
  readonly readOnly: boolean;
  readonly onTitle: (title: string) => void;
  readonly onDescription: (description: string) => void;
  readonly onDraft: (draft: boolean) => void;
  readonly onSubmit: () => void;
}) {
  const { t } = useTranslation();
  const wasFocused = useRef(false);

  return (
    <form
      id={formId}
      className={columnClassName}
      data-create-fields={readOnly ? 'read-only' : 'editable'}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {readOnly ? (
        <div className="grid gap-1.5">
          <span className={labelClassName}>{t('git.changeRequests.create.title')}</span>
          <p
            className={`${titleTextClassName} min-h-control-height-default pt-2 pb-1.5 pr-[calc(2*var(--spacing-control-padding-default)+2px)] break-words whitespace-pre-wrap text-content-primary`}
          >
            {title}
          </p>
        </div>
      ) : (
        <Field invalid={isTitleMissing}>
          <Field.Label>{t('git.changeRequests.create.title')}</Field.Label>
          <TitleInput value={title} onChange={onTitle} focusOnce={wasFocused} />
          {isTitleMissing ? (
            <Field.Error role="alert">{t('git.changeRequests.create.titleMissing')}</Field.Error>
          ) : null}
        </Field>
      )}
      <DescriptionField value={description} onChange={onDescription} readOnly={readOnly} />
      {!readOnly ? (
        <CheckboxField
          label={t('git.changeRequests.create.draft')}
          checked={draft}
          onCheckedChange={(next) => onDraft(next === true)}
        />
      ) : draft ? (
        <p className="text-content-secondary">{t('git.changeRequests.create.willBeDraft')}</p>
      ) : null}
    </form>
  );
}

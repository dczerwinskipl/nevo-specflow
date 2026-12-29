import { CheckboxField, Field, Skeleton, TextInput } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { DescriptionField } from './DescriptionField';

/** The limit of the request (the contract's `CreateChangeRequestRequest`). */
const TITLE_MAX = 256;

const columnClassName = 'flex min-w-0 flex-[1_0_auto] flex-col gap-4';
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
          <p className="flex h-9 items-center text-body-md leading-5 text-content-primary">
            <span className="line-clamp-2 [overflow-wrap:anywhere]">{title}</span>
          </p>
        </div>
      ) : (
        <Field invalid={isTitleMissing}>
          <Field.Label>{t('git.changeRequests.create.title')}</Field.Label>
          <TextInput
            value={title}
            maxLength={TITLE_MAX}
            onChange={(event) => onTitle(event.target.value)}
          />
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

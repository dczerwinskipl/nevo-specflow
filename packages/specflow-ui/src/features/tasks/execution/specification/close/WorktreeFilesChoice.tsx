import { useId } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { CheckboxField, InlineNote, RadioGroup, RadioGroupOption, Typography } from '@nevo/ui';
import type { WorktreeFiles } from '@nevo/specflow-contracts/specs';
import { MONO } from './PathList';
import { FileSize, LONG_LIST } from './WorktreeFileLists';
import type { WorktreeChoice } from './useWorktreeChoice';

/**
 * The files of the worktree that are not in Git: keep the selected ones and remove the worktree, or
 * keep it. Every file is selected at the start; the line under the list counts what is kept and what
 * is deleted, and warns once a file is. Nothing to decide, or only one way (`keepOnly`): nothing here.
 */
export function WorktreeFilesChoice({
  files,
  choice,
  changed = false,
  disabled = false,
}: {
  readonly files: WorktreeFiles;
  readonly choice: WorktreeChoice;
  /** The list replaced one the person had decided about. */
  readonly changed?: boolean;
  readonly disabled?: boolean;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  if (files.ask.count === 0 || files.keepOnly !== undefined) {
    return null;
  }

  const counts = t('workflowExecution.close.files.counts', {
    kept: files.ask.count - choice.deleted,
    deleted: choice.deleted,
  });

  return (
    <section className="grid min-w-0 gap-3" aria-labelledby={titleId} data-close-files="">
      <div className="grid gap-1">
        <Typography as="h3" id={titleId} variant="label-md">
          {t('workflowExecution.close.files.title')}
        </Typography>
        {changed ? (
          <Typography as="p" role="status" variant="body-sm" className="text-content-secondary">
            {t('workflowExecution.close.files.changed')}
          </Typography>
        ) : null}
      </div>
      <RadioGroup
        aria-labelledby={titleId}
        value={choice.keeps ? 'keep' : 'copy'}
        disabled={disabled}
        onValueChange={(value) => choice.setKeeps(value === 'keep')}
      >
        <RadioGroupOption
          value="copy"
          label={t('workflowExecution.close.files.copy')}
          {...(choice.keeps
            ? {}
            : {
                description: (
                  <Trans
                    i18nKey="workflowExecution.close.files.copyTo"
                    values={{ path: `${files.copy.destination}/files` }}
                    components={{ code: <span className={MONO} /> }}
                  />
                ),
              })}
        />
        {choice.keeps ? null : (
          <div className="grid min-w-0 gap-2 pb-1 pl-6.5">
            <ul className={LONG_LIST}>
              {files.ask.entries.map(({ path, kind, ...size }) => (
                <li
                  key={path}
                  className="flex min-w-0 items-start justify-between gap-3 border-t border-divider py-2 text-body-sm first:border-t-0"
                >
                  <CheckboxField
                    fieldClassName="min-w-0"
                    checked={choice.isCopied(path)}
                    disabled={disabled}
                    onCheckedChange={(checked) => choice.setCopied(path, checked === true)}
                    label={<span className={MONO}>{path}</span>}
                  />
                  {kind === 'link' ? null : <FileSize {...size} />}
                </li>
              ))}
            </ul>
            <div
              role="status"
              className="text-body-sm text-content-secondary"
              data-close-files-counts=""
            >
              {choice.deleted > 0 ? <InlineNote tone="attention">{counts}</InlineNote> : counts}
            </div>
          </div>
        )}
        <RadioGroupOption
          value="keep"
          label={t('workflowExecution.close.files.keep')}
          {...(choice.keeps
            ? { description: t('workflowExecution.close.files.keepConsequence') }
            : {})}
        />
      </RadioGroup>
    </section>
  );
}

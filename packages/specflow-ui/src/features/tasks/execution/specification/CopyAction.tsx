import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { copyText } from '../../../../shared/clipboard/copyText';
import { TextAction } from '../../../../shared/actions';

/**
 * An inline "Copy …" action of the Close dialog: it copies `text` and says whether it did (the
 * browser may refuse).
 */
export function CopyAction({ text, label }: { readonly text: string; readonly label: string }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<{ text: string; copied: boolean }>();
  // A result belongs to the text that was copied: a new choice clears it.
  const shown = status?.text === text ? status : undefined;

  return (
    <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-2">
      <TextAction onClick={() => void copyText(text).then((copied) => setStatus({ text, copied }))}>
        {label}
      </TextAction>
      <span role="status" className="text-body-sm text-content-muted">
        {shown
          ? shown.copied
            ? t('workflowExecution.close.repository.copied')
            : t('workflowExecution.close.repository.copyFailed')
          : null}
      </span>
    </span>
  );
}

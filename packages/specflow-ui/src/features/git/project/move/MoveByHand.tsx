import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { useState } from 'react';
import { TextAction } from '../../../../shared/actions';
import { CopyableIdentifier } from '../../../../shared/clipboard/CopyableIdentifier';
import { copyText } from '../../../../shared/clipboard/copyText';
import type { HandStep } from './obstacles';

/** The move in a terminal, a step after a step: another order would lose files the folder needs. */
export function MoveByHand({ steps }: { readonly steps: readonly HandStep[] }) {
  const { t } = useTranslation();
  const say = useMessage();
  const [copied, setCopied] = useState<boolean>();
  const meanwhile = t('git.project.move.byHand.meanwhile');
  const all = [
    ...steps.map(({ text, command }, index) =>
      [`${index + 1}. ${say(text)}`, ...(command ? [`   ${command}`] : [])].join('\n'),
    ),
    meanwhile,
  ].join('\n\n');

  return (
    <>
      <p>{t('git.project.move.byHand.before')}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3">
        <TextAction onClick={() => void copyText(all).then(setCopied)}>
          {t('git.project.move.byHand.copyAll')}
        </TextAction>
        <span role="status">
          {copied === undefined
            ? ''
            : t(
                copied
                  ? 'workflowExecution.close.repository.copied'
                  : 'workflowExecution.close.repository.copyFailed',
              )}
        </span>
      </div>
      <ol className="grid min-w-0 list-decimal gap-2 pl-5" data-move-by-hand="">
        {steps.map(({ text, command }) => (
          <li key={text.key} className="min-w-0">
            {say(text)}
            {command ? (
              <CopyableIdentifier
                value={command}
                copyLabel={t('git.project.move.byHand.copy', { command })}
                copiedLabel={t('workflowExecution.close.repository.copied')}
                failedLabel={t('workflowExecution.close.repository.copyFailed')}
                className="text-content-primary"
              />
            ) : null}
          </li>
        ))}
      </ol>
      <p>{meanwhile}</p>
    </>
  );
}

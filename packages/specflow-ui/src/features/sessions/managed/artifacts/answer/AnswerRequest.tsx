import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../../shared/actions/TextAction';
import { useArtifactPreview } from '../html/previewContext';
import type { AnswerMessage } from './answerMessage';

/** What the person answered, as they saw it, and the way to the version they answered. */
export function AnswerRequest({ answer }: { answer: AnswerMessage }) {
  const { t } = useTranslation();
  const preview = useArtifactPreview();

  return (
    <div className="grid justify-items-start gap-2">
      <p className="whitespace-pre-wrap wrap-anywhere text-body-md">{answer.text}</p>
      <TextAction
        className="text-body-sm wrap-anywhere"
        chevron="navigate"
        onClick={() => preview?.showInConversation(answer)}
      >
        {t('managedSession.artifacts.answer.to')}: {answer.title}
      </TextAction>
    </div>
  );
}

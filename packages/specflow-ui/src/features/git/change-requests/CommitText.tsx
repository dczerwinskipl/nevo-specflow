import { useTranslation } from 'react-i18next';
import { messageValues, type Message } from '../../../i18n/message';
import { MessageTrans } from '../../../i18n/MessageTrans';

/** A text of `pageTexts` with the short name of a commit in it. */
export function CommitText({ text }: { readonly text: Message }) {
  const { t, i18n } = useTranslation();

  return (
    <MessageTrans
      i18nKey={text.key}
      values={messageValues(t, text, i18n.resolvedLanguage)}
      components={{ code: <code className="font-mono text-content-primary" /> }}
    />
  );
}

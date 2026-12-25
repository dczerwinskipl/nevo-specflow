import { useTranslation } from 'react-i18next';
import { useSessionArtifacts } from './sessionArtifacts';

/**
 * How many artifacts a deleted Session takes with it, and which stay because another Session shows
 * them; a paragraph inside the dialog's description. Nothing while the list is not known: the count
 * never stands in the way of deleting.
 */
export function DeletedArtifactsNote() {
  const { t } = useTranslation();
  const items = useSessionArtifacts()?.items ?? [];
  if (items.length === 0) {
    return null;
  }

  const stay = items.filter((item) => item.otherSessions.count > 0);
  const goes = items.length - stay.length;
  const [first] = stay;
  const session = first?.otherSessions.title;

  return (
    <span className="mt-3 block text-content-primary">
      {goes > 0 && t('managedSession.artifacts.deletion.goes', { count: goes })}{' '}
      {stay.length > 1
        ? t('managedSession.artifacts.deletion.stay', { count: stay.length })
        : first &&
          (session
            ? t('managedSession.artifacts.deletion.staysNamed', { title: first.title, session })
            : t('managedSession.artifacts.deletion.staysUnnamed', { title: first.title }))}
    </span>
  );
}

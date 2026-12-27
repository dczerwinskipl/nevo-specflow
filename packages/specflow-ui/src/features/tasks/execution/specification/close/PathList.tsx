import { useTranslation } from 'react-i18next';

/** A path or other code-like text: monospace, wrapping anywhere. */
export const MONO = 'font-mono text-content-primary [overflow-wrap:anywhere]';

/** Files by their paths; `count` when `paths` names only the first ones. */
export function PathList({
  paths,
  count = paths.length,
}: {
  readonly paths: readonly string[];
  readonly count?: number;
}) {
  const { t } = useTranslation();
  const more = count - paths.length;

  return (
    <ul className="grid list-disc gap-0.5 pl-5 text-body-sm marker:text-content-muted">
      {paths.map((path) => (
        <li key={path} className={MONO}>
          {path}
        </li>
      ))}
      {more > 0 ? (
        <li className="list-none text-content-muted">
          {t('workflowExecution.exit.more', { count: more })}
        </li>
      ) : null}
    </ul>
  );
}

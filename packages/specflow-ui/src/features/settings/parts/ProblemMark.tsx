import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';

/**
 * How bad something is. `error`: a thing the project uses or turned on does not work because of it;
 * `warning`: it works, and there is something to look at.
 */
export type ProblemLevel = 'error' | 'warning';

const marks = {
  error: { icon: 'circle-alert', className: 'text-status-danger' },
  warning: { icon: 'triangle-alert', className: 'text-status-attention' },
} as const satisfies Record<ProblemLevel, { icon: string; className: string }>;

/** The mark of an error or a warning, told apart by shape and by name, not only by colour. */
export function ProblemMark({ level }: { level: ProblemLevel }) {
  const { t } = useTranslation();
  const { icon, className } = marks[level];

  return (
    <Icon
      name={icon}
      size="sm"
      decorative={false}
      role="img"
      aria-label={t(`settings.problem.${level}`)}
      className={className}
    />
  );
}

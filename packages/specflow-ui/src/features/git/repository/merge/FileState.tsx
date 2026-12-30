import { Icon } from '@nevo/ui';
import { useMessage } from '../../../../i18n/message';
import type { FileMark } from '../model/review';

const ICONS = {
  waits: { name: 'triangle-alert', className: 'text-status-attention' },
  done: { name: 'circle-check', className: 'text-content-muted' },
  reviewed: { name: 'circle-check', className: 'text-status-success' },
} as const;

/** Where a file of the merge stands, the same wherever the file is shown. */
export function FileState({
  mark: { icon, label },
  isIconOnly = false,
}: {
  readonly mark: FileMark;
  /** In a row without room for the words: they are its name and its tooltip. */
  readonly isIconOnly?: boolean;
}) {
  const say = useMessage();
  const words = say(label);

  return (
    <span
      className="flex shrink-0 items-center gap-1.5 text-body-sm text-content-secondary"
      title={isIconOnly ? words : undefined}
      data-file-state={icon}
    >
      <Icon size="sm" {...ICONS[icon]} />
      {isIconOnly ? <span className="sr-only">{words}</span> : words}
    </span>
  );
}

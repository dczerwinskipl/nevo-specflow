import { useId, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, SegmentedControl, Typography } from '@nevo/ui';
import { useMessage } from '../../../../i18n/message';
import type { CreateEntryPoint, CreateEntryPointId } from './entryPoints';

/**
 * How the Specification starts, at the top of the Create form: a compact switch and one line about
 * the current choice. Switching keeps everything already entered. `notice` says, under it, why the
 * chosen way cannot be used now.
 */
export function CreateStartSwitch({
  entryPoints,
  value,
  onChange,
  disabled = false,
  notice,
  switchRef,
}: {
  entryPoints: readonly CreateEntryPoint[];
  value: CreateEntryPointId;
  onChange: (id: CreateEntryPointId) => void;
  disabled?: boolean;
  notice?: ReactNode;
  switchRef?: Ref<HTMLDivElement>;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const descriptionId = useId();
  const current = entryPoints.find((entry) => entry.id === value);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SegmentedControl
          ref={switchRef}
          aria-label={t('create.start.label')}
          aria-describedby={descriptionId}
          className="w-full sm:w-72"
          value={value}
          onValueChange={(next) => onChange(next as CreateEntryPointId)}
        >
          {entryPoints.map((entry) => (
            <SegmentedControl.Item key={entry.id} value={entry.id} disabled={disabled}>
              <span className="flex items-center gap-2">
                <Icon name={entry.icon} size="sm" />
                {text(entry.title)}
              </span>
            </SegmentedControl.Item>
          ))}
        </SegmentedControl>
        {current && (
          <Typography
            as="p"
            id={descriptionId}
            variant="body-sm"
            className="min-w-0 text-content-secondary"
          >
            {text(current.text)}
          </Typography>
        )}
      </div>
      {notice}
    </div>
  );
}

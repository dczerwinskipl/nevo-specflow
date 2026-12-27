import { createContext, useContext, type ReactNode } from 'react';
import type { Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { cn, hitAreaClassName, Icon, Popover, PopoverContent, PopoverTrigger } from '@nevo/ui';
import { NevoMark } from '@nevo/ui/brand';
import { productIcons } from '../../../shared/product-icons';
import type { SettingLevel, SettingLevelName } from './settingLevels';

const FilesContext = createContext<Settings['files'] | undefined>(undefined);

/** Gives the origins of a page the names of the configuration files. */
export const SettingFilesProvider = FilesContext.Provider;

function LevelIcon({ name }: { name: SettingLevelName }) {
  return name === 'default' ? (
    <NevoMark size="sm" className="size-4" />
  ) : (
    <Icon name={productIcons.settingLevel[name]} size="sm" className="size-4" />
  );
}

interface LevelsProps {
  /** All three levels, each value in the words of the row. */
  readonly levels: readonly SettingLevel<ReactNode>[];
  /** The project's file that holds the value, when it is not its configuration file. */
  readonly file?: string;
  /**
   * Said under the value of a level in place of the file or "Built-in default"; `null` for nothing.
   * The only line a level without a value can have.
   */
  readonly notes?: Partial<Record<SettingLevelName, ReactNode>>;
}

function Levels({ levels, file, notes = {} }: LevelsProps) {
  const { t } = useTranslation();
  const files = useContext(FilesContext);
  const fileOf = { local: files?.local, project: file ?? files?.project };

  return (
    <ul className="m-0 grid list-none divide-y divide-divider px-4 py-1 text-body-sm text-content-secondary [overflow-wrap:anywhere]">
      {levels.map(({ name, state, value }) => (
        <li key={name} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 py-2.5">
          <span className="flex h-[1lh] items-center">
            <LevelIcon name={name} />
          </span>
          <div className="grid gap-0.5">
            <div className="flex items-start justify-between gap-x-4">
              <span className="text-content-primary">{t(`settings.origin.name.${name}`)}</span>
              {state === 'none' ? null : (
                <span
                  className={cn(
                    'flex shrink-0 items-center gap-1',
                    state === 'used' && 'text-status-success',
                  )}
                >
                  {state === 'used' ? <Icon name="check" size="sm" /> : null}
                  {t(`settings.origin.state.${state}`)}
                </span>
              )}
            </div>
            {state === 'refused' ? null : (
              <div
                className={cn(
                  'text-body-md',
                  state === 'used' && 'font-medium text-content-primary',
                  state === 'none' && 'text-content-muted',
                )}
              >
                {state === 'none' ? t('settings.origin.noValue') : value}
              </div>
            )}
            {name in notes ? (
              notes[name]
            ) : state === 'none' ? null : (
              <div className="text-content-muted">
                {name === 'default' ? t('settings.origin.builtIn') : fileOf[name]}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export interface SettingOriginProps extends LevelsProps {
  /** The name of the setting. */
  readonly label: string;
}

/**
 * Where the value in use comes from; it opens all three levels with their values. Nothing when no
 * level has the value in use. In a narrow row the icon stands without its name.
 */
export function SettingOrigin({ label, levels, file, notes }: SettingOriginProps) {
  const { t } = useTranslation();
  const used = levels.find(({ state }) => state === 'used')?.name;
  if (!used) {
    return null;
  }

  const name = t(`settings.origin.name.${used}`);

  return (
    <Popover>
      <PopoverTrigger
        type="button"
        aria-label={t('settings.origin.of', { setting: label, source: name })}
        className={cn(
          hitAreaClassName,
          'flex w-full cursor-pointer items-center gap-1.5 rounded-control-inline text-left text-body-sm text-content-secondary outline-none hover:text-content-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring aria-expanded:text-content-primary',
        )}
      >
        <LevelIcon name={used} />
        <span className="hidden min-w-0 flex-1 truncate @min-[36rem]/settings:block">{name}</span>
        <Icon name="chevron-down" size="sm" className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={label} className="w-[28rem]">
        <Levels levels={levels} file={file} notes={notes} />
      </PopoverContent>
    </Popover>
  );
}

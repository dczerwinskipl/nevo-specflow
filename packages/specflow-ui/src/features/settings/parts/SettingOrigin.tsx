import { createContext, useContext, type ReactNode } from 'react';
import type { Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { cn, hitAreaClassName, Icon, Popover, PopoverContent, PopoverTrigger } from '@nevo/ui';
import { NevoMark } from '@nevo/ui/brand';
import { productIcons } from '../../../shared/product-icons';
import { SessionProviderIcon } from '../../sessions';
import type { SettingLevel, SettingLevelName } from './settingLevels';

const FilesContext = createContext<Settings['files'] | undefined>(undefined);

/** Gives the origins of a page the names of the configuration files. */
export const SettingFilesProvider = FilesContext.Provider;

/** An agent program that decides a default in place of SpecFlow. */
export interface DefaultingProgram {
  readonly providerId: string;
  readonly name: string;
}

function LevelIcon({ name, program }: { name: SettingLevelName; program?: DefaultingProgram }) {
  if (name !== 'default') {
    return <Icon name={productIcons.settingLevel[name]} size="sm" className="size-4" />;
  }

  return program ? (
    <SessionProviderIcon providerId={program.providerId} />
  ) : (
    <NevoMark size="sm" className="size-4" />
  );
}

interface LevelsProps {
  /** All three levels, each value in the words of the row. */
  readonly levels: readonly SettingLevel<ReactNode>[];
  /** The project's file that holds the value, when it is not its configuration file. */
  readonly file?: string;
  readonly program?: DefaultingProgram;
}

function Levels({ levels, file, program }: LevelsProps) {
  const { t } = useTranslation();
  const files = useContext(FilesContext);
  const fileOf = { local: files?.local, project: file ?? files?.project, default: undefined };

  return (
    <ul className="m-0 grid list-none divide-y divide-divider px-4 py-1 text-body-sm text-content-secondary [overflow-wrap:anywhere]">
      {levels.map(({ name, state, value }) => (
        <li key={name} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 py-2.5">
          <span className="flex h-[1lh] items-center">
            <LevelIcon name={name} program={program} />
          </span>
          <div className="grid gap-0.5">
            <div className="flex items-start justify-between gap-x-4">
              <span className="text-content-primary">
                {name === 'default' && program ? program.name : t(`settings.origin.name.${name}`)}
              </span>
              {state === 'none' ? null : (
                <span
                  className={cn(
                    'flex shrink-0 items-center gap-1',
                    state === 'used' && 'text-content-primary',
                  )}
                >
                  {state === 'used' ? <Icon name="check" size="sm" /> : null}
                  {t(`settings.origin.state.${state}`)}
                </span>
              )}
            </div>
            <div
              className={cn(
                'text-body-md',
                state === 'used' && 'font-medium text-content-primary',
                state === 'none' && 'text-content-muted',
              )}
            >
              {state === 'none' ? t('settings.origin.noValue') : value}
            </div>
            <div className="flex flex-wrap gap-x-3">
              <span>
                {t(
                  name === 'default' && program
                    ? 'settings.origin.about.program'
                    : `settings.origin.about.${name}`,
                )}
              </span>
              {state !== 'none' && fileOf[name] ? <span>{fileOf[name]}</span> : null}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Where the value in use comes from; it opens all three levels with their values. Nothing when no
 * level has the value in use. In a narrow row the icon stands without its name.
 */
export function SettingOrigin({
  label,
  levels,
  file,
  program,
}: LevelsProps & {
  /** The name of the setting. */
  readonly label: string;
}) {
  const { t } = useTranslation();
  const used = levels.find(({ state }) => state === 'used')?.name;
  if (!used) {
    return null;
  }

  const name = used === 'default' && program ? program.name : t(`settings.origin.name.${used}`);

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
        <LevelIcon name={used} program={program} />
        <span className="hidden min-w-0 flex-1 truncate @min-[36rem]/settings:block">{name}</span>
        <Icon name="chevron-down" size="sm" className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={label} className="w-[28rem]">
        <Levels levels={levels} file={file} program={program} />
      </PopoverContent>
    </Popover>
  );
}

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Collapsible } from '@nevo/ui';
import type { Settings, SettingsYaml } from '@nevo/specflow-contracts/settings';
import { Lines } from './Chips';

/** One file, or the part of it the page shows. */
function FileText({ heading, yaml }: { heading: ReactNode; yaml: string }) {
  return (
    <div className="grid gap-1">
      <div className="text-body-sm text-content-secondary [overflow-wrap:anywhere]">{heading}</div>
      <pre className="m-0 whitespace-pre-wrap rounded-control bg-surface-subtle p-3 font-mono text-body-sm text-content-secondary [overflow-wrap:anywhere]">
        {yaml.trimEnd()}
      </pre>
    </div>
  );
}

const Code = ({ children }: { children: ReactNode }) => (
  <span className="font-mono">{children}</span>
);

/** For whoever edits the files, closed by default. */
function Disclosure({ children }: { children: ReactNode }) {
  const { t } = useTranslation();

  return (
    <div className="pt-6 pb-4">
      <Collapsible className="-ml-2">
        <Collapsible.Trigger>{t('settings.technical.title')}</Collapsible.Trigger>
        <Collapsible.Content>
          <div className="grid gap-4 py-2">{children}</div>
        </Collapsible.Content>
      </Collapsible>
    </div>
  );
}

/** The file of one definition. */
export function DefinitionFile({ file, yaml }: { file: string; yaml: string }) {
  const { t } = useTranslation();

  return (
    <Disclosure>
      <FileText
        heading={
          <>
            {t('settings.technical.keptIn')} <Code>{file}</Code>
          </>
        }
        yaml={yaml}
      />
    </Disclosure>
  );
}

const defaultLocalFile = '.nevo/local/config.yaml';

/** What a page's settings are called in the configuration files and what the files say now. */
export function ConfigurationFiles({
  files,
  yaml,
  keys,
  limits,
  restart,
  children,
}: {
  files: Settings['files'];
  yaml: SettingsYaml;
  /** The settings of the page by their full name in the files. */
  keys: readonly string[];
  /** Which of them only one of the files can set. */
  limits?: string;
  /** When a change applies, unless all of it waits for a restart; `null`: at once. */
  restart?: string | null;
  /** Another file the page shows. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const local = files.local ?? defaultLocalFile;

  return (
    <Disclosure>
      <div className="grid max-w-[44rem] gap-2 text-body-sm text-content-secondary [overflow-wrap:anywhere]">
        <div className="grid gap-0.5">
          <p className="m-0">
            {t('settings.technical.projectFile')} <Code>{files.project}</Code>
          </p>
          <p className="m-0">
            {t('settings.technical.localFile')} <Code>{local}</Code>
          </p>
        </div>
        {limits ? <p className="m-0">{limits}</p> : null}
        {restart === null ? null : (
          <p className="m-0">{restart ?? t('settings.technical.restart')}</p>
        )}
        <div className="grid gap-0.5">
          {t('settings.technical.keys')}
          <Code>
            <Lines items={keys} />
          </Code>
        </div>
      </div>
      {yaml.project === undefined ? (
        <p className="m-0 text-body-sm text-content-secondary">
          {t('settings.technical.projectSetsNothing')}
        </p>
      ) : (
        <FileText heading={<Code>{files.project}</Code>} yaml={yaml.project} />
      )}
      {yaml.local === undefined ? null : (
        <FileText heading={<Code>{local}</Code>} yaml={yaml.local} />
      )}
      {children}
    </Disclosure>
  );
}

/** A further file in {@link ConfigurationFiles}. */
export function ExtraFile({ file, yaml }: { file: string; yaml: string }) {
  return <FileText heading={<Code>{file}</Code>} yaml={yaml} />;
}

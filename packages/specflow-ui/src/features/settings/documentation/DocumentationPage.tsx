import type { DocumentationSettings, Setting, Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Alert } from '@nevo/ui';
import { Chips, Lines } from '../parts/Chips';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { ConfigurationFiles, ExtraFile } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';
import { SearchByMeaning } from './SearchByMeaning';

type AvailableContent = Extract<DocumentationSettings['content'], { status: 'available' }>;

/** `docs.yaml` belongs to the project, and the local file cannot replace anything of it. */
const setInFile = (value: readonly string[]): Setting<readonly string[]> => ({
  value,
  source: 'project',
});
const unset: Setting<readonly string[]> = { source: 'unset' };

function Content({
  root,
  content,
}: Pick<DocumentationSettings, 'root'> & { content: AvailableContent }) {
  const { t } = useTranslation();
  const { file, exclude, proposals } = content;
  // An absent list and an empty one mean the same: nothing is left out, no folder has ideas.
  const folders = (items: readonly string[]) => ({
    setting: items.length > 0 ? setInFile(items) : unset,
    show: (of: readonly string[]) => <Lines items={of} />,
    code: true,
    byDefault: t('settings.docs.noFolders'),
    file,
  });
  // Without a list of its own every name is accepted, also when the file sets other things.
  const names = (items: readonly string[] | undefined) => ({
    setting: items === undefined ? unset : setInFile(items),
    show: (of: readonly string[]) =>
      of.length > 0 ? <Chips items={of} /> : t('settings.value.none'),
    byDefault: t('settings.docs.anyName'),
    file,
  });

  return (
    <>
      <Section title={t('settings.docs.content')}>
        <ValueRow label={t('settings.docs.folder')} setting={root} code />
        <ValueRow label={t('settings.docs.leftOut')} {...folders(exclude)} />
        <ValueRow
          label={t('settings.docs.ideas')}
          {...folders(proposals)}
          help={proposals.length > 0 ? t('settings.docs.ideasHelp') : undefined}
        />
      </Section>
      <Section title={t('settings.docs.vocabularies')}>
        <ValueRow
          label={t('settings.docs.scopes')}
          {...names(content.scopes)}
          help={t('settings.docs.scopesHelp')}
        />
        <ValueRow
          label={t('settings.docs.areas')}
          {...names(content.areas)}
          help={t('settings.docs.areasHelp')}
        />
      </Section>
    </>
  );
}

type UnavailableContent = Extract<DocumentationSettings['content'], { status: 'unavailable' }>;

/** Why there is no documentation at all: refused settings, or a folder that does not exist. */
function NoDocumentation({
  reason,
  root,
  files,
}: Pick<UnavailableContent, 'reason'> &
  Pick<DocumentationSettings, 'root'> & {
    files: Settings['files'];
  }) {
  const { t } = useTranslation();
  if (reason === 'docs-file') {
    return null;
  }

  return reason === 'folder' ? (
    <Alert
      // Nobody asked for the default folder; a folder somebody set has to exist.
      tone={root.source === 'default' ? 'attention' : 'danger'}
      title={t('settings.docs.noFolder', { folder: root.value ?? 'docs' })}
    >
      {t('settings.docs.noFolderHelp', { file: files.project })}
    </Alert>
  ) : (
    <Alert tone="danger" title={t('settings.docs.invalid')}>
      {t('settings.docs.invalidHelp', {
        files: [files.project, files.local].filter(Boolean).join(', '),
      })}
    </Alert>
  );
}

/** The folder without what its own settings file says. */
function UnavailableContentRows({
  reason,
  root,
}: Pick<UnavailableContent, 'reason'> & Pick<DocumentationSettings, 'root'>) {
  const { t } = useTranslation();

  return (
    <Section title={t('settings.docs.content')}>
      <ValueRow label={t('settings.docs.folder')} setting={root} code />
      {reason === 'docs-file' ? (
        <SettingRow
          problem="error"
          label={t('settings.docs.contentSettings')}
          value={t('settings.docs.contentFailed')}
          help={t('settings.docs.contentFailedHelp', { file: `${root.value ?? 'docs'}/docs.yaml` })}
        />
      ) : null}
    </Section>
  );
}

/** In the order of the page's rows. */
const settingNames = [
  'docs.search.semantic',
  'ai.embeddings.baseUrl',
  'ai.embeddings.model',
  'ai.embeddings.apiKeyEnv',
  'ai.embeddings.minSimilarity',
  'ai.embeddings.queryInstruction',
  'ai.embeddings.protocol',
  'ai.embeddings.batchSize',
  'ai.embeddings.timeoutMs',
  'ai.embeddings.dimensions',
  'ai.embeddings.spaceId',
  'ai.reranking.baseUrl',
  'ai.reranking.apiKeyEnv',
  'ai.reranking.minScore',
  'ai.reranking.minQueryLength',
  'ai.reranking.timeoutMs',
  'docs.root',
];

export function DocumentationPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const { documentation, files } = settings;
  const { content, root } = documentation;

  return (
    <>
      <PageIntro
        title={t('settings.menu.pages.documentation')}
        notices={
          content.status === 'unavailable' ? (
            <NoDocumentation reason={content.reason} root={root} files={files} />
          ) : null
        }
      />
      {/* With the settings refused there are no values to show. */}
      {content.status === 'unavailable' && content.reason === 'settings' ? null : (
        <>
          <SearchByMeaning documentation={documentation} />
          {content.status === 'available' ? (
            <Content root={root} content={content} />
          ) : (
            <UnavailableContentRows root={root} reason={content.reason} />
          )}
        </>
      )}
      <ConfigurationFiles
        files={files}
        yaml={documentation.yaml}
        keys={settingNames}
        limits={t('settings.docs.limits')}
        restart={t('settings.docs.restartRule')}
      >
        {content.status === 'available' && content.yaml !== undefined ? (
          <ExtraFile file={content.file} yaml={content.yaml} />
        ) : null}
      </ConfigurationFiles>
    </>
  );
}

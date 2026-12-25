import type {
  ApiKeySetting,
  DocumentationSettings,
  SemanticSearchState,
  Setting,
} from '@nevo/specflow-contracts/settings';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { ValueRow } from '../parts/ValueRow';

/** Which variable holds a server's key and whether the host has it; the key itself is never read. */
function ApiKeyRow({
  apiKey,
  server,
  searchOn,
}: {
  apiKey: ApiKeySetting;
  /** The address the key is for. */
  server: Setting<string>;
  searchOn: boolean;
}) {
  const { t } = useTranslation();
  const missing = apiKey.present === false;
  // SpecFlow drops the project's key when the local file replaces the address, and the answer does not
  // say whether there was one. So the levels, which would say that the project has none, are not shown.
  const maybeDropped = apiKey.variable.source === 'unset' && server.source === 'local';

  return (
    <ValueRow
      label={t('settings.docs.apiKey')}
      setting={apiKey.variable}
      show={(variable) => (
        <>
          {t('settings.docs.apiKeyVariable')}{' '}
          <span className="font-mono text-body-sm">{variable}</span>
        </>
      )}
      // With the search off nothing waits for the key.
      problem={missing ? (searchOn ? 'error' : 'warning') : undefined}
      help={
        missing
          ? [
              t('settings.docs.apiKeyMissing'),
              searchOn ? t('settings.docs.apiKeyMissingEffect') : undefined,
            ]
              .filter(Boolean)
              .join(' ')
          : t('settings.docs.apiKeyPresent')
      }
      {...(maybeDropped
        ? { notSet: t('settings.docs.withoutKey') }
        : { byDefault: t('settings.docs.withoutKey') })}
      unsetHelp={t(maybeDropped ? 'settings.docs.apiKeyUnsetLocally' : 'settings.docs.apiKeyUnset')}
    />
  );
}

const states: Record<
  Exclude<SemanticSearchState, 'off'>,
  { value: ParseKeys; help: ParseKeys; works: boolean }
> = {
  'no-endpoint': {
    value: 'settings.docs.state.noEndpoint',
    help: 'settings.docs.state.noEndpointHelp',
    works: false,
  },
  'missing-api-key': {
    value: 'settings.docs.state.missingApiKey',
    help: 'settings.docs.state.missingApiKeyHelp',
    works: false,
  },
  'missing-reranking-api-key': {
    value: 'settings.docs.state.missingRerankingApiKey',
    help: 'settings.docs.state.missingRerankingApiKeyHelp',
    works: false,
  },
  configured: {
    value: 'settings.docs.state.configured',
    help: 'settings.docs.state.configuredHelp',
    works: true,
  },
};

const useNumber = () => {
  const { i18n } = useTranslation();

  return (value: number) => new Intl.NumberFormat(i18n.resolvedLanguage).format(value);
};

/** Whether documents are found by meaning, with which server, and what checks the results. */
export function SearchByMeaning({ documentation }: { documentation: DocumentationSettings }) {
  const { t } = useTranslation();
  const number = useNumber();
  const { semantic, embeddings, reranking } = documentation;
  const seconds = (ms: number) => t('settings.docs.seconds', { value: number(ms / 1000) });
  const state = semantic.state === 'off' ? undefined : states[semantic.state];
  const hasServer = embeddings.baseUrl.value !== undefined;
  const hasReranking = reranking.baseUrl.value !== undefined;

  return (
    <>
      <Section title={t('settings.docs.semantic')} text={t('settings.docs.meaningText')}>
        <ValueRow
          label={t('settings.docs.use')}
          setting={semantic.enabled}
          show={(on) => t(on ? 'settings.value.on' : 'settings.value.off')}
          help={state ? undefined : t('settings.docs.offHelp')}
        />
        {state ? (
          <SettingRow
            label={t('settings.docs.stateLabel')}
            value={t(state.value)}
            help={t(state.help)}
            problem={state.works ? undefined : 'error'}
          />
        ) : null}
        {state || hasServer ? (
          <>
            <ValueRow
              label={t('settings.docs.server')}
              setting={embeddings.baseUrl}
              code
              help={t('settings.docs.serverHelp')}
              unsetHelp={null}
            />
            <ValueRow label={t('settings.docs.model')} setting={embeddings.model} code />
          </>
        ) : null}
        {hasServer ? (
          <>
            <ApiKeyRow
              apiKey={embeddings.apiKey}
              server={embeddings.baseUrl}
              searchOn={state !== undefined}
            />
            <ValueRow
              label={t('settings.docs.similarity')}
              setting={embeddings.minSimilarity}
              show={number}
              help={t('settings.docs.similarityHelp')}
              byDefault={t('settings.docs.withoutThreshold')}
              unsetHelp={t('settings.docs.similarityUnset')}
            />
            <ValueRow
              prose
              label={t('settings.docs.instruction')}
              setting={embeddings.queryInstruction}
              byDefault={t('settings.docs.withoutInstruction')}
              help={t('settings.docs.instructionHelp')}
            />
            <ValueRow
              label={t('settings.docs.protocol')}
              setting={embeddings.protocol}
              show={(protocol) =>
                protocol === 'openai-compatible' ? t('settings.docs.openAiCompatible') : protocol
              }
            />
            <ValueRow
              label={t('settings.docs.batch')}
              setting={embeddings.batchSize}
              show={number}
            />
            <ValueRow
              label={t('settings.docs.timeout')}
              setting={embeddings.timeoutMs}
              show={seconds}
            />
            {embeddings.dimensions.value === undefined ? null : (
              <ValueRow
                label={t('settings.docs.dimensions')}
                setting={embeddings.dimensions}
                show={number}
                byDefault={t('settings.docs.anyDimensions')}
                help={t('settings.docs.dimensionsHelp')}
              />
            )}
            {embeddings.spaceId.value === undefined ? null : (
              <ValueRow
                label={t('settings.docs.space')}
                setting={embeddings.spaceId}
                code
                byDefault={t('settings.docs.derivedSpace')}
                help={t('settings.docs.spaceHelp')}
              />
            )}
          </>
        ) : null}
        {hasReranking ? null : (
          <ValueRow
            label={t('settings.docs.checking')}
            setting={{ source: 'unset' }}
            byDefault={t('settings.value.offFeminine')}
            help={t('settings.docs.checkingHelp')}
          />
        )}
      </Section>
      {hasReranking ? (
        <Section title={t('settings.docs.checking')} text={t('settings.docs.checkingText')}>
          <ValueRow
            label={t('settings.docs.server')}
            setting={reranking.baseUrl}
            code
            help={t('settings.docs.serverHelp')}
          />
          <ApiKeyRow
            apiKey={reranking.apiKey}
            server={reranking.baseUrl}
            searchOn={state !== undefined}
          />
          <ValueRow
            label={t('settings.docs.minScore')}
            setting={reranking.minScore}
            show={number}
            help={t('settings.docs.minScoreHelp')}
          />
          <ValueRow
            label={t('settings.docs.minQuery')}
            setting={reranking.minQueryLength}
            show={(count) =>
              count === 0 ? t('settings.docs.anyLength') : t('settings.docs.characters', { count })
            }
            help={
              reranking.minQueryLength.value === 0 ? undefined : t('settings.docs.minQueryHelp')
            }
          />
          <ValueRow
            label={t('settings.docs.timeout')}
            setting={reranking.timeoutMs}
            show={seconds}
          />
        </Section>
      ) : null}
    </>
  );
}

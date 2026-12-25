import type { Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';
import { joinedSettings } from './joinedSettings';

interface RequestLimit {
  readonly max?: number;
  readonly windowMs?: number;
}

export function ServerPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const { server, signIn } = settings;
  const secure = server.tlsEnabled.value === true;
  const companySignIn = signIn.oidc.some((provider) => provider.enabled);
  const address = joinedSettings(server.host, server.port, server.address, (host, port) =>
    host === undefined
      ? t('settings.server.portOnly', { port })
      : [host, port].filter((part) => part !== undefined).join(':'),
  );
  const limit = joinedSettings<number, number, RequestLimit>(
    server.rateLimitMax,
    server.rateLimitWindowMs,
    { max: server.rateLimitMax.value, windowMs: server.rateLimitWindowMs.value },
    (max, windowMs) => ({ max, windowMs }),
  );
  const limitText = ({ max, windowMs }: RequestLimit) =>
    windowMs === undefined
      ? t('settings.server.requestCount', { count: max ?? 0 })
      : max === undefined
        ? t('settings.server.requestWindow', { seconds: windowMs / 1000 })
        : windowMs === 60_000
          ? t('settings.server.perMinute', { max })
          : t('settings.server.perSeconds', { max, seconds: windowMs / 1000 });

  return (
    <>
      <PageIntro
        title={t('settings.menu.pages.server')}
        intro={t('settings.server.intro')}
        aside={<ScopeLabel scope="server" />}
      />
      <Section title={t('settings.server.availability')}>
        <ValueRow
          label={t('settings.server.address')}
          setting={address}
          code
          help={t(server.loopback ? 'settings.server.hostOnly' : 'settings.server.network')}
        />
        <ValueRow
          label={t('settings.server.publicAddress')}
          setting={server.publicOrigin}
          code
          help={t('settings.server.publicAddressHelp')}
          unsetHelp={t(
            companySignIn
              ? 'settings.server.publicAddressMissing'
              : 'settings.server.publicAddressHelp',
          )}
        />
      </Section>
      <Section title={t('settings.server.protection')}>
        <ValueRow
          label={t('settings.server.https')}
          setting={server.tlsEnabled}
          show={(on) => t(on ? 'settings.value.on' : 'settings.value.off')}
          problem={!secure && !server.loopback ? 'warning' : undefined}
          help={
            secure
              ? undefined
              : t(server.loopback ? 'settings.server.httpsOff' : 'settings.server.httpsOpen')
          }
        />
        {secure ? (
          <>
            <ValueRow
              label={t('settings.server.certificate')}
              setting={server.certFile}
              code
              scope="host"
            />
            <ValueRow
              label={t('settings.server.certificateKey')}
              setting={server.keyFile}
              code
              scope="host"
            />
          </>
        ) : null}
        <ValueRow label={t('settings.server.requests')} setting={limit} show={limitText} />
      </Section>
      <ConfigurationFiles
        files={settings.files}
        yaml={server.yaml}
        keys={[
          'runtime.server.host',
          'runtime.server.port',
          'runtime.server.publicOrigin',
          'runtime.server.tls.enabled',
          'runtime.server.tls.certFile',
          'runtime.server.tls.keyFile',
          'runtime.server.rateLimit.max',
          'runtime.server.rateLimit.timeWindowMs',
        ]}
        host={t('settings.server.hostRule')}
      />
    </>
  );
}

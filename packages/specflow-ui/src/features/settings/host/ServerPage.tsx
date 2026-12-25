import type { Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';
import { isHidden } from '../parts/hidden';
import { joinedSettings } from './joinedSettings';

/** An address the way the Runtime says the one in use. */
const addressOf = (host: string, port: number | undefined, secure: boolean | undefined) =>
  `${secure === undefined ? '' : secure ? 'https://' : 'http://'}${host.includes(':') ? `[${host}]` : host}${port === undefined ? '' : `:${port}`}`;

export function ServerPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const { server, signIn } = settings;
  const secure = server.tlsEnabled.value === true;
  const companySignIn = signIn.oidc.some((provider) => provider.enabled);
  const address = joinedSettings(
    [server.host, server.port, server.tlsEnabled] as const,
    server.address,
    (host, port, https) => {
      if (host === undefined) {
        return port === undefined ? undefined : t('settings.server.onlyPort', { port });
      }

      return isHidden(host) ? host : addressOf(host, port, https);
    },
  );
  const requests = (max: number, windowMs: number) =>
    windowMs === 60_000
      ? t('settings.server.perMinute', { max })
      : t('settings.server.perSeconds', { max, seconds: windowMs / 1000 });
  const { rateLimitMax, rateLimitWindowMs } = server;
  const limit = joinedSettings(
    [rateLimitMax, rateLimitWindowMs] as const,
    requests(rateLimitMax.value ?? 0, rateLimitWindowMs.value ?? 0),
    (max, windowMs) =>
      max === undefined || windowMs === undefined ? undefined : requests(max, windowMs),
  );

  return (
    <>
      <PageIntro title={t('settings.menu.pages.server')} />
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
            <ValueRow label={t('settings.server.certificate')} setting={server.certFile} code />
            <ValueRow label={t('settings.server.certificateKey')} setting={server.keyFile} code />
          </>
        ) : null}
        <ValueRow label={t('settings.server.requests')} setting={limit} />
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
        limits={t('settings.server.limits')}
      />
    </>
  );
}

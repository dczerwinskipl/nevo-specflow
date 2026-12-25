import type { ServerSettings } from '@nevo/specflow-contracts/settings';

import type { LoadedRuntimeConfig } from '../../../config/types';
import { DEFAULT_ENDPOINT_RATE_LIMIT } from '../../../server/endpoint-policy-config';
import { isLoopbackHost } from '../../auth';
import { settingOf } from '../preview/setting';
import { yamlPreview } from '../preview/yaml-preview';

const SHAPE = {
  runtime: {
    authentication: 'elsewhere',
    authorization: 'elsewhere',
    server: {
      host: 'address',
      port: 'text',
      publicOrigin: 'address',
      tls: { enabled: 'text', certFile: 'text', keyFile: 'text' },
      rateLimit: { max: 'text', timeWindowMs: 'text' },
    },
  },
} as const;

export function serverSettings({ config, documents }: LoadedRuntimeConfig): ServerSettings {
  const { host, port, publicOrigin, tls, rateLimit = DEFAULT_ENDPOINT_RATE_LIMIT } = config.server;
  const setting = <T>(key: string, value: T | undefined, address = false) =>
    settingOf({ documents, path: `runtime.server.${key}`, value, address });
  const limit = (key: keyof typeof DEFAULT_ENDPOINT_RATE_LIMIT) =>
    settingOf({
      documents,
      path: `runtime.server.rateLimit.${key}`,
      value: rateLimit[key],
      defaultValue: DEFAULT_ENDPOINT_RATE_LIMIT[key],
    });

  return {
    host: setting('host', host, true),
    port: setting('port', port),
    address: `${tls.enabled ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${String(port)}`,
    loopback: isLoopbackHost(host),
    publicOrigin: setting('publicOrigin', publicOrigin, true),
    tlsEnabled: setting('tls.enabled', tls.enabled),
    certFile: setting('tls.certFile', tls.certFile),
    keyFile: setting('tls.keyFile', tls.keyFile),
    rateLimitMax: limit('max'),
    rateLimitWindowMs: limit('timeWindowMs'),
    yaml: yamlPreview(documents, SHAPE),
  };
}

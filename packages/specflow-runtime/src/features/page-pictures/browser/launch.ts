import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as Playwright from 'playwright-core';

import type { ArtifactFrameTheme } from '@nevo/specflow-contracts/sessions';

import { projectProviderEnvironment } from '../../sessions';
import { PictureRefusal } from '../port';

/** Loaded with the first picture: most Runtimes never take one. The product carries it as files. */
function chromium(): Playwright.BrowserType {
  const require = createRequire(import.meta.url);
  const packaged = new URL('./native/playwright-core/index.js', import.meta.url);

  return (
    require(existsSync(packaged) ? fileURLToPath(packaged) : 'playwright-core') as typeof Playwright
  ).chromium;
}

/**
 * The second wall behind the refusal of every request: a proxy that does not exist, for loopback too,
 * and no host name that resolves. It also covers what is no request, such as a WebSocket or WebRTC.
 */
const NO_NETWORK = [
  '--proxy-server=http://blocked.invalid:1',
  '--proxy-bypass-list=<-loopback>',
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
];

const START_LIMIT_MS = 15_000;

/** Starts the browser over a pipe, never a port, with a new profile and its own sandbox on. */
export async function launchBrowser(options: {
  readonly executable: string;
  readonly profile: string;
  readonly width: number;
  readonly height: number;
  readonly theme: ArtifactFrameTheme;
  readonly extraArguments?: readonly string[];
}): Promise<Playwright.BrowserContext> {
  const library = chromium();
  try {
    return await library.launchPersistentContext(options.profile, {
      executablePath: options.executable,
      headless: true,
      // Without it the content of an agent would run with the rights of the user.
      chromiumSandbox: true,
      args: [...NO_NETWORK, ...(options.extraArguments ?? [])],
      env: { ...projectProviderEnvironment({ host: process.env }).values },
      artifactsDir: join(options.profile, 'artifacts'),
      viewport: { width: options.width, height: options.height },
      colorScheme: options.theme,
      serviceWorkers: 'block',
      acceptDownloads: false,
      // The Runtime handles its own signals.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      timeout: START_LIMIT_MS,
    });
  } catch (error) {
    const log = error instanceof Error ? error.message : '';

    throw new PictureRefusal(
      `The browser ${options.executable} did not start${
        /sandbox/iu.test(log)
          ? ', because its sandbox is not available here, and SpecFlow does not run it without one'
          : ''
      }. Go on without a picture, and say in your answer that you have not seen how it looks.`,
      { cause: error },
    );
  }
}

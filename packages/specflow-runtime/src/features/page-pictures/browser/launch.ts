import { createRequire } from 'node:module';
import { join } from 'node:path';
import type * as Playwright from 'playwright-core';

import type { ArtifactFrameTheme } from '@nevo/specflow-contracts/sessions';

import { PictureRefusal } from '../port';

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

/** Starts the browser over a pipe, never a port, with a new profile and its own sandbox on. */
export async function launchBrowser(options: {
  /** The file of `playwright-core` to load. */
  readonly driver: string;
  readonly executable: string;
  readonly profile: string;
  readonly width: number;
  readonly height: number;
  readonly theme: ArtifactFrameTheme;
  readonly extraArguments?: readonly string[];
}): Promise<Playwright.BrowserContext> {
  const { chromium } = createRequire(import.meta.url)(options.driver) as typeof Playwright;
  try {
    return await chromium.launchPersistentContext(options.profile, {
      executablePath: options.executable,
      headless: true,
      // Without it the content of an agent would run with the rights of the user.
      chromiumSandbox: true,
      args: [...NO_NETWORK, ...(options.extraArguments ?? [])],
      // On Linux it keeps a directory of its own beside the profile, which one that is killed leaves.
      ...(process.platform === 'linux' ? { env: { ...process.env, TMPDIR: options.profile } } : {}),
      artifactsDir: join(options.profile, 'artifacts'),
      viewport: { width: options.width, height: options.height },
      colorScheme: options.theme,
      serviceWorkers: 'block',
      acceptDownloads: false,
      // The program ends at once at a signal, and its exit kills the browser.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      // The Runtime has the one limit, for everything together, and tells a late browser from none.
      timeout: 0,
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

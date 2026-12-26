import { access, constants } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, win32 } from 'node:path';

import { PictureRefusal } from '../port';

const UNVERIFIED =
  'Go on without a picture, and say in your answer that you have not seen how it looks.';

/** Where the installers of Chrome, Edge and Chromium put them. */
export function usualBrowsers(
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
): readonly string[] {
  if (platform === 'win32') {
    const roots = ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].flatMap(
      (name) => environment[name] ?? [],
    );

    return [
      String.raw`Google\Chrome\Application\chrome.exe`,
      String.raw`Microsoft\Edge\Application\msedge.exe`,
      String.raw`Chromium\Application\chrome.exe`,
    ].flatMap((path) => roots.map((root) => win32.join(root, path)));
  }

  if (platform === 'darwin') {
    return ['Google Chrome', 'Microsoft Edge', 'Chromium'].flatMap((name) =>
      ['/Applications', join(homedir(), 'Applications')].map(
        (root) => `${root}/${name}.app/Contents/MacOS/${name}`,
      ),
    );
  }

  return [
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/microsoft/msedge/msedge',
    '/usr/bin/microsoft-edge',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
}

const runs = (path: string) =>
  access(path, constants.X_OK).then(
    () => true,
    () => false,
  );

/** The browser to use: the one the workstation names, and no other then; otherwise an installed one. */
export async function findBrowser(
  configured: string | undefined,
  usual: readonly string[] = usualBrowsers(),
): Promise<string> {
  if (configured !== undefined) {
    if (await runs(configured)) {
      return configured;
    }

    throw new PictureRefusal(
      `The browser that sessions.browser.executable names in .nevo/local/config.yaml is not there. ${UNVERIFIED}`,
    );
  }

  for (const path of usual) {
    if (await runs(path)) {
      return path;
    }
  }

  throw new PictureRefusal(
    `There is no Chrome, Edge or Chromium on this workstation that SpecFlow could use. The user can install one, or name it as sessions.browser.executable in .nevo/local/config.yaml. ${UNVERIFIED}`,
  );
}

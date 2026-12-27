import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { launchOwnedProcess, projectProviderEnvironment } from '../../sessions';
import { findBrowser } from '../browser/find';
import { PictureRefusal, type PagePicturesTaken, type PictureRequest } from '../port';
import {
  LONGEST_MESSAGE,
  parseDrawerMessage,
  type DrawerMessage,
  type DrawerOrder,
} from './messages';
import type { PageDrawer } from './port';
import { createBrowserProfiles } from './profiles';

/** Twice what the largest image takes. Most of it is no heap, so the program watches the whole. */
const MEMORY_MIB = 400;
/** For the browser with all its processes: twice what the highest page takes at the greatest width. */
const BROWSER_MEMORY_MIB = 2_048;
const HEAP_MIB = 256;
/** `write` of an owned process takes 1 MiB, and a character has at most 4 bytes. */
const WRITTEN_AT_ONCE = /.{1,250000}/gsu;

const notStarted = (cause: unknown) =>
  new PictureRefusal(
    'The program that draws pages did not start. Go on without a picture, and say in your answer that you have not seen how it looks.',
    { cause },
  );

/** The installed program beside the bundle; from sources the one of the last build. */
const installedProgram = () =>
  fileURLToPath(
    import.meta.url.endsWith('.ts')
      ? import.meta.resolve('@nevo/specflow-runtime/page-drawer')
      : new URL('./page-drawer.js', import.meta.url),
  );

/** The product carries `playwright-core` as files. */
function installedDriver(): string {
  const packaged = new URL('./native/playwright-core/index.js', import.meta.url);

  return existsSync(packaged)
    ? fileURLToPath(packaged)
    : createRequire(import.meta.url).resolve('playwright-core');
}

/**
 * Ends what is left of a browser outside Windows, where it leads a process group of its own. The
 * program ends it when it exits; one that was killed, or that hangs, did not.
 */
async function endBrowser(pid: number): Promise<void> {
  const until = performance.now() + 1_000;
  try {
    do {
      process.kill(-pid, 'SIGKILL');
      await delay(20);
    } while (performance.now() < until);
  } catch {
    // There is no such group any more.
  }
}

/** Draws with a browser of this workstation, in the owned process that agents run in too. */
export function createDrawerProcess(options: {
  /** `sessions.browser.executable`; an installed browser without it. */
  readonly executable?: string;
  /** Tells the files of this Runtime from those of another one. */
  readonly owner: string;
  /** Only for tests: the program built from the sources under test, and a limit that is met sooner. */
  readonly program?: string;
  readonly memory?: number;
  readonly browserMemory?: number;
  /** Only for a test that switches off a protection of the browser itself, to see those of SpecFlow. */
  readonly extraArguments?: readonly string[];
}): PageDrawer {
  const profiles = createBrowserProfiles(options.owner);
  const browserMemory = options.browserMemory ?? BROWSER_MEMORY_MIB;

  async function launch(cleanUp: () => Promise<void>, signal: AbortSignal) {
    try {
      return await launchOwnedProcess({
        invocationId: randomUUID(),
        scope: { close: () => cleanUp().then(() => []) },
        executable: process.execPath,
        args: [`--max-old-space-size=${String(HEAP_MIB)}`, options.program ?? installedProgram()],
        cwd: tmpdir(),
        environment: projectProviderEnvironment({ host: process.env }),
        signal,
        // With the program, which is small beside the browser. Elsewhere the program watches it.
        memory: browserMemory * 1024 * 1024,
        diagnosticStreams: ['stderr'],
        maxFrameBytes: LONGEST_MESSAGE,
      });
    } catch (error) {
      signal.throwIfAborted();

      throw notStarted(error);
    }
  }

  return {
    sweep: () => profiles.sweep(),
    async start(request: PictureRequest, signal: AbortSignal) {
      const order: DrawerOrder = {
        request,
        executable: await findBrowser(options.executable),
        profile: await profiles.create(),
        driver: installedDriver(),
        memory: options.memory ?? MEMORY_MIB,
        browserMemory,
        ...(options.extraArguments ? { extraArguments: options.extraArguments } : {}),
      };
      let browser: number | undefined;
      let browserSince: number | undefined;
      /** After the program is gone. It never rejects, for nobody waits for it after an abort. */
      const cleanUp = async () => {
        if (browser !== undefined && process.platform !== 'win32') {
          await endBrowser(browser);
        }

        // One that something still holds is left to `sweep`.
        await profiles.remove(order.profile).catch(() => undefined);
      };

      const program = await launch(cleanUp, signal);

      async function answer(): Promise<PagePicturesTaken> {
        for (const piece of `${JSON.stringify(order)}\n`.match(WRITTEN_AT_ONCE)!) {
          await program.write(piece);
        }

        // Not `for await`: leaving that waits until the process is gone, and the answer need not.
        const lines = program.lines();
        for (;;) {
          const line = await lines.next();
          const message: DrawerMessage | undefined = line.done
            ? undefined
            : parseDrawerMessage(line.value);
          if (!message) {
            const error = new Error('The program that draws pages ended without an answer.');

            // Without a browser there was no page yet that could be the cause.
            throw browser === undefined ? notStarted(error) : error;
          }

          if ('refusal' in message) {
            throw new PictureRefusal(message.refusal);
          }

          if ('taken' in message) {
            const { pictures, ...taken } = message.taken;

            return {
              ...taken,
              pictures: pictures.map(({ data, mediaType }) => ({
                data: Buffer.from(data, 'base64'),
                mediaType,
              })),
            };
          }

          ({ browser } = message);
          browserSince = performance.now();
        }
      }

      return {
        answer: answer(),
        browserSince: () => browserSince,
        async end() {
          await program.dispose();
        },
      };
    },
  };
}

import { createContext, useContext, useEffect, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, ScrollArea, Typography, scrollMemoryOptOut } from '../../components';
import { expectScrollMemoryCoverage } from '../../testing';
import { AppShell } from '../shell/AppShell';
import { AppContent, AppWorkspace, AppWorkspaceBody } from './AppWorkspace';
import { defineSecondaryStack } from './SecondaryStack';
import {
  AppWorkspaceProvider,
  useRegisterPinnedSecondaryTab,
  useSecondaryNavigation,
} from './WorkspaceContext';
import { WorkspaceHeader } from './WorkspaceHeader';

/**
 * Real-Chromium contract of the Secondary scroll memory's explicit registration
 * (component-tree-and-scrolling.md, "Scroll memory registration"; secondary-navigation.md, "Root
 * tabs lifecycle"): the body and a nested registered list come back where they were left after a
 * tab switch, a nested opted-out scroller does not, content that arrives long after the panel
 * mounted (far beyond 30 frames) is still restored once it can hold the offset, and every vertical
 * scroller of the panel carries a registration or an opt-out (`expectScrollMemoryCoverage`).
 *
 * `Large` (cards: the number of cards, each with a horizontal code block) is the measurement
 * fixture for scroll cost probes: it has no play function.
 */

const viewports = {
  w1440: { name: '1440', styles: { width: '1440px', height: '900px' }, type: 'desktop' },
} as const;

const codeLines = Array.from(
  { length: 12 },
  (_, line) =>
    `const value${line} = compute(${'argument, '.repeat(14)}${line}); // a line wider than the panel`,
);

function Card({ index }: { index: number }) {
  return (
    <section className="grid gap-2" data-card={index}>
      <Typography as="h3" variant="title-sm">
        File {index + 1}
      </Typography>
      <ScrollArea aria-label={`Code ${index + 1}`} direction="horizontal" labelRole="group">
        <pre className="w-max px-3 py-2 text-body-sm">
          {codeLines.map((line, number) => (
            <div key={number}>
              {line.split(' ').map((word, position) => (
                <span key={position}>{word} </span>
              ))}
            </div>
          ))}
        </pre>
      </ScrollArea>
    </section>
  );
}

/** A screen whose body scrolls, with a nested registered file list and an opted-out note. */
function ChangesScreen({ cards }: { cards: number }) {
  return (
    <AppContent className="h-full w-full">
      <AppWorkspaceBody scroll="area" data-changes-body="true">
        <div className="grid gap-4">
          <ScrollArea
            aria-label="Files"
            className="h-40 rounded-composite border border-border-subtle"
            scrollMemoryId="files"
          >
            <ul className="grid gap-1 p-2" data-files-list="true">
              {Array.from({ length: 30 }, (_, index) => (
                <li key={index}>
                  <Typography variant="body-sm">file-{index + 1}.ts</Typography>
                </li>
              ))}
            </ul>
          </ScrollArea>
          <div
            className="h-20 overflow-y-auto rounded-composite border border-border-subtle p-2"
            data-note="true"
            {...scrollMemoryOptOut}
          >
            {Array.from({ length: 10 }, (_, index) => (
              <Typography key={index} variant="body-sm">
                Note line {index + 1}
              </Typography>
            ))}
          </div>
          {Array.from({ length: cards }, (_, index) => (
            <Card key={index} index={index} />
          ))}
        </div>
      </AppWorkspaceBody>
    </AppContent>
  );
}

/** Content that arrives ~1 s after the screen mounts (a slow request): far more than 30 frames. */
function SlowScreen() {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLoaded(true), 1000);

    return () => clearTimeout(timer);
  }, []);

  return (
    <AppContent className="h-full w-full">
      <AppWorkspaceBody scroll="area" data-slow-body="true">
        {loaded ? (
          <div className="grid gap-2">
            {Array.from({ length: 120 }, (_, index) => (
              <Typography key={index} variant="body-sm">
                Row {index + 1}
              </Typography>
            ))}
          </div>
        ) : (
          <Typography variant="body-sm">Loading…</Typography>
        )}
      </AppWorkspaceBody>
    </AppContent>
  );
}

/** The number of cards of the Changes screen (the story's `cards` arg). */
const CardsContext = createContext(40);

function ChangesPage() {
  return <ChangesScreen cards={useContext(CardsContext)} />;
}

const changesStack = defineSecondaryStack<Record<never, never>, string, { page: object }>({
  id: 'scroll-memory-changes',
  initial: 'page',
  tabLabel: () => 'Changes',
  useData: () => ({ status: 'ready', data: 'changes' }),
  screens: {
    page: { title: 'Changes', component: ChangesPage },
  },
});

const slowStack = defineSecondaryStack<Record<never, never>, string, { page: object }>({
  id: 'scroll-memory-slow',
  initial: 'page',
  tabLabel: () => 'Slow',
  useData: () => ({ status: 'ready', data: 'slow' }),
  screens: { page: { title: 'Slow', component: SlowScreen } },
});

function PrimaryContent() {
  const navigation = useSecondaryNavigation();

  return (
    <div className="grid justify-items-start gap-2 p-4">
      <Button onClick={() => void navigation.openTab(changesStack, {})} size="sm">
        Open changes
      </Button>
      <Button onClick={() => void navigation.openTab(slowStack, {})} size="sm">
        Open slow
      </Button>
    </div>
  );
}

function Workspace() {
  useRegisterPinnedSecondaryTab({ title: 'Context' });

  return (
    <div className="h-dvh">
      <AppShell navigation={<div className="p-4">Navigation</div>}>
        <AppWorkspace fit="available" split="dynamic">
          <AppWorkspace.Primary header={<WorkspaceHeader title="Conversation" />}>
            <PrimaryContent />
          </AppWorkspace.Primary>
          <AppWorkspace.Secondary header={<WorkspaceHeader title="Context" />}>
            <AppContent className="h-full w-full">
              <AppWorkspaceBody scroll="area">
                <Typography variant="body-sm">Pinned context content</Typography>
              </AppWorkspaceBody>
            </AppContent>
          </AppWorkspace.Secondary>
        </AppWorkspace>
      </AppShell>
    </div>
  );
}

const meta = {
  title: 'Nevo UI/Layout/Workspace/Secondary scroll memory',
  tags: ['contract', '!autodocs'],
  parameters: { layout: 'fullscreen', viewport: { options: viewports } },
  globals: { viewport: { value: 'w1440', isRotated: false } },
  args: { cards: 40 },
  render: ({ cards }: { cards: number }) => (
    <CardsContext.Provider value={cards}>
      <AppWorkspaceProvider>
        <Workspace />
      </AppWorkspaceProvider>
    </CardsContext.Provider>
  ),
} satisfies Meta<{ cards: number }>;
export default meta;
type Story = StoryObj<typeof meta>;

// --- Helpers ---------------------------------------------------------------------------------

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function waitFor<T>(
  read: () => T | null | false | undefined,
  message: string,
  frames = 120,
): Promise<T> {
  for (let attempt = 0; attempt < frames; attempt += 1) {
    const result = read();
    if (result) {
      return result;
    }

    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }

  throw new Error(message);
}

async function frames(count = 3) {
  for (let frame = 0; frame < count; frame += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

interface UserEvent {
  click: (element: Element) => Promise<void>;
}

const panel = () => document.querySelector<HTMLElement>('[data-scroll-memory-panel]');
const viewportIn = (selector: string) =>
  panel()?.querySelector<HTMLElement>(`${selector} .scroll-area-viewport`) ?? null;
const tabNamed = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (tab) => tab.querySelector('.sr-only')?.textContent === name,
  );
const buttonNamed = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === name,
  );

async function click(userEvent: UserEvent, element: Element | undefined, what: string) {
  assert(element, `${what} should render.`);
  await userEvent.click(element);
}

// --- Stories ---------------------------------------------------------------------------------

/** Body and nested registered list restored by id after a tab switch; the opted-out note is not. */
export const RestoresRegisteredContainers: Story = {
  play: async ({ userEvent }) => {
    await click(userEvent, buttonNamed('Open changes'), 'Open changes');
    const body = await waitFor(() => viewportIn('[data-changes-body]'), 'The Changes body shows.');
    const files = panel()!.querySelector<HTMLElement>('[data-scroll-memory="files"]');
    const note = panel()!.querySelector<HTMLElement>('[data-note]')!;
    assert(files, 'The file list shows.');
    expectScrollMemoryCoverage(panel()!);

    body.scrollTop = 1200;
    files.scrollTop = 200;
    note.scrollTop = 60;
    // The scroll events (which the memory records) are delivered with the next frame.
    await frames();

    await click(userEvent, tabNamed('Context'), 'The Context tab');
    await waitFor(() => !viewportIn('[data-changes-body]'), 'Changes unmounts.');
    await click(userEvent, tabNamed('Changes'), 'The Changes tab');

    const back = await waitFor(() => viewportIn('[data-changes-body]'), 'Changes shows again.');
    await waitFor(
      () => Math.abs(back.scrollTop - 1200) <= 1,
      `The body returns to 1200 (got ${back.scrollTop}).`,
    );
    const filesBack = panel()!.querySelector<HTMLElement>('[data-scroll-memory="files"]')!;
    assert(
      Math.abs(filesBack.scrollTop - 200) <= 1,
      `The list returns to 200 (got ${filesBack.scrollTop}).`,
    );
    const noteBack = panel()!.querySelector<HTMLElement>('[data-note]')!;
    assert(
      noteBack.scrollTop === 0,
      `The opted-out note opens at the top (got ${noteBack.scrollTop}).`,
    );
  },
};

/** Content arriving ~1 s (about 60 frames) after the screen mounts is restored once it can hold it. */
export const RestoresLateContent: Story = {
  play: async ({ userEvent }) => {
    await click(userEvent, buttonNamed('Open slow'), 'Open slow');
    const body = await waitFor(
      () => {
        const viewport = viewportIn('[data-slow-body]');

        return viewport && viewport.scrollHeight > viewport.clientHeight + 400 ? viewport : null;
      },
      'The slow content arrives.',
      240,
    );
    expectScrollMemoryCoverage(panel()!);
    body.scrollTop = 400;
    await frames();

    await click(userEvent, tabNamed('Context'), 'The Context tab');
    await waitFor(() => !viewportIn('[data-slow-body]'), 'Slow unmounts.');
    await click(userEvent, tabNamed('Slow'), 'The Slow tab');

    const back = await waitFor(() => viewportIn('[data-slow-body]'), 'Slow shows again.');
    const started = performance.now();
    await waitFor(
      () => Math.abs(back.scrollTop - 400) <= 1,
      `The late content is restored to 400 (got ${back.scrollTop}).`,
      240,
    );
    assert(
      performance.now() - started > 600,
      'The restore waited for the content, not for a frame count.',
    );
  },
};

/** Measurement fixture (no play): `?args=cards:600` for a large panel. */
export const Large: Story = {
  args: { cards: 400 },
  tags: ['!contract'],
};

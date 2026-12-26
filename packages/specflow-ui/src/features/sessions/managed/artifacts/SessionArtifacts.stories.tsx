import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { ApiError } from '../../../../api';
import { browserPage } from '../../../../test-support/browserPage';
import { settleViewport } from '../../../../test-support/viewportSettle.stories-support';
import { ManagedSession } from '../ManagedSession';
import { liveFixtureApi } from '../managedSession.liveFeed.stories-support';
import {
  readerScrollsTo,
  scrollOwnerSettled,
} from '../managedSession.scrollPosition.stories-support';
import { fixtureSessionId } from '../managedSession.stories-support';
import {
  Environment,
  NARROW_VIEWPORT,
  WIDE_VIEWPORT,
} from '../managedSession.storyHelpers.stories-support';
import {
  artifactFixtures,
  artifactsSessionApi,
  artifactsSnapshot,
  continuedSnapshot,
  phoneScreenFixtures,
  reference,
} from './sessionArtifacts.stories-support';

/**
 * The artifacts of a Session: in its answers, in the panel, one beside the conversation, and in the
 * Delete dialog.
 */
const meta = {
  title: 'SpecFlow/Screens/Managed Session/Artifacts',
  component: ManagedSession,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <Environment>
        <Story />
      </Environment>
    ),
  ],
  args: {
    sessionId: fixtureSessionId,
    owner: 'artifacts-story',
    api: artifactsSessionApi(),
    sessionContext: { scope: { kind: 'standalone' } },
  },
} satisfies Meta<typeof ManagedSession>;
export default meta;
type Story = StoryObj<typeof meta>;

const desktop = { globals: WIDE_VIEWPORT, tags: ['contract'] };
const phone = { globals: NARROW_VIEWPORT, tags: ['contract'] };

const activePanel = (canvasElement: HTMLElement) =>
  within(
    canvasElement.querySelector<HTMLElement>(
      '[data-workspace-surface="secondary"][data-workspace-active="true"]',
    ) ?? canvasElement.querySelector<HTMLElement>('[data-workspace-surface="secondary"]')!,
  );
/** The images and the diagrams of the answers have their heights. */
const shownArtifacts = (canvasElement: HTMLElement) =>
  waitFor(async () => {
    const images = [...canvasElement.querySelectorAll<HTMLImageElement>('[data-entry-id] img')];
    await expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      await expect(image).toBeVisible();
    }

    await expect(canvasElement.querySelector('[data-markdown-diagram="ready"]')).not.toBeNull();
  });

/**
 * The reader goes back to the end of the conversation, and it stands still there with everything the
 * answers show at its height. Until then it moves under the header and the Composer, and the
 * accessibility check that follows a play can meet a button they cover in passing. A play that
 * presses a button out of view has made the browser scroll up to it, which a person cannot do.
 */
const conversationAtRest = (canvasElement: HTMLElement) => {
  const scroller = canvasElement.querySelector<HTMLElement>('[data-session-scroller]')!;
  readerScrollsTo(scroller, scroller.scrollHeight);

  return waitFor(async () => {
    const place = () => [scroller.scrollTop, scroller.scrollHeight, scroller.clientWidth];
    const before = place();
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined))),
    );
    await expect(place()).toEqual(before);
    await expect(
      Math.abs(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop),
    ).toBeLessThan(1);
    await expect(canvasElement.querySelector('[data-entry-id] img.hidden')).toBeNull();
    await expect(
      canvasElement.querySelector(
        '[data-entry-id] [data-markdown-diagram]:not([data-markdown-diagram="ready"])',
      ),
    ).toBeNull();
    for (const block of canvasElement.querySelectorAll('[data-artifact-block]')) {
      await expect(block).not.toBeEmptyDOMElement();
      await expect(block.querySelector('.animate-spin')).toBeNull();
    }
  });
};

export const InAnAnswer: Story = {
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    await settleViewport();
    const canvas = within(canvasElement);
    await shownArtifacts(canvasElement);
    await expect(await canvas.findByText('Zalecam siatkę godzin')).toBeVisible();
    // Only an artifact with two versions names them; the older one leads to the newer message.
    const older = canvas.getByRole('button', { name: 'Pokaż wersję 2' });
    await expect(older.closest('p')).toHaveTextContent('Wersja 1·Pokaż wersję 2');
    await expect(canvas.queryAllByText(/^Wersja \d$/)).toHaveLength(2);
    await expect(canvas.getAllByRole('button', { name: /^Otwórz obok rozmowy: / })).toHaveLength(4);

    await userEvent.click(older);
    const [, newer] = canvas.getAllByRole('group', { name: 'Ekran rezerwacji sali' });
    await expect(newer).toHaveFocus();
    await conversationAtRest(canvasElement);
  },
};

export const InAnAnswerPhone: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    await settleViewport(390, 844);
    await shownArtifacts(canvasElement);
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole('button', { name: /^Otwórz obok rozmowy/ })).toBeNull();
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    await conversationAtRest(canvasElement);
  },
};

const continued = artifactsSessionApi(phoneScreenFixtures, continuedSnapshot());

/** The answers' two versions of the screen, and what covers the conversation around them. */
const versionsInView = (canvasElement: HTMLElement) => {
  const box = (element: Element) => element.getBoundingClientRect();
  const [older, newer] = within(canvasElement).getAllByRole('group', {
    name: 'Ekran rezerwacji sali',
  });
  const scroller = canvasElement.querySelector<HTMLElement>('[data-session-scroller]')!;
  const covered = parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;

  return {
    older: box(older!),
    newer: box(newer!),
    top: box(scroller).top + covered,
    bottom: box(canvasElement.querySelector('[data-composer-overlay]')!).top,
  };
};

const newerVersionWhole = (canvasElement: HTMLElement) =>
  waitFor(async () => {
    const { newer, top, bottom } = versionsInView(canvasElement);
    await expect(newer.top).toBeGreaterThanOrEqual(top);
    await expect(newer.bottom).toBeLessThanOrEqual(bottom);
  });

/**
 * "Show version 2" brings the whole newer answer above the Composer. Back in the panel then leaves
 * the conversation there, unless the person uses the keyboard and has to see where the focus is.
 */
export const NewerVersionInView: Story = {
  ...desktop,
  args: { api: continued, owner: 'artifacts-newer-story' },
  play: async ({ canvasElement }) => {
    // Real input: only that tells the browser whether the person uses the keyboard.
    const { userEvent: person } = await import('vitest/browser');
    const page = await browserPage();
    const press = (element: HTMLElement) => person.click(page.elementLocator(element));
    await settleViewport();
    await shownArtifacts(canvasElement);
    const canvas = within(canvasElement);
    const [opener] = canvas.getAllByRole('button', {
      name: 'Otwórz obok rozmowy: Ekran rezerwacji sali',
    });
    const back = () =>
      activePanel(canvasElement).findByRole('button', { name: 'Wróć do: Artefakty' });
    await press(opener!);
    await back();
    // The panel took its width; a scroll while it does counts as the layout's.
    await scrollOwnerSettled(canvasElement.querySelector<HTMLElement>('[data-session-scroller]')!);
    await press(
      canvasElement
        .querySelector<HTMLElement>('[data-artifact-block]')!
        .querySelector<HTMLElement>('p button')!,
    );
    await newerVersionWhole(canvasElement);

    await press(await back());
    await waitFor(() => expect(opener).toHaveFocus());
    await newerVersionWhole(canvasElement);
    await expect(versionsInView(canvasElement).older.bottom).toBeLessThan(0);

    await person.keyboard('{Enter}');
    const button = await back();
    await newerVersionWhole(canvasElement);
    button.focus();
    await person.keyboard('{Enter}');
    await waitFor(() => expect(opener).toHaveFocus());
    await waitFor(async () => {
      const { top, bottom } = versionsInView(canvasElement);
      const row = opener!.getBoundingClientRect();
      await expect(row.top).toBeGreaterThanOrEqual(top);
      await expect(row.bottom).toBeLessThanOrEqual(bottom);
    });
    await conversationAtRest(canvasElement);
  },
};

/** Between the floating buttons and the Composer; what does not fit there starts at its top. */
export const NewerVersionInViewPhone: Story = {
  ...phone,
  args: { api: continued, owner: 'artifacts-newer-phone-story' },
  play: async ({ canvasElement }) => {
    await settleViewport(390, 844);
    await shownArtifacts(canvasElement);
    const show = () =>
      userEvent.click(within(canvasElement).getByRole('button', { name: 'Pokaż wersję 2' }));
    await show();
    await newerVersionWhole(canvasElement);

    await settleViewport(390, 500);
    await show();
    await waitFor(async () => {
      const { newer, top, bottom } = versionsInView(canvasElement);
      await expect(newer.height).toBeGreaterThan(bottom - top);
      await expect(newer.top).toBeGreaterThanOrEqual(top);
      await expect(newer.top).toBeLessThan(top + 24);
    });
    await conversationAtRest(canvasElement);
  },
};

const unreadable = () => {
  const snapshot = artifactsSnapshot();
  const [request, answer] = snapshot.entries;
  snapshot.entries = [
    { ...request!, text: { text: `Porównaj z tym:\n\n${reference(2)}`, complete: true } },
    {
      ...answer!,
      text: {
        text: [
          'Tak wyglądał poprzedni ekran:',
          reference(0),
          'Nowy zachowuje jego układ.',
          '![Notatki](artifact:notes)',
        ].join('\n\n'),
        complete: true,
      },
    },
  ];

  return snapshot;
};

/** Missing or not allowed is one muted sentence. The owner's own message loads nothing. */
export const NotAvailable: Story = {
  ...desktop,
  args: { api: artifactsSessionApi(() => [], unreadable()) },
  play: async ({ canvasElement }) => {
    await settleViewport();
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('Artefakt „Ekran rezerwacji sali” nie jest dostępny.'),
    ).toBeVisible();
    await expect(canvas.getByText('Artefakt „Notatki” nie jest dostępny.')).toBeVisible();
    await expect(canvas.queryByText(/Porównanie wariantów wyboru godziny” nie jest/)).toBeNull();
    // Nothing to list: no section.
    await expect(activePanel(canvasElement).queryByText('Artefakty')).toBeNull();
    await conversationAtRest(canvasElement);
  },
};

/** The section, its list, one artifact a level deeper with its versions, and back. */
export const InThePanel: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    await settleViewport();
    const all = await activePanel(canvasElement).findByRole('button', { name: 'Artefakty 5' });
    const section = within(all.closest('section')!);
    await expect(section.getAllByRole('listitem')).toHaveLength(3);
    await expect(section.getByText('Wersja 2 · 14:45')).toBeVisible();
    await expect(all.closest('section')!.nextElementSibling).toHaveTextContent('Planowane obszary');

    await userEvent.click(all);
    const row = await activePanel(canvasElement).findByRole('button', { name: /^Plan piętra/ });
    await expect(row).toHaveTextContent('Wczoraj, 16:20 · z sesji „Katalog sal”');
    await userEvent.click(
      activePanel(canvasElement).getByRole('button', { name: /^Ekran rezerwacji sali/ }),
    );

    const panel = () => activePanel(canvasElement);
    await userEvent.click(await panel().findByRole('button', { name: 'Wersja 2' }));
    await userEvent.click(
      await within(document.body).findByRole('menuitemradio', { name: 'Wersja 1 · 14:12' }),
    );
    await expect(await panel().findByRole('button', { name: 'Wersja 1' })).toBeVisible();
    await userEvent.click(panel().getByRole('button', { name: 'Pokaż wersję 2' }));
    await expect(await panel().findByRole('button', { name: 'Wersja 2' })).toBeVisible();
    await expect(panel().queryByRole('button', { name: /^Pokaż wersję/ })).toBeNull();

    // Another one from the conversation changes the open tab and adds none.
    await userEvent.click(
      within(canvasElement).getByRole('button', {
        name: 'Otwórz obok rozmowy: Przebieg rezerwacji',
      }),
    );
    await expect(
      await panel().findByRole('heading', { name: 'Przebieg rezerwacji' }),
    ).toBeVisible();
    await expect(panel().getAllByRole('tab')).toHaveLength(2);
    await userEvent.click(panel().getByRole('button', { name: 'Wróć do: Artefakty' }));
    await expect(await panel().findByRole('button', { name: /^Plan piętra/ })).toBeVisible();
    await conversationAtRest(canvasElement);
  },
};

/** Opened from the answer while its tab was not open: the list is under it. */
export const BesideTheConversation: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    await settleViewport();
    await shownArtifacts(canvasElement);
    const [first] = within(canvasElement).getAllByRole('button', {
      name: 'Otwórz obok rozmowy: Ekran rezerwacji sali',
    });
    await userEvent.click(first!);
    const panel = () => activePanel(canvasElement);
    await expect(
      await panel().findByRole('heading', { name: 'Ekran rezerwacji sali' }),
    ).toBeVisible();
    await expect(await panel().findByRole('button', { name: 'Pokaż wersję 2' })).toBeVisible();
    await expect(panel().getByRole('button', { name: 'Wróć do: Artefakty' })).toBeVisible();
    await conversationAtRest(canvasElement);
  },
};

/** Context, all artifacts, the artifact: three steps, and Back goes through them. */
export const PhoneSteps: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    await settleViewport(390, 844);
    const step = () => activePanel(canvasElement);
    // At the bottom of the conversation the header steps aside; Context is in the floating menu.
    const page = within(document.body);
    await userEvent.click(await page.findByRole('button', { name: 'Więcej akcji' }));
    await userEvent.click(await page.findByRole('menuitem', { name: 'Kontekst' }));
    await userEvent.click(await step().findByRole('button', { name: 'Artefakty 5' }));
    await userEvent.click(await step().findByRole('button', { name: /^Ekran rezerwacji sali/ }));
    await expect(
      await step().findByRole('heading', { name: 'Ekran rezerwacji sali' }),
    ).toBeVisible();
    await expect(await step().findByRole('button', { name: 'Wersja 2' })).toBeVisible();

    const backTo = (name: string | RegExp) =>
      waitFor(() => expect(step().getByRole('button', { name })).toBeVisible());
    window.history.back();
    await backTo(/^Plan piętra/);
    window.history.back();
    await backTo('Artefakty 5');
  },
};

const withoutNewer = (() => {
  const snapshot = artifactsSnapshot();
  snapshot.entries = snapshot.entries.slice(0, 2);

  return artifactsSessionApi(artifactFixtures, snapshot);
})();

/** Opened as a step on a narrow window that then gets wide: the one Artifacts tab shows it. */
export const StepOnWiderWindow: Story = {
  ...phone,
  args: { api: withoutNewer, owner: 'artifacts-wider-story' },
  play: async ({ canvasElement }) => {
    await settleViewport(820, 1180);
    await shownArtifacts(canvasElement);
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Pokaż wersję 2' }));
    const panel = () => activePanel(canvasElement);
    // The panel itself is another element at another width.
    const heading = (name: string) =>
      waitFor(() => expect(panel().getByRole('heading', { name })).toBeVisible());
    await heading('Ekran rezerwacji sali');

    await settleViewport(1180, 820);
    const oneTab = () =>
      waitFor(() => expect(panel().getAllByRole('tab', { name: /Artefakty/ })).toHaveLength(1));
    await oneTab();
    await heading('Ekran rezerwacji sali');
    await expect(panel().getByRole('button', { name: 'Wróć do: Artefakty' })).toBeVisible();

    await userEvent.click(
      within(canvasElement).getByRole('button', {
        name: 'Otwórz obok rozmowy: Przebieg rezerwacji',
      }),
    );
    await heading('Przebieg rezerwacji');
    await oneTab();
    await conversationAtRest(canvasElement);
  },
};

const live = (() => {
  const snapshot = artifactsSnapshot();
  snapshot.entries = snapshot.entries.slice(0, 2);
  let published = false;
  const fixtures = () => {
    const [screen, ...others] = artifactFixtures();

    return [published ? screen! : { ...screen!, versions: [screen!.versions[0]!] }, ...others];
  };

  const session = liveFixtureApi(snapshot, { base: artifactsSessionApi(fixtures, snapshot) });

  return {
    ...session,
    reset: () => {
      published = false;
    },
    publish: () => {
      published = true;
      session.pushChange({
        kind: 'artifacts',
        changes: { artifactId: artifactFixtures()[0]!.artifact.artifactId },
      });
    },
  };
})();

/**
 * Published while the Session is open: the list is read again, and the older answer says so. Its
 * newer message is not here yet, so the link opens the version beside the conversation.
 */
export const PublishedLive: Story = {
  ...desktop,
  args: { api: live.api, owner: 'artifacts-live-story' },
  beforeEach: () => live.reset(),
  play: async ({ canvasElement }) => {
    await settleViewport();
    const canvas = within(canvasElement);
    await shownArtifacts(canvasElement);
    const row = await activePanel(canvasElement).findByRole('button', {
      name: /^Ekran rezerwacji sali/,
    });
    await expect(canvas.queryByText(/^Wersja/)).toBeNull();

    await live.watched();
    live.publish();
    await waitFor(() => expect(row).toHaveTextContent('Wersja 2 · 14:45'));
    await userEvent.click(await canvas.findByRole('button', { name: 'Pokaż wersję 2' }));
    await expect(
      await activePanel(canvasElement).findByRole('button', { name: 'Wersja 2' }),
    ).toBeVisible();
    await conversationAtRest(canvasElement);
  },
};

async function openDelete(canvasElement: HTMLElement) {
  await conversationAtRest(canvasElement);
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Więcej akcji' }));
  await userEvent.click(await within(document.body).findByRole('menuitem', { name: 'Usuń' }));

  return within(await within(document.body).findByRole('alertdialog'));
}

export const DeleteSession: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    await settleViewport();
    const dialog = await openDelete(canvasElement);
    await expect(
      await dialog.findByText(
        'Razem z sesją usuniesz jej 4 artefakty. Artefakt „Plan piętra” zostanie, bo pokazuje go też sesja „Katalog sal”.',
      ),
    ).toBeVisible();
  },
};

export const DeleteSessionPhone: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    await settleViewport(390, 844);
    const dialog = await openDelete(canvasElement);
    await expect(await dialog.findByText(/Razem z sesją usuniesz jej 4 artefakty/)).toBeVisible();
  },
};

/** An API whose reads fail until `works()`; `hold()` keeps the next ones waiting for it. */
function unreliable(read: 'list' | 'version') {
  const base = artifactsSessionApi();
  let state: 'fails' | 'works' | 'held' = 'fails';
  let release: (() => void)[] = [];
  const fail = () =>
    Promise.reject(
      new ApiError({
        kind: 'unavailable',
        operation: 'sessions',
        outcome: 'not-applied',
        retryable: true,
      }),
    );
  const answer = async <Result,>(result: () => Promise<Result>): Promise<Result> => {
    if (state === 'held') {
      await new Promise<void>((resolve) => release.push(resolve));
    }

    return state === 'works' ? result() : fail();
  };

  const artifacts = base.artifacts!;

  return {
    api: {
      ...base,
      artifacts: {
        ...artifacts,
        ...(read === 'list'
          ? { list: (sessionId: string) => answer(() => artifacts.list(sessionId)) }
          : {
              version: (sessionId: string, artifactId: string, version: number) =>
                answer(() => artifacts.version(sessionId, artifactId, version)),
            }),
      },
    },
    works: () => {
      state = 'works';
      release.forEach((resolve) => resolve());
      release = [];
    },
    hold: () => {
      state = 'held';
    },
    reset: () => {
      state = 'fails';
    },
  };
}

/** From the answer to the list under the artifact. */
async function listUnderArtifact(canvasElement: HTMLElement) {
  await shownArtifacts(canvasElement);
  const opener = within(canvasElement).getByRole('button', {
    name: 'Otwórz obok rozmowy: Przebieg rezerwacji',
  });
  await userEvent.click(opener);
  await userEvent.click(
    await activePanel(canvasElement).findByRole('button', { name: 'Wróć do: Artefakty' }),
  );
  // Back gives the focus to what opened the artifact, after the list is shown.
  await waitFor(() => expect(opener).toHaveFocus());
}

const listFails = unreliable('list');

/**
 * The list cannot be read: one line in Context and on the Artifacts tab, which stays while Retry
 * reads again. The Session is deleted without the count.
 */
export const ListNotRead: Story = {
  ...desktop,
  args: { api: listFails.api, owner: 'artifacts-list-fails-story' },
  beforeEach: () => listFails.reset(),
  play: async ({ canvasElement }) => {
    await settleViewport();
    const panel = () => activePanel(canvasElement);
    const failure = /Nie udało się wczytać artefaktów\./;
    await expect(await panel().findByText(failure)).toBeVisible();
    const dialog = await openDelete(canvasElement);
    await expect(dialog.queryByText(/artefakt/i)).toBeNull();
    await expect(dialog.getByRole('button', { name: 'Usuń' })).toBeEnabled();
    await userEvent.click(dialog.getByRole('button', { name: 'Anuluj' }));

    await listUnderArtifact(canvasElement);
    await expect(await panel().findByText(failure)).toBeVisible();
    const retry = panel().getByRole('button', { name: 'Spróbuj ponownie' });
    listFails.hold();
    await userEvent.click(retry);
    await expect(await panel().findByRole('status', { name: /^Ładowanie/ })).toBeVisible();
    await expect(panel().getByText(failure)).toBeVisible();
    await expect(retry).toHaveFocus();

    listFails.works();
    const row = await panel().findByRole('button', { name: /^Plan piętra/ });
    // The button went away: the list has its focus.
    await waitFor(() => expect(document.activeElement).toContainElement(row));
    await expect(document.body).not.toHaveFocus();
    await conversationAtRest(canvasElement);
  },
};

const listHeld = unreliable('list');

/** A slow list is rows still coming, never an empty panel. */
export const ListStillRead: Story = {
  ...desktop,
  args: { api: listHeld.api, owner: 'artifacts-list-held-story' },
  beforeEach: () => listHeld.hold(),
  play: async ({ canvasElement }) => {
    await settleViewport();
    await listUnderArtifact(canvasElement);
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll('[aria-busy="true"] [data-context-skeleton-row]'),
      ).toHaveLength(3),
    );
    await conversationAtRest(canvasElement);
  },
};

const versionFails = unreliable('version');

/** A read that failed for another reason than a missing artifact can be tried again. */
export const VersionNotRead: Story = {
  ...desktop,
  args: { api: versionFails.api, owner: 'artifacts-version-fails-story' },
  beforeEach: () => versionFails.reset(),
  play: async ({ canvasElement }) => {
    await settleViewport();
    const canvas = within(canvasElement);
    const diagram = within(await canvas.findByRole('group', { name: 'Przebieg rezerwacji' }));
    await expect(
      await diagram.findByText(/Nie udało się wczytać artefaktu „Przebieg rezerwacji”\./),
    ).toBeVisible();
    await expect(canvas.queryByText(/nie jest dostępny/)).toBeNull();

    versionFails.works();
    await userEvent.click(diagram.getByRole('button', { name: 'Spróbuj ponownie' }));
    await waitFor(() =>
      expect(canvasElement.querySelector('[data-markdown-diagram="ready"]')).toBeVisible(),
    );
    await expect(diagram.queryByText(/Nie udało się/)).toBeNull();
    await conversationAtRest(canvasElement);
  },
};

const withoutImages = artifactsSessionApi();

/** An image that does not load keeps its line, and the focus on Retry, while it is asked for again. */
export const ImageNotShown: Story = {
  ...desktop,
  args: {
    api: {
      ...withoutImages,
      artifacts: { ...withoutImages.artifacts!, contentUrl: () => 'data:image/png,none' },
    },
    owner: 'artifacts-image-fails-story',
  },
  play: async ({ canvasElement }) => {
    await settleViewport();
    const [image] = await within(canvasElement).findAllByRole('group', {
      name: 'Ekran rezerwacji sali',
    });
    const line = await within(image!).findByText(
      /Nie udało się wczytać artefaktu „Ekran rezerwacji sali”\./,
    );
    const retry = within(image!).getByRole('button', { name: 'Spróbuj ponownie' });
    await userEvent.click(retry);
    await waitFor(() => expect(within(image!).queryByRole('status')).toBeNull());
    await expect(line).toBeVisible();
    await expect(retry).toHaveFocus();
    await conversationAtRest(canvasElement);
  },
};

const writing = (() => {
  const snapshot = artifactsSnapshot();
  const [request, answer] = snapshot.entries;
  snapshot.entries = [request!];
  const { turnId } = request!;
  snapshot.activeTurn = {
    turnId,
    state: 'active',
    revision: 1,
    startedAt: new Date().toISOString(),
    mode: 'read-only',
  };
  snapshot.currentActivity = {
    kind: 'tool',
    turnId,
    label: 'publish_artifact',
    operation: 'publish',
    subject: 'Ekran rezerwacji sali',
  };
  const session = liveFixtureApi(snapshot, {
    base: artifactsSessionApi(artifactFixtures, snapshot),
  });

  return {
    ...session,
    write: (text: string, revision: number) =>
      session.push({ ...answer!, revision, text: { text, complete: true } }),
  };
})();

/** While the agent publishes and writes: the live line, and never half of a reference. */
export const BeingWritten: Story = {
  ...desktop,
  args: { api: writing.api, owner: 'artifacts-writing-story' },
  play: async ({ canvasElement }) => {
    await settleViewport();
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('Publikuje artefakt · Ekran rezerwacji sali'),
    ).toBeVisible();

    await writing.watched();
    const text = `Godziny stoją w siatce:\n\n${reference(0)}`;
    writing.write(text.slice(0, -20), 1);
    await expect(await canvas.findByText('Godziny stoją w siatce:')).toBeVisible();
    await expect(canvas.queryByText(/!\[/)).toBeNull();
    writing.write(text, 2);
    await expect(await canvas.findByRole('img', { name: 'Ekran rezerwacji sali' })).toBeVisible();
    await conversationAtRest(canvasElement);
  },
};

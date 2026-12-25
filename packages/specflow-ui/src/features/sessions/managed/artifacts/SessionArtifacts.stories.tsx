import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { settleViewport } from '../../../../test-support/viewportSettle.stories-support';
import { ManagedSession } from '../ManagedSession';
import { liveFixtureApi } from '../managedSession.liveFeed.stories-support';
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
  },
};

async function openDelete(canvasElement: HTMLElement) {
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

const withoutList = artifactsSessionApi();

/** The list cannot be read: one line in the panel, and the Session is deleted without the count. */
export const ListNotRead: Story = {
  ...desktop,
  args: {
    api: {
      ...withoutList,
      artifacts: {
        ...withoutList.artifacts!,
        list: () => Promise.reject(new Error('The list is not read')),
      },
    },
  },
  play: async ({ canvasElement }) => {
    await settleViewport();
    await expect(
      await activePanel(canvasElement).findByText(/Nie udało się wczytać artefaktów\./),
    ).toBeVisible();
    const dialog = await openDelete(canvasElement);
    await expect(dialog.queryByText(/artefakt/i)).toBeNull();
    await expect(dialog.getByRole('button', { name: 'Usuń' })).toBeEnabled();
  },
};

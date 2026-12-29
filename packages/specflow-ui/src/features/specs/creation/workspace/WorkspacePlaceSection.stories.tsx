import { useEffect, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { browserPage } from '../../../../test-support/browserPage';
import { expect, waitFor, within } from 'storybook/test';
import { TooltipProvider } from '@nevo/ui';
import { WorkspacePlaceSection, type WorkspacePlaceSectionHandle } from './WorkspacePlaceSection';
import { useAnnouncer } from '../../../../shared/a11y/useAnnouncer';
import { buildCreateTarget } from './model/createRequest';
import {
  initialWorkspaceChoice,
  type WorkspaceChoice,
  type WorkspaceOptionsState,
} from './model/workspaceChoice';
import { problems } from './model/workspaceValidation';
import {
  createOptionsFixture,
  workspaceIds,
  type OptionsVariant,
} from '../options/creationOptions.stories-support';
import { polishText } from '../../../../i18n/testing';
import { withLocale } from '../../../../i18n/StoryLocalization';

/**
 * Presentation contract of the workspace section without any network: the options reach the
 * section as plain state (the same `DemoCreateOptions` the Runtime serves), the choice is owned by
 * the story harness exactly as the creation form owns it.
 */
function Harness({
  variant = 'default',
  status = 'ready',
  initial = {},
  locked = false,
  refreshing = false,
  refreshFailed = false,
  branchConflict,
  slugConflict,
  title = 'Limity płatności',
}: {
  slugConflict?: string;
  title?: string;
  variant?: OptionsVariant;
  status?: WorkspaceOptionsState['status'];
  initial?: Partial<WorkspaceChoice>;
  locked?: boolean;
  refreshing?: boolean;
  refreshFailed?: boolean;
  branchConflict?: string;
}) {
  const [choice, setChoice] = useState<WorkspaceChoice>({ ...initialWorkspaceChoice, ...initial });
  const { announce, region } = useAnnouncer();
  const handle = useRef<WorkspacePlaceSectionHandle>(null);
  // The owner flags a refused typed field after the form was submitted; the story does it on mount.
  useEffect(() => {
    if (branchConflict) {
      handle.current?.focusField('branch');
    } else if (slugConflict) {
      handle.current?.focusField('slug');
    }
  }, [branchConflict, slugConflict]);
  const options = createOptionsFixture(variant);
  const state: WorkspaceOptionsState = status === 'ready' ? { status, options } : { status };

  return (
    <TooltipProvider>
      <div className="@container w-full" style={{ maxWidth: 1100, margin: '0 auto' }}>
        <form onSubmit={(event) => event.preventDefault()} className="grid gap-4 p-4">
          <WorkspacePlaceSection
            headingId="workspace-heading"
            title={title}
            state={state}
            refreshing={refreshing}
            refreshFailed={refreshFailed}
            choice={choice}
            update={setChoice}
            locked={locked}
            onRefresh={() => announce('Opcje odświeżone.')}
            onAnnounce={announce}
            conflicts={{
              ...(branchConflict ? { branch: { value: branchConflict, reason: 'exists' } } : {}),
              ...(slugConflict ? { slug: { value: slugConflict } } : {}),
            }}
            handleRef={handle}
          />
          {region}
          <div
            role="note"
            className="break-all text-body-sm"
            aria-label="Żądanie"
            data-problems={problems(choice, options, title)
              .map((entry) => polishText(entry))
              .join('|')}
          >
            {JSON.stringify(buildCreateTarget(choice, options, title) ?? null)}
          </div>
        </form>
      </div>
    </TooltipProvider>
  );
}

const meta = {
  decorators: [withLocale('pl')],
  title: 'SpecFlow/Features/Workspace Selection',
  component: Harness,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Harness>;
export default meta;
type Story = StoryObj<typeof meta>;
type Play = NonNullable<Story['play']>;
type Context = Parameters<Play>[0];

const request = (canvas: Context['canvas']) => canvas.getByLabelText('Żądanie').textContent;
const summary = (canvas: Context['canvas']) =>
  canvas.getByRole('group', { name: 'Podsumowanie środowiska pracy' });
/**
 * Sizes the story viewport and waits until the window really has that size: the resize reaches the
 * story's window asynchronously, and a Radix Select closes its list on any window resize, so a late
 * resize (also one left over from the previous story) would close a list the story just opened.
 */
async function settle(width: number, height = 900) {
  await (await browserPage()).viewport(width, height);
  await waitFor(() => {
    if (window.innerWidth !== width || window.innerHeight !== height) {
      throw new Error(
        `Viewport ${window.innerWidth}x${window.innerHeight}, not ${width}x${height}`,
      );
    }
  });
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

/** Close an open Combobox list and wait for it to unmount, so no overlay state leaks into the next story. */
async function closeList(userEvent: Context['userEvent']) {
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(within(document.body).queryByRole('listbox')).not.toBeInTheDocument());
}

async function expectNoOverflow(width: number) {
  await settle(width);
  const culprits = [...document.querySelectorAll('body *')]
    .filter((element) => element.getBoundingClientRect().right > width + 1)
    .map((element) => `${element.tagName}.${String(element.className).slice(0, 50)}`);
  await expect(culprits.slice(0, 5), `overflow at ${width}`).toEqual([]);
}

/** One decision row of a new workspace: its label, its value (or field) and its one action. */
const row = (canvas: Context['canvas'], name: string) =>
  within(summary(canvas)).getByRole('group', { name });
const rowValue = row;
/** One column starts with the settings' summary: opens the rows. */
const openSettings = async (canvas: Context['canvas'], userEvent: Context['userEvent']) =>
  userEvent.click(await canvas.findByRole('button', { name: 'Zmień ustawienia' }));
/** Presses the one action of a decision row ("Zmień" or "Przywróć domyślne"). */
async function rowAction(
  canvas: Context['canvas'],
  userEvent: Context['userEvent'],
  name: 'Zacznij od' | 'Merge do' | 'Nazwa brancha',
  label: 'Zmień' | 'Przywróć domyślne' = 'Zmień',
) {
  await userEvent.click(
    within(row(canvas, name)).getByRole('button', { name: `${label}: ${name}` }),
  );
}

const tiles = (canvas: Context['canvas']) =>
  ['Nowe środowisko pracy', 'Bieżący katalog', 'Istniejące środowisko pracy'].map((name) =>
    canvas.getByRole('radio', { name }),
  ) as [HTMLElement, HTMLElement, HTMLElement];
const label = (element: HTMLElement) => element.closest('label')!;

export const Default: Story = {
  argTypes: {
    variant: {
      control: 'select',
      options: [
        'default',
        'base-config-unusable',
        'base-config-fallback',
        'git-disabled',
        'git-unavailable',
        'membership-mismatch',
        'no-linked',
        'linked-none-selectable',
        'none-available',
        'no-integration-target',
        'target-dirty',
        'platform-dirty',
        'primary-dirty',
        'primary-other-branch',
        'pin-drift',
        'primary-detached',
        'head-base',
        'head-base-no-branch',
        'many-workspaces',
        'managed-false',
        'long-names',
        'no-selectable-targets',
        'commits',
        'protected-primary',
        'not-allowed-primary',
        'protected-all-linked',
        'new-branch-protected',
        'git-policy-invalid',
      ],
    },
    status: { control: 'inline-radio', options: ['ready', 'loading', 'error', 'forbidden'] },
    locked: { control: 'boolean' },
    refreshing: { control: 'boolean' },
    refreshFailed: { control: 'boolean' },
    title: { control: 'text' },
  },
};

export const DefaultNewWorkspace: Story = {
  tags: ['contract'],
  play: async ({ canvas }) => {
    const [fresh, main, existing] = tiles(canvas);
    await expect(fresh).toBeChecked();
    await expect(main).not.toBeChecked();
    await expect(existing).not.toBeChecked();
    // Order of the group is Nowy -> Główny -> Istniejący and the badge recommends the first.
    await expect(canvas.getByRole('radiogroup', { name: 'Miejsce pracy' })).toBeVisible();
    await expect(canvas.getByText('Zalecane')).toBeVisible();
    await expect(canvas.getByText('3 dostępne')).toBeVisible();
    // The tile owns the "new branch + worktree" statement; the summary only labels defaults.
    await expect(summary(canvas)).toHaveTextContent('Ustawienia domyślne');
    await expect(summary(canvas)).not.toHaveTextContent('Powstanie nowy branch');
    // Three decision rows, each with its value and one quiet action, and no switch.
    for (const name of ['Zacznij od', 'Merge do', 'Nazwa brancha'] as const) {
      await expect(within(row(canvas, name)).getByRole('button')).toHaveTextContent('Zmień');
    }

    await expect(canvas.queryByRole('switch')).toBeNull();
    await expect(rowValue(canvas, 'Zacznij od')).toHaveTextContent('develop');
    await expect(rowValue(canvas, 'Merge do')).toHaveTextContent('acme-app develop');
    await expect(rowValue(canvas, 'Nazwa brancha')).toHaveTextContent('feature/limity-platnosci');
    // The worktree folder is one quiet, truncated line with the full path as its tooltip.
    const folder = within(summary(canvas)).getByTitle('/work/acme-app-worktrees');
    await expect(getComputedStyle(folder).textOverflow).toBe('ellipsis');
    // Default request: nothing but the kind; no baseRef, branch or target is hard-coded.
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
    // The summary comes after the whole radio group, also in the DOM.
    const group = canvas.getByRole('radiogroup');
    await expect(
      group.compareDocumentPosition(summary(canvas)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await expect(group.contains(summary(canvas))).toBe(false);
  },
};

export const BranchIconsAreDecorative: Story = {
  tags: ['contract'],
  play: async ({ canvas }) => {
    const value = canvas.getAllByText('develop')[0]!;
    await expect(/monospace/i.test(getComputedStyle(value).fontFamily)).toBe(true);
    const icon = value.parentElement!.querySelector('svg')!;
    await expect(icon).toHaveAttribute('aria-hidden', 'true');
    await expect(value.parentElement!.textContent).toBe('develop');
  },
};

export const MainWorkspace: Story = {
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Bieżący katalog' }));
    await expect(summary(canvas)).toHaveTextContent(
      'Specyfikacja powstanie w bieżącym katalogu, bez nowego brancha, worktree ani przełączania brancha.',
    );
    await expect(canvas.queryByRole('group', { name: 'Zacznij od' })).not.toBeInTheDocument();
    await expect(request(canvas)).toBe('null');
  },
};

export const MainWorkspaceDirty: Story = {
  args: { variant: 'primary-dirty', initial: { tile: 'main' } },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(summary(canvas)).toHaveTextContent('Katalog ma zmiany niezapisane w commicie.');
    await expect(canvas.getAllByText('zmiany')[0]).toBeVisible();
  },
};

export const ExistingWorkspace: Story = {
  tags: ['contract'],
  // DS gap: the select placeholder colour is below 4.5:1 on the summary surface.
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Istniejące środowisko pracy' }));
    await expect(canvas.getByRole('radio', { name: 'Istniejące środowisko pracy' })).toBeChecked();
    // Nothing is preselected: Create stays blocked and no target is built yet.
    await expect(request(canvas)).toBe('null');
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute(
      'data-problems',
      'Wybierz środowisko pracy.',
    );
    await expect(canvas.getByRole('combobox', { name: 'Środowisko pracy' })).toHaveTextContent(
      'Wybierz środowisko pracy',
    );
  },
};

export const ExistingWorkspaceSelection: Story = {
  args: { initial: { tile: 'existing' } },
  tags: ['contract'],
  // The open listbox has no focused item yet (axe: scrollable region without focusable content).
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await expect(request(canvas)).toBe('null');
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute(
      'data-problems',
      'Wybierz środowisko pracy.',
    );
    await userEvent.click(canvas.getByRole('combobox', { name: 'Środowisko pracy' }));
    const list = within(document.body);
    // Every linked workspace is listed with its state; blocked ones stay reachable with a reason.
    const platform = await list.findByRole('option', { name: /feature\/platform/ });
    await expect(platform).toHaveTextContent('2 specyfikacje');
    const dirty = list.getByRole('option', { name: /feature\/payments/ });
    await expect(dirty).toHaveTextContent('Ma zmiany niezapisane w commicie');
    // The Engine gives detached and unavailable workspaces no branch, so both read the same.
    const [detached, unavailable] = list.getAllByRole('option', { name: /Środowisko bez brancha/ });
    await expect(detached).toHaveAttribute('aria-disabled', 'true');
    await expect(detached).toHaveTextContent('Nie wybrano brancha (detached HEAD)');
    await expect(unavailable).toHaveAttribute('aria-disabled', 'true');
    await expect(unavailable).toHaveTextContent('Katalog niedostępny');
    await userEvent.click(detached!);
    await expect(canvas.getByLabelText('Żądanie')).toHaveTextContent('null');
    await userEvent.click(platform);
    await expect(summary(canvas)).not.toHaveTextContent('Specyfikacja dołączy do');
    await expect(summary(canvas)).toHaveTextContent(
      '2 istniejące specyfikacje używają już tego środowiska pracy. Zmiany i historia Git będą wspólne.',
    );
    await expect(request(canvas)).toBe(
      JSON.stringify({ kind: 'existing', workspaceId: workspaceIds.platform }),
    );
    // The trigger keeps one line: only the branch, never the count or reason.
    await expect(canvas.getByRole('combobox', { name: 'Środowisko pracy' })).toHaveTextContent(
      'feature/platform',
    );
  },
};

export const ExistingPinnedTargetIsShownAsFixedAtCreation: Story = {
  args: { initial: { tile: 'existing', existingWorkspaceId: workspaceIds.payments } },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    // Only the workspace's own pin counts, shown as the pinned branch, with no control to change it.
    await expect(summary(canvas)).toHaveTextContent(
      'Merguje do środowiska na develop, ustalone przy tworzeniu tego środowiska.',
    );
    await expect(summary(canvas)).not.toHaveTextContent('Cel projektu');
    await expect(within(summary(canvas)).queryByRole('switch')).toBeNull();
    await expect(summary(canvas)).not.toHaveTextContent('Środowisko docelowe');
  },
};

export const ExistingWithoutPinShowsTheProjectTargetOnly: Story = {
  args: { initial: { tile: 'existing', existingWorkspaceId: workspaceIds.platform } },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    await expect(summary(canvas)).toHaveTextContent('Cel projektu: develop');
    await expect(summary(canvas)).not.toHaveTextContent('Merguje do');
  },
};

export const ExistingWithoutAnyTargetSaysSo: Story = {
  args: {
    variant: 'no-integration-target',
    initial: { tile: 'existing', existingWorkspaceId: workspaceIds.platform },
  },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    await expect(summary(canvas)).toHaveTextContent("Cel merge'a nie jest ustawiony w projekcie.");
  },
};

export const ExistingPinThatDriftedIsFlagged: Story = {
  args: {
    variant: 'pin-drift',
    initial: { tile: 'existing', existingWorkspaceId: workspaceIds.payments },
  },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    await expect(summary(canvas)).toHaveTextContent(
      'Merguje do środowiska na release/1.3, ustalone przy tworzeniu tego środowiska.',
    );
    await expect(summary(canvas)).toHaveTextContent('zmieniło branch od czasu przypięcia');
  },
};

export const ExistingPinWithUnavailableTargetIsFlagged: Story = {
  args: {
    variant: 'primary-dirty',
    initial: { tile: 'existing', existingWorkspaceId: workspaceIds.payments },
  },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    await expect(summary(canvas)).toHaveTextContent('Merguje do środowiska na develop');
    await expect(summary(canvas)).toHaveTextContent('Środowisko docelowe nie jest teraz dostępne');
  },
};

export const ExistingManagedFalseAndMany: Story = {
  args: { variant: 'many-workspaces', initial: { tile: 'existing' } },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    // Own the viewport: the story must not depend on what an earlier story left behind.
    await settle(1440);
    await expect(canvas.getByText('11 dostępnych')).toBeVisible();
    // More than eight options: a searchable Combobox instead of a Select.
    const input = canvas.getByRole('combobox', { name: 'Środowisko pracy' });
    await expect(input.tagName).toBe('INPUT');
    await userEvent.click(canvas.getByRole('button', { name: /Pokaż opcje/ }));
    await expect(await within(document.body).findAllByRole('option')).toHaveLength(13);
    await userEvent.type(input, 'zzz-nic');
    // The list fades in; wait for it to be actually visible instead of racing the animation.
    const empty = await within(document.body).findByText('Brak wyników');
    await waitFor(() => expect(empty).toBeVisible());
    await closeList(userEvent);
  },
};

export const ExistingOutsideNevo: Story = {
  args: { variant: 'managed-false', initial: { tile: 'existing' } },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    // Own the viewport first (a pending resize closes the list), then open the list and wait until
    // it is open: the option is read from an open list, not from a click that may not have landed.
    await settle(1440);
    const trigger = canvas.getByRole('combobox', { name: 'Środowisko pracy' });
    await userEvent.click(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'));
    const option = await within(document.body).findByRole('option', { name: /architecture/ });
    await expect(option).toHaveTextContent('Poza Nevo');
    await closeList(userEvent);
  },
};

export const RowsShowTheirValuesUntilChanged: Story = {
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    // Collapsed: values only, no field, no switch, no nested disclosure.
    await expect(within(summary(canvas)).queryByRole('textbox')).toBeNull();
    await expect(within(summary(canvas)).queryByRole('combobox')).toBeNull();
    await expect(canvas.queryByRole('switch')).not.toBeInTheDocument();
    // Changing the branch name reveals its two fields at once, without further switches.
    await rowAction(canvas, userEvent, 'Nazwa brancha');
    await expect(within(summary(canvas)).getAllByRole('textbox')).toHaveLength(2);
    await expect(canvas.queryByRole('switch')).not.toBeInTheDocument();
    // Every row action is the same quiet button, never a pressed toggle.
    const actions = (['Zacznij od', 'Merge do', 'Nazwa brancha'] as const).map((name) =>
      within(row(canvas, name)).getByRole('button', { name: /^(Zmień|Przywróć domyślne): / }),
    );
    await expect(new Set(actions.map((action) => action.className)).size).toBe(1);
    for (const action of actions) {
      await expect(action).not.toHaveAttribute('aria-pressed');
      await expect(action).not.toHaveAttribute('aria-expanded');
    }

    await rowAction(canvas, userEvent, 'Nazwa brancha', 'Przywróć domyślne');
    await expect(within(summary(canvas)).queryByRole('textbox')).toBeNull();
  },
};

export const RowActionsStartFromTheDefaults: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');

    // Change prefills the effective default: nothing is an override until it differs.
    await rowAction(canvas, userEvent, 'Nazwa brancha');
    const branch = canvas.getByRole('textbox', { name: 'Nazwa nowego brancha' });
    await expect(branch).toHaveValue('feature/limity-platnosci');
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
    await userEvent.clear(branch);
    await userEvent.type(branch, 'feature/payments-v2');
    await expect(request(canvas)).toBe('{"kind":"new-worktree","branch":"feature/payments-v2"}');
    await expect(summary(canvas)).toHaveTextContent('Zmienione ustawienia (1): nazwa');

    await rowAction(canvas, userEvent, 'Merge do');
    // The default target workspace is preselected: no "choose" empty state.
    await expect(canvas.getByRole('combobox', { name: 'Merge do' })).toHaveTextContent('develop');
    await expect(request(canvas)).toBe('{"kind":"new-worktree","branch":"feature/payments-v2"}');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Merge do' }));
    await userEvent.click(
      await within(document.body).findByRole('option', { name: /spec\/architecture/ }),
    );
    await expect(request(canvas)).toBe(
      JSON.stringify({
        kind: 'new-worktree',
        branch: 'feature/payments-v2',
        integrationTargetWorkspaceId: workspaceIds.architecture,
      }),
    );
    await expect(rowValue(canvas, 'Merge do')).toHaveTextContent('architecture spec/architecture');
    // Restore default restores the default and removes the fields.
    await rowAction(canvas, userEvent, 'Nazwa brancha', 'Przywróć domyślne');
    await expect(request(canvas)).toBe(
      JSON.stringify({
        kind: 'new-worktree',
        integrationTargetWorkspaceId: workspaceIds.architecture,
      }),
    );
    await rowAction(canvas, userEvent, 'Nazwa brancha');
    await expect(canvas.getByRole('textbox', { name: 'Nazwa nowego brancha' })).toHaveValue(
      'feature/limity-platnosci',
    );
  },
};

export const SlugFollowsTheTitleUntilEditedAndIsValidated: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Nazwa brancha');
    const slug = canvas.getByRole('textbox', { name: 'Slug' });
    await expect(slug).toHaveValue('limity-platnosci');
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
    await userEvent.clear(slug);
    await userEvent.type(slug, 'moj-slug');
    // The branch row of the summary follows the typed slug; the slug itself is a top-level request field.
    await expect(rowValue(canvas, 'Nazwa brancha')).toHaveTextContent('feature/moj-slug');
    await expect(summary(canvas)).toHaveTextContent('Zmienione ustawienia (1): slug');
    await userEvent.clear(slug);
    await userEvent.type(slug, 'Zły Slug');
    await expect(slug).toHaveAttribute('aria-invalid', 'true');
    await expect(
      canvas.getByText(/Użyj małych liter, cyfr i pojedynczych myślników/),
    ).toBeVisible();
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute(
      'data-problems',
      'Użyj małych liter, cyfr i pojedynczych myślników, na przykład limity-platnosci.',
    );
  },
};

export const CorrectingAProblemInOneColumnKeepsTheField: Story = {
  args: { initial: { slug: { on: true, value: 'Zły Slug', edited: true } } },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await settle(390);
    try {
      // The problem alone opened the rows; solving it must not close them under the owner's hands.
      const slug = canvas.getByRole('textbox', { name: 'Slug' });
      await userEvent.clear(slug);
      await userEvent.type(slug, 'dobry-slug');
      await expect(slug).toBeVisible();
      await expect(slug).toHaveFocus();
      await expect(slug).toHaveValue('dobry-slug');
      await expect(canvas.getByRole('button', { name: 'Ukryj ustawienia' })).toBeVisible();
    } finally {
      await settle(1200);
    }
  },
};

export const MovingBetweenTilesKeepsAndHidesSettings: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Nazwa brancha');
    await userEvent.clear(canvas.getByRole('textbox', { name: 'Nazwa nowego brancha' }));
    await userEvent.type(
      canvas.getByRole('textbox', { name: 'Nazwa nowego brancha' }),
      'feature/keep',
    );
    await userEvent.click(canvas.getByRole('radio', { name: 'Bieżący katalog' }));
    await expect(request(canvas)).toBe('null');
    await expect(
      canvas.queryByRole('textbox', { name: 'Nazwa nowego brancha' }),
    ).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('radio', { name: 'Nowe środowisko pracy' }));
    // Same disclosure state and value as before; no silent change of the others.
    await expect(canvas.getByRole('textbox', { name: 'Nazwa nowego brancha' })).toHaveValue(
      'feature/keep',
    );
    await expect(request(canvas)).toBe('{"kind":"new-worktree","branch":"feature/keep"}');
  },
};

export const BaseSuggestionAcceptMovesFocusAndAnnounces: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Zacznij od');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Zacznij od' }));
    await userEvent.click(
      await within(document.body).findByRole('option', { name: /feature\/platform/ }),
    );
    // Changing the base alone never changes the target.
    await expect(request(canvas)).toBe(
      '{"kind":"new-worktree","baseRef":"refs/heads/feature/platform"}',
    );
    await expect(canvas.getByText(/Chcesz później zmergować zmiany z powrotem do/)).toBeVisible();
    // Q9: short labels, so no button needs to truncate or reach into the DS Button internals.
    await expect(
      canvas.getByRole('button', { name: "Ustaw cel merge'a" }).scrollWidth,
    ).toBeLessThanOrEqual(canvas.getByRole('button', { name: "Ustaw cel merge'a" }).clientWidth);
    await userEvent.click(canvas.getByRole('button', { name: "Ustaw cel merge'a" }));
    await waitFor(() => expect(canvas.getByRole('combobox', { name: 'Merge do' })).toHaveFocus());
    await expect(
      canvas.getByText("Cel merge'a ustawiony na feature/platform.", {
        selector: '[role="status"]',
      }),
    ).toBeInTheDocument();
    await expect(request(canvas)).toBe(
      JSON.stringify({
        kind: 'new-worktree',
        baseRef: 'refs/heads/feature/platform',
        integrationTargetWorkspaceId: workspaceIds.platform,
      }),
    );
    await expect(canvas.queryByText(/Chcesz później zmergować/)).not.toBeInTheDocument();
  },
};

export const BaseSuggestionDeclineKeepsTarget: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Zacznij od');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Zacznij od' }));
    await userEvent.click(
      await within(document.body).findByRole('option', { name: /feature\/platform/ }),
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Zostaw bez zmian' }));
    await waitFor(() => expect(canvas.getByRole('combobox', { name: 'Zacznij od' })).toHaveFocus());
    await expect(
      canvas.getByText("Cel merge'a pozostaje bez zmian: develop.", {
        selector: '[role="status"]',
      }),
    ).toBeInTheDocument();
    await expect(request(canvas)).toBe(
      '{"kind":"new-worktree","baseRef":"refs/heads/feature/platform"}',
    );
  },
};

export const BaseSuggestionForDirtyWorkspaceExplains: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Zacznij od');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Zacznij od' }));
    await userEvent.click(
      await within(document.body).findByRole('option', { name: /feature\/payments/ }),
    );
    await expect(canvas.getByText(/Nie zaproponujemy merge'a z powrotem do/)).toBeVisible();
    await expect(canvas.queryByRole('button', { name: /Tak, scal/ })).not.toBeInTheDocument();
  },
};

export const TargetListNeverEqualsBaseList: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Zacznij od');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Zacznij od' }));
    const bases = (await within(document.body).findAllByRole('option')).map((o) => o.textContent);
    await expect(bases.some((text) => text?.includes('release/1.4'))).toBe(true);
    await userEvent.keyboard('{Escape}');
    await rowAction(canvas, userEvent, 'Merge do');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Merge do' }));
    const targets = await within(document.body).findAllByRole('option');
    await expect(targets.some((o) => o.textContent?.includes('release/1.4'))).toBe(false);
    const dirty = targets.find((o) => o.textContent?.includes('feature/payments'))!;
    await expect(dirty).toHaveAttribute('aria-disabled', 'true');
    await expect(dirty).toHaveTextContent(
      "Niezapisane zmiany: zapisz je w commicie lub zrób stash przed merge'em do tego środowiska",
    );
    // Selecting a blocked target does nothing: the preselected defaults stay.
    const before = request(canvas);
    await userEvent.click(dirty);
    await expect(request(canvas)).toBe(before);
    await expect(request(canvas)).not.toContain(workspaceIds.payments);
  },
};

export const UnavailableTargetsStayReadableUnderTheField: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Merge do');
    const hint = canvas.getByText(/Niedostępne jako cel:/);
    await expect(hint).toHaveTextContent(
      "payments feature/payments – ma niezapisane zmiany (zapisz je w commicie lub zrób stash przed merge'em do tego środowiska)",
    );
    await expect(canvas.getByText(/Nic nie zostanie teraz zmergowane/)).toBeVisible();
    await expect(
      canvas.getByRole('combobox', { name: 'Merge do' }).getAttribute('aria-describedby'),
    ).toBeTruthy();
  },
};

export const TargetRowWithoutAnyTargetSaysWhy: Story = {
  args: { variant: 'no-selectable-targets' },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    // Nothing to choose from: no action, the reason is said on the row at full strength.
    await expect(within(row(canvas, 'Merge do')).queryByRole('button')).toBeNull();
    await expect(
      within(row(canvas, 'Merge do')).getByText(
        'Brak środowisk pracy, do których można zmergować.',
      ),
    ).toBeVisible();
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
  },
};

export const CustomNameValidation: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Nazwa brancha');
    const input = canvas.getByRole('textbox', { name: 'Nazwa nowego brancha' });
    await userEvent.clear(input);
    await userEvent.type(input, 'bad name');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(canvas.getByText(/niedozwolone znaki/)).toBeVisible();
    await userEvent.clear(input);
    await userEvent.type(input, 'feature/platform');
    await expect(
      canvas.getByText('Branch o tej nazwie już istnieje. Wpisz inną nazwę.'),
    ).toBeVisible();
    await userEvent.clear(input);
    await userEvent.type(input, 'feature/ok');
    await expect(input).not.toHaveAttribute('aria-invalid', 'true');
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute('data-problems', '');
  },
};

export const ServerNameConflictFocusesTheField: Story = {
  args: {
    branchConflict: 'feature/payments-v2',
    initial: {
      tile: 'new',
      branch: { on: true, name: 'feature/payments-v2', edited: true },
    },
  },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    const input = canvas.getByRole('textbox', { name: 'Nazwa nowego brancha' });
    await waitFor(() => expect(input).toHaveFocus());
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(
      canvas.getByText('Branch o tej nazwie już istnieje. Wpisz inną nazwę.'),
    ).toBeVisible();
  },
};

export const ServerSlugConflictFocusesTheSlugField: Story = {
  tags: ['contract'],
  args: {
    slugConflict: 'moj-slug',
    initial: {
      tile: 'new',
      slug: { on: true, value: 'moj-slug', edited: true },
    },
  },
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    const input = canvas.getByRole('textbox', { name: 'Slug' });
    await waitFor(() => expect(input).toHaveFocus());
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(
      canvas.getByText('Specyfikacja z takim slugiem już istnieje. Wpisz inny.'),
    ).toBeVisible();
  },
};

export const StaleRememberedValueIsFlaggedOnReturn: Story = {
  args: {
    initial: {
      tile: 'main',
      base: { on: true, ref: 'refs/heads/feature/removed' },
      existingWorkspaceId: workspaceIds.spike,
    },
  },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    // While inactive the stale values neither block Create nor reach the request.
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute('data-problems', '');
    await userEvent.click(canvas.getByRole('radio', { name: 'Nowe środowisko pracy' }));
    await expect(
      canvas.getByText('Wybrana wcześniej wartość nie jest już dostępna.', {
        selector: '[role="status"]',
      }),
    ).toBeInTheDocument();
    await expect(canvas.getByText(/Ten branch nie jest już dostępny/)).toBeVisible();
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute(
      'data-problems',
      'Ten branch nie jest już dostępny. Wybierz inny albo użyj „Przywróć domyślne”.',
    );
    await userEvent.click(canvas.getByRole('radio', { name: 'Istniejące środowisko pracy' }));
    await expect(canvas.getByText('To środowisko pracy nie jest już dostępne.')).toBeVisible();
  },
};

export const KeyboardArrowsMoveThroughTilesInOrder: Story = {
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    const [fresh, main, existing] = tiles(canvas);
    fresh.focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(main).toHaveFocus();
    await expect(main).toBeChecked();
    await userEvent.keyboard('{ArrowDown}');
    await expect(existing).toHaveFocus();
    await expect(existing).toBeChecked();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(main).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(fresh).toHaveFocus();
    await expect(fresh).toBeChecked();
  },
};

export const UnavailableTileIsReachableAndReadable: Story = {
  args: { variant: 'git-disabled' },
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    const [fresh, main] = tiles(canvas);
    await expect(fresh).toHaveAttribute('aria-disabled', 'true');
    await expect(fresh).not.toBeDisabled();
    await expect(main).toBeChecked();
    // The reason is the visible description, connected to the radio.
    const reason = canvas.getByText('Git jest wyłączony w konfiguracji projektu.');
    await expect(reason).toBeVisible();
    await expect(fresh.getAttribute('aria-describedby')).toBe(reason.id);
    main.focus();
    await userEvent.keyboard('{ArrowLeft}');
    await expect(fresh).toHaveFocus();
    await userEvent.keyboard(' ');
    // Reachable but never chosen: the selection stays on the main workspace.
    await userEvent.click(label(fresh));
    await expect(main).toBeChecked();
    await expect(fresh).not.toBeChecked();
    await expect(request(canvas)).toBe('null');
  },
};

export const GitUnavailable: Story = {
  args: { variant: 'git-unavailable' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Git jest teraz niedostępny.')).toBeVisible();
    await expect(canvas.getByRole('radio', { name: 'Bieżący katalog' })).toBeChecked();
  },
};

export const MembershipMismatch: Story = {
  args: { variant: 'membership-mismatch' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText('Ten katalog nie należy do repozytorium projektu.'),
    ).toBeVisible();
  },
};

export const NoLinkedWorkspaces: Story = {
  args: { variant: 'no-linked' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Brak innych środowisk pracy w projekcie.')).toBeVisible();
    await expect(
      canvas.getByRole('radio', { name: 'Istniejące środowisko pracy' }),
    ).toHaveAttribute('aria-disabled', 'true');
  },
};

export const LinkedWorkspacesNoneSelectable: Story = {
  args: { variant: 'linked-none-selectable' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Żadne środowisko pracy nie jest teraz dostępne.')).toBeVisible();
  },
};

export const NothingAvailable: Story = {
  args: { variant: 'none-available' },
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByRole('alert', { name: undefined })).toHaveTextContent(
      'Nie można teraz utworzyć specyfikacji w żadnym miejscu',
    );
    for (const tile of tiles(canvas)) {
      await expect(tile).toHaveAttribute('aria-disabled', 'true');
      await expect(tile).not.toBeChecked();
    }

    await expect(canvas.queryByRole('group', { name: 'Podsumowanie środowiska pracy' })).toBeNull();
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute(
      'data-problems',
      'Brak dostępnego środowiska pracy.',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Odśwież opcje' }));
    await expect(
      canvas.getByText('Opcje odświeżone.', { selector: '[role="status"]' }),
    ).toBeInTheDocument();
  },
};

export const PrimaryDetached: Story = {
  args: { variant: 'primary-detached' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText('W bieżącym katalogu nie wybrano brancha (detached HEAD).'),
    ).toBeVisible();
    await expect(summary(canvas)).toHaveTextContent('Aktualny commit bieżącego katalogu');
  },
};

export const HeadBaseWithAndWithoutBranch: Story = {
  args: { variant: 'head-base' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(rowValue(canvas, 'Zacznij od')).toHaveTextContent('develop');
    await expect(summary(canvas)).not.toHaveTextContent('(develop)');
  },
};
export const HeadBaseWithoutBranch: Story = {
  args: { variant: 'head-base-no-branch' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(summary(canvas)).toHaveTextContent('Aktualny commit bieżącego katalogu');
    await expect(summary(canvas)).not.toHaveTextContent('(develop)');
    await expect(summary(canvas)).toHaveTextContent('Nie skonfigurowano celu projektu');
  },
};

export const IntegrationTargetNotConfigured: Story = {
  args: { variant: 'no-integration-target' },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    // A quiet note on the Merge row, not a separate warning under everything.
    await expect(rowValue(canvas, 'Merge do')).toHaveTextContent('Nie ustawiono');
    await expect(summary(canvas)).toHaveTextContent(
      'Nie skonfigurowano celu projektu, więc zamknięcie pracy będzie go wymagać. Tworzenie nie jest blokowane.',
    );
    // It does not block Create and does not invent main or develop.
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute('data-problems', '');
    await expect(within(row(canvas, 'Merge do')).getByRole('button')).toBeEnabled();
  },
};

export const ProjectTargetHeldOnlyByALinkedWorkspaceIsNotAvailable: Story = {
  args: { variant: 'primary-other-branch' },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    // A linked workspace sits on develop, but the default target is realised by the primary one.
    await expect(rowValue(canvas, 'Merge do')).toHaveTextContent('Niedostępne');
    await expect(summary(canvas)).toHaveTextContent(
      'Cel projektu develop nie jest wybrany w bieżącym katalogu, który jest na branchu release/1.4.',
    );
    await expect(summary(canvas)).toHaveTextContent('Tworzenie nie jest blokowane.');
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute('data-problems', '');
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
    await rowAction(canvas, userEvent, 'Merge do');
    // No default target exists, so nothing is preselected (and nothing is sent) until a real pick.
    await expect(canvas.getByRole('combobox', { name: 'Merge do' })).toHaveTextContent(
      'Wybierz środowisko pracy',
    );
  },
};

export const ConfiguredTargetHasUnsavedChanges: Story = {
  args: { variant: 'target-dirty' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(rowValue(canvas, 'Merge do')).toHaveTextContent('acme-app develop');
    await expect(summary(canvas)).toHaveTextContent(
      "To środowisko pracy ma niezapisane zmiany. Specyfikację nadal możesz utworzyć; zapisz je w commicie lub zrób stash przed merge'em do niego.",
    );
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute('data-problems', '');
  },
};

export const Loading: Story = {
  args: { status: 'loading' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('heading', { name: 'Miejsce pracy' })).toBeVisible();
    await expect(canvas.queryByRole('radio')).not.toBeInTheDocument();
    await expect(canvas.getByLabelText('Żądanie')).toBeInTheDocument();
  },
};

export const OptionsError: Story = {
  args: { status: 'error' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('alert')).toHaveTextContent(
      'Nie udało się wczytać opcji środowiska pracy',
    );
    await expect(canvas.getByRole('button', { name: 'Spróbuj ponownie' })).toBeVisible();
  },
};

export const Forbidden: Story = {
  args: { status: 'forbidden' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('alert')).toHaveTextContent(
      'Nie masz uprawnień do tworzenia specyfikacji',
    );
    await expect(canvas.queryByRole('radio')).not.toBeInTheDocument();
  },
};

export const Refreshing: Story = {
  args: { refreshing: true },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText('Odświeżamy opcje…', { selector: '[role="status"]' }),
    ).toBeVisible();
    // Content stays while refreshing.
    await expect(canvas.getByRole('radio', { name: 'Nowe środowisko pracy' })).toBeChecked();
  },
};

export const LockedWhileCreating: Story = {
  args: { locked: true, initial: { tile: 'new' } },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas }) => {
    for (const tile of tiles(canvas)) {
      await expect(tile).toBeDisabled();
    }

    for (const control of within(summary(canvas)).getAllByRole('button')) {
      await expect(control).toBeDisabled();
    }
  },
};

export const LongNamesWrapWithoutOverflow: Story = {
  args: { variant: 'long-names', initial: { tile: 'new' } },
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Zacznij od');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Zacznij od' }));
    await userEvent.click(
      await within(document.body).findByRole('option', { name: /very-long-descriptive/ }),
    );
    for (const width of [320, 390, 1440]) {
      await expectNoOverflow(width);
    }
  },
};

export const ResponsiveColumnsAndNoOverflow: Story = {
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    const original = { width: window.innerWidth, height: window.innerHeight };
    const rects = () =>
      tiles(canvas).map((tile) => label(tile).getBoundingClientRect()) as [
        DOMRect,
        DOMRect,
        DOMRect,
      ];
    const expectLocalDetails = async (sideBySide: boolean) => {
      const group = canvas.getByRole('radiogroup', { name: 'Miejsce pracy' });
      const places = tiles(canvas);
      const selected = places.findIndex((tile) => (tile as HTMLInputElement).checked);
      const chosen = label(places[selected]!).getBoundingClientRect();
      const following = places[selected + 1];
      const details = summary(canvas);
      const choices = group.getBoundingClientRect();
      const selectedDetails = details.getBoundingClientRect();
      // One local decision group in reading order, not two independent form streams.
      await expect(
        group.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      if (sideBySide) {
        await expect(selectedDetails.left).toBeGreaterThanOrEqual(choices.right);
        await expect(Math.abs(selectedDetails.top - choices.top)).toBeLessThan(1);
      } else {
        // One column: directly under the selected tile, before the tiles that follow it.
        await expect(selectedDetails.top).toBeGreaterThanOrEqual(chosen.bottom);
        await expect(selectedDetails.left).toBeGreaterThanOrEqual(chosen.left);
        if (following) {
          await expect(selectedDetails.bottom).toBeLessThanOrEqual(
            label(following).getBoundingClientRect().top,
          );
        }
      }
    };

    try {
      for (const width of [320, 390, 600, 768, 884, 1024, 1440, 2560]) {
        await expectNoOverflow(width);
        const [a, b, c] = rects();
        // Choices stay a vertical list. Only choice → consequence changes from below to beside.
        await expect(b.top).toBeGreaterThan(a.bottom - 1);
        await expect(c.top).toBeGreaterThan(b.bottom - 1);
        await expect(Math.abs(a.left - c.left)).toBeLessThan(1);
        await expect(Math.abs(a.width - c.width)).toBeLessThan(1);
        await expectLocalDetails(width >= 1024);
      }

      // Changing the selected mode keeps its actual configuration in that same local region.
      for (const width of [390, 1024]) {
        await settle(width);
        await userEvent.click(tiles(canvas)[1]);
        await expect(summary(canvas)).toHaveTextContent(
          'bez nowego brancha, worktree ani przełączania brancha',
        );
        await expectLocalDetails(width >= 1024);
        await userEvent.click(tiles(canvas)[2]);
        await expect(
          within(summary(canvas)).getByRole('combobox', { name: 'Środowisko pracy' }),
        ).toBeVisible();
        await expectLocalDetails(width >= 1024);
        await userEvent.click(tiles(canvas)[0]);
        await expect(summary(canvas)).toHaveTextContent('feature/limity-platnosci');
        await expectLocalDetails(width >= 1024);
      }

      // The wide column stops at the standard content width.
      await settle(2560);
      await expect(
        document.querySelector('form')!.getBoundingClientRect().width,
      ).toBeLessThanOrEqual(1101);
      // Editing remains inside the local configuration column.
      await settle(1440);
      await userEventOpen(canvas);
    } finally {
      await settle(original.width, original.height);
    }
  },
};
async function userEventOpen(canvas: Context['canvas']) {
  within(row(canvas, 'Nazwa brancha'))
    .getByRole('button', { name: 'Zmień: Nazwa brancha' })
    .click();
  const input = await canvas.findByRole('textbox', { name: 'Nazwa nowego brancha' });
  const field = input.closest('.field')!;
  const rows = row(canvas, 'Nazwa brancha').parentElement!;
  // The label, value, edit action and expanded field all stay in this section's details column.
  const details = summary(canvas).getBoundingClientRect();
  await expect(rows.getBoundingClientRect().width).toBeLessThanOrEqual(details.width + 1);
  await expect(field.getBoundingClientRect().left).toBeGreaterThanOrEqual(details.left);
  await expect(field.getBoundingClientRect().right).toBeLessThanOrEqual(details.right + 1);
  await expect(input.getBoundingClientRect().right).toBeLessThanOrEqual(
    field.getBoundingClientRect().right + 1,
  );
  await expect(field.getBoundingClientRect().width).toBeLessThan(
    rows.getBoundingClientRect().width,
  );
}

/* Review fixes (REVIEW-UX F-03/F-06/F-07/F-08/F-10/F-13, REVIEW-QUALITY Q9/Q10). */
const brokenWords = (root: Element) => {
  const broken: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? '';
    for (const match of text.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
      if (lines.size > 1) {
        broken.push(match[0]);
      }
    }
  }

  return broken;
};

export const TargetChangePrefillsTheDefaultTargetAndOnlyADifferentPickIsSent: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Merge do');
    // On: the default target workspace is preselected, no empty state, nothing sent yet.
    await expect(canvas.getByRole('combobox', { name: 'Merge do' })).toHaveTextContent('develop');
    await expect(canvas.queryByText('Wybierz środowisko pracy')).toBeNull();
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute('data-problems', '');
    // The helper says what an explicit choice means.
    await expect(canvas.getByText(/przypina cel przy tworzeniu/)).toBeVisible();
    await userEvent.click(canvas.getByRole('combobox', { name: 'Merge do' }));
    await userEvent.click(
      await within(document.body).findByRole('option', { name: /feature\/platform/ }),
    );
    await expect(request(canvas)).toBe(
      JSON.stringify({ kind: 'new-worktree', integrationTargetWorkspaceId: workspaceIds.platform }),
    );
    await expect(rowValue(canvas, 'Merge do')).toHaveTextContent('platform feature/platform');
    // Restore default restores the default and sends nothing.
    await rowAction(canvas, userEvent, 'Merge do', 'Przywróć domyślne');
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
    await expect(rowValue(canvas, 'Merge do')).toHaveTextContent('acme-app develop');
  },
};

export const ChangingTheBasePrefillsTheEffectiveDefault: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Zacznij od');
    // F-08: never an empty select; the default is what the user starts from, and it is not an override.
    await expect(canvas.getByRole('combobox', { name: 'Zacznij od' })).toHaveTextContent('develop');
    await expect(canvas.getByRole('combobox', { name: 'Zacznij od' })).not.toHaveTextContent(
      'refs/heads/',
    );
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
    await userEvent.click(canvas.getByRole('combobox', { name: 'Zacznij od' }));
    // The options list full refs (`refs/heads/release/1.4`); people see and pick the branch name.
    const release = await within(document.body).findByRole('option', { name: 'release/1.4' });
    const listed = within(document.body).getAllByRole('option');
    await expect(listed.some((o) => o.textContent?.includes('refs/heads/'))).toBe(false);
    await userEvent.click(release);
    await expect(request(canvas)).toBe(
      '{"kind":"new-worktree","baseRef":"refs/heads/release/1.4"}',
    );
    // Restore default restores the default: changing again starts from it, not from the discarded pick.
    await rowAction(canvas, userEvent, 'Zacznij od', 'Przywróć domyślne');
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
    await rowAction(canvas, userEvent, 'Zacznij od');
    await expect(canvas.getByRole('combobox', { name: 'Zacznij od' })).toHaveTextContent('develop');
  },
};

export const EnablingBaseWithoutAnyDefaultStaysBlockedUntilChosen: Story = {
  tags: ['contract'],
  args: { variant: 'head-base-no-branch' },
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Zacznij od');
    await expect(canvas.getByRole('combobox', { name: 'Zacznij od' })).toHaveTextContent(
      'Wybierz branch',
    );
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute(
      'data-problems',
      'Wybierz branch początkowy albo użyj „Przywróć domyślne”.',
    );
  },
};

export const RowsKeepWordsWholeAt320: Story = {
  tags: ['contract'],
  args: {
    initial: {
      base: { on: true, ref: 'refs/heads/feature/platform' },
      branch: {
        on: true,
        name: 'feature/a-fairly-long-custom-branch-name-for-narrow-screens',
        edited: true,
      },
    },
  },
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await settle(320);
    await openSettings(canvas, userEvent);
    for (const width of [320, 360, 390]) {
      await settle(width);
      // F-03: the label of the changed settings and every row action stay whole words.
      await expect(brokenWords(canvas.getByText(/Zmienione ustawienia/))).toEqual([]);
      for (const name of ['Zacznij od', 'Merge do', 'Nazwa brancha'] as const) {
        const action = within(row(canvas, name)).getByRole('button', {
          name: /^(Zmień|Przywróć domyślne): /,
        });
        await expect(brokenWords(action)).toEqual([]);
        await expect(action.scrollWidth).toBeLessThanOrEqual(action.clientWidth + 1);
      }
    }

    // F-10: no stray separator (the list is joined the Polish way).
    await expect(canvas.getByText('Zmienione ustawienia (2): baza i nazwa')).toBeVisible();
    await expectNoOverflow(320);
  },
};

export const DefaultSettingsLabel: Story = {
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(within(summary(canvas)).getByText('Ustawienia domyślne')).toBeVisible();
  },
};

export const BranchIconStaysOnTheFirstLineOfAWrappingValue: Story = {
  tags: ['contract'],
  args: {
    initial: {
      branch: { on: true, name: `feature/${'a-very-long-segment-'.repeat(6)}end`, edited: true },
    },
  },
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await settle(320);
    await openSettings(canvas, userEvent);
    const value = within(summary(canvas)).getByText(/^feature\/a-very-long-segment/);
    const icon = value.parentElement!.firstElementChild as HTMLElement;
    await expect(value.getBoundingClientRect().height).toBeGreaterThan(30);
    const first = (() => {
      const range = document.createRange();
      range.selectNodeContents(value);

      return [...range.getClientRects()].sort((a, b) => a.top - b.top)[0]!;
    })();
    const iconBox = icon.getBoundingClientRect();
    // F-13: the icon is centred on the first line, not on the whole multi-line value.
    await expect(
      Math.abs(iconBox.top + iconBox.height / 2 - (first.top + first.height / 2)),
    ).toBeLessThan(3);
  },
};

export const StructuralBranchNameErrorNamesTheRule: Story = {
  tags: ['contract'],
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await rowAction(canvas, userEvent, 'Nazwa brancha');
    const input = canvas.getByRole('textbox', { name: 'Nazwa nowego brancha' });
    await userEvent.clear(input);
    await userEvent.type(input, 'feature//x');
    // F-07: all characters are legal, so the "illegal characters" message would be wrong.
    await expect(canvas.getByText(/niedozwolony układ/)).toBeVisible();
    await expect(canvas.queryByText(/niedozwolone znaki/)).toBeNull();
  },
};

export const OutsideNevoIsExplained: Story = {
  tags: ['contract'],
  args: { variant: 'managed-false', initial: { tile: 'existing' } },
  parameters: { a11y: { test: 'off' } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('combobox', { name: 'Środowisko pracy' }));
    const option = await within(document.body).findByRole('option', { name: /architecture/ });
    await expect(option).toHaveTextContent('Poza Nevo');
    await expect(option).toHaveTextContent('Nie zarządza nim Nevo');
    await userEvent.click(option);
    // F-06: only what is known (managed = false), stated once the workspace is chosen.
    await expect(summary(canvas)).toHaveTextContent(
      'To środowisko pracy zostało dodane poza Nevo i nie jest przez nie zarządzane.',
    );
  },
};

export const LoadingPlaceholdersAreTileShaped: Story = {
  tags: ['contract'],
  args: { status: 'loading' },
  play: async ({ canvas }) => {
    await settle(1440);
    const busy = canvas
      .getByRole('heading', { name: 'Miejsce pracy' })
      .closest('section')!
      .querySelector('[aria-busy=true]')!;
    const tilesLoading = [...busy.querySelectorAll<HTMLElement>(':scope > div:first-child > div')];
    await expect(tilesLoading).toHaveLength(3);
    const heights = tilesLoading.map((tile) => tile.getBoundingClientRect().height);
    // Q10: heights come from the content (text-line placeholders in the tile padding).
    await expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(1);
    await expect(heights[0]).toBeGreaterThan(80);
    await expectNoOverflow(320);
  },
};

export const FailedRefreshKeepsTheOptionsAndSaysSo: Story = {
  tags: ['contract'],
  args: { refreshFailed: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('alert')).toHaveTextContent('Nie udało się odświeżyć opcji');
    await expect(canvas.getByRole('radio', { name: 'Nowe środowisko pracy' })).toBeChecked();
  },
};

export const CommitNoteRefersToTheBranchAbove: Story = {
  args: { variant: 'commits' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(rowValue(canvas, 'Nazwa brancha')).toHaveTextContent('feature/limity-platnosci');
    await expect(summary(canvas)).toHaveTextContent(
      'Pliki specyfikacji trafią w commicie na ten branch.',
    );
    // The branch is not repeated inside the sentence.
    await expect(summary(canvas)).not.toHaveTextContent('na branchu feature/limity-platnosci');
  },
};

export const GitOffHasNoCommitRowAndNoProtectionText: Story = {
  args: { variant: 'default' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(within(summary(canvas)).queryByText(/trafią w commicie/)).toBeNull();
    await expect(canvas.queryByText(/chronion/)).toBeNull();
    await expect(canvas.queryByRole('button', { name: 'Użyj nowego środowiska pracy' })).toBeNull();
  },
};

export const CommitNoteOfTheCurrentFolderAndAnExistingWorkspace: Story = {
  args: { variant: 'commits', initial: { tile: 'main' } },
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    await expect(summary(canvas)).toHaveTextContent(
      'Pliki specyfikacji trafią w commicie na ten branch.',
    );
    await userEvent.click(label(tiles(canvas)[2]));
    await userEvent.click(canvas.getByRole('combobox', { name: 'Środowisko pracy' }));
    await userEvent.click(await within(document.body).findByRole('option', { name: /platform/ }));
    await expect(summary(canvas)).toHaveTextContent(
      'Pliki specyfikacji trafią w commicie na ten branch.',
    );
  },
};

export const ProtectedCurrentFolderIsDisabledAndSuggestsANewWorkspace: Story = {
  args: { variant: 'protected-primary', initial: { tile: 'existing' } },
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    const [fresh, main, existing] = tiles(canvas);
    await expect(main).toHaveAttribute('aria-disabled', 'true');
    await expect(
      canvas.getByText(
        'Branch main jest chroniony: Nevo nie tworzy tam commitów. Utwórz specyfikację w nowym środowisku pracy.',
      ),
    ).toBeVisible();
    await expect(existing).toBeChecked();
    // One click leads to the way out.
    await userEvent.click(canvas.getByRole('button', { name: 'Użyj nowego środowiska pracy' }));
    await expect(fresh).toBeChecked();
    await expect(canvas.queryByRole('button', { name: 'Użyj nowego środowiska pracy' })).toBeNull();
  },
};

export const ProtectedCurrentFolderNeverBecomesTheDefault: Story = {
  args: { variant: 'protected-primary' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    const [fresh, main] = tiles(canvas);
    await expect(fresh).toBeChecked();
    await expect(main).not.toBeChecked();
    await expect(request(canvas)).toBe('{"kind":"new-worktree"}');
  },
};

export const BranchOutsideTheAllowedListIsDisabled: Story = {
  args: { variant: 'not-allowed-primary', initial: { tile: 'existing' } },
  tags: ['contract'],
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/nie jest na liście branchy, na których Nevo może zapisywać zmiany/),
    ).toBeVisible();
  },
};

export const AllLinkedWorkspacesProtected: Story = {
  args: { variant: 'protected-all-linked' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    const [, , existing] = tiles(canvas);
    await expect(existing).toHaveAttribute('aria-disabled', 'true');
    await expect(
      canvas.getByText(/Wszystkie pozostałe środowiska pracy są na chronionych branchach/),
    ).toBeVisible();
  },
};

export const GeneratedBranchIsProtectedSoOwnNameIsRequired: Story = {
  args: { variant: 'new-branch-protected' },
  parameters: { a11y: { test: 'off' } },
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    // The tile stays selectable; the problem is named before submit and blocks Create.
    await expect(tiles(canvas)[0]).toBeChecked();
    await expect(rowValue(canvas, 'Nazwa brancha')).toHaveTextContent(
      'Wygenerowany branch release/limity-platnosci jest chroniony',
    );
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute(
      'data-problems',
      expect.stringContaining('Wygenerowany branch release/limity-platnosci jest chroniony'),
    );
    // A typed name that is protected as well is flagged at the field.
    await rowAction(canvas, userEvent, 'Nazwa brancha');
    const input = canvas.getByRole('textbox', { name: 'Nazwa nowego brancha' });
    await userEvent.clear(input);
    await userEvent.type(input, 'release/hotfix');
    // The state commit after the last keystroke is asynchronous: wait on the condition, not on time.
    await expect(await canvas.findByText(/Ten branch jest chroniony/)).toBeVisible();
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
    // A name outside the protected ones frees the form and is the one sent.
    await userEvent.clear(input);
    await userEvent.type(input, 'feature/hotfix');
    await waitFor(() => expect(canvas.queryByText(/jest chroniona/)).toBeNull());
    await waitFor(() =>
      expect(canvas.getByLabelText('Żądanie')).toHaveAttribute('data-problems', ''),
    );
    await waitFor(() =>
      expect(request(canvas)).toBe('{"kind":"new-worktree","branch":"feature/hotfix"}'),
    );
  },
};

export const InvalidGitConfigurationDisablesOnlyTheNewWorkspace: Story = {
  args: { variant: 'git-policy-invalid' },
  tags: ['contract'],
  play: async ({ canvas }) => {
    const [fresh, main, existing] = tiles(canvas);
    await expect(fresh).toHaveAttribute('aria-disabled', 'true');
    await expect(
      canvas.getByText('Konfiguracja Git projektu jest nieprawidłowa. Sprawdź .nevo/config.yaml.'),
    ).toBeVisible();
    await expect(main).toBeChecked();
    await expect(existing).not.toHaveAttribute('aria-disabled', 'true');
  },
};

/** No committed configuration is suitable: the source row explains the required action. */
export const BaseConfigurationUnusable: Story = {
  tags: ['contract'],
  args: { variant: 'base-config-unusable' },
  play: async ({ canvas, userEvent }) => {
    const base = row(canvas, 'Zacznij od');
    await expect(
      within(base).getByText(
        'Nie można utworzyć nowego środowiska. Żaden branch nie ma poprawnych ustawień SpecFlow.',
      ),
    ).toBeInTheDocument();
    await expect(within(document.body).queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(within(base).getByRole('button', { name: 'Jak to naprawić?' }));
    const panel = await within(document.body).findByRole('dialog');
    await expect(
      within(panel).queryByText(
        'Nie można utworzyć nowego środowiska. Żaden branch nie ma poprawnych ustawień SpecFlow.',
      ),
    ).not.toBeInTheDocument();
    await expect(within(panel).getByText(/brakuje sekcji runtime/)).toBeVisible();
    await expect(within(panel).getByRole('heading', { name: 'Co to oznacza' })).toBeVisible();
    await expect(within(panel).getByRole('heading', { name: 'Co zrobić' })).toBeVisible();
    await expect(within(panel).getByText(/Nowe środowisko powstaje z wersji/)).toBeVisible();
    await expect(panel).not.toHaveTextContent('Wybierz inną');
    await expect(within(panel).getByText(/^Popraw \.nevo\/config\.yaml/)).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(within(base).getByRole('button', { name: 'Jak to naprawić?' })).toHaveFocus(),
    );
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute(
      'data-problems',
      expect.stringContaining('Nie można utworzyć nowego środowiska'),
    );
    await rowAction(canvas, userEvent, 'Zacznij od');
    await userEvent.click(within(row(canvas, 'Zacznij od')).getByRole('combobox'));
    await waitFor(() => expect(within(document.body).getByText('Niedostępne')).toBeVisible());
    const options = within(document.body).getAllByRole('option');
    for (const option of options) {
      await expect(option).toHaveAttribute('aria-disabled', 'true');
      await expect(
        within(option).getByText(
          /Brak ustawień SpecFlow|Brak sekcji runtime|Niepoprawny YAML|Ustawienia nie są plikiem/,
        ),
      ).toBeVisible();
      await expect(option).not.toHaveTextContent(/Wybierz inną|commit|\.nevo\/config/);
    }

    await closeList(userEvent);
  },
};

export const BaseConfigurationFallback: Story = {
  tags: ['contract'],
  args: { variant: 'base-config-fallback' },
  play: async ({ canvas, userEvent }) => {
    await expect(within(row(canvas, 'Zacznij od')).getByText('develop')).toBeInTheDocument();
    await expect(canvas.getByLabelText('Żądanie')).toHaveTextContent(
      '"baseRef":"refs/heads/develop"',
    );
    await expect(canvas.getByLabelText('Żądanie')).toHaveAttribute('data-problems', '');
    const originalRequest = request(canvas);
    await rowAction(canvas, userEvent, 'Zacznij od');
    const picker = within(row(canvas, 'Zacznij od')).getByRole('combobox');
    await userEvent.click(picker);
    const unavailable = await within(document.body).findByRole('option', {
      name: /feature\/unconfigured/,
    });
    await expect(unavailable).toHaveAttribute('aria-disabled', 'true');
    const list = within(document.body).getByRole('listbox');
    await waitFor(() => expect(within(list).getByText('Niedostępne')).toBeVisible());
    await waitFor(() =>
      expect(within(unavailable).getByText('Brak ustawień SpecFlow')).toBeVisible(),
    );
    await expect(unavailable).not.toHaveTextContent(/Wybierz inną|commit|\.nevo\/config/);
    await userEvent.click(unavailable);
    await expect(within(document.body).getByRole('listbox')).toBeVisible();
    await expect(picker).toHaveTextContent('develop');
    await expect(request(canvas)).toBe(originalRequest);
    await closeList(userEvent);
    const details = within(row(canvas, 'Zacznij od')).getByRole('button', {
      name: 'Niedostępne branche',
    });
    await expect(details).toBeVisible();
    await userEvent.click(details);
    const panel = await within(document.body).findByRole('dialog', { name: 'Niedostępne branche' });
    await waitFor(() => expect(within(panel).getByText(/\.nevo\/config\.yaml/)).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(within(document.body).queryByRole('dialog')).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(details).toHaveFocus());
  },
};

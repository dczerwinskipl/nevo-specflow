import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { withLocale } from '../../../../i18n/StoryLocalization';
import {
  SessionChoiceFixture,
  TURN_ENDED,
  longList,
  severalSessions,
  unavailableSessions,
} from './sessionChoice.stories-support';

/*
 * The start dialog's choice of the Session an attempt works in (ADR 0030): every Session the Runtime
 * offers, on the agent picker's card.
 */
const meta = {
  title: 'SpecFlow/Screens/Session choice',
  component: SessionChoiceFixture,
  decorators: [withLocale('en')],
  parameters: { layout: 'fullscreen' },
  args: { options: severalSessions },
} satisfies Meta<typeof SessionChoiceFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 10000 };
const MOBILE = { viewport: { value: 'mobile1', isRotated: false } };

async function openedDialog() {
  const dialog = await within(document.body).findByRole('dialog', {}, wait);
  await within(dialog).findByRole('radiogroup', { name: /^(Session|Sesja)$/ }, wait);

  return dialog;
}

const submitOf = (dialog: HTMLElement) =>
  within(dialog).getByRole('button', { name: /^(Continue with agent|Kontynuuj z agentem)$/ });
const listOf = (dialog: HTMLElement) =>
  within(within(dialog).getByRole('radiogroup', { name: /^(Existing session|Istniejąca sesja)$/ }));

/** The reviewer's newest Session is preselected although it worked in another step. */
export const DefaultPreselected: Story = {
  play: async () => {
    const dialog = await openedDialog();
    await expect(listOf(dialog).getAllByRole('radio')).toHaveLength(3);
    await expect(
      listOf(dialog).getByRole('radio', { name: 'Review the solution · attempt 3' }),
    ).toBeChecked();
    await expect(submitOf(dialog)).toBeEnabled();
  },
};

export const DefaultPreselectedPolish: Story = { decorators: [withLocale('pl')] };

/** The other choice: a new Session with its agent. */
export const NewSessionChosen: Story = {
  args: { options: { ...severalSessions, preferred: { kind: 'fresh' } } },
};

/** One tab stop; the arrows move the choice and pass over the Session that is not one. */
export const Keyboard: Story = {
  args: { options: unavailableSessions(severalSessions, { 1: 'session-archived' }) },
  play: async () => {
    const dialog = await openedDialog();
    const [first, archived, last] = listOf(dialog).getAllByRole<HTMLInputElement>('radio');
    await userEvent.click(first!);
    await userEvent.keyboard('{ArrowDown}');
    await expect(last).toHaveFocus();
    await expect(last).toBeChecked();
    await expect(archived).toBeDisabled();
    await userEvent.tab();
    await expect(
      within(dialog).getByRole('link', { name: 'Open the selected session' }),
    ).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(last).toHaveFocus();
  },
};

/** One Session is busy and may be chosen to wait for; an archived one may not. */
export const OneCannotContinue: Story = {
  args: {
    options: unavailableSessions(severalSessions, { 1: 'session-busy', 2: 'session-archived' }),
  },
};

/** The default is busy: it stays selected, and the owner may wait or choose another. */
export const DefaultBusy: Story = {
  args: { options: unavailableSessions(severalSessions, { 0: 'session-busy' }) },
  play: async () => {
    const dialog = await openedDialog();
    await expect(listOf(dialog).getAllByRole('radio')[0]).toBeChecked();
    await expect(submitOf(dialog)).toBeDisabled();
    await expect(submitOf(dialog).className).not.toContain('bg-action-primary');
  },
};

export const DefaultBusyPolish: Story = { ...DefaultBusy, decorators: [withLocale('pl')] };

/** The busy Session's Turn ended while the dialog was open: the same choice can start now. */
export const BecameAvailable: Story = {
  args: { ...DefaultBusy.args, later: severalSessions },
  play: async () => {
    const dialog = await openedDialog();
    await expect(submitOf(dialog)).toBeDisabled();
    // The stream opens with the wait; the end of the Turn arrives on it.
    await waitFor(async () => {
      window.dispatchEvent(new Event(TURN_ENDED));
      await expect(submitOf(dialog)).toBeEnabled();
    }, wait);
    await expect(listOf(dialog).getAllByRole('radio')[0]).toBeChecked();
    await expect(
      within(dialog).getByText('The selected session can be continued now.'),
    ).toBeInTheDocument();
  },
};

/** Nobody can tell whether the default's last Turn still runs: waiting does not help. */
export const OutcomeUnknown: Story = {
  args: { options: unavailableSessions(severalSessions, { 0: 'session-outcome-unknown' }) },
};

/** The default's agent cannot run now; the Runtime says why. */
export const AgentNotReady: Story = {
  args: {
    options: unavailableSessions(
      severalSessions,
      { 0: 'provider-not-ready' },
      'Claude is not signed in on this machine. Sign in with the Claude CLI, then try again.',
    ),
  },
};

/** The Session became busy between the check and the start: said, and the list is read again. */
export const Refused: Story = {
  args: { refuses: true, later: DefaultBusy.args!.options! },
  play: async () => {
    const dialog = await openedDialog();
    await userEvent.click(submitOf(dialog));
    const alert = await within(dialog).findByRole('alert', {}, wait);
    await expect(within(alert).getByText('The agent did not start')).toBeVisible();
    await expect(
      listOf(dialog).getByRole('radio', { name: 'Review the solution · attempt 3' }),
    ).toBeChecked();
    await expect(submitOf(dialog)).toBeDisabled();
  },
};

/** The role has no Session in the run yet: no choice is shown. */
export const OnlyNewSession: Story = {
  args: {
    options: {
      preferred: { kind: 'fresh' },
      canStartFresh: true,
      canReuseCurrent: false,
      reuse: [],
    },
  },
};

/** A long run: the five newest, the rest on request. */
export const LongList: Story = { args: { options: longList } };

const expandAll = async () => {
  const dialog = await openedDialog();
  await userEvent.click(within(dialog).getByRole('button', { name: /^(Show|Pokaż)/ }));
  const radios = listOf(dialog).getAllByRole('radio');
  await expect(radios).toHaveLength(20);
  // The list scrolls inside the dialog; its actions stay in the window.
  const submit = submitOf(dialog);
  const inWindow = async () => {
    const { top, bottom } = submit.getBoundingClientRect();
    await expect(top).toBeGreaterThan(0);
    await expect(bottom).toBeLessThanOrEqual(window.innerHeight);
    await expect(document.elementFromPoint(submit.getBoundingClientRect().left + 8, top + 8)).toBe(
      submit,
    );
  };

  await inWindow();
  radios.at(-1)!.closest('label')!.scrollIntoView({ block: 'end' });
  await expect(radios.at(-1)!.closest('label')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    submit.getBoundingClientRect().top,
  );
  await inWindow();
};

/** All 20 Sessions, and how many older ones the Runtime left out; the footer stays in reach. */
export const LongListExpanded: Story = { ...LongList, play: expandAll };

export const LongListExpandedMobile: Story = { ...LongList, globals: MOBILE, play: expandAll };

export const LongListExpandedMobilePolish: Story = {
  ...LongListExpandedMobile,
  decorators: [withLocale('pl')],
  play: expandAll,
};

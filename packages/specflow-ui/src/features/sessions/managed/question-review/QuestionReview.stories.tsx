import type { Meta, StoryObj } from '@storybook/react-vite';
import { useMemo } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { ManagedSession } from '../ManagedSession';
import { Environment } from '../managedSession.storyHelpers.stories-support';
import { fixtureApi, fixtureSessionId, sessionFixture } from '../managedSession.stories-support';
import { reviewContent, type Scenario } from './content.stories-support';

const respond = fn().mockResolvedValue({});
function productionApi(lang: 'pl' | 'en', scenario: Scenario) {
  const { questions, turns, title } = reviewContent(lang, scenario);
  const snapshot = sessionFixture(true);
  const interaction = snapshot.interaction;
  if (interaction?.kind !== 'question') {
    throw Error('Missing fixture question');
  }

  const [first, ...rest] = questions.map((q) => ({
    prompt: q.text,
    allowText: q.allowText ?? true,
    ...(q.options
      ? {
          options: q.options.map((o, i) => ({ ...o, id: q.id + '-' + i })),
          maxSelections: q.multi ? q.options.length : 1,
        }
      : {}),
  }));
  snapshot.session.title = title;
  snapshot.session.providerId = 'claude';
  snapshot.history = { hasOlder: false };
  snapshot.entries = turns.flat().map((text, index) => ({
    kind: index % 2 ? ('answer' as const) : ('request' as const),
    id: 'entry-' + index,
    turnId: interaction.turnId,
    ordinal: index + 1,
    revision: 1,
    createdAt: snapshot.session.createdAt,
    text: { text, complete: true },
  }));
  snapshot.interaction = {
    ...interaction,
    ...first!,
    ...(rest.length ? { additionalQuestions: rest } : {}),
  };

  return { ...fixtureApi(snapshot), respond };
}

function Review({ lang, scenario }: { lang: 'pl' | 'en'; scenario: Scenario }) {
  const api = useMemo(() => productionApi(lang, scenario), [lang, scenario]);
  const owner = 'questions-' + scenario + '-' + lang;

  return (
    <Environment locale={lang}>
      <ManagedSession key={owner} sessionId={fixtureSessionId} owner={owner} api={api} />
    </Environment>
  );
}

const meta = {
  title: 'SpecFlow/Features/Question Review',
  component: Review,
  parameters: { layout: 'fullscreen' },
  args: { lang: 'pl', scenario: 'batch' },
  argTypes: {
    lang: { control: 'radio', options: ['pl', 'en'] },
    scenario: { control: 'radio', options: ['single', 'batch', 'long', 'choice'] },
  },
} satisfies Meta<typeof Review>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const GroupedResponse: Story = {
  tags: ['contract'],
  args: { lang: 'en', scenario: 'long' },
  play: async ({ canvasElement }) => {
    respond.mockClear();
    const c = within(canvasElement);
    const click = async (name: string | RegExp) =>
      userEvent.click(await c.findByRole('button', { name }));
    await userEvent.click(await c.findByRole('radio', { name: /50 messages/ }));
    await click('Next');
    await userEvent.click(await c.findByRole('checkbox', { name: /Connection loss/ }));
    await userEvent.click(await c.findByRole('checkbox', { name: /Returning to a session/ }));
    await click('Next');
    await userEvent.click(await c.findByRole('radio', { name: /Start with unread messages/ }));
    await userEvent.type(c.getByRole('textbox'), 'Keep a shortcut');
    await click('Next');
    await click('Send answers');
    await expect(respond).not.toHaveBeenCalled();
    await userEvent.type(c.getByRole('textbox'), 'Check offline');
    await click('Send answers');
    await waitFor(() => expect(respond).toHaveBeenCalledOnce());
    await expect(respond.mock.calls[0]?.[2]).toMatchObject({
      kind: 'question',
      answer: { optionIds: ['page-0'] },
      additionalAnswers: [
        { optionIds: ['tests-0', 'tests-2'] },
        { optionIds: ['reconnect-2'], text: 'Keep a shortcut' },
        { optionIds: [], text: 'Check offline' },
      ],
    });
  },
};

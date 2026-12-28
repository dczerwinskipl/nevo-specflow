import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { Interaction } from '@nevo/specflow-contracts/sessions';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { EMPTY_INTERACTION_DRAFT, type InteractionDraft, type RespondAnswer } from './feed';
import { InteractionPrompt } from './InteractionPrompt';

const meta = {
  title: 'SpecFlow/Sessions/InteractionPrompt/Contract',
  tags: ['contract', '!autodocs'],
  parameters: { controls: { disable: true }, layout: 'padded' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function until<T>(read: () => T | null | undefined | false, message: string): Promise<T> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const result = read();
    if (result) {
      return result;
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  throw new Error(`Timed out: ${message}`);
}

const questionInteraction: Interaction = {
  interactionId: 'q-contract-1',
  turnId: 'turn-1',
  workId: 'work-1',
  revision: 1,
  kind: 'question',
  prompt: 'Which target layout should we ship first?',
  allowText: true,
  options: [
    { id: 'mobile', label: 'Mobile bottom sheet', description: 'Keeps composer visible' },
    { id: 'desktop', label: 'Desktop split card' },
  ],
};

export const MobileQuestionPreservesTextAndDraft: Story = {
  render: function MobileQuestionRender() {
    const [draft, setDraft] = useState<InteractionDraft>(EMPTY_INTERACTION_DRAFT);
    const [submitted, setSubmitted] = useState<RespondAnswer | null>(null);

    return (
      <StoryLocalization locale="en">
        <div
          className="w-80 max-w-full"
          data-testid="interaction-host"
          data-submitted={submitted ? JSON.stringify(submitted) : ''}
        >
          <InteractionPrompt
            interaction={questionInteraction}
            busy={false}
            presentation="mobile"
            draft={draft}
            onDraftChange={setDraft}
            onRespond={setSubmitted}
          />
        </div>
      </StoryLocalization>
    );
  },
  play: async ({ canvas, userEvent }) => {
    const answerBtn = canvas.getByRole('button', { name: 'Answer' });
    await userEvent.click(answerBtn);

    const dialog = await until(
      () => document.querySelector<HTMLElement>('[role=dialog]'),
      'Question bottom sheet opens',
    );
    const textarea = dialog.querySelector<HTMLTextAreaElement>('textarea');
    assert(textarea, 'Comment textarea is rendered');
    assert(
      document.activeElement !== textarea,
      'Textarea is not auto-focused on open so keyboard stays closed.',
    );

    await userEvent.type(textarea, 'Keep existing routes');
    const optionBtn = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Mobile bottom sheet'),
    );
    assert(optionBtn, 'Option button is rendered');
    await userEvent.click(optionBtn);

    assert(textarea.value === 'Keep existing routes', 'Selecting option keeps typed text.');
    assert(
      canvas.getByTestId('interaction-host').getAttribute('data-submitted') === '',
      'Selecting option does not auto-send.',
    );

    const closeBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    assert(closeBtn, 'Close button is rendered');
    await userEvent.click(closeBtn);
    await until(() => !document.querySelector('[role=dialog]'), 'Sheet closes');

    assert(
      canvas.getByTestId('interaction-host').textContent?.includes('Draft saved'),
      'Banner shows draft saved indicator after closing.',
    );

    await userEvent.click(canvas.getByRole('button', { name: 'Answer' }));
    const dialog2 = await until(
      () => document.querySelector<HTMLElement>('[role=dialog]'),
      'Sheet reopens',
    );
    assert(
      dialog2.querySelector<HTMLTextAreaElement>('textarea')?.value === 'Keep existing routes',
      'Draft text is preserved on reopen.',
    );

    const respondBtn = [...dialog2.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === 'Respond',
    );
    assert(respondBtn, 'Respond button is rendered');
    await userEvent.click(respondBtn);

    await until(
      () => canvas.getByTestId('interaction-host').getAttribute('data-submitted') !== '',
      'Explicit Respond submits both option and text',
    );
    const parsed = JSON.parse(
      canvas.getByTestId('interaction-host').getAttribute('data-submitted')!,
    ) as Extract<RespondAnswer, { kind: 'question' }>;
    assert(parsed.answer.optionIds[0] === 'mobile', 'Option ID submitted.');
    assert(parsed.answer.text === 'Keep existing routes', 'Comment text submitted.');
  },
};

const permissionInteraction: Interaction = {
  interactionId: 'perm-contract-1',
  turnId: 'turn-1',
  workId: 'work-1',
  revision: 1,
  kind: 'permission',
  prompt: 'Allow running the test suite?',
  actionSummary: 'pnpm test',
  action: {
    operation: 'command',
    command: 'pnpm --filter @nevo/specflow-ui test',
    cwd: 'packages/specflow-ui',
    authority: 'workspace-write',
    approval: 'once',
  },
};

export const MobilePermissionCloseDoesNotDecide: Story = {
  render: function MobilePermissionRender() {
    const [submitted, setSubmitted] = useState<RespondAnswer | null>(null);

    return (
      <StoryLocalization locale="en">
        <div
          className="w-80 max-w-full"
          data-testid="permission-host"
          data-submitted={submitted ? JSON.stringify(submitted) : ''}
        >
          <InteractionPrompt
            interaction={permissionInteraction}
            busy={false}
            presentation="mobile"
            onRespond={setSubmitted}
          />
        </div>
      </StoryLocalization>
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Review' }));
    const dialog = await until(
      () => document.querySelector<HTMLElement>('[role=dialog]'),
      'Permission bottom sheet opens',
    );
    assert(
      dialog.textContent?.includes('pnpm --filter @nevo/specflow-ui test'),
      'Full command is shown in permission sheet.',
    );

    const closeBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    assert(closeBtn, 'Close button is rendered');
    await userEvent.click(closeBtn);
    await until(() => !document.querySelector('[role=dialog]'), 'Permission sheet closes');
    assert(
      canvas.getByTestId('permission-host').getAttribute('data-submitted') === '',
      'Closing permission sheet does not allow or deny.',
    );

    await userEvent.click(canvas.getByRole('button', { name: 'Review' }));
    const dialog2 = await until(
      () => document.querySelector<HTMLElement>('[role=dialog]'),
      'Permission sheet reopens',
    );
    const allowBtn = [...dialog2.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === 'Allow',
    );
    assert(allowBtn, 'Allow button is rendered');
    await userEvent.click(allowBtn);
    await until(
      () => canvas.getByTestId('permission-host').getAttribute('data-submitted') !== '',
      'Allow submits decision',
    );
  },
};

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
    const host = canvas.getByTestId('interaction-host');
    assert(
      !host.querySelector('textarea, [role=radio]'),
      'Dock keeps choices and keyboard closed.',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Answer' }));
    assert(
      !document.querySelector('[role=dialog]'),
      'The inline panel leaves the conversation accessible.',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Write an answer' }));
    await userEvent.type(canvas.getByRole('textbox'), 'Keep existing routes');
    await userEvent.click(canvas.getByRole('button', { name: 'Done' }));
    await userEvent.click(canvas.getByRole('radio', { name: 'Mobile bottom sheet' }));
    assert(canvas.getByText('Keep existing routes'), 'Selecting an option preserves the text.');
    assert(host.getAttribute('data-submitted') === '', 'Done and selecting an option do not send.');
    await userEvent.click(canvas.getByRole('button', { name: 'Full screen' }));
    const dialog = await until(
      () => document.querySelector<HTMLElement>('[role=dialog]'),
      'Expanded question drawer opens',
    );
    assert(!dialog.querySelector('textarea'), 'Opening full screen keeps the keyboard closed.');
    assert(
      dialog.textContent?.includes('Keep existing routes'),
      'Draft is visible in full screen.',
    );
    const closeBtn = dialog.querySelector<HTMLButtonElement>(
      'button[aria-label="Collapse to conversation"]',
    );
    assert(closeBtn, 'Collapse action is available in full screen.');
    await userEvent.click(closeBtn);
    await until(() => !document.querySelector('[role=dialog]'), 'Drawer closes');
    await userEvent.click(canvas.getByRole('button', { name: 'Resume' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Edit comment' }));
    assert(
      host.querySelector('textarea')?.value === 'Keep existing routes',
      'Draft is preserved when returning to the panel.',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Done' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Send answer' }));
    await until(
      () => host.getAttribute('data-submitted') !== '',
      'Explicit submit sends both option and text',
    );
    const parsed = JSON.parse(host.getAttribute('data-submitted')!) as Extract<
      RespondAnswer,
      { kind: 'question' }
    >;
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

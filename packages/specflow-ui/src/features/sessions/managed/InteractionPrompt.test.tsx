// @vitest-environment jsdom
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Interaction } from '@nevo/specflow-contracts/sessions';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { InteractionPrompt } from './InteractionPrompt';

afterEach(cleanup);

describe('command execution permission', () => {
  it.each(['host-execution', 'workspace-write'] as const)(
    'shows the exact command, directory and %s authority before approval',
    (authority) => {
      const onRespond = vi.fn();
      const interaction: Interaction = {
        interactionId: 'permission-1',
        turnId: 'turn-1',
        workId: 'work-1',
        revision: 1,
        kind: 'permission',
        prompt: 'Allow this operation?',
        actionSummary: 'Legacy summary',
        action: {
          operation: 'command',
          command: 'echo controlled\necho second line',
          cwd: 'src/tools',
          authority,
          approval: 'once',
        },
      };
      render(
        <StoryLocalization locale="en">
          <InteractionPrompt interaction={interaction} busy={false} onRespond={onRespond} />
        </StoryLocalization>,
      );
      expect(screen.getByText('Directory relative to the workspace: src/tools')).toBeTruthy();
      expect(screen.getByText(/echo controlled/).tagName).toBe('PRE');
      expect(screen.getByText(/echo controlled/).textContent).toBe(interaction.action!.command);
      expect(
        screen.getByText(
          authority === 'host-execution'
            ? /It may change files outside the workspace/
            : /permission for this command within the workspace/,
        ),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
      expect(onRespond).toHaveBeenCalledExactlyOnceWith({ kind: 'permission', decision: 'allow' });
    },
  );
});

function question(
  overrides: Partial<Extract<Interaction, { kind: 'question' }>> = {},
): Interaction {
  return {
    interactionId: 'question-1',
    turnId: 'turn-1',
    workId: 'work-1',
    revision: 1,
    kind: 'question',
    prompt: 'Which areas?',
    allowText: false,
    options: [
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
      { id: 'c', label: 'Gamma' },
    ],
    ...overrides,
  };
}

function renderPrompt(interaction: Interaction, busy = false) {
  const onRespond = vi.fn();
  render(
    <StoryLocalization locale="en">
      <InteractionPrompt interaction={interaction} busy={busy} onRespond={onRespond} />
    </StoryLocalization>,
  );

  return onRespond;
}

describe('single-select question', () => {
  it.each([undefined, 1])(
    'selects an option without auto-sending and submits explicitly when maxSelections is %s',
    (maxSelections) => {
      const onRespond = renderPrompt(question(maxSelections ? { maxSelections } : {}));
      expect(screen.queryByRole('checkbox')).toBeNull();
      const respond = screen.getByRole('button', { name: 'Respond' });
      expect(respond).toHaveProperty('disabled', true);

      fireEvent.click(screen.getByRole('radio', { name: 'Beta' }));
      expect(onRespond).not.toHaveBeenCalled();
      expect(respond).toHaveProperty('disabled', false);

      fireEvent.click(respond);
      expect(onRespond).toHaveBeenCalledExactlyOnceWith({
        kind: 'question',
        answer: { optionIds: ['b'] },
      });
    },
  );

  it('preserves typed text when selecting an option and sends both together', () => {
    const onRespond = renderPrompt(question({ allowText: true }));
    const textarea = screen.getByLabelText<HTMLTextAreaElement>(/comment|answer/i);
    fireEvent.change(textarea, { target: { value: 'Keep this comment' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Alpha' }));
    expect(textarea.value).toBe('Keep this comment');
    expect(onRespond).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Respond' }));
    expect(onRespond).toHaveBeenCalledExactlyOnceWith({
      kind: 'question',
      answer: { optionIds: ['a'], text: 'Keep this comment' },
    });
  });

  it('sends free text without options', () => {
    const onRespond = renderPrompt(question({ allowText: true, options: [] }));
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'Other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Respond' }));
    expect(onRespond).toHaveBeenCalledExactlyOnceWith({
      kind: 'question',
      answer: { optionIds: [], text: 'Other' },
    });
  });
});

describe('multi-select question', () => {
  it('caps the selection at maxSelections and sends option IDs once, in declared order', () => {
    const onRespond = renderPrompt(question({ maxSelections: 2 }));
    const respond = screen.getByRole('button', { name: 'Respond' });
    expect(respond).toHaveProperty('disabled', true);
    expect(screen.getByRole('group', { name: 'Which areas?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gamma' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Alpha' }));
    expect(screen.getByText('Selected 2 of at most 2.')).toBeTruthy();
    const beta = screen.getByRole('checkbox', { name: 'Beta' });
    // At the cap the box stays focusable but cannot be checked.
    expect(beta.getAttribute('aria-disabled')).toBe('true');
    expect(beta).toHaveProperty('disabled', false);
    fireEvent.click(beta);
    expect(beta.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('Selected 2 of at most 2.').getAttribute('aria-live')).toBe('polite');
    // Unchecking frees a slot again.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gamma' }));
    expect(screen.getByRole('checkbox', { name: 'Beta' }).getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gamma' }));
    fireEvent.click(respond);
    expect(onRespond).toHaveBeenCalledExactlyOnceWith({
      kind: 'question',
      answer: { optionIds: ['a', 'c'] },
    });
  });

  it('includes optional text with the selected options, and accepts text alone', () => {
    const onRespond = renderPrompt(question({ maxSelections: 3, allowText: true }));
    const respond = screen.getByRole('button', { name: 'Respond' });
    fireEvent.change(screen.getByLabelText(/comment|answer/i), { target: { value: 'Also docs' } });
    expect(respond).toHaveProperty('disabled', false);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Beta' }));
    fireEvent.click(respond);
    expect(onRespond).toHaveBeenCalledExactlyOnceWith({
      kind: 'question',
      answer: { optionIds: ['b'], text: 'Also docs' },
    });
  });

  it('keeps Respond disabled for blank text and while busy', () => {
    renderPrompt(question({ maxSelections: 2, allowText: true }));
    fireEvent.change(screen.getByLabelText(/comment|answer/i), { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Respond' })).toHaveProperty('disabled', true);
    cleanup();
    renderPrompt(question({ maxSelections: 2 }), true);
    expect(screen.getByRole('checkbox', { name: 'Alpha' })).toHaveProperty('disabled', true);
  });
});

describe('a card with more than it shows', () => {
  it('is a tab stop only while it overflows, so the keyboard scrolls it', () => {
    let resized: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    renderPrompt(question());
    const area = screen
      .getByRole('heading', { name: 'Agent question' })
      .closest('[data-interaction-prompt]')?.firstElementChild as HTMLElement;
    act(() => resized());
    expect(area.hasAttribute('tabindex')).toBe(false);

    Object.defineProperty(area, 'scrollHeight', { value: 500 });
    act(() => resized());
    expect(area.tabIndex).toBe(0);
    expect(screen.getByRole('group', { name: 'Agent question' })).toBe(area);
    vi.unstubAllGlobals();
  });
});

describe('mobile banner and bottom sheet', () => {
  const stubResizeObserver = () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
  };

  it('answers inline without opening a drawer, preserves draft when expanding/closing, and shows sendError', () => {
    stubResizeObserver();
    const onRespond = vi.fn();
    const onDraftChange = vi.fn();
    render(
      <StoryLocalization locale="en">
        <InteractionPrompt
          interaction={question({ allowText: true })}
          busy={false}
          presentation="mobile"
          draft={{ optionIds: ['a'], text: 'Saved note' }}
          onDraftChange={onDraftChange}
          sendError
          onRespond={onRespond}
        />
      </StoryLocalization>,
    );

    expect(screen.queryByRole('dialog')).toBeNull();
    const inlineTextarea = screen.getByLabelText<HTMLTextAreaElement>(/comment|answer/i);
    expect(inlineTextarea.value).toBe('Saved note');
    expect(
      screen.getByText('Could not send your response. Your draft was kept — try again.'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onRespond).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('closes mobile permission sheet without deciding', () => {
    stubResizeObserver();
    const onRespond = vi.fn();
    const permission: Interaction = {
      interactionId: 'perm-1',
      turnId: 'turn-1',
      workId: 'work-1',
      revision: 1,
      kind: 'permission',
      prompt: 'Run tests?',
      actionSummary: 'pnpm test',
    };
    render(
      <StoryLocalization locale="en">
        <InteractionPrompt
          interaction={permission}
          busy={false}
          presentation="mobile"
          onRespond={onRespond}
        />
      </StoryLocalization>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onRespond).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('keeps unique element ids when expanded sheet is open and disables text editing while busy', () => {
    stubResizeObserver();
    const q = question({ allowText: true });
    const { rerender } = render(
      <StoryLocalization locale="en">
        <InteractionPrompt interaction={q} busy={false} presentation="mobile" onRespond={vi.fn()} />
      </StoryLocalization>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);

    rerender(
      <StoryLocalization locale="en">
        <InteractionPrompt interaction={q} busy presentation="mobile" onRespond={vi.fn()} />
      </StoryLocalization>,
    );

    for (const box of screen.getAllByRole<HTMLTextAreaElement>('textbox')) {
      expect(box.disabled).toBe(true);
    }

    vi.unstubAllGlobals();
  });
});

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
      const respond = screen.getByRole('button', { name: 'Send answer' });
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
    const textarea = screen.getByRole<HTMLTextAreaElement>('textbox');
    fireEvent.change(textarea, { target: { value: 'Keep this comment' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Alpha' }));
    expect(textarea.value).toBe('Keep this comment');
    expect(onRespond).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    expect(onRespond).toHaveBeenCalledExactlyOnceWith({
      kind: 'question',
      answer: { optionIds: ['a'], text: 'Keep this comment' },
    });
  });

  it('enforces the provider text limit on UTF-8 bytes after trimming', () => {
    const onRespond = renderPrompt(question({ allowText: true, options: [] }));
    const text = screen.getByRole('textbox');
    const button = screen.getByRole('button', { name: 'Send answer' });
    const limit = 'ą'.repeat(8192);
    fireEvent.change(text, { target: { value: limit + 'a' } });
    expect(screen.getByRole('alert').textContent).toBe('Shorten your text to 16 KB.');
    expect(button).toHaveProperty('disabled', true);
    fireEvent.change(text, { target: { value: ' ' + limit + ' ' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(button);
    expect(onRespond).toHaveBeenCalledExactlyOnceWith({
      kind: 'question',
      answer: { optionIds: [], text: limit },
    });
  });

  it('sends free text without options', () => {
    const onRespond = renderPrompt(question({ allowText: true, options: [] }));
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'Other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    expect(onRespond).toHaveBeenCalledExactlyOnceWith({
      kind: 'question',
      answer: { optionIds: [], text: 'Other' },
    });
  });
});

describe('multi-select question', () => {
  it('caps the selection at maxSelections and sends option IDs once, in declared order', () => {
    const onRespond = renderPrompt(question({ maxSelections: 2 }));
    const respond = screen.getByRole('button', { name: 'Send answer' });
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
    const respond = screen.getByRole('button', { name: 'Send answer' });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Also docs' } });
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
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Send answer' })).toHaveProperty('disabled', true);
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
    const area = screen.getByRole('group', { name: 'Agent question' });
    act(() => resized());
    expect(area.tabIndex).toBe(-1);

    Object.defineProperty(area, 'scrollHeight', { value: 500 });
    act(() => resized());
    expect(area.tabIndex).toBe(0);
    expect(screen.getByRole('group', { name: 'Agent question' })).toBe(area);
    vi.unstubAllGlobals();
  });
});

describe('mobile questions and permission sheet', () => {
  const stubResizeObserver = () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
  };

  it('resumes a failed draft, edits it inline, and returns from full screen without sending', () => {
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
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not send your response. Your draft was kept — try again.',
    );
    expect(screen.getByRole('radio', { name: 'Alpha' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Edit comment' }));
    const input = screen.getByRole<HTMLTextAreaElement>('textbox');
    expect(input.value).toBe('Saved note');
    fireEvent.change(input, { target: { value: 'More detail' } });
    expect(onDraftChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ optionIds: ['a'], text: 'More detail' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('More detail')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse to conversation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.getByText('More detail')).toBeTruthy();
    expect(onRespond).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it.each([
    ['- Which module?\n- Which tests?', 'Which module?'],
    ['| Module | Risk |\n| --- | --- |\n| UI | Low |', 'Module'],
    ['> Which package?', 'Which package?'],
    ['~~~ts\nconst scope = 1;\n~~~', 'const scope = 1;'],
  ])(
    'keeps a preview of a headerless Markdown block while commenting on %s',
    (prompt, expected) => {
      stubResizeObserver();
      render(
        <StoryLocalization locale="en">
          <InteractionPrompt
            interaction={question({ prompt, allowText: true })}
            busy={false}
            presentation="mobile"
            onRespond={vi.fn()}
          />
        </StoryLocalization>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
      fireEvent.click(screen.getByRole('radio', { name: 'Alpha' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add a comment' }));
      expect(screen.getByRole('heading').textContent).toContain(expected);
      expect(screen.getByRole('textbox')).toBeTruthy();
    },
  );

  it('offers disclosure only when the rendered Markdown overflows, keeping the title outside the scroll area', () => {
    const callbacks = new Set<() => void>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {
          callbacks.add(callback);
        }
        observe = vi.fn();
        disconnect = () => callbacks.delete(this.callback);
      },
    );
    try {
      render(
        <StoryLocalization locale="en">
          <InteractionPrompt
            interaction={question({ prompt: '**Which areas?**\n\nInclude the `tests` folder.' })}
            busy={false}
            presentation="mobile"
            onRespond={vi.fn()}
          />
        </StoryLocalization>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
      const title = screen.getByRole('heading', { name: 'Which areas?' });
      const body = screen.getByRole('group', { name: 'Agent question' });
      expect(body.contains(title)).toBe(false);
      const description = screen.getByText('tests').closest('[id]')!;
      expect(screen.queryByRole('button', { name: 'Expand description' })).toBeNull();
      Object.defineProperty(description, 'scrollHeight', { value: 120 });
      Object.defineProperty(description, 'clientHeight', { value: 48 });
      act(() => callbacks.forEach((callback) => callback()));
      fireEvent.click(screen.getByRole('button', { name: 'Expand description' }));
      expect(screen.getByText('tests').tagName).toBe('CODE');
      fireEvent.click(screen.getByRole('button', { name: 'Collapse description' }));
      expect(
        screen.getByRole('button', { name: 'Expand description' }).getAttribute('aria-expanded'),
      ).toBe('false');
    } finally {
      vi.unstubAllGlobals();
    }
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

    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Write an answer' }));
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

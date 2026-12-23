// @vitest-environment jsdom
import type { SubmitEventHandler } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { AgentSettings, type AgentSettingsProps } from './AgentSettings';

afterEach(cleanup);
const models = [
  { id: 'reasoning', title: 'Reasoning model', efforts: ['medium', 'high'] },
  { id: 'fast', title: 'Fast model', efforts: [] },
];
function show(overrides: Partial<AgentSettingsProps> = {}) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => undefined;
  const props: AgentSettingsProps = {
    models,
    modelId: 'reasoning',
    effort: 'high',
    mode: { kind: 'fixed', title: 'Auto' },
    onModelChange: vi.fn(),
    onEffortChange: vi.fn(),
    ...overrides,
  };
  render(
    <StoryLocalization locale="en">
      <AgentSettings {...props} />
    </StoryLocalization>,
  );

  return props;
}

describe('paired model and effort controls', () => {
  it('shows current/default values without opening a menu; an unchosen model leaves effort disabled', () => {
    show({ modelId: '', effort: undefined, placeholder: 'Select model' });
    expect(screen.getByRole('button', { name: 'Model: Select model' })).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Effort: Default' }).disabled,
    ).toBe(true);
    expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('reports a model edit alone, leaving effort reset/preservation policy to its caller', async () => {
    const props = show();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Model: Reasoning model' }), {
      key: 'Enter',
    });
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Fast model' }));
    expect(props.onModelChange).toHaveBeenCalledWith('fast');
    expect(props.onEffortChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('reports explicit effort and provider default separately, never choosing the first effort implicitly', async () => {
    const props = show();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Effort: high' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Default' }));
    expect(props.onEffortChange).toHaveBeenCalledWith(undefined);
    expect(props.onModelChange).not.toHaveBeenCalled();
  });
  it('honors providers with no override, and models without effort choices', () => {
    show({ models: [] });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Provider default')).toBeTruthy();
    cleanup();
    show({ modelId: 'fast', effort: undefined });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Effort: Default' }).disabled,
    ).toBe(true);
  });
  it('offers the work mode beside them; one the model does not run says why and cannot be picked', async () => {
    const onChange = vi.fn();
    show({
      mode: {
        kind: 'choice',
        modeId: 'ask',
        disabled: false,
        modes: [
          { id: 'ask', title: 'Ask' },
          { id: 'plan', title: 'Plan', modelUnsupported: true },
          { id: 'edit', title: 'Edit' },
        ],
        onChange,
      },
    });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Work mode: Ask' }), { key: 'Enter' });
    const plan = await screen.findByRole('menuitemradio', { name: /^Plan/ });
    expect(plan.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Edit' }));
    expect(onChange).toHaveBeenCalledWith('edit');
  });
  it('says a work mode the Runtime decides, without a control', () => {
    show({ mode: { kind: 'fixed', title: 'Auto' } });
    expect(document.querySelector('[data-agent-setting-fact]')?.textContent).toBe(
      'Work mode: Auto',
    );
    expect(screen.queryByRole('button', { name: /Work mode/ })).toBeNull();
    cleanup();
    // No model decides it yet: the default, as where the mode can be chosen.
    show({ modelId: '', mode: { kind: 'fixed', title: undefined } });
    expect(document.querySelector('[data-agent-setting-fact]')?.textContent).toBe(
      'Work mode: Default',
    );
  });
  it('does not submit its owner form when a configuration trigger is opened', () => {
    const submit = vi.fn<SubmitEventHandler<HTMLFormElement>>((event) => event.preventDefault());
    Element.prototype.hasPointerCapture = () => false;
    render(
      <StoryLocalization locale="en">
        <form onSubmit={submit}>
          <AgentSettings
            models={models}
            modelId="reasoning"
            mode={{ kind: 'fixed', title: 'Auto' }}
            onModelChange={vi.fn()}
            onEffortChange={vi.fn()}
          />
        </form>
      </StoryLocalization>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Model: Reasoning model' }));
    expect(submit).not.toHaveBeenCalled();
  });
});

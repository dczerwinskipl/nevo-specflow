// @vitest-environment jsdom
import type { SubmitEventHandler } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { ModelEffortControls, type ModelEffortControlsProps } from './ModelEffortControls';

afterEach(cleanup);
const models = [
  { id: 'reasoning', title: 'Reasoning model', efforts: ['medium', 'high'] },
  { id: 'fast', title: 'Fast model', efforts: [] },
];
function show(overrides: Partial<ModelEffortControlsProps> = {}) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => undefined;
  const props: ModelEffortControlsProps = {
    models,
    modelId: 'reasoning',
    effort: 'high',
    onModelChange: vi.fn(),
    onEffortChange: vi.fn(),
    ...overrides,
  };
  render(
    <StoryLocalization locale="en">
      <ModelEffortControls {...props} />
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
  it('does not submit its owner form when a configuration trigger is opened', () => {
    const submit = vi.fn<SubmitEventHandler<HTMLFormElement>>((event) => event.preventDefault());
    Element.prototype.hasPointerCapture = () => false;
    render(
      <StoryLocalization locale="en">
        <form onSubmit={submit}>
          <ModelEffortControls
            models={models}
            modelId="reasoning"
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

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { ComposerModePicker } from './ComposerPresetPicker';
import { ModelEffortPicker } from './ModelEffortPicker';
import { providerFixture } from './managedSession.stories-support';

afterEach(cleanup);

const renderModel = (value: Parameters<typeof ModelEffortPicker>[0]['value']) =>
  render(
    <StoryLocalization locale="en">
      <ModelEffortPicker provider={providerFixture()} value={value} onChange={vi.fn()} />
    </StoryLocalization>,
  );

describe('ModelEffortPicker trigger', () => {
  it('names its purpose and the selected model (N-D3)', () => {
    renderModel({ modelId: 'mock-standard', effort: 'low' });

    const trigger = screen.getByRole('button', { name: 'Model: Standard' });
    expect(trigger.textContent).toBe('Standard');
    expect(screen.getByRole('button', { name: 'Effort: low' }).textContent).toBe('low');
  });

  it('shows the raw model id when the catalogue does not list the session model', () => {
    renderModel({ modelId: 'retired-model-7' });

    expect(screen.getByRole('button', { name: 'Model: retired-model-7' })).toBeTruthy();
    expect(screen.queryByText('Select model')).toBeNull();
  });

  it('shows "Default model" when the session has no model (provider default)', () => {
    renderModel(undefined);

    expect(screen.getByRole('button', { name: 'Model: Default model' })).toBeTruthy();
    expect(screen.queryByText('Select model')).toBeNull();
  });
});

describe('ModelEffortPicker models of the selected work mode', () => {
  it('lists a model the work mode does not run disabled, saying why', async () => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.scrollIntoView = () => undefined;
    render(
      <StoryLocalization locale="en">
        <ModelEffortPicker
          provider={providerFixture()}
          value={{ modelId: 'mock-standard' }}
          onChange={vi.fn()}
          modelIds={['mock-standard']}
        />
      </StoryLocalization>,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: /^Model:/ }), { key: 'Enter' });

    const fast = await screen.findByRole('menuitemradio', { name: /Fast/ });
    expect(fast.getAttribute('aria-disabled')).toBe('true');
    expect(fast.textContent).toContain('Not in the selected work mode');
    const standard = screen.getByRole('menuitemradio', { name: /Standard/ });
    expect(standard.getAttribute('aria-disabled')).toBeNull();
  });
});

describe('ModelEffortPicker model change', () => {
  const provider = {
    capabilities: { modelOverride: true, effortOverride: true },
    models: [
      { modelId: 'wide', title: 'Wide', efforts: ['low', 'medium', 'high'] },
      { modelId: 'narrow', title: 'Narrow', efforts: ['low', 'medium'] },
      { modelId: 'single', title: 'Single', efforts: ['medium'] },
      { modelId: 'plain', title: 'Plain', efforts: [] },
    ],
  };
  const renderPicker = (value: { modelId: string; effort?: string }) => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.scrollIntoView = () => undefined;
    const onChange = vi.fn();
    render(
      <StoryLocalization locale="en">
        <ModelEffortPicker provider={provider} value={value} onChange={onChange} />
      </StoryLocalization>,
    );

    return onChange;
  };

  it.each([
    ['keeps the effort the new model also offers', 'medium', 'Narrow', ['narrow', 'medium']],
    ['takes the first effort when the new model lacks it', 'high', 'Narrow', ['narrow', 'low']],
    ['names no effort for a model with one', 'medium', 'Single', ['single', undefined]],
    ['names no effort for a model with none', 'medium', 'Plain', ['plain', undefined]],
  ])('%s', async (_, effort, model, expected) => {
    const onChange = renderPicker({ modelId: 'wide', effort });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Model: Wide' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: model }));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(...expected);
  });

  it('offers no effort menu for a model with one effort, and shows one the Session runs', () => {
    renderPicker({ modelId: 'single' });
    expect(screen.queryByRole('button', { name: /^Effort:/ })).toBeNull();
    cleanup();

    renderPicker({ modelId: 'single', effort: 'medium' });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Effort: medium' }).disabled).toBe(
      true,
    );
  });
});

describe('ComposerModePicker trigger', () => {
  it('names its purpose and the selected work mode', () => {
    render(
      <StoryLocalization locale="en">
        <ComposerModePicker
          options={[
            { id: 'plan', title: 'Plan' },
            { id: 'build', title: 'Build' },
          ]}
          value="plan"
          onChange={vi.fn()}
        />
      </StoryLocalization>,
    );

    expect(screen.getByRole('button', { name: 'Work mode: Plan' }).textContent).toBe('Plan');
  });
});

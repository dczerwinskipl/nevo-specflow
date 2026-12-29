// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { message } from '../../../i18n/message';
import { OperationProgress, type OperationProgressStep } from './OperationProgress';

const steps: readonly OperationProgressStep[] = [
  { id: 'reserving', label: message('create.progress.steps.reserving.title'), status: 'done' },
  {
    id: 'preparing-workspace',
    label: message('create.progress.steps.preparing-workspace.title'),
    status: 'running',
  },
  {
    id: 'registering',
    label: message('create.progress.steps.registering.title'),
    status: 'pending',
  },
];

function renderProgress(props: Partial<Parameters<typeof OperationProgress>[0]> = {}) {
  return render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <OperationProgress steps={steps} label={message('create.progress.label')} {...props} />
    </LocalizationProvider>,
  );
}

afterEach(() => cleanup());

const step = (
  id: string,
  status: OperationProgressStep['status'],
  key: 'reserving' | 'registering' = 'reserving',
): OperationProgressStep => ({
  id,
  status,
  label: message(`create.progress.steps.${key}.title`),
});
const bar = () => screen.getByRole('img');
const tones = () =>
  [...document.querySelectorAll('[data-progress-segment]')].map((one) =>
    one.getAttribute('data-progress-segment'),
  );
const line = () => document.querySelector('[data-operation-progress="current"]')?.textContent;

describe('OperationProgress', () => {
  it('is a named group (not a live region) with a segment for each step', () => {
    renderProgress();
    const region = screen.getByRole('group', { name: 'Specification creation progress' });
    expect(region.hasAttribute('aria-live')).toBe(false);
    expect(tones()).toEqual(['success', 'info', 'track']);
    expect(within(region).queryByRole('list')).toBeNull();
  });

  it('names the running step in one line and says its place in the name of the bar', () => {
    renderProgress();
    expect(line()).toBe('Preparing the workspace');
    expect(bar().getAttribute('aria-label')).toBe('Step 2 of 3: Preparing the workspace');
  });

  it('is at the next step while none runs', () => {
    renderProgress({ steps: [step('a', 'done'), step('b', 'pending', 'registering')] });
    expect(tones()).toEqual(['success', 'info']);
    expect(bar().getAttribute('aria-label')).toBe('Step 2 of 2: Finishing setup');
  });

  it('says that every step is done', () => {
    renderProgress({ steps: [step('a', 'done'), step('b', 'done')] });
    expect(line()).toBe('Done');
    expect(bar().getAttribute('aria-label')).toBe('Done, 2 of 2');
  });

  it('names a step the operation ended without, by its short text', () => {
    renderProgress({
      steps: [
        step('a', 'done'),
        {
          ...step('b', 'not-done'),
          short: message('create.progress.steps.starting-agent.notStartedShort'),
        },
      ],
    });
    expect(tones()).toEqual(['success', 'muted']);
    expect(line()).toBe('The agent did not start');
  });

  it('has a failure in the place of the line, under the step that failed', () => {
    renderProgress({
      steps: [step('a', 'done'), step('b', 'failed'), step('c', 'pending')],
      children: <p>Why</p>,
    });
    expect(tones()).toEqual(['success', 'danger', 'track']);
    expect(screen.getByText('Why')).toBeTruthy();
    expect(line()).toBeUndefined();
  });

  it('has no bar for one step: its line is read', () => {
    renderProgress({ steps: [step('a', 'running')] });
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('Reserving the name').getAttribute('aria-hidden')).toBeNull();
  });

  it('offers the whole list only where the screen asks for it', () => {
    renderProgress();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();

    renderProgress({ list: true });
    expect(screen.queryByRole('list')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Reserving the name done',
      'Preparing the workspace in progress',
      'Finishing setup waiting',
    ]);
    expect(screen.getAllByRole('listitem')[1]?.getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('has the one-line description of a step in the list', () => {
    renderProgress({
      list: true,
      steps: [
        { ...step('a', 'done'), description: message('create.progress.steps.reserving.done') },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByRole('listitem').textContent).toBe(
      'Reserving the name doneName and branch reserved',
    );
  });

  it('renders nothing without steps', () => {
    const { container } = renderProgress({ steps: [] });
    expect(container.innerHTML).toBe('');
  });

  it('shows ONE neutral running row when no step is known, never a simulated bar', () => {
    renderProgress({
      steps: [],
      neutral: {
        label: message('create.progress.neutral.title'),
        description: message('create.progress.neutral.description'),
      },
    });
    expect(screen.queryByRole('img')).toBeNull();
    const region = screen.getByRole('group', { name: 'Specification creation progress' });
    expect(within(region).getByText('Creating specification')).toBeTruthy();
    expect(region.querySelectorAll('[data-operation-progress="neutral"]')).toHaveLength(1);
  });
});

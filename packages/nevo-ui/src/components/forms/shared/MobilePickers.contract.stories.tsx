import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Field } from '../Field';
import { MultiSelect } from '../MultiSelect';
import { ComboboxItem } from '../Combobox';
import { OptionPicker, type OptionPickerItem } from '../OptionPicker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../Select';

const meta = {
  title: 'Nevo UI/Forms/MobilePickers/Contract',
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

const labels = {
  showOptions: 'Show options',
  noResults: 'No results',
  loading: 'Loading',
  unavailableGroup: 'Unavailable',
  close: 'Close',
};

export const SelectMobileSheet: Story = {
  render: function SelectMobileSheetRender() {
    const [value, setValue] = useState('alpha');

    return (
      <div className="w-72" data-testid="select-mobile" data-value={value}>
        <Field>
          <Field.Label>Environment</Field.Label>
          <Select presentation="mobile" value={value} onValueChange={setValue}>
            <SelectTrigger>
              <SelectValue placeholder="Choose environment" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="alpha">Alpha</SelectItem>
              <SelectItem value="beta">Beta</SelectItem>
              <SelectItem value="prod" unavailable description="Locked in demo">
                Production
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
    );
  },
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole('combobox', { name: 'Environment' });
    await userEvent.click(trigger);

    const listbox = await until(
      () => document.querySelector<HTMLElement>('[role=listbox]'),
      'Select mobile sheet opens',
    );
    assert(!document.querySelector('input'), 'Short Select mobile sheet has no search input.');

    const beta = [...listbox.querySelectorAll<HTMLElement>('[role=option]')].find((el) =>
      el.textContent?.includes('Beta'),
    );
    assert(beta, 'Beta option is rendered');
    await userEvent.click(beta);

    await until(
      () => !document.querySelector('[role=listbox]'),
      'Select mobile sheet closes after selection',
    );
    assert(
      canvas.getByTestId('select-mobile').getAttribute('data-value') === 'beta',
      'Selected value updates to beta.',
    );
  },
};

const longItems: OptionPickerItem[] = [
  {
    value: 'main',
    textValue: 'main',
    label: 'main',
    unavailable: true,
    description: 'Checked out in primary workspace',
  },
  ...Array.from({ length: 10 }, (_, index) => ({
    value: `feature-${index}`,
    textValue: `feature/task-${index}`,
    label: `feature/task-${index}`,
  })),
  {
    value: 'release',
    textValue: 'release/v2',
    label: 'release/v2',
    unavailable: true,
    description: 'Protected release branch',
  },
];

export const OptionPickerMobileAvailableFirstAndSearchableUnavailable: Story = {
  render: function OptionPickerMobileRender() {
    const [value, setValue] = useState('feature-0');

    return (
      <div className="w-72" data-testid="picker-mobile" data-value={value}>
        <Field>
          <Field.Label>Base branch</Field.Label>
          <OptionPicker
            presentation="mobile"
            items={longItems}
            value={value}
            onValueChange={setValue}
            labels={labels}
            placeholder="Choose branch"
          />
        </Field>
      </div>
    );
  },
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole('combobox', { name: 'Base branch' });
    await userEvent.click(trigger);

    const searchInput = await until(
      () => document.querySelector<HTMLInputElement>('[role=dialog] input'),
      'OptionPicker mobile sheet opens with search input',
    );
    assert(
      document.activeElement !== searchInput,
      'Search input is not auto-focused on open so keyboard stays closed.',
    );

    const collapsedToggle = document.querySelector<HTMLButtonElement>(
      '[role=group] button[aria-expanded="false"]',
    );
    assert(collapsedToggle, 'Unavailable group starts collapsed.');
    assert(
      collapsedToggle.textContent?.includes('Unavailable (2)'),
      'Unavailable group shows count of 2.',
    );

    const visibleOptions = [...document.querySelectorAll<HTMLElement>('[role=option]')];
    assert(
      visibleOptions.every((el) => !el.textContent?.includes('Protected release branch')),
      'Unavailable options are hidden while group is collapsed.',
    );

    await userEvent.click(searchInput);
    await userEvent.type(searchInput, 'release');

    await until(
      () =>
        [...document.querySelectorAll<HTMLElement>('[role=option]')].some((el) =>
          el.textContent?.includes('Protected release branch'),
        ),
      'Searching reveals matching unavailable option with its reason',
    );

    await userEvent.clear(searchInput);
    const feature3 = await until(
      () =>
        [...document.querySelectorAll<HTMLElement>('[role=option]')].find((el) =>
          el.textContent?.includes('feature/task-3'),
        ),
      'Clearing search restores available options',
    );
    await userEvent.click(feature3);

    await until(
      () => !document.querySelector('[role=dialog]'),
      'Selecting an option closes the sheet',
    );
    assert(
      canvas.getByTestId('picker-mobile').getAttribute('data-value') === 'feature-3',
      'Value updates to feature-3.',
    );
  },
};

export const MultiSelectMobileBufferedDoneAndDiscard: Story = {
  render: function MultiSelectMobileRender() {
    const [value, setValue] = useState<string[]>(['pl']);

    return (
      <div className="w-72" data-testid="multi-mobile" data-value={value.join(',')}>
        <Field>
          <Field.Label>Languages</Field.Label>
          <MultiSelect
            presentation="mobile"
            value={value}
            onValueChange={setValue}
            placeholder="Select languages"
            labels={{ done: 'Done', close: 'Close' }}
          >
            <ComboboxItem value="pl">Polish</ComboboxItem>
            <ComboboxItem value="en">English</ComboboxItem>
            <ComboboxItem value="de">German</ComboboxItem>
          </MultiSelect>
        </Field>
      </div>
    );
  },
  play: async ({ canvas, userEvent }) => {
    const trigger = canvas.getByRole('combobox', { name: 'Languages' });
    await userEvent.click(trigger);

    const dialog = await until(
      () => document.querySelector<HTMLElement>('[role=dialog]'),
      'MultiSelect mobile sheet opens',
    );

    const english = [...dialog.querySelectorAll<HTMLElement>('[role=option]')].find((el) =>
      el.textContent?.includes('English'),
    );
    assert(english, 'English option is present');
    await userEvent.click(english);

    assert(
      canvas.getByTestId('multi-mobile').getAttribute('data-value') === 'pl',
      'Toggling option in mobile MultiSelect buffers change until Done.',
    );

    const doneButton = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(
      (btn) => btn.textContent?.trim() === 'Done',
    );
    assert(doneButton, 'Done button is present in footer');
    await userEvent.click(doneButton);

    await until(() => !document.querySelector('[role=dialog]'), 'Sheet closes after Done');
    assert(
      canvas.getByTestId('multi-mobile').getAttribute('data-value') === 'pl,en',
      'Done commits buffered selection.',
    );

    // Reopen, toggle German, and close via Close button -> should discard German
    await userEvent.click(trigger);
    const dialog2 = await until(
      () => document.querySelector<HTMLElement>('[role=dialog]'),
      'MultiSelect sheet reopens',
    );
    const german = [...dialog2.querySelectorAll<HTMLElement>('[role=option]')].find((el) =>
      el.textContent?.includes('German'),
    );
    assert(german, 'German option is present');
    await userEvent.click(german);

    const closeButton = dialog2.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    assert(closeButton, 'Close button is present');
    await userEvent.click(closeButton);

    await until(() => !document.querySelector('[role=dialog]'), 'Sheet closes on Close');
    assert(
      canvas.getByTestId('multi-mobile').getAttribute('data-value') === 'pl,en',
      'Closing without Done discards buffered changes.',
    );
  },
};

export const MobileRequiredFormSubmitFocusesVisibleTrigger: Story = {
  render: function MobileRequiredFormRender() {
    const [env, setEnv] = useState<string | undefined>(undefined);
    const [submitted, setSubmitted] = useState('');

    return (
      <form
        className="grid w-72 gap-3"
        data-testid="required-mobile-form"
        data-submitted={submitted}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const raw = data.get('env');
          setSubmitted(typeof raw === 'string' ? raw : '');
        }}
      >
        <Field>
          <Field.Label>Environment</Field.Label>
          <Select presentation="mobile" name="env" required value={env} onValueChange={setEnv}>
            <SelectTrigger>
              <SelectValue placeholder="Choose environment" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="alpha">Alpha</SelectItem>
              <SelectItem value="beta">Beta</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <button type="submit">Submit</button>
      </form>
    );
  },
  play: async ({ canvas, userEvent }) => {
    const form = canvas.getByTestId('required-mobile-form');
    const trigger = canvas.getByRole('combobox', { name: 'Environment' });
    assert(trigger.getAttribute('aria-required') === 'true', 'Trigger exposes aria-required.');

    await userEvent.click(canvas.getByRole('button', { name: 'Submit' }));
    assert(form.getAttribute('data-submitted') === '', 'Empty required Select blocks submit.');
    await until(
      () => document.activeElement === trigger,
      'Native validation moves focus to the visible trigger, not the hidden input.',
    );

    await userEvent.click(trigger);
    const dialog = await until(
      () => document.querySelector<HTMLElement>('[role=dialog]'),
      'Select sheet opens after validation focus',
    );
    const beta = [...dialog.querySelectorAll<HTMLElement>('[role=option]')].find((el) =>
      el.textContent?.includes('Beta'),
    );
    assert(beta, 'Beta option is present');
    await userEvent.click(beta);
    await until(() => !document.querySelector('[role=dialog]'), 'Sheet closes after selection');

    await userEvent.click(canvas.getByRole('button', { name: 'Submit' }));
    assert(form.getAttribute('data-submitted') === 'beta', 'Valid form submits chosen value.');
  },
};

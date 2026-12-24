import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { ComboboxItem } from '../Combobox';
import { Field } from '../Field';
import { Dialog, DialogBody, DialogContent, DialogTitle } from '../../overlays/Dialog';
import { MultiSelect } from './MultiSelect';

const meta = {
  title: 'Nevo UI/Forms/MultiSelect/Contract',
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

async function until(read: () => unknown, message: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (read()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  throw new Error(`Timed out: ${message}`);
}

const cities = ['Gdańsk', 'Kraków', 'Łódź', 'Warszawa', 'Wrocław'];
const listbox = () => document.querySelector<HTMLElement>('[role=listbox]');
/** The list renders in a portal outside the canvas. */
const option = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role=option]')].find(
    ({ textContent }) => textContent === name,
  );
const chosen = () =>
  [...document.querySelectorAll('[data-multi-select-part=chosen]')]
    .map(({ textContent }) => textContent)
    .join();
const field = () => document.querySelector<HTMLInputElement>('input[role=combobox]')!;

function Cities({ disabled, initial = [] }: { disabled?: boolean; initial?: string[] }) {
  const [value, setValue] = useState(initial);

  return (
    <Field className="m-4 w-72">
      <Field.Label>Cities</Field.Label>
      <MultiSelect
        disabled={disabled}
        placeholder="Choose cities"
        value={value}
        onValueChange={setValue}
      >
        {cities.map((city) => (
          <ComboboxItem key={city} value={city}>
            {city}
          </ComboboxItem>
        ))}
      </MultiSelect>
    </Field>
  );
}

export const PointerKeepsTheListOpen: Story = {
  render: () => <Cities />,
  play: async ({ canvas, userEvent }) => {
    const input = canvas.getByRole('combobox', { name: 'Cities' });
    await userEvent.click(input);
    await until(() => option('Kraków'), 'the list opens on a click');
    await userEvent.click(option('Kraków')!);
    await until(() => chosen() === 'Kraków', 'the first option is chosen');
    await userEvent.click(option('Wrocław')!);
    await until(() => chosen() === 'Kraków,Wrocław', 'the second option is added');
    assert(listbox(), 'The list stays open.');
    assert(
      field().placeholder === 'Choose cities',
      'The placeholder is the same next to chosen options.',
    );
    const list = listbox()!.parentElement!.getBoundingClientRect();
    const control = input.parentElement!.getBoundingClientRect();
    assert(
      Math.abs(list.left - control.left) <= 1,
      `The list starts on the edge of the field: ${list.left}, ${control.left}.`,
    );
    assert(list.width >= control.width - 1, 'The list is as wide as the field.');
    await userEvent.click(option('Kraków')!);
    await until(() => chosen() === 'Wrocław', 'a chosen option is removed in the list');
    await userEvent.click(canvas.getByLabelText('Remove Wrocław'));
    await until(() => chosen() === '', 'the button removes an option');
    assert(document.activeElement === input, 'The input keeps the focus.');
  },
};

export const Keyboard: Story = {
  render: () => <Cities initial={['Gdańsk']} />,
  play: async ({ userEvent }) => {
    await userEvent.type(field(), 'lodz');
    await until(() => option('Łódź') && !option('Kraków'), 'typing filters');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await until(() => chosen() === 'Gdańsk,Łódź', 'Enter adds the option');
    await until(() => field().value === '', 'the typed text is cleared');
    await userEvent.keyboard('{Backspace}');
    await until(() => chosen() === 'Gdańsk', 'Backspace removes the last option');
    await userEvent.type(field(), 'wro{Enter}');
    await until(() => chosen() === 'Gdańsk,Wrocław', 'Enter takes the only match');
    await userEvent.keyboard('{Backspace}');
    await userEvent.type(field(), 'xyz');
    await userEvent.tab();
    await until(() => !listbox() && field().value === '', 'Tab closes and drops the typed text');
    assert(chosen() === 'Gdańsk', 'Unfinished text changes nothing.');
  },
};

export const KeyboardRemovesAnyChosenOption: Story = {
  render: () => <Cities initial={['Gdańsk', 'Kraków', 'Łódź']} />,
  play: async ({ userEvent }) => {
    await userEvent.type(field(), 'krak');
    await until(() => option('Kraków') && !option('Łódź'), 'typing finds a chosen option');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await until(() => chosen() === 'Gdańsk,Łódź', 'Enter removes it');
  },
};

export const DisabledStaysClosed: Story = {
  render: () => <Cities disabled initial={['Gdańsk']} />,
  play: async () => {
    const control = field().parentElement!;
    for (const target of [control, field()]) {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert(!listbox(), 'A disabled field opens no list.');
    }
  },
};

/** An input method takes Enter to accept the typed characters. */
export const EnterOfAnInputMethodChoosesNothing: Story = {
  render: () => <Cities />,
  play: async ({ userEvent }) => {
    await userEvent.type(field(), 'wro');
    await until(() => option('Wrocław') && !option('Kraków'), 'typing filters');
    const enter = (isComposing: boolean) =>
      field().dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          isComposing,
          key: 'Enter',
        }),
      );
    enter(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert(chosen() === '', 'Enter of the input method chooses nothing.');
    enter(false);
    await until(() => chosen() === 'Wrocław', 'the next Enter takes the only match');
  },
};

export const InsideDialog: Story = {
  render: function InsideDialog() {
    const [open, setOpen] = useState(true);

    return (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Choose cities</DialogTitle>
          <DialogBody>
            <Cities />
          </DialogBody>
        </DialogContent>
      </Dialog>
    );
  },
  play: async ({ userEvent }) => {
    await until(field, 'the dialog opens');
    await userEvent.click(field());
    await until(() => option('Kraków'), 'the list opens');
    await userEvent.click(option('Kraków')!);
    await until(() => chosen() === 'Kraków', 'an option is chosen in a dialog');
    await userEvent.keyboard('{Escape}');
    await until(() => !listbox(), 'Escape closes the list');
    assert(document.querySelector('[role=dialog]'), 'Escape leaves the dialog open.');
    assert(chosen() === 'Kraków', 'Escape keeps the chosen options.');
  },
};

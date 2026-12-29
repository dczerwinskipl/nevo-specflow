import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { ChoiceList } from './ChoiceList';

const meta = {
  title: 'Nevo UI/Forms/ChoiceList',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const SingleRadioList: Story = {
  render: () => {
    const [value, setValue] = useState('auto');

    return (
      <div className="max-w-md">
        <ChoiceList
          aria-label="Jak przeprowadzić migrację?"
          value={value}
          onValueChange={setValue}
          options={[
            {
              value: 'auto',
              label: 'Migracja automatyczna',
              description: 'Agent przygotuje migrację.',
            },
            {
              value: 'manual',
              label: 'Migracja ręczna',
              description: 'Samodzielnie wykonasz migrację.',
            },
            { value: 'none', label: 'Bez migracji' },
          ]}
        />
      </div>
    );
  },
};

export const MultipleCheckboxList: Story = {
  render: () => {
    const [value, setValue] = useState<string[]>(['history']);

    return (
      <div className="max-w-md">
        <ChoiceList
          mode="multiple"
          aria-label="Obszary do sprawdzenia"
          value={value}
          onValueChange={setValue}
          options={[
            {
              value: 'history',
              label: 'Wczytywanie starszych wiadomości',
              description: 'Sprawdź paginację i zachowanie pozycji scrolla.',
            },
            {
              value: 'recovery',
              label: 'Odzyskiwanie sesji po restarcie',
            },
          ]}
        />
      </div>
    );
  },
};

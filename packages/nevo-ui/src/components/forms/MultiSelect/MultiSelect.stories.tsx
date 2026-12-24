import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { ComboboxGroup, ComboboxItem } from '../Combobox';
import { Field } from '../Field';
import { MultiSelect, type MultiSelectProps } from './MultiSelect';

const permissions = [
  ['invoices.read', 'View invoices'],
  ['invoices.edit', 'Create and edit invoices'],
  ['invoices.approve', 'Approve invoices'],
  ['reports.export', 'Export reports'],
  ['users.read', 'View users'],
  ['users.manage', 'Manage users'],
] as const;

const meta = {
  title: 'Nevo UI/Forms/MultiSelect',
  component: MultiSelect,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { children: null, onValueChange: () => {}, value: [] },
} satisfies Meta<typeof MultiSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

function Permissions({
  initial = [],
  label = 'Permissions',
  ...props
}: Partial<MultiSelectProps> & { initial?: string[]; label?: string }) {
  const [value, setValue] = useState(initial);

  return (
    <Field>
      <Field.Label>{label}</Field.Label>
      <MultiSelect
        addPlaceholder="Add…"
        placeholder="Choose permissions…"
        value={value}
        onValueChange={setValue}
        {...props}
      >
        {permissions.map(([id, name]) => (
          <ComboboxItem key={id} value={id}>
            {name}
          </ComboboxItem>
        ))}
      </MultiSelect>
    </Field>
  );
}

export const Default: Story = {
  render: () => (
    <div className="w-96">
      <Permissions initial={['invoices.read', 'invoices.approve']} />
    </div>
  ),
};

export const States: Story = {
  tags: ['visual', '!autodocs'],
  render: () => (
    <div className="grid w-96 gap-6">
      <Permissions label="Empty" />
      <Permissions initial={['invoices.read']} label="One option" />
      <Permissions initial={permissions.map(([id]) => id)} label="Several lines" />
      <Permissions initial={['invoices.read']} label="Invalid" invalid />
      <Permissions initial={['invoices.read', 'reports.export']} label="Disabled" disabled />
    </div>
  ),
};

export const Grouped: Story = {
  tags: ['visual', '!autodocs'],
  render: function Grouped() {
    const [value, setValue] = useState(['main']);

    return (
      <div className="w-96">
        <MultiSelect aria-label="Branches" value={value} onValueChange={setValue}>
          <ComboboxGroup label="Protected">
            <ComboboxItem value="main" description="Default branch">
              main
            </ComboboxItem>
          </ComboboxGroup>
          <ComboboxGroup label="Work in progress">
            <ComboboxItem value="feature">feature/multi-select</ComboboxItem>
            <ComboboxItem value="fix" description="Already merged." unavailable>
              fix/toast
            </ComboboxItem>
          </ComboboxGroup>
        </MultiSelect>
      </div>
    );
  },
};

/** The owner offers the typed text as one more option, so a value nobody used yet can be added. */
export const NewValues: Story = {
  tags: ['visual', '!autodocs'],
  render: function NewValues() {
    const [value, setValue] = useState(['Nordwind Trade']);
    const [typed, setTyped] = useState('');
    const known = [...new Set(['Nordwind Logistics', 'Nordwind Trade', ...value])];
    const text = typed.trim();

    return (
      <div className="w-96">
        <MultiSelect
          addPlaceholder="Add…"
          aria-label="Companies"
          value={value}
          onInputChange={setTyped}
          onValueChange={setValue}
        >
          {known.map((name) => (
            <ComboboxItem key={name} value={name}>
              {name}
            </ComboboxItem>
          ))}
          {text && !known.includes(text) ? (
            <ComboboxItem key={text} textValue={text} value={text}>
              Add “{text}”
            </ComboboxItem>
          ) : null}
        </MultiSelect>
      </div>
    );
  },
};

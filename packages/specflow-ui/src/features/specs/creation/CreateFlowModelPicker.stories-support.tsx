import { useId, useRef, useState } from 'react';
import {
  Button,
  Field,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupOption,
  TextInput,
} from '@nevo/ui';
import { ChevronDown } from 'lucide-react';
import type { StartProvider } from '../../sessions/start/catalogue/startCatalogue';

/** UNACCEPTED shared-selector proposal. Public DS primitives only; no material overrides. */
export function ProposedModelPicker({
  provider,
  value,
  onChange,
}: {
  provider: StartProvider;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const id = useId();
  const radios = useRef<HTMLDivElement>(null);
  const selected = provider.models.find((model) => model.id === value);
  const items = provider.models.filter((model) =>
    `${model.title} ${model.id}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );

  return (
    <Field>
      <Field.Label>
        <span id={id}>Model</span>
      </Field.Label>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setQuery('');
          }
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant="secondary"
            labelOverflow="wrap"
            trailingIcon={ChevronDown}
            aria-labelledby={id}
            className="w-full justify-between"
          >
            {selected?.title ?? 'Wybierz model'}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label="Wybierz model"
          className="w-(--radix-popover-trigger-width) max-h-[45dvh] p-3"
        >
          <div className="grid min-h-0 gap-3">
            <TextInput
              aria-label="Szukaj modelu"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Szukaj modelu"
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  radios.current?.querySelector<HTMLButtonElement>('[role=radio]')?.focus();
                }
              }}
            />
            <div className="max-h-[28dvh] overflow-y-auto overscroll-contain" ref={radios}>
              <RadioGroup
                aria-label="Model"
                value={value}
                onValueChange={onChange}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    setOpen(false);
                  }
                }}
              >
                {items.map((model) => (
                  <RadioGroupOption
                    key={model.id}
                    value={model.id}
                    label={model.title}
                    description={
                      provider.models.filter((candidate) => candidate.title === model.title)
                        .length > 1
                        ? model.id
                        : undefined
                    }
                    optionClassName="min-h-11 items-center"
                    onClick={() => setOpen(false)}
                  />
                ))}
              </RadioGroup>
              {!items.length && (
                <p className="text-body-sm text-content-muted">Brak pasujących modeli.</p>
              )}
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </Field>
  );
}

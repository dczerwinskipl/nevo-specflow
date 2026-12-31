import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@nevo/ui';
import type { ChangeRequest, HostingProvider } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { iconText, nameOf } from './changeRequestView';
import { ChangeRequestIcon } from './stateIcons';

/** Which pull request the page is about: a select, or its name when there is only one. */
export function ChangeRequestSelect({
  provider,
  changeRequests,
  selected,
  integration,
  onSelect,
}: {
  readonly provider: HostingProvider;
  readonly changeRequests: readonly ChangeRequest[];
  readonly selected: ChangeRequest;
  readonly integration: string | undefined;
  readonly onSelect: (number: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  /** What the icon says, for a screen reader. */
  const state = (changeRequest: ChangeRequest) => {
    const text = iconText(changeRequest, integration, now, i18n.language);

    return text ? <span className="sr-only">, {say(text)}</span> : null;
  };

  if (changeRequests.length < 2) {
    return (
      <div className="flex min-w-0 items-start gap-2 text-body-md font-medium text-content-primary">
        <span className="flex h-[1lh] items-center">
          <ChangeRequestIcon changeRequest={selected} />
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{nameOf(selected)}</span>
      </div>
    );
  }

  return (
    <Select value={String(selected.number)} onValueChange={(value) => onSelect(Number(value))}>
      <SelectTrigger
        aria-label={t(`git.changeRequests.one.${provider.term}`)}
        // A phone has room for the beginning of a title only: there it takes a second line.
        className="max-w-content-narrow pointer-coarse:h-auto pointer-coarse:min-h-11 pointer-coarse:py-2 pointer-coarse:[&>[data-design-slot=value]]:line-clamp-2 pointer-coarse:[&>[data-design-slot=value]]:whitespace-normal"
      >
        <ChangeRequestIcon changeRequest={selected} />
        <SelectValue>
          {nameOf(selected)}
          {state(selected)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {changeRequests.map((changeRequest) => (
          <SelectItem
            key={changeRequest.number}
            value={String(changeRequest.number)}
            textValue={nameOf(changeRequest)}
          >
            <span className="flex min-w-0 items-start gap-2">
              <span className="flex h-[1lh] items-center">
                <ChangeRequestIcon changeRequest={changeRequest} />
              </span>
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
                {nameOf(changeRequest)}
              </span>
              {state(changeRequest)}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

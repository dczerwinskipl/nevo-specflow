import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@nevo/ui';
import type { ChangeRequest, HostingProvider } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { nameOf } from './changeRequestView';
import { ChangeRequestIcon } from './stateIcons';

/** Which pull request the page is about: a select, or its name when there is only one. */
export function ChangeRequestSelect({
  provider,
  changeRequests,
  selected,
  onSelect,
}: {
  readonly provider: HostingProvider;
  readonly changeRequests: readonly ChangeRequest[];
  readonly selected: ChangeRequest;
  readonly onSelect: (number: number) => void;
}) {
  const { t } = useTranslation();
  if (changeRequests.length < 2) {
    return (
      <div className="flex min-w-0 items-start gap-2 text-body-md text-content-primary">
        <span className="flex h-[1lh] items-center">
          <ChangeRequestIcon changeRequest={selected} />
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{nameOf(selected)}</span>
      </div>
    );
  }

  return (
    <Select value={String(selected.number)} onValueChange={(value) => onSelect(Number(value))}>
      <SelectTrigger aria-label={t(`git.changeRequests.one.${provider.term}`)}>
        <ChangeRequestIcon changeRequest={selected} />
        <SelectValue>{nameOf(selected)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {changeRequests.map((changeRequest) => (
          <SelectItem
            key={changeRequest.number}
            value={String(changeRequest.number)}
            textValue={nameOf(changeRequest)}
          >
            <span className="flex min-w-0 items-center gap-2">
              <ChangeRequestIcon changeRequest={changeRequest} />
              <span className="min-w-0 truncate">{nameOf(changeRequest)}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

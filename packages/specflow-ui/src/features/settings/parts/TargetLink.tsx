import type { ReactNode } from 'react';
import { cn, hitAreaClassName, type IconGlyph } from '@nevo/ui';
import { iconLinkClassName, IconLinkContent } from '../../../shared/controls/IconLink';
import { productIcons } from '../../../shared/product-icons';
import type { SettingsPageId, SettingsPlace } from '../pages/settingsPages';
import { PlaceLink } from '../pages/settingsPlace';

const targetIcons: Partial<Record<SettingsPageId, IconGlyph>> = {
  workflows: productIcons.workflowStep,
  'specification-types': productIcons.specification.item,
  'task-types': productIcons.task.item,
  'document-types': productIcons.document.item,
  'agent-roles': productIcons.agent,
};

/**
 * The link of a value to the definition or the agent it names, with the icon of its kind. An agent
 * has none: its own icon stands beside its name.
 */
export function TargetLink({
  place,
  icon = targetIcons[place.page],
  className,
  children,
}: {
  place: SettingsPlace;
  icon?: IconGlyph;
  className?: string;
  children: ReactNode;
}) {
  return (
    <PlaceLink place={place} className={cn(hitAreaClassName, iconLinkClassName, className)}>
      <IconLinkContent icon={icon}>{children}</IconLinkContent>
    </PlaceLink>
  );
}

/**
 * Several links in one value. Each keeps the height of a target, so neighbours on two lines do not
 * share it; the first and the last line stand where text would.
 */
export function TargetLinks({
  places,
}: {
  places: readonly { readonly place: SettingsPlace; readonly title: string }[];
}) {
  return (
    <span className="-my-[calc((var(--target-size)-1lh)/2)] flex flex-col gap-x-4 @min-[36rem]/settings:flex-row @min-[36rem]/settings:flex-wrap">
      {places.map(({ place, title }) => (
        <span
          key={`${place.page}/${place.item ?? ''}`}
          className="flex min-h-(--target-size) items-center"
        >
          <TargetLink place={place}>{title}</TargetLink>
        </span>
      ))}
    </span>
  );
}

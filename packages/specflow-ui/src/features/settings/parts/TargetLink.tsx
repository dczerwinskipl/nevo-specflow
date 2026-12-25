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
 * Several links in one value. Each has the height of a target around its lines, so neighbours do
 * not share it; the first and the last line stand where text would.
 */
export function LinkLines({
  links,
  className,
}: {
  links: readonly { readonly key: string; readonly link: ReactNode }[];
  className?: string;
}) {
  return (
    <span className={cn('-my-[calc((var(--target-size)-1lh)/2)] flex flex-col', className)}>
      {links.map(({ key, link }) => (
        <span key={key} className="flex min-w-0 py-[calc((var(--target-size)-1lh)/2)]">
          {link}
        </span>
      ))}
    </span>
  );
}

/** Links to several definitions: beside each other where there is room. */
export function TargetLinks({
  places,
}: {
  places: readonly { readonly place: SettingsPlace; readonly title: string }[];
}) {
  return (
    <LinkLines
      className="gap-x-4 @min-[36rem]/settings:flex-row @min-[36rem]/settings:flex-wrap"
      links={places.map(({ place, title }) => ({
        key: `${place.page}/${place.item ?? ''}`,
        link: <TargetLink place={place}>{title}</TargetLink>,
      }))}
    />
  );
}

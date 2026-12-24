import type { ReactNode } from 'react';

import { Typography } from '../../components/foundations/Typography';
import { StandaloneShell, type StandaloneShellProps } from './StandaloneShell';

export interface StandaloneScreenProps extends Omit<
  StandaloneShellProps,
  'desktopHeader' | 'mobileHeader'
> {
  /** The product logo: `sm` above the phone sheet, `lg` inside the desktop card. */
  brand: (size: 'sm' | 'lg') => ReactNode;
  /** Opposite the logo, for example a `LanguageMenu`. */
  action?: ReactNode;
}

/** `StandaloneShell` with the product logo and one action in its header, for example for sign-in. */
export function StandaloneScreen({ brand, action, ...props }: StandaloneScreenProps) {
  return (
    <StandaloneShell
      {...props}
      desktopHeader={
        <>
          {brand('lg')}
          {action}
        </>
      }
      mobileHeader={
        <>
          {brand('sm')}
          {action}
        </>
      }
    />
  );
}

export interface StandaloneScreenHeaderProps {
  readonly title: string;
  readonly description: string;
}

/** The title block of a standalone screen. */
export function StandaloneScreenHeader({ title, description }: StandaloneScreenHeaderProps) {
  return (
    <div className="grid gap-2">
      <Typography as="h1" variant="title-lg">
        {title}
      </Typography>
      <Typography className="text-content-secondary" variant="body-md">
        {description}
      </Typography>
    </div>
  );
}

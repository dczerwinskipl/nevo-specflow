import { Typography } from '@nevo/ui';
import type { HostingProvider } from '@nevo/specflow-contracts/specs';
import { useMessage } from '../../../i18n/message';
import { titleOf } from './changeRequestView';

/** `Pull requests` or `Merge requests`, by the provider's word. */
export function PullRequestsHeading({ provider }: { readonly provider: HostingProvider }) {
  const say = useMessage();

  return (
    <Typography as="h2" variant="section-title" className="text-content-primary">
      {say(titleOf(provider))}
    </Typography>
  );
}

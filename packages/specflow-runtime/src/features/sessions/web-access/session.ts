import type { SessionAssociationOrigin } from '@nevo/specflow-contracts/sessions';

/**
 * Whether the role a Session of a Specification works in may use the web. Asked for every Turn of the
 * Session, whoever starts it, so a role never gets the web back with a later message.
 */
export type SessionWebAccess = (session: {
  readonly sessionId: string;
  readonly specId: string;
  readonly origin: SessionAssociationOrigin;
}) => Promise<boolean>;

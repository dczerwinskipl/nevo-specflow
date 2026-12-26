export {
  WINDOWS_BASE_ENVIRONMENT,
  projectProviderEnvironment,
  withRuntimeEntries,
  type ProviderEnvironment,
} from './environment';
export { createDiagnosticStore, sanitizeDiagnostic, type DiagnosticStore } from './diagnostics';
export { createInvocationScope, type InvocationScope } from './scope';
export type { ShortenLine } from './framing';
export { launchOwnedProcess, ProviderProcessError, type ProcessExit } from './owned-process';
export { nativeStopEvidence, type NativeStopEvidence } from './native-stop';
export { parseProcessIdentity, type NativeProcessIdentity } from './process-identity';

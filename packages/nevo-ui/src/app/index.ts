export {
  AppShell,
  useAppNavigation,
  type AppNavigationMode,
  type AppShellProps,
} from './shell/AppShell';
export { AppNavigationFrame, type AppNavigationFrameProps } from './shell/AppNavigationFrame';
export { StandaloneShell, type StandaloneShellProps } from './shell/StandaloneShell';
export {
  StandaloneScreen,
  StandaloneScreenHeader,
  type StandaloneScreenHeaderProps,
  type StandaloneScreenProps,
} from './shell/StandaloneScreen';
export { useAppNavigationFocus, type AppNavigationCommit } from './shell/useAppNavigationFocus';
export {
  AppContent,
  AppContentContainer,
  useAppContentScrollOwner,
  type AppContentScrollOwner,
  AppWorkspace,
  AppWorkspaceBody,
  useWorkspaceBodyScroll,
  AppWorkspaceHeader,
  AppWorkspaceSlots,
  WorkspaceHeader,
  WorkspaceHeaderIdentity,
  useWorkspacePrimaryScroll,
  useWorkspacePrimarySheet,
  type AppWorkspaceProps,
  type AppWorkspaceSlot,
  type AppWorkspaceSlotsProps,
  type WorkspaceHeaderAction,
  type WorkspaceHeaderActionDirect,
  type WorkspaceHeaderActionGroup,
  type WorkspaceHeaderMenu,
  type WorkspaceHeaderActionTone,
  type WorkspaceHeaderDensity,
  type WorkspaceHeaderProps,
} from './workspace/AppWorkspace';
export {
  AppWorkspaceProvider,
  useSecondaryNavigation,
  useSecondaryStack,
  useSecondaryLeaveGuard,
  useRegisterPinnedSecondaryTab,
  type PinnedSecondaryTabInput,
  type AppWorkspaceProviderProps,
} from './workspace/WorkspaceContext';
export {
  defineSecondaryStack,
  type SecondaryData,
  type SecondaryLocalNavigation,
  type SecondaryScreenProps,
  type SecondaryStackDefinition,
  type SecondaryStackActions,
} from './workspace/SecondaryStack';
export type { AppWorkspaceSurface } from './workspace/workspaceSurface';
export type {
  AppWorkspaceSplitMode,
  AppWorkspaceShare,
  AppWorkspaceSplit,
  AppWorkspaceFit,
} from './workspace/workspaceSizing';
export { APP_NAVIGATION_INLINE_PADDING, APP_SHELL_GAP } from './workspace/workspaceSizing';
export * from './floating';
export { useWorkspaceCapabilities } from './workspace/useWorkspaceCapabilities';
export { useWorkspaceLayout, type WorkspaceLayout } from './workspace/useWorkspaceLayout';
export { useSecondaryDetailHeaderHosted } from './workspace/secondaryDetailHeaderHost';
export {
  useSecondaryPresentation,
  type SecondaryPresentationRequest,
} from './workspace/secondaryPresentation';
export type {
  AppContentContainerSize,
  AppWorkspaceBack,
  AppWorkspacePrimaryRegionProps,
  AppWorkspaceRegionProps,
  AppWorkspaceSecondaryRegionProps,
} from './workspace/AppWorkspace';
export * from './theme';

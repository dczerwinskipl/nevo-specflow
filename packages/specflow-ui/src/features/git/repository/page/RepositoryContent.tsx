import { OpenUpdateSection } from '../merge/OpenUpdateSection';
import { Details, type RegisteredCheckout } from '../sections/Details';
import { PageDialogs } from '../sections/PageDialogs';
import { BranchContent } from './BranchContent';
import type { RepositorySelection } from './repositorySelection';
import type { RepositoryPageState } from './useRepositoryPage';

/** The page's own column of a Specification's branch, with everything that can be done with it. */
export const RepositoryContent = ({
  page,
  selection,
  registered,
  title,
}: {
  readonly page: RepositoryPageState;
  readonly selection: RepositorySelection;
  readonly registered: RegisteredCheckout;
  /** Of the Specification. */
  readonly title: string;
}) => (
  <BranchContent
    page={page}
    selection={selection}
    parts={{
      update: (part) => <OpenUpdateSection page={page} {...part} />,
      details: <Details page={page} registered={registered} />,
    }}
    dialogs={(onCloseAutoFocus, navigation) => (
      <PageDialogs
        page={page}
        title={title}
        navigation={navigation}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    )}
  />
);

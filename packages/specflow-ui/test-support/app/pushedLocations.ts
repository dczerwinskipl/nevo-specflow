import { createMemoryHistory } from '@tanstack/react-router';

/**
 * A memory history at `/` that records the new entries pushed onto it (path with search), for a test
 * that checks where an action took the owner. Only pushes: a replace or the guards' redirects that
 * follow are not recorded, so nothing has to be rendered at the target.
 */
export function pushedLocations() {
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const pushed: string[] = [];
  history.subscribe(({ location, action }) => {
    if (action.type === 'PUSH') {
      pushed.push(location.href);
    }
  });

  return { history, pushed };
}

import { describe, expect, it } from 'vitest';
import { createMemoryHistory } from '@tanstack/react-router';
import { createSpecFlowRouter } from '../router';
import { createSpecFlowAppServices } from '../../services';
import {
  isDocumentsLocation,
  isProjectRepositoryPath,
  isScrollRestoredSpecificationPath,
  isSpecificationOverviewPath,
  isWithinSpecDocuments,
} from './routeScope';

// The full paths the router hands to blockers, read from the application's real route tree.
const router = createSpecFlowRouter(
  createMemoryHistory({ initialEntries: ['/'] }),
  createSpecFlowAppServices(),
);
const fullPathOf = (id: string) =>
  (router.routesById as Record<string, { fullPath: string }>)[id]!.fullPath;
const documentsRoute = { fullPath: fullPathOf('/_app/specs/$specId/documents-layout/documents') };
const documentDetailRoute = {
  fullPath: fullPathOf('/_app/specs/$specId/documents-layout/documents/$documentId'),
};

const at = (fullPath: string, params: Record<string, unknown>) => ({ fullPath, params });

describe('documents locations', () => {
  it('recognises the real Documents routes by their full path', () => {
    expect(isDocumentsLocation(at(documentsRoute.fullPath, {}))).toBe(true);
    expect(isDocumentsLocation(at(documentDetailRoute.fullPath, {}))).toBe(true);
    expect(isDocumentsLocation(at('/specs/$specId/sessions', {}))).toBe(false);
    expect(isDocumentsLocation(at('/specs/$specId/documents-archive', {}))).toBe(false);
  });

  it('treats list <-> document and document <-> document of one specification as inside', () => {
    const list = at(documentsRoute.fullPath, { specId: 's' });
    const a = at(documentDetailRoute.fullPath, { specId: 's', documentId: 'a' });
    const b = at(documentDetailRoute.fullPath, { specId: 's', documentId: 'b' });
    expect(isWithinSpecDocuments(a, b)).toBe(true);
    expect(isWithinSpecDocuments(list, a)).toBe(true);
    expect(isWithinSpecDocuments(a, list, 's')).toBe(true);
  });

  it('is not inside when the specification differs or the screen is left', () => {
    const a = at(documentDetailRoute.fullPath, { specId: 's', documentId: 'a' });
    const other = at(documentDetailRoute.fullPath, { specId: 'x', documentId: 'a' });
    expect(isWithinSpecDocuments(a, other)).toBe(false);
    expect(isWithinSpecDocuments(a, other, 's')).toBe(false);
    expect(isWithinSpecDocuments(a, at('/specs/$specId', { specId: 's' }))).toBe(false);
    expect(isWithinSpecDocuments(a, a, 'x')).toBe(false);
  });
});

describe('the scroll-restored screen', () => {
  it('is the Specification Overview only', () => {
    expect(isSpecificationOverviewPath('/specs/admission')).toBe(true);
    expect(isSpecificationOverviewPath('/specs/admission/')).toBe(true);
    expect(isSpecificationOverviewPath('/specs/new')).toBe(false);
    expect(isSpecificationOverviewPath('/specs/admission/documents')).toBe(false);
    expect(isSpecificationOverviewPath('/workspaces/main/docs/a')).toBe(false);
    expect(isSpecificationOverviewPath('/')).toBe(false);
  });

  it('is what the router restores (and nothing else)', () => {
    const restores = router.options.scrollRestoration;
    if (typeof restores !== 'function') {
      throw new Error('The router restores the scroll of chosen screens only.');
    }

    const at = (pathname: string) =>
      restores({ location: { pathname } as Parameters<typeof restores>[0]['location'] });
    expect(isScrollRestoredSpecificationPath('/specs/admission/tasks')).toBe(true);
    expect(isScrollRestoredSpecificationPath('/specs/admission/tasks/T-01')).toBe(true);
    expect(isScrollRestoredSpecificationPath('/specs/new')).toBe(false);
    expect(at('/specs/admission')).toBe(true);
    expect(at('/specs/admission/tasks')).toBe(true);
    expect(at('/specs/admission/tasks/T-01')).toBe(true);
    expect(at('/specs/admission/documents')).toBe(false);
    expect(at('/workspaces/main/docs/a')).toBe(false);
  });
});

it('tells the Repository of the project from the Branch page of a Specification', () => {
  expect(isProjectRepositoryPath('/repository')).toBe(true);
  expect(isProjectRepositoryPath('/repository/branches')).toBe(true);
  expect(isProjectRepositoryPath('/specs/s/repository')).toBe(false);
  expect(isProjectRepositoryPath('/repositoryx')).toBe(false);
});

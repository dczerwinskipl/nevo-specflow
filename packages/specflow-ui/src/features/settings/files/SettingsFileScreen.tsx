import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AppContent, AppWorkspace, BreadcrumbItem, WorkspaceHeader } from '@nevo/ui';
import { isApiError, useApiErrorMessage, type ApiError } from '../../../api';
import { LocationLink } from '../../../app/navigation/LocationLink';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import {
  WorkspaceFileViewer,
  type WorkspaceFileViewerState,
} from '../../../shared/workspace-file-viewer';
import type { SettingsPlace } from '../pages/settingsPages';
import { settingsTarget } from '../pages/settingsPlace';
import { isSettingsForbidden, useSettings, useSettingsFile } from '../read-model';
import { placeTitle } from '../screen/placeTitle';
import { SettingsLocation } from '../screen/SettingsLocation';
import { SettingsForbidden } from '../screen/SettingsStates';
import { markdownLinksOf } from './FileLink';
import { fileRefusal } from './fileRefusal';
import { OpenFileProvider } from './fileVisit';
import { onPlainClick, useFileReturn } from './useFileReturn';

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

const noAnswer = { kind: 'protocol' } as ApiError;

function useViewerState({ data, error }: ReturnType<typeof useSettingsFile>) {
  const { t } = useTranslation();
  const failure = useApiErrorMessage(isApiError(error) ? error : noAnswer);

  const refusal = fileRefusal(isApiError(error) ? error.code : undefined);

  return useMemo<WorkspaceFileViewerState>(() => {
    // A refusal is news of the file, so it wins over an earlier read; no answer does not.
    if (data && !refusal) {
      return { status: 'ready', file: data };
    }

    // Without its code: the viewer's own words for one are about the folder of a Session.
    return error
      ? {
          status: 'error',
          message: refusal ? t(`settings.files.refused.${refusal}`) : failure.description,
        }
      : { status: 'loading' };
  }, [data, error, refusal, failure.description, t]);
}

/** One Markdown file of the project, in the viewer a Session's messages open files in. */
export function SettingsFileScreen({ path, from }: { path: string; from?: SettingsPlace }) {
  const { t } = useTranslation();
  const file = useSettingsFile(path);
  const settings = useSettings();
  const state = useViewerState(file);
  const { previous, toPage } = useFileReturn(from);
  const renderLink = useMemo(() => markdownLinksOf(path), [path]);
  const name = nameOf(path);
  const labels = useWorkspaceLabels(name);
  if (isSettingsForbidden(file.error)) {
    return <SettingsForbidden />;
  }

  const title = from && placeTitle(from, settings.data, t);
  const backTo = (parent: string, onBack: () => void) => ({
    label: t('navigation.backTo', { parent }),
    onBack,
  });

  return (
    <OpenFileProvider value={{ path, from }}>
      <AppWorkspace fit="bounded" scroll="content" labels={labels}>
        <AppWorkspace.Primary
          header={
            <WorkspaceHeader
              as="span"
              title={name}
              identityContent={
                <SettingsLocation narrow={title ?? t('settings.title')}>
                  {[
                    ...(from?.item === undefined
                      ? []
                      : [
                          <BreadcrumbItem key="page">
                            <LocationLink
                              {...settingsTarget({ page: from.page })}
                              className="hover:text-content-link"
                            >
                              {t(`settings.menu.pages.${from.page}`)}
                            </LocationLink>
                          </BreadcrumbItem>,
                        ]),
                    ...(from && toPage
                      ? [
                          <BreadcrumbItem key="from">
                            <LocationLink
                              {...settingsTarget(from)}
                              onClick={onPlainClick(toPage)}
                              className="hover:text-content-link"
                            >
                              {title}
                            </LocationLink>
                          </BreadcrumbItem>,
                        ]
                      : []),
                    <BreadcrumbItem key="file" current>
                      {name}
                    </BreadcrumbItem>,
                  ]}
                </SettingsLocation>
              }
            />
          }
          back={
            previous
              ? backTo(nameOf(previous.path), previous.open)
              : title !== undefined && toPage
                ? backTo(title, toPage)
                : undefined
          }
        >
          {/* A file starts at its top. */}
          <AppContent key={path} className="h-full w-full">
            <WorkspaceFileViewer state={state} requestedPath={path} renderLink={renderLink} />
          </AppContent>
        </AppWorkspace.Primary>
      </AppWorkspace>
    </OpenFileProvider>
  );
}

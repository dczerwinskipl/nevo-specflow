import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, Typography, choiceSurfaceClassName, cn } from '@nevo/ui';
import { CreateShell } from '../../features/specs/creation/CreateShell';
import { CreateStartFlow } from '../../features/specs/creation/start/CreateStartFlow';
import {
  projectEntryPoints,
  type CreateEntryPointId,
} from '../../features/specs/creation/start/entryPoints';
import { startWayKey } from '../../features/specs/creation/start/useStartWay';
import { useMessage } from '../../i18n/message';

/** PROTOTYPE ONLY: the tiles a first visit could show before the production form. */
function StartTiles({ onChoose }: { onChoose: (id: CreateEntryPointId) => void }) {
  const { i18n } = useTranslation();
  const text = useMessage();

  return (
    <CreateShell>
      <div className="grid gap-6">
        <Typography as="h1" variant="title-lg">
          {i18n.resolvedLanguage === 'pl' ? 'Jak chcesz zacząć?' : 'How do you want to start?'}
        </Typography>
        <ul className="m-0 grid list-none items-stretch gap-4 p-0 @2xl:grid-cols-2">
          {projectEntryPoints.map((entry) => (
            <li key={entry.id} className="grid">
              <button
                type="button"
                className={cn(choiceSurfaceClassName, 'grid content-start gap-2 p-5')}
                onClick={() => onChoose(entry.id)}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <Icon name={entry.icon} className="text-status-info" />
                  <strong className="text-title-md">{text(entry.title)}</strong>
                </span>
                <span className="text-body-md text-content-secondary">{text(entry.text)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </CreateShell>
  );
}

export function CreateEntryMock({ firstVisitScreen }: { firstVisitScreen: boolean }) {
  const [chosen, setChosen] = useState(!firstVisitScreen);

  return chosen ? (
    <CreateStartFlow onStarted={() => undefined} />
  ) : (
    <StartTiles
      onChoose={(id) => {
        localStorage.setItem(startWayKey, JSON.stringify(id));
        setChosen(true);
      }}
    />
  );
}

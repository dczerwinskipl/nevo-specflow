# Do review — otwarty dropdown workspace

Porównanie main `6f2e1bc14` z PR #297 HEAD `3d6ff8db7`, w identycznym stanie po zakończeniu animacji. **Nie potwierdzono regresji ani problemu czytelności w tym stanie; kod i materiały pozostają bez zmian.** To poprawione porównanie stanu, nie screenshoty po nowej poprawce CSS.

Poprzednie before nie pokazywało otwartego dropdownu. Przyczyną błędnego materiału dowodowego było przechwytywanie `fullPage`, które przy 320 px mogło zmienić viewport i zamknąć Radix Select. Nowy skrypt przechwytuje rzeczywisty viewport; sprawdza otwarcie i brak animacji przed oraz po każdym zrzucie.

## Identyczny stan

Story `specflow-features-workspace-selection--default`, wariant `long-names`; istniejący workspace, zaznaczona długa gałąź `feature/platform/very-long-descriptive-branch-name-for-overflow-checks-0001`, ponownie otwarta lista. Wszystkie 16 zrzutów: `state=open`, `opacity=1`, `transform=none`, 0 aktywnych animacji; po screenshotcie nadal otwarte i bez animacji.

## Dark

| Rozmiar | Main | HEAD #297 |
| --- | --- | --- |
| 320 × 640 | ![Main dark 320](dropdown-main-dark-320.png) | ![HEAD dark 320](dropdown-head-dark-320.png) |
| 375 × 812 | ![Main dark 375](dropdown-main-dark-375.png) | ![HEAD dark 375](dropdown-head-dark-375.png) |
| 768 × 1024 | ![Main dark 768](dropdown-main-dark-768.png) | ![HEAD dark 768](dropdown-head-dark-768.png) |
| 1440 × 900 | ![Main dark 1440](dropdown-main-dark-1440.png) | ![HEAD dark 1440](dropdown-head-dark-1440.png) |

## Light

| Rozmiar | Main | HEAD #297 |
| --- | --- | --- |
| 320 × 640 | ![Main light 320](dropdown-main-light-320.png) | ![HEAD light 320](dropdown-head-light-320.png) |
| 375 × 812 | ![Main light 375](dropdown-main-light-375.png) | ![HEAD light 375](dropdown-head-light-375.png) |
| 768 × 1024 | ![Main light 768](dropdown-main-light-768.png) | ![HEAD light 768](dropdown-head-light-768.png) |
| 1440 × 900 | ![Main light 1440](dropdown-main-light-1440.png) | ![HEAD light 1440](dropdown-head-light-1440.png) |

## Wynik i ograniczenia

- Oba commity mają identyczne materiały: dark `rgba(31,32,35,.58)`, light `rgba(247,248,250,.72)`, `blur(16px) saturate(.92)`. Nie wprowadzono zmiany wspólnego komponentu ani lokalnego override; nie powstaje dodatkowy wpływ na innych konsumentów.
- W normalnym renderze tło daje rozmyte plamy koloru, bez konkurujących czytelnych etykiet. Sonda porównuje normalny blur z tymczasowo wyłączonym blurem przy ukrytych dzieciach panelu: dopiero bez blur etykiety i obrysy pod spodem stają się ostre. To diagnostyka przeglądarki, nie zmiana produktu.
- Pomiar pustego wnętrza panelu przy 375 px: minimum primary/secondary dark 11.47/6.37, light 12.55/5.81. To pomiar wybranych obszarów złożonego tła, nie pełny audyt dostępności wszystkich stanów.
- Niezależne review wizualne wszystkich 16 renderów i 8 sond: **PASS dla zgłoszonej czytelności/transparencji**, bez rekomendowanej poprawki. Review było statyczne; nie jest deklaracją osobnego audytu klawiatury, scrolla i fallbacków.
- Źródłowy HEAD pozostaje `3d6ff8db736981f6a74dd351a2e5028c5251b13d`. Ponownie sprawdzono istniejące zakończone CI, CodeQL i Chromatic: success. Nie uruchamiano nowego pełnego CI dla publikacji dowodów bez zmian źródeł. [CI](https://github.com/dczerwinskipl/nevo-specflow/actions/runs/47564734894).
- Nie wykonano merge. Akceptacja wizualna i zgoda właściciela na merge nadal oczekiwane. #228 pozostaje otwarte.

## Powtarzalne dowody

[Stan 16 przechwyceń](dropdown-evidence.json), [compositing](dropdown-compositing.json), [pomiary](dropdown-contrast.json), [skrypt matrix](dropdown-matrix.mjs), [skrypt sond](dropdown-probe.mjs), [skrypt pomiaru](dropdown-contrast.mjs). Skrypty używają lokalnych serwerów main:6020 / HEAD:6018 i Playwright projektu; ścieżki worktree są lokalną konfiguracją autora.

### Sondy diagnostyczne

| Stan | Z blur | Bez blur (wyłącznie sonda) |
| --- | --- | --- |
| main dark | ![Blur](dropdown-probe-main-dark-blur.png) | ![Bez blur](dropdown-probe-main-dark-no-blur.png) |
| main light | ![Blur](dropdown-probe-main-light-blur.png) | ![Bez blur](dropdown-probe-main-light-no-blur.png) |
| head dark | ![Blur](dropdown-probe-head-dark-blur.png) | ![Bez blur](dropdown-probe-head-dark-no-blur.png) |
| head light | ![Blur](dropdown-probe-head-light-blur.png) | ![Bez blur](dropdown-probe-head-light-no-blur.png) |

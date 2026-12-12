# #362 / #288 — Model i Effort w wybranym kafelku

**Do review.** [PR #362](https://github.com/dczerwinskipl/nevo-specflow/pull/362), kod [`048b81157e`](https://github.com/dczerwinskipl/nevo-specflow/commit/048b81157ebf5f4052dd4467a9c954a7bc57a951). Main `aa3434bfc` został scalony do gałęzi. Bez merge PR.

Aktualna iteracja realizuje ostatnią decyzję właściciela:

- Providerzy zawsze tworzą pionową listę: jeden kafelek na wiersz, również na desktopie.
- Osobna linia Model / Effort znajduje się **wewnątrz zaznaczonego kafelka**.
- Pozostałe kafelki nie mają pustych miejsc na konfigurację.
- Logotypy, limity, dostępność, zaznaczenie bez ptaszków i Glass zostały zachowane. Tryb pracy zachowuje dotychczasowe miejsce i politykę danego ekranu.

To rzeczywisty wspólny komponent używany przez Create, New Session i Run with agent. Pełny layout Create #228 nadal wymaga osobnej akceptacji.

[Interaktywny Storybook](https://6abbeca7e458e66828903e30-qqjgbwyupt.chromatic.com/?path=/story/specflow-components-agentconfiguration--default) — opublikowany komponent zweryfikowany rzeczywistym renderem; późniejsze commity zmieniają wyłącznie testy innych scenariuszy.

## Reprezentatywne rendery

Wspólny komponent, desktop dark:

![Desktop](selected-card-iteration/after-component-1100x740-dark.png)

Telefon, light:

![Telefon](selected-card-iteration/after-component-390x844-light.png)

Run with agent — ten sam komponent w rzeczywistym dialogu:

![Run with agent](selected-card-iteration/after-run-1440x900-dark.png)

## Before / after tej iteracji

Before: poprzedni HEAD PR `2de589231c`, z zewnętrznym wierszem Model / Effort. After: nowy kod `048b81157e`. Zrzuty wykonano po fontach i zakończeniu skończonych animacji. Różnice tła ekranu Run wynikają także z przyjętego redesignu Overview z main; wspólny komponent pokazują porównania standalone. Fixture'y limitów używają czasu względnego — godziny resetu mogą różnić się o minuty.

| Stan | Before | After |
|---|---|---|
| Komponent, desktop dark | [before](selected-card-iteration/before-component-1100x740-dark.png) | [after](selected-card-iteration/after-component-1100x740-dark.png) |
| Komponent, mobile light | [before](selected-card-iteration/before-component-390x844-light.png) | [after](selected-card-iteration/after-component-390x844-light.png) |
| Create, sekcja Agent | [before](selected-card-iteration/before-create-1440x900-dark.png) | [after](selected-card-iteration/after-create-1440x900-dark.png) |
| New Session, desktop, model jeszcze niewybrany | [before](selected-card-iteration/before-session-1440x900-light.png) | [after](selected-card-iteration/after-session-1440x900-light.png) |
| New Session, mobile | [before](selected-card-iteration/before-session-390x844-dark.png) | [after](selected-card-iteration/after-session-390x844-dark.png) |
| Run, desktop dark | [before](selected-card-iteration/before-run-1440x900-dark.png) | [after](selected-card-iteration/after-run-1440x900-dark.png) |
| Run, 844×390 light | [before](selected-card-iteration/before-run-844x390-light.png) | [after](selected-card-iteration/after-run-844x390-light.png) |

## Otwarte kontrolki i skrajne dane

| Widok | Model | Effort |
|---|---|---|
| Create | [otwarty](screens/after-create-model-open-1440x900-dark.png) | [otwarty](screens/after-create-effort-open-1440x900-dark.png) |
| New Session | [otwarty](screens/after-session-model-open-1440x900-light.png) | [otwarty](screens/after-session-effort-open-1440x900-light.png) |
| Run | [otwarty](screens/after-run-model-open-1440x900-dark.png) | [otwarty](screens/after-run-effort-open-1440x900-dark.png) |

[Run 844×390 — Model](selected-card-iteration/independent-run-short-model-dark.png) · [Run 844×390 — Effort](selected-card-iteration/independent-run-short-effort-light.png) · [niedostępny provider, 320 light](selected-card-iteration/independent-unavailable-light-320.png) · [długie grupy limitów i brak resetu, 390 dark](selected-card-iteration/independent-uneven-dark-390.png) · [długa nazwa providera, 320](selected-card-iteration/independent-long-provider-dark-320.png).

## Krótkie nagrania

[New Session, desktop](videos/session-1440x900.webm) · [New Session, 844×390](videos/session-844x390.webm).

Rzeczywista kompozycja produkcyjna na fixture'ach: provider → Model w jego kafelku → Effort → Escape z powrotem focusu → dojście do akcji startowej. Pauzy służą czytelnemu obejrzeniu stanów. Nie uruchomiono płatnego providera. Nagrania i główne rendery powstały na produkcyjnym kodzie `1a6d1c813`; późniejsze commity do `048b81157e` zmieniają wyłącznie asercje scenariuszy Storybook, bez różnicy w pokazanych komponentach.

## Weryfikacja

- UI typecheck, lint, dokumentacja: PASS; 318 dokumentów.
- Celowane jednostkowe: 54/54 PASS w 7 plikach. Testy obejmują powiązanie konfiguracji z wybranym providerem, stabilność tożsamości radio/focusu i brak submit/reselekcji przez menu.
- Zmieniony scenariusz `Keyboard And Short Viewport`: 1/1 PASS, w tym 13 modeli, typeahead, Escape, natywne strzałki i kliknięcie rzeczywistego paddingu etykiety.
- Zmieniony scenariusz `Two Providers`: 1/1 PASS; wymaga teraz pionowego układu także na desktopie, zachowuje mobile/overflow.
- Zmieniony scenariusz `Run With Agent From Next`: 1/1 PASS; wybór modelu pozostawia dialog otwarty, a akcja uruchomienia przechodzi do „Creating session…”.
- [Niezależne świeże review wizualne i interakcyjne](selected-card-iteration/independent-FIRST-READ.md): PASS. Notatki pierwszego odczytu powstały przed kodem i uzasadnieniem autora.
- [Niezależne review kodu](selected-card-iteration/independent-CODE-REVIEW.md): PASS na `048b81157e`. Znaleziona sprzeczna asercja starego poziomego układu została poprawiona; finding i re-review są zachowane w raporcie.
- [Wyniki interakcji](selected-card-iteration/independent-interactions.json), [wybory i długie nazwy](selected-card-iteration/independent-selection-checks.json).
- Pełne CI, CodeQL i Chromatic dla końcowego HEAD: [aktualny status w PR](https://github.com/dczerwinskipl/nevo-specflow/pull/362/checks). Wynik poprzedniego HEAD nie jest liczony jako wynik tej iteracji.

Konfiguracja jest rodzeństwem etykiety radio we wspólnej ramce, więc menu nie jest zagnieżdżone w klikalnej etykiecie. Cały padding etykiety nadal wybiera providera. Zachowano kontrakty, odrębne polityki inicjalizacji/resetowania i istniejące mechanizmy provider admission/limitów/Create/Engine.

[Archiwum wcześniejszej iteracji z zewnętrznymi kontrolkami](https://github.com/dczerwinskipl/nevo-specflow/blob/04d2ad1b1266fd14be1c092c86c51a41f97bd8f5/review/pr362/README.md) jest materiałem historycznym, nie aktualnym wariantem do akceptacji.

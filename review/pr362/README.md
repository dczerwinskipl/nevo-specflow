# #362 / #288 — rzeczywista integracja do review

Kod: [`6ec07d6652`](https://github.com/dczerwinskipl/nevo-specflow/commit/6ec07d66529eda4260faf8f2e29a0878f6e00ec8). Before: aktualny main [`231d8a7a48`](https://github.com/dczerwinskipl/nevo-specflow/commit/231d8a7a48490000ce1087a26c19107df92f5c02). [PR #362](https://github.com/dczerwinskipl/nevo-specflow/pull/362).

Wspólny komponent produkcyjny w Create, New Session i Run with agent. To nie są poprzednie makiety. Pełna kompozycja Create pozostaje osobnym, niezaakceptowanym zakresem #228.

## Trzy reprezentatywne widoki

Create — sekcja agenta, desktop, dark. Widok przewinięty do tej samej sekcji także w before.

![Create](screens/after-create-focused-1440x900-dark.png)

New Session — light, otwarty wybór effort po wyborze modelu. Początkowo model pozostaje niewybrany zgodnie z polityką tego ekranu.

![New Session](screens/after-session-effort-open-1440x900-light.png)

Wspólny komponent na telefonie — dark, wybrany provider bez ptaszka i bez pustej kolumny po nim.

![Mobile](screens/after-component-default-390x844-dark.png)

## Porównania before / after

Stan i viewport odpowiadają sobie; zrzuty po fontach i zakończeniu skończonych animacji. Czasy resetu pochodzą z istniejących fixture'ów względnych względem zegara, więc różnią się minutami między procesami. To nie jest zmiana logiki resetów.

| Widok | Before main | After #362 |
|---|---|---|
| Create, desktop, sekcja Agent | [before](screens/before-create-focused-1440x900-dark.png) | [after](screens/after-create-focused-1440x900-dark.png) |
| New Session, desktop, light, model niewybrany | [before](screens/before-session-1440x900-light.png) | [after](screens/after-session-1440x900-light.png) |
| Run, desktop, dark | [before](screens/before-run-1440x900-dark.png) | [after](screens/after-run-1440x900-dark.png) |
| New Session, mobile 390×844 | [before](screens/before-session-390x844-light.png) | [after](screens/after-session-390x844-light.png) |
| Run, mobile 390×844 | [before](screens/before-run-390x844-dark.png) | [after](screens/after-run-390x844-dark.png) |
| Create, landscape 844×390, sekcja Agent | [before](screens/before-create-focused-844x390-dark.png) | [after](screens/after-create-focused-844x390-dark.png) |

## Kontrolki i przypadki skrajne

| Stan | Materiał |
|---|---|
| Model / Effort — Create | [Model otwarty](screens/after-create-model-open-1440x900-dark.png), [Effort otwarty](screens/after-create-effort-open-1440x900-dark.png) |
| Model / Effort — New Session | [Model otwarty](screens/after-session-model-open-1440x900-light.png), [Effort otwarty](screens/after-session-effort-open-1440x900-light.png) |
| Model / Effort — Run | [Model otwarty](screens/after-run-model-open-1440x900-dark.png), [Effort otwarty](screens/after-run-effort-open-1440x900-dark.png) |
| Niedostępny provider, light | [widok](screens/after-component-unavailable-1100x740-light.png) |
| Długie grupy limitów, brak resetu i różne okna | [desktop dark](screens/after-component-uneven-quota-windows-1100x740-dark.png), [mobile light](screens/after-component-uneven-quota-windows-390x844-light.png) |
| Krótki dialog Run 844×390 | [menu](screens/after-run-model-open-844x390-dark.png), [stopka](screens/after-run-footer-844x390-dark.png) |

## Nagrania rzeczywistej interakcji

[Desktop 1440×900](videos/session-1440x900.webm) · [Landscape 844×390](videos/session-844x390.webm).

Nagrania pokazują produkcyjny New Session na danych Storybook: wybór providera, modelu, effort, zamknięcie menu przez Escape z powrotem focusu oraz dojście do akcji startowej. Nie uruchamiają płatnego providera. To materiał do oceny wspólnego komponentu #288; nie jest akceptacją pełnego przepływu Create #228.

## Weryfikacja

- Typecheck UI i lint pakietu: PASS (implementer).
- Sześć zmienionych plików unit: 51/51 PASS (implementer).
- Nowy pojedynczy test Storybook `Keyboard And Short Viewport`: 1/1 PASS, po naprawie selektora nazwy menu wynikającej z `aria-labelledby`.
- `pnpm docs:check`: PASS, 303 dokumenty. `git diff --check`: PASS.
- [Niezależne review kodu i rzeczywistych renderów](review/REVIEW.md): PASS bez istotnych findings; 18 renderów kontekstowych, 8 skrajnych i 6 ścieżek interakcji. Review znało kod/kontrakt przed renderami, więc nie jest przedstawiane jako blind first-read.
- [Wyniki interakcji](interactions-current.json), [krótki dialog](short-dialog.json).
- Pełne testy pakietów, Storybook, build, smoke, CodeQL i Chromatic: status w [PR #362](https://github.com/dczerwinskipl/nevo-specflow/pull/362/checks), osobno od lokalnych wyników. Przejście tych testów nie oznacza akceptacji wizualnej właściciela.

Create, New Session i Run zachowują własne zasady inicjalizacji/resetowania. ADR 0030, Engine, Create, provider admission i pobieranie limitów pozostają po stronie istniejących właścicieli. PR pozostaje bez merge; #228 nie jest zamykane.

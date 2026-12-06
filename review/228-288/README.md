# Do review: Create Specification — #228 + #288

**Status: dwa niezaakceptowane warianty UX. Brak zmian produkcyjnego formularza.**

Kod makiet: [design/create-flow-228-288 — commit 6d35d59c1](https://github.com/dczerwinskipl/nevo-specflow/tree/6d35d59c18aa9b3f815fb875f6373c545c8548a2),
base PR #297 `3d6ff8db7`. Jeden draft propozycji:
[propozycja UX i mapa kontraktów](https://github.com/dczerwinskipl/nevo-specflow/blob/6d35d59c18aa9b3f815fb875f6373c545c8548a2/docs/ideas/specflow-ui/create-flow-228-288.md) (powiązana z aktualnymi kontraktami tworzenia).
Nie zamykamy #228. Nie wykonano merge ani nowego produkcyjnego slice.

## Rekomendacja do akceptacji

**A: kolejne sekcje z lokalnymi kolumnami.** Nazwa/cel → archetyp/dokumenty → agent → miejsce pracy.
Decyzja i jej konsekwencje pozostają razem. Brak niezależnych kolumn przez całą wysokość formularza.
Agent/model/effort można skonfigurować również przed wyborem archetypu; nie są ukrywane.

**B: kompaktowa sekwencja.** Nazwa/cel → agent → archetyp/dokumenty → miejsce pracy. Wybory
poziome i lokalny grid dokumentów oszczędzają wysokość. Agent jest wcześniej, ale poprzedza rodzaj
pracy; dokumenty wymagają więcej skanowania poziomego.

Oba warianty mają ten sam proponowany wzorzec model + osobny effort. Model otwiera wyszukiwalną,
ograniczoną listę; effort nie znajduje się pod trzynastoma modelami. W landscape popup ma około 172 px,
przy 271 px aktualnego selektora w 277 px obszaru treści. To jawna propozycja współdzielonego rozszerzenia,
nie twierdzenie, że istniejący OptionPicker ma już taki publiczny parametr.

### A — desktop, po wyborze archetypu

![A — powiązane lokalne kolumny](screens/sequential-1440x900-light-after-archetype.png)

### B — desktop, po wyborze archetypu

![B — kompaktowa sekwencja](screens/compact-1440x900-light-after-archetype.png)

### Krótki viewport — model i osobny effort

![A — ograniczona lista modeli w 844 × 390](screens/sequential-844-light-model-list-open.png)

![B — osobny effort w 844 × 390](screens/compact-844-light-effort-open.png)

## Nagrania

Krótka ścieżka podstawowa pokazuje rzeczywistą kolejność wyborów, przewijanie kółkiem i klawiaturę.

| Wariant | Desktop 1440×900 | Landscape 844×390 |
| --- | --- | --- |
| A | [Przejście podstawowe](videos/sequential-1440x900-primary.webm) | [Przejście podstawowe](videos/sequential-844x390-primary.webm) |
| B | [Przejście podstawowe](videos/compact-1440x900-primary.webm) | [Przejście podstawowe](videos/compact-844x390-primary.webm) |

Dodatkowe ślady stabilności celowo konfigurują agenta **przed** archetypem, zmieniają archetyp,
sprawdzają ticks dokumentów, resize z focusem oraz Back → Ręcznie → Z agentem. W A wymaga to
opcjonalnego powrotu do wcześniejszej sekcji; to widoczny kompromis tej kolejności, a nie ścieżka
podstawowa.

| Wariant | Desktop | Landscape |
| --- | --- | --- |
| A | [Stress/draft/focus](videos/sequential-1440x900-walkthrough.webm) | [Stress/draft/focus](videos/sequential-844x390-walkthrough.webm) |
| B | [Stress/draft/focus](videos/compact-1440x900-walkthrough.webm) | [Stress/draft/focus](videos/compact-844x390-walkthrough.webm) |

## Rzeczywisty baseline #297

Identyczny projektowy katalog bez domyślnego archetypu, providers/limits i długie branche.
Renderowany **niezmieniony CreateSpecificationScreen**, nie przestylowana kopia.

- Desktop: [przed](baseline/current-1440x900-dark-before-archetype.png), [po](baseline/current-1440x900-dark-after-archetype.png).
- Landscape: [przed](baseline/current-844x390-dark-before-archetype.png), [po](baseline/current-844x390-dark-after-archetype.png).
- Light: [desktop przed](baseline/current-1440x900-light-before-archetype.png), [desktop po](baseline/current-1440x900-light-after-archetype.png), [landscape przed](baseline/current-844x390-light-before-archetype.png), [landscape po](baseline/current-844x390-light-after-archetype.png).
- Aktualny wspólny selektor: [271px w 844 × 390](baseline/current-selector-844-light.png), [320px szerokości](baseline/current-selector-320-dark.png).

Zaobserwowane problemy: powtórzony widoczny tytuł; Agent ukryty przed archetypem i wstawiany nad
workspace po wyborze (0→1 nagłówków Agent), przesuwający dalsze ustawienia; w 844 × 390 pierwszy ekran
prawie wyłącznie nazwa/cel przy niewykorzystanej szerokości.
[Wyniki pomiarów baseline](baseline/baseline-results.json).

## Pokrycie stanów

- Manual: [A przed](screens/sequential-1440-dark-manual-before.png), [A po](screens/sequential-1440-dark-manual-after.png), [B przed](screens/compact-1440-dark-manual-before.png), [B po](screens/compact-1440-dark-manual-after.png).
- Osobny wybór Ręcznie/Z agentem: [A](screens/sequential-1440-dark-methods.png), [B landscape](screens/compact-844-light-methods.png).
- Workspace nowy: [A](screens/sequential-1440-dark-new-worktree.png), [B](screens/compact-1440-dark-new-worktree.png).
- Bieżący katalog + rzeczywiste ostrzeżenie dirty: [A](screens/sequential-1440x900-light-current-warning.png), [B](screens/compact-1440x900-light-current-warning.png).
- Istniejący + długi branch: [A](screens/sequential-1440-dark-existing-long-branch.png), [B](screens/compact-1440-dark-existing-long-branch.png); [otwarte opcje A landscape](screens/sequential-844-light-existing-open.png), [otwarte opcje B landscape](screens/compact-844-light-existing-open.png).
- Provider z limitami i niedostępny: [A](screens/sequential-1440x900-light-after-archetype.png), [B](screens/compact-1440x900-light-before-archetype.png).
- Modele: [A desktop](screens/sequential-1440-dark-model-list-open.png), [B desktop](screens/compact-1440-dark-model-list-open.png), [A 320](screens/sequential-320-dark-model-list-open.png), [B 320](screens/compact-320-dark-model-list-open.png).
- Effort: [A desktop](screens/sequential-1440-dark-effort-open.png), [B landscape](screens/compact-844-light-effort-open.png), [A 320](screens/sequential-320-dark-effort-open.png).
- Otwarte menu nawigacji: [A](screens/sequential-navigation.png), [B](screens/compact-navigation.png).
- Wąski kontener 700 px przy viewport 1440: [A](screens/sequential-container.png), [B](screens/compact-container.png).
- Zredukowana przestrzeń CSS 720 × 450 przy DPR 2: [A](screens/sequential-zoom-equivalent.png), [B](screens/compact-zoom-equivalent.png). To odpowiednik dostępnej przestrzeni przy 200%, **nie test sterowania zoomem przeglądarki**.

100% limit providera pozostaje informacją, zgodnie z kontraktem produkcyjnym. Nie oznacza automatycznie
readiness/admission blocker. Antigravity unavailable to osobny stan z powodem. Nie dodano nowego
mechanizmu pobierania modeli, limitów ani admission.

## Matryca responsywności

Każdy rozmiar: agent przed i po archetypie, bieżący katalog z ostrzeżeniem; bez poziomego overflow.
Motyw zmieniany między wierszami; oba motywy dodatkowo sprawdzone niezależnie w review.

| Viewport | Motyw | A przed / po | B przed / po |
| --- | --- | --- | --- |
| 1920×1080 | dark | [przed](screens/sequential-1920x1080-dark-before-archetype.png) / [po](screens/sequential-1920x1080-dark-after-archetype.png) | [przed](screens/compact-1920x1080-dark-before-archetype.png) / [po](screens/compact-1920x1080-dark-after-archetype.png) |
| 1440×900 | light | [przed](screens/sequential-1440x900-light-before-archetype.png) / [po](screens/sequential-1440x900-light-after-archetype.png) | [przed](screens/compact-1440x900-light-before-archetype.png) / [po](screens/compact-1440x900-light-after-archetype.png) |
| 1280×720 | dark | [przed](screens/sequential-1280x720-dark-before-archetype.png) / [po](screens/sequential-1280x720-dark-after-archetype.png) | [przed](screens/compact-1280x720-dark-before-archetype.png) / [po](screens/compact-1280x720-dark-after-archetype.png) |
| 1024×768 | light | [przed](screens/sequential-1024x768-light-before-archetype.png) / [po](screens/sequential-1024x768-light-after-archetype.png) | [przed](screens/compact-1024x768-light-before-archetype.png) / [po](screens/compact-1024x768-light-after-archetype.png) |
| 768×1024 | dark | [przed](screens/sequential-768x1024-dark-before-archetype.png) / [po](screens/sequential-768x1024-dark-after-archetype.png) | [przed](screens/compact-768x1024-dark-before-archetype.png) / [po](screens/compact-768x1024-dark-after-archetype.png) |
| 844×390 | light | [przed](screens/sequential-844x390-light-before-archetype.png) / [po](screens/sequential-844x390-light-after-archetype.png) | [przed](screens/compact-844x390-light-before-archetype.png) / [po](screens/compact-844x390-light-after-archetype.png) |
| 390×844 | dark | [przed](screens/sequential-390x844-dark-before-archetype.png) / [po](screens/sequential-390x844-dark-after-archetype.png) | [przed](screens/compact-390x844-dark-before-archetype.png) / [po](screens/compact-390x844-dark-after-archetype.png) |
| 375×812 | light | [przed](screens/sequential-375x812-light-before-archetype.png) / [po](screens/sequential-375x812-light-after-archetype.png) | [przed](screens/compact-375x812-light-before-archetype.png) / [po](screens/compact-375x812-light-after-archetype.png) |
| 320×640 | dark | [przed](screens/sequential-320x640-dark-before-archetype.png) / [po](screens/sequential-320x640-dark-after-archetype.png) | [przed](screens/compact-320x640-dark-before-archetype.png) / [po](screens/compact-320x640-dark-after-archetype.png) |

## Niezależne review i weryfikacja

[Niezależne pierwsze odczytanie + finalny review UX](review/independent-review.md): **PASS w zakresie
makiet** po dwóch korektach: przywróceniu wskazówek dokumentów i ograniczeniu selektora modeli.
Reviewer oddzielnie sprawdził oba warianty, oba motywy, desktop/mobile/landscape, klawiaturę,
coarse pointer/touch i targety 44 px. To nie jest akceptacja właściciela ani review integracji produkcyjnej.

- Package TypeScript: PASS.
- ESLint czterech zmienionych plików stories: PASS.
- docs:check: PASS, 300 dokumentów.
- Skrypty interakcji: wszystkie oczekiwania przeszły; [pomiary popupów](interaction-results.json), [matryca capture](capture-results.json), [stress geometry](stress-results.json).
- Każdy screenshot dropdownu: fixed viewport, fullPage:false, po animacji, widoczność panelu potwierdzona ponownie po zapisie.

## Decyzje nadal do akceptacji

1. A lub B jako kompozycja formularza (rekomendacja A).
2. Wspólny ograniczony selektor modelu z osobnym effort. Publiczny OptionPicker dziś nie udostępnia
   odpowiedniej geometrii; potrzebny będzie uzgodniony wspólny seam, bez lokalnych override materiałów.
3. Zapamiętanie poprawnego modelu/effort per provider w ramach draftu oraz zachowanie nadal
   obsługiwanego effort po zmianie modelu. To świadome propozycje zmian reakcji na edycję, nie obecne
   zachowanie wszystkich trzech wejść.

**Inicjalizacja pozostaje odrębna:** Create pierwszy startable provider/pierwszy model/pominięty effort;
New Session pierwszy available provider/model celowo pusty/Default; Run role launch + właściwy carried
effort. Wspólny wzorzec wizualny nie oznacza wspólnej polityki domyślnych wartości.

## Granice dowodów

Makiety są deterministycznym frontendem; Create nie wysyła żądania. Nie dowodzą produkcyjnej
walidacji, bezpieczeństwa operacji Engine, admission, zachowania przy sieciowym refreshu, błędach
ładowania, route restoration ani natywnego zoomu/IME. Podczas integracji poprawne wybory mają zostać
zachowane w trakcie refreshu; utrata dostępności wybranego providera musi zachować jego konfigurację,
wyświetlić rzeczywisty blocker i uniemożliwić Create zgodnie z kontraktem. Tego lifecycle nie udajemy
statycznym fixturem. Testy regresyjne i pełne CI produkcyjnego slice nastąpią dopiero po akceptacji
wariantu. Żadnego nowego systemu skeletonów ani redesignu Glass.

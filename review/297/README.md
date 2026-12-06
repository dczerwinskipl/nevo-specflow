# Do review — PR #297, HEAD `3d6ff8db7`

Aktualne zrzuty po poprawkach z review właściciela. Nie wykonano merge.

**Aktualizacja: [poprawne porównanie otwartego dropdownu main / HEAD, oba motywy i cztery rozmiary](dropdown/README.md).** Para `long-branch-open` poniżej została zastąpiona identycznym otwartym stanem po animacji. Poprzedni before nie pokazywał otwartej listy.

- Kafelki obok siebie: przed poprawką 74 / 90 px, po poprawce 90 / 90 px. Wyjaśnienie niedostępnego agenta pozostaje pod właściwym kafelkiem.
- Back: wspólne stany linku i lokalnego przycisku — hover (kolor/podkreślenie), pressed (tło), focus klawiatury (obrys/podkreślenie).
- Stopka: jeden klikalny powód blokady zamiast powodu plus drugiej instrukcji. Walidacja inline, opis dostępności Create i prowadzenie do pola pozostają aktywne.

Sekcja poniżej porównuje poprzedni HEAD `51fd65eea` z końcowym `3d6ff8db7`. Dalsza galeria porównuje bazowy main `6f2e1bc14` z końcowym HEAD. To deterministyczne rendery Storybook z AppShell/AppWorkspace. JSON/null na dole story workspace to sonda testowa, nie część produktu.

## Równe kafelki Ręcznie / Z agentem — desktop

| Przed review | Po poprawce |
| --- | --- |
| ![Przed](followup-before-choice-desktop.png) | ![Po](followup-after-choice-desktop.png) |

## Stopka pustego formularza — desktop

| Przed review | Po poprawce |
| --- | --- |
| ![Przed](followup-before-empty-form-desktop.png) | ![Po](followup-after-empty-form-desktop.png) |

## Walidacja przy polu i pojedyncza instrukcja w stopce — telefon 375 × 812

| Przed review | Po poprawce |
| --- | --- |
| ![Przed](followup-before-invalid-form-phone.png) | ![Po](followup-after-invalid-form-phone.png) |

## Walidacja przy polu — desktop

| Przed review | Po poprawce |
| --- | --- |
| ![Przed](followup-before-invalid-form-desktop.png) | ![Po](followup-after-invalid-form-desktop.png) |

## Back — stany interakcji

<details>
<summary>Normal / hover / pressed / keyboard focus — przed i po</summary>

### normal

| Przed | Po |
| --- | --- |
| ![Przed](followup-before-back-normal.png) | ![Po](followup-after-back-normal.png) |

### hover

| Przed | Po |
| --- | --- |
| ![Przed](followup-before-back-hover.png) | ![Po](followup-after-back-hover.png) |

### pressed

| Przed | Po |
| --- | --- |
| ![Przed](followup-before-back-pressed.png) | ![Po](followup-after-back-pressed.png) |

### focus

| Przed | Po |
| --- | --- |
| ![Przed](followup-before-back-focus.png) | ![Po](followup-after-back-focus.png) |

</details>

## Dotyk — końcowy HEAD, pointer: coarse

Back zachowuje pole dotyku 44 px. Sprawdzone również na telefonie w poziomie.

| Telefon 375 × 812 | Landscape 844 × 390 |
| --- | --- |
| ![Touch phone](followup-after-touch-phone.png) | ![Touch landscape](followup-after-touch-landscape.png) |

## Cały slice — 13 par bazowego before / końcowego after

<details>
<summary>Desktop, tablet, telefon, landscape, długie gałęzie i ostrzeżenia</summary>

### Manual — desktop, 1440 × 900

| Before | After |
| --- | --- |
| ![Before](before-manual-desktop.png) | ![After](after-manual-desktop.png) |

### Agent — desktop, 1440 × 900

| Before | After |
| --- | --- |
| ![Before](before-agent-desktop.png) | ![After](after-agent-desktop.png) |

### Manual — tablet landscape, 1024 × 768

| Before | After |
| --- | --- |
| ![Before](before-manual-tablet.png) | ![After](after-manual-tablet.png) |

### Manual — tablet portrait, 768 × 1024

| Before | After |
| --- | --- |
| ![Before](before-manual-tablet-portrait.png) | ![After](after-manual-tablet-portrait.png) |

### Manual — phone, 375 × 812

| Before | After |
| --- | --- |
| ![Before](before-manual-phone.png) | ![After](after-manual-phone.png) |

### Agent — phone, 375 × 812

| Before | After |
| --- | --- |
| ![Before](before-agent-phone.png) | ![After](after-agent-phone.png) |

### Manual — landscape, 844 × 390

| Before | After |
| --- | --- |
| ![Before](before-manual-landscape.png) | ![After](after-manual-landscape.png) |

### Agent — landscape, 844 × 390

| Before | After |
| --- | --- |
| ![Before](before-agent-landscape.png) | ![After](after-agent-landscape.png) |

### Manual — narrow, 320 × 640

| Before | After |
| --- | --- |
| ![Before](before-manual-narrow.png) | ![After](after-manual-narrow.png) |

### Existing workspace — long branch

| Before | After |
| --- | --- |
| ![Before](before-long-branch.png) | ![After](after-long-branch.png) |

### Existing workspace — full branch in option list

| Before | After |
| --- | --- |
| ![Before](before-long-branch-open.png) | ![After](after-long-branch-open.png) |

### Current folder — commit destination

| Before | After |
| --- | --- |
| ![Before](before-current-commits.png) | ![After](after-current-commits.png) |

### Existing workspace — dirty checkout, sharing, target

| Before | After |
| --- | --- |
| ![Before](before-existing-dirty.png) | ![After](after-existing-dirty.png) |

</details>

# Do review — wspólna konfiguracja agenta #288

Poprawiona propozycja komponentu; wcześniejsze warianty pełnego Create A/B są odrzucone. Pełny layout Create pozostaje poza tą iteracją. Ten sam `SharedAgentConfiguration` jest importowany przez trzy hosty Storybooka — to dowód kompozycji, nie gotowa integracja produkcyjna.

**Aktualizacja po uwadze o pustym miejscu:** usunięto także pusty trzeci tor siatki i placeholder po ptaszku, w obu wariantach współdzielonego kafelka. Status wykorzystuje pełną szerokość treści. [Desktop](spacing-provider-1100.png), [telefon](spacing-provider-390.png), [workspace](spacing-workspace-context.png), [pomiary](spacing-results.json). Dla wszystkich trzech providerów na desktopie i telefonie różnica prawej krawędzi statusu i procentów oraz środków nazwy i statusu wyniosła 0 px. [Niezależne review tej poprawki](review/spacing-followup.md) zastępuje wcześniejszą ocenę pozostawionego odstępu.

## Co poprawiono

- Nazwa, logotyp i dostępność tworzą nagłówek karty. Przy braku miejsca cały nagłówek przechodzi do dwóch wierszy.
- Usunięto puste wiersze rezerwowane na reset. Reset i procent są jednym niełamanym fragmentem. Gdy dowolny podpis z metadanymi nie mieści się w karcie, cały zestaw przenosi metadane do kolejnego wiersza.
- Odpowiadające sobie limity są wyrównane według długości okna, także przy długiej nazwie grupy i brakującym odczycie. Brak odczytu nie jest pokazywany jako 0%.
- Procenty i zwykłe zużycie są neutralne; semantyczne kolory pasków oraz dotychczasowe progi 70% / 90% pozostają. Brandowe logotypy i znaczenie dostępności są zachowane. Nie zmieniono palety ani materiałów Glass.
- Brak widocznej wyszukiwarki. Lista modeli ma ograniczoną wysokość, przewijanie i istniejące wyszukiwanie przez wpisywanie z klawiatury w `Menu`.
- Zgodnie z ostatnią decyzją właściciela usunięto ptaszki oraz rezerwowane dla nich miejsce ze współdzielonego `ChoiceTile` providera i workspace. Stan radio, podświetlenie, obramowanie i focus pozostają. Ptaszki opcji menu nie były objęte tym poleceniem.

## Komponent do oceny

### Polecany: osobny Model i Effort, desktop dark

![Para kompaktowych kontrolek i karty bez ptaszków](standalone-paired-1100-dark-closed.png)

### Alternatywa: wspólny panel, desktop light

![Wspólny Model i Effort po otwarciu](standalone-combined-1100-light-open.png)

### Mobile: provider niedostępny, dark

![Komponent mobile i powód niedostępności](standalone-paired-390-dark-closed.png)

### Mobile: otwarty wspólny panel, light

![Wspólny panel bez wyszukiwarki na telefonie](standalone-combined-390-light-open.png)

## Ten sam komponent w trzech kontekstach

Nie zmieniono wyglądu archetypów ani kafelków workspace. Create zachowuje dotychczasową kompozycję; jest tu tylko kontekstem dla oceny agenta.

| Kontekst | Osobne triggery | Wspólny trigger |
| --- | --- | --- |
| Create with agent — dark | [zamknięte](create-paired-dark-closed.png) / [otwarte](create-paired-dark-open.png) | [zamknięte](create-combined-dark-closed.png) / [otwarte](create-combined-dark-open.png) |
| New Session — light | [zamknięte](session-paired-light-closed.png) / [otwarte](session-paired-light-open.png) | [zamknięte](session-combined-light-closed.png) / [otwarte](session-combined-light-open.png) |
| Run with agent — dark | [zamknięte](run-paired-dark-closed.png) / [otwarte](run-paired-dark-open.png) | [zamknięte](run-combined-dark-closed.png) / [otwarte](run-combined-dark-open.png) |

Inicjalizacja pozostaje zależna od wejścia: Create ma początkowy model, New Session wymaga świadomego wyboru, Run pokazuje przykład ustawień roli. Wspólna prezentacja nie ujednolica tych polityk. Przyciski tworzenia/uruchamiania w makiecie nie wysyłają żądań.

## Krawędziowy przypadek limitów

[Długa nazwa grupy, reset z datą, brak jednego okna i brak resetu — 1100 px](uneven-1100.png), [ten sam zestaw — 740 px](uneven-740.png). To jawny fixture testowy. Pokazuje dopasowanie całej kolekcji bez rozbijania pojedynczego czasu lub procentu.

## Review i weryfikacja

[Niezależne review wizualne](review/final-review.md): PASS w opisanym zakresie makiet, po poprawkach. Rekomendacja: **osobne triggery**, ponieważ pozwalają od razu trafić w Model lub Effort i zasłaniają mniej treści. Wspólny panel pozostaje alternatywą do decyzji właściciela.

- `pnpm --filter @nevo/specflow-ui exec vitest run src/shared/controls/ChoiceTile.test.tsx --maxWorkers=2`: 7/7 PASS.
- Typecheck pakietu, ESLint zmienionych plików, `docs:check`, `git diff --check`: PASS.
- Rzeczywiste tapnięcia obu wariantów na telefonie: wybór modelu i effort PASS; triggery 44 px przy coarse pointer. [Wynik](touch-results.json).
- Menu: native typeahead „Gemini 4”, przewijanie, Escape i powrót focusu; brak inputa wyszukiwania. [Pomiary renderów](results.json).
- To nie jest pełne CI ani test Engine, Create, admission, sieciowego refreshu czy produkcyjnego lifecycle. Pełne integracyjne testy poszczególnych ekranów pozostają etapem po akceptacji komponentu.

Review obejmuje wszystkie sześć par host/wariant na desktopie, z motywami wskazanymi w tabeli. Mobile i krótki landscape sprawdzono na współdzielonym komponencie; nie jest to pełna regresja każdego hosta na telefonie i w obu motywach.

## Do akceptacji

Wygląd kart i spokojniejsza prezentacja limitów oraz **osobne triggery Model / Effort** (rekomendacja) albo wspólny panel. Żaden wariant Model/Effort ani pełnego layoutu Create nie jest jeszcze zaakceptowany. Nie wykonano merge ani zmian issues.


[Source / draft UX at `ac6d78735d`](https://github.com/dczerwinskipl/nevo-specflow/blob/ac6d78735da1007958de781a7504c2da8912ef35/docs/ideas/specflow-ui/agent-configuration-288.md).

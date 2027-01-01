interface Question {
  id: string;
  text: string;
  allowText?: boolean;
  multi?: boolean;
  options?: { label: string; description: string }[];
}

export type Scenario = 'single' | 'batch' | 'choice' | 'long';
export function reviewContent(lang: 'pl' | 'en', scenario: Scenario) {
  const t = (pl: string, en: string) => (lang === 'pl' ? pl : en);
  const title = t('Historia rozmowy', 'Conversation history');
  const turns = [
    [
      t(
        'Sprawdź, co spowalnia otwieranie dłuższych sesji.',
        'Find out why long sessions take so long to open.',
      ),
      t(
        'W sesji z 1200 wiadomościami aplikacja pobiera całą historię przy wejściu. Nawet zamknięte bloki kodu trafiają do pierwszego renderowania.',
        'In a session with 1,200 messages the app fetches the entire history on entry. Even collapsed code blocks are included in the first render.',
      ),
    ],
    [
      t('Co możemy zmienić bez migracji danych?', 'What can we change without migrating data?'),
      t(
        'API obsługuje już kursor. Możemy pobrać tylko ostatnie wiadomości i dołączać starsze na początku listy. Identyfikator pierwszej widocznej wiadomości pozwoli zachować pozycję czytania.',
        'The API already supports a cursor. We can load just the latest messages and prepend older ones. Keeping the ID of the first visible message will preserve the reading position.',
      ),
    ],
    [
      t(
        'A co z linkiem do konkretnej wiadomości?',
        'What happens with a link to a specific message?',
      ),
      t(
        'Dla takiego linku pobiorę stronę zawierającą wskazaną wiadomość. Po jej otwarciu będzie można przewijać historię w obu kierunkach.',
        'For a direct link I’ll fetch the page that contains the message. Once it opens, you can scroll through older and newer messages.',
      ),
    ],
    [
      t(
        'Porównaj oba warianty na telefonie. Zależy mi na szybkim starcie i płynnym przewijaniu.',
        'Compare both options on mobile. I want a fast start and smooth scrolling.',
      ),
      t(
        'W próbie z 50 wiadomościami rozmowa pojawiła się po 0,4 s. Przy 100 wiadomościach trwało to 0,7 s, ale kolejne pobranie było potrzebne dopiero po dłuższym przewijaniu.',
        'With 50 messages the conversation appeared in 0.4 seconds. With 100 it took 0.7 seconds, but you could scroll further before the next request.',
      ),
    ],
  ];
  const first: Question = {
    id: 'page',
    allowText: scenario !== 'choice',
    text: t('Ile wiadomości wczytać na początku?', 'How many messages should load initially?'),
    options: [
      {
        label: t('50 wiadomości', '50 messages'),
        description: t('Szybsze otwarcie sesji.', 'Open the session faster.'),
      },
      {
        label: t('100 wiadomości', '100 messages'),
        description: t('Rzadsze pobieranie starszych wpisów.', 'Fetch older entries less often.'),
      },
    ],
  };
  const batch: Question[] = [
    first,
    {
      id: 'tests',
      multi: true,
      text: t(
        'Które sytuacje objąć testami regresji?',
        'Which cases should the regression tests cover?',
      ),
      options: [
        {
          label: t('Powrót do sesji', 'Returning to a session'),
          description: t(
            'Po ponownym otwarciu rozmowy użytkownik widzi tę samą wiadomość i nie musi szukać miejsca, w którym przerwał czytanie.',
            'Reopening the conversation keeps the same message in view so the reader does not have to find their place again.',
          ),
        },
        {
          label: t('Nowa odpowiedź', 'Incoming reply'),
          description: t(
            'Gdy użytkownik czyta starsze wpisy, nowa wiadomość nie przewija rozmowy na dół.',
            'When the reader is viewing older entries, an incoming message does not scroll to the bottom.',
          ),
        },
        {
          label: t('Utrata połączenia', 'Connection loss'),
          description: t(
            'Ponowienie pobierania nie tworzy duplikatów.',
            'Retrying a request does not create duplicates.',
          ),
        },
        {
          label: t('Link do wiadomości', 'Message link'),
          description: t(
            'Po otwarciu linku w nowej karcie widać właściwy fragment rozmowy.',
            'Opening the link in a new tab shows the right part of the thread.',
          ),
        },
      ],
    },
    {
      id: 'cursor',
      text:
        t(
          '**Kiedy wczytać starsze wiadomości?**\n\nObecnie wywołanie następuje dopiero po dotarciu do początku listy. Na wolnym łączu użytkownik musi wtedy przerwać czytanie. Rozważam wcześniejsze pobranie danych.',
          '**When should older messages load?**\n\nThe request currently runs only when you reach the top. On a slow connection this interrupts reading. I’m considering fetching earlier.',
        ) +
        '\n\n```ts\nif (scrollTop < 240 && hasPreviousPage) {\n  await loadBefore(firstVisibleId)\n}\n```',
      options: [
        {
          label: t('Z wyprzedzeniem', 'Prefetch'),
          description: t(
            'Gdy do początku listy zostanie 240 px.',
            'When the reader is within 240 px of the top.',
          ),
        },
        {
          label: t('Na żądanie', 'On demand'),
          description: t('Po użyciu przycisku „Wczytaj więcej”.', 'After pressing “Load more”.'),
        },
      ],
    },
    {
      id: 'notes',
      text: t(
        'Co jeszcze uwzględnić w kryteriach akceptacji?',
        'What else should the acceptance criteria cover?',
      ),
    },
  ];

  if (scenario === 'long') {
    const recovery: Question = {
      id: 'reconnect',
      text: t(
        '**Jak przywrócić miejsce czytania po utracie połączenia?**\n\nUżytkownik przegląda starsze wpisy w sesji z 1200 wiadomościami. Na ekranie ma środek długiego bloku kodu. W tym momencie telefon traci zasięg, a użytkownik przełącza się na inną aplikację, żeby sprawdzić załączony zrzut ekranu.\n\nPo powrocie do rozmowy agent zdążył dodać 17 wiadomości. Wcześniejsza odpowiedź zmieniła wysokość po załadowaniu ilustracji. Samo odtworzenie wartości `scrollTop` przesuwa widok o kilka akapitów, a zapisany identyfikator wiadomości może już nie występować w najnowszej partii danych.\n\nKtóre zachowanie przyjąć jako domyślne, jeśli chcemy ograniczyć liczbę dodatkowych pobrań i jednocześnie pozwolić użytkownikowi wrócić do przerwanej lektury?',
        '**How should we restore the reading position after a connection loss?**\n\nA reader is looking through older entries in a session with 1,200 messages. They are halfway through a long code block when the phone loses its connection. They switch to another app to check an attached screenshot.\n\nBy the time they return, the agent has added 17 messages. An earlier reply changed height when an image loaded. Restoring `scrollTop` alone shifts the view by several paragraphs, and the saved message ID may no longer be present in the latest page of results.\n\nWhich default best limits extra requests while letting the reader pick up where they left off?',
      ),
      options: [
        {
          label: t('Przywróć dokładne miejsce', 'Restore the exact position'),
          description: t(
            'Pobierz stronę zawierającą zapamiętaną wiadomość i ustaw widok na ostatnio czytanym wierszu. Skoryguj przesunięcie po załadowaniu obrazów. Przy wolnym połączeniu powrót może wymagać dodatkowego oczekiwania.',
            'Fetch the page containing the saved message and anchor the last line the reader saw. Adjust the offset once images load. This may add a noticeable wait on slow connections.',
          ),
        },
        {
          label: t('Pokaż początek wiadomości', 'Start at the saved message'),
          description: t(
            'Otwórz wiadomość od pierwszego akapitu, nawet gdy użytkownik był w połowie przykładu. Zachowasz kontekst wypowiedzi, ale w długim bloku kodu trzeba będzie ponownie znaleźć właściwy wiersz.',
            'Show the first paragraph even if the reader was halfway through an example. This preserves the context of the reply but requires finding the right line in long code blocks again.',
          ),
        },
        {
          label: t('Zacznij od nowych wpisów', 'Start with unread messages'),
          description: t(
            'Przewiń do pierwszej nieprzeczytanej odpowiedzi i udostępnij powrót do poprzedniego miejsca. Starsze wiadomości pobierz dopiero po wybraniu tej akcji, żeby ograniczyć transfer danych.',
            'Scroll to the first unread reply and offer a way back to the previous position. Fetch older messages only when the reader chooses to return, reducing data use on mobile networks.',
          ),
        },
        {
          label: t('Wznów z pamięci telefonu', 'Resume from the device cache'),
          description: t(
            'Od razu pokaż zapisany fragment rozmowy. W tle sprawdź, czy treść się zmieniła. Jeśli fragment jest już nieaktualny, pozwól użytkownikowi zdecydować, kiedy odświeżyć widok bez przerywania czytania.',
            'Display the cached conversation immediately and check for changes in the background. If the cached content is stale, let the reader choose when to refresh without interrupting their reading.',
          ),
        },
      ],
    };
    batch.splice(2, 1, recovery);

    return { title, turns, questions: batch };
  }

  return {
    title,
    turns,
    questions: scenario === 'batch' ? batch : [first],
  };
}

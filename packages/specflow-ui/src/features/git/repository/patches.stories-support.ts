import { fakeChangedFile, samplePatch } from '../changes/api.stories-support';

/**
 * By the line where each starts. Three lines are added and one removed, as `fakeChangedFile` counts
 * them; a file of a conflict has the text of both versions.
 */
const CHANGES: Readonly<Record<string, readonly [number, string]>> = {
  'src/booking/slots.ts': [
    12,
    ` export function slotsOf(day: Day, bookings: readonly Booking[]): readonly Slot[] {
-  return hoursOf(day).map((hour) => ({ hour, isFree: true }));
+  const taken = new Map(bookings.map((booking) => [booking.hour, booking]));
+
+  return hoursOf(day).map((hour) => ({ hour, booking: taken.get(hour) }));
 }
`,
  ],
  'src/booking/SlotPicker.tsx': [
    24,
    `       {slots.map((slot) => (
         <Option
           key={slot.hour}
-          onSelect={() => onSelect(slot)}
+          isDisabled={slot.booking !== undefined}
+          description={slot.booking && t('booking.takenBy', { name: slot.booking.author })}
+          onSelect={() => onSelect(slot.hour)}
         >
`,
  ],
  'src/booking/api.ts': [
    8,
    ` export function bookingsOf(room: string, day: Day): Promise<readonly Booking[]> {
   const query = new URLSearchParams({ day, view: 'day' });
 
-  return get(\`/rooms/\${room}/bookings?\${query}\`);
+  return get(\`/rooms/\${room}/bookings?\${query}\`, {
+    signal: timeoutAfter(10_000),
+  });
 }
`,
  ],
  'src/app/routes.tsx': [
    31,
    `   { path: '/rooms', element: <RoomsPage /> },
-  { path: '/calendar', element: <CalendarPage /> },
+  { path: '/rooms/:roomId', element: <RoomPage /> },
+  { path: '/calendar/:day?', element: <CalendarPage /> },
+  { path: '/calendar/week', element: <WeekPage /> },
   { path: '/bookings', element: <Navigate to="/calendar" replace /> },
   { path: '*', element: <NotFoundPage /> },
`,
  ],
  'src/booking/week.ts': [
    5,
    ` export function weekOf(day: Day): readonly Day[] {
-  const first = addDays(day, -day.getDay());
+  const sinceMonday = (day.getDay() + 6) % 7;
+  const first = addDays(day, -sinceMonday);
+
   return Array.from({ length: 7 }, (_, index) => addDays(first, index));
 }
`,
  ],
  'src/rooms/RoomsPage.tsx': [
    17,
    `   const rooms = useRooms();
-  return <RoomList rooms={rooms} />;
+  const [query, setQuery] = useState('');
+
+  return <RoomList rooms={matching(rooms, query)} onSearch={setQuery} />;
 }
`,
  ],
  'src/booking/CalendarPage.tsx': [
    9,
    ` export function CalendarPage() {
-  const [day, setDay] = useState(today());
+  const { day = today() } = useParams();
+  const navigate = useNavigate();
+  const setDay = (next: Day) => navigate(\`/calendar/\${next}\`);
   const slots = useSlots(day);
`,
  ],
  'src/booking/legacyFormat.ts': [
    3,
    ` export function formatHour(hour: number): string {
-  return \`\${hour}:00\`;
+  const padded = String(hour).padStart(2, '0');
+
+  return \`\${padded}:00\`;
 }
`,
  ],
  'src/rooms/RoomPicker.tsx': [
    14,
    `   return (
     <Select label={t('rooms.pick')} value={room?.id} onChange={onPick}>
-      {rooms.map(({ id, name }) => <Option key={id}>{name}</Option>)}
+      {rooms.map(({ id, name, seats }) => (
+        <Option key={id} description={t('rooms.seats', { count: seats })}>{name}</Option>
+      ))}
     </Select>
`,
  ],
  'src/rooms/index.ts': [
    1,
    ` export { RoomsPage } from './RoomsPage';
-export { RoomSelect } from './RoomSelect';
+export { RoomPage } from './RoomPage';
+export { RoomPicker } from './RoomPicker';
+export { matching } from './matching';
 export type { Room } from './model';
`,
  ],
};

/** The same for the files of a large branch, by how their names end. */
const CHANGES_BY_KIND: readonly (readonly [string, readonly [number, string]])[] = [
  [
    'List.tsx',
    [
      18,
      `   const items = useItems(day);
-  if (items.length === 0) return null;
+  if (items.length === 0) {
+    return <EmptyState title={t('list.empty')} />;
+  }
 
   return (
`,
    ],
  ],
  [
    'Editor.tsx',
    [
      42,
      `     <Form onSubmit={save}>
-      <TextField label={t('editor.note')} {...register('note')} />
+      <TextField label={t('editor.note')} maxLength={NOTE_MAX} {...register('note')} />
+      <TimeZoneField label={t('editor.timeZone')} {...register('timeZone')} />
+      {errors.root ? <FormError>{errors.root.message}</FormError> : null}
       <Button type="submit">{t('editor.save')}</Button>
`,
    ],
  ],
  [
    'model.test.ts',
    [
      27,
      `   it('ends at midnight of the guest', () => {
-    expect(endOf(day)).toBe('2026-03-29T23:00:00.000Z');
+    expect(endOf(day, 'Europe/Warsaw')).toBe('2026-03-29T22:00:00.000Z');
+    expect(endOf(day, 'Europe/London')).toBe('2026-03-29T23:00:00.000Z');
+    expect(endOf(day, 'UTC')).toBe('2026-03-30T00:00:00.000Z');
   });
`,
    ],
  ],
  [
    'model.ts',
    [
      11,
      ` export interface Item {
   readonly id: string;
-  readonly startsAt: Date;
+  readonly startsAt: string;
+  readonly timeZone: string;
+  readonly note?: string;
 }
`,
    ],
  ],
  [
    'queries.ts',
    [
      8,
      ` export const useItems = (day: Day) =>
   useQuery({
-    queryKey: ['items'],
+    queryKey: ['items', day],
+    staleTime: 30_000,
+    placeholderData: keepPreviousData,
     queryFn: ({ signal }) => api.items(day, signal),
`,
    ],
  ],
  [
    'format.ts',
    [
      5,
      ` export function formatTime(at: string, timeZone: string): string {
-  return new Date(at).toLocaleTimeString();
+  const format = new Intl.DateTimeFormat('pl', { timeStyle: 'short', timeZone });
+
+  return format.format(new Date(at));
 }
`,
    ],
  ],
];

/** As a merge leaves the file: what the branch and `main` have in the same place. */
const CONFLICTS: Readonly<Record<string, readonly [number, string]>> = {
  'src/booking/api.ts': [
    8,
    ` export function bookingsOf(room: string, day: Day): Promise<readonly Booking[]> {
+<<<<<<< HEAD
   const query = new URLSearchParams({ day, view: 'day' });
 
   return get(\`/rooms/\${room}/bookings?\${query}\`);
+=======
+  return get(\`/rooms/\${room}/bookings?day=\${day}\`, { signal: timeoutAfter(10_000) });
+>>>>>>> main
 }
`,
  ],
  'src/app/routes.tsx': [
    31,
    `   { path: '/rooms', element: <RoomsPage /> },
+<<<<<<< HEAD
   { path: '/calendar', element: <CalendarPage /> },
   { path: '/bookings', element: <Navigate to="/calendar" replace /> },
+=======
+  { path: '/rooms/:roomId', element: <RoomPage /> },
+  { path: '/bookings', element: <BookingsPage /> },
+>>>>>>> main
   { path: '*', element: <NotFoundPage /> },
`,
  ],
};

/** A change as a merge leaves it: the old line is the branch's, the new ones are what `main` has. */
function inConflict([at, text]: readonly [number, string]): readonly [number, string] {
  const isAdded = (line: string) => line.startsWith('+');
  const lines = text.split('\n');
  const added = lines.filter(isAdded);
  const kept = lines.filter((line) => !isAdded(line));

  return [
    at,
    kept
      .flatMap((line) =>
        line.startsWith('-')
          ? ['+<<<<<<< HEAD', ` ${line.slice(1)}`, '+=======', ...added, '+>>>>>>> main']
          : [line],
      )
      .join('\n'),
  ];
}

/** Any other source file takes one of the changes above, so that a long list still reads like code. */
const anyChange = (path: string) =>
  /\.tsx?$/.test(path)
    ? Object.values(CHANGES)[path.length % Object.values(CHANGES).length]
    : undefined;

/** The patch of a file of the story; a small one of any lines for a file without a text of its own. */
export function patchOf(path: string, hasMarkers = false): string {
  const known =
    CHANGES[path] ??
    CHANGES_BY_KIND.find(([ending]) => path.endsWith(ending))?.[1] ??
    anyChange(path);
  if (!known) {
    return samplePatch(fakeChangedFile(path));
  }

  const [at, text] = hasMarkers ? (CONFLICTS[path] ?? inConflict(known)) : known;
  const lines = text.split('\n').slice(0, -1);
  const count = (other: string) => lines.filter((line) => !line.startsWith(other)).length;

  return `diff --git a/${path} b/${path}
--- a/${path}
+++ b/${path}
@@ -${at},${count('+')} +${at},${count('-')} @@
${text}`;
}

/** The patch of a file that is deleted: everything it held is taken out. */
export function deletionOf(path: string): { readonly patch: string; readonly deletions: number } {
  const lines = (CHANGES[path]?.[1] ?? '-\n')
    .split('\n')
    .slice(0, -1)
    .filter((line) => !line.startsWith('+'))
    .map((line) => `-${line.slice(1)}`);

  return {
    deletions: lines.length,
    patch: `diff --git a/${path} b/${path}
deleted file mode 100644
--- a/${path}
+++ /dev/null
@@ -1,${lines.length} +0,0 @@
${lines.join('\n')}
`,
  };
}

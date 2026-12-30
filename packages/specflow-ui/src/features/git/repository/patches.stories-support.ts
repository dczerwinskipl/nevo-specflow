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
};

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

/** The patch of a file of the story; a small one of any lines for a file without a text of its own. */
export function patchOf(path: string, hasMarkers = false): string {
  const change = (hasMarkers ? CONFLICTS[path] : undefined) ?? CHANGES[path];
  if (!change) {
    return samplePatch(fakeChangedFile(path));
  }

  const [at, text] = change;
  const lines = text.split('\n').slice(0, -1);
  const count = (other: string) => lines.filter((line) => !line.startsWith(other)).length;

  return `diff --git a/${path} b/${path}
--- a/${path}
+++ b/${path}
@@ -${at},${count('+')} +${at},${count('-')} @@
${text}`;
}

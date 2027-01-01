import { ComponentFixture } from '@angular/core/testing';
import { expect, vi } from 'vitest';
import { db } from '../app/core/db/database';

/* Clears the tables and keeps the connection open. Angular runs ngOnInit on its
   own besides the call a test awaits; deleting the database while that second
   load is still reading rejects it with an unhandled DatabaseClosedError. */
export async function resetDb(): Promise<void> {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
}

/* Issue #231: renders until the assertion holds, however long a busy machine
   takes. The limit stays under the 5 s of a test, so a failure shows the
   assertion and not a test timeout. An assertion that already holds passes at
   once: to prove that nothing happens, wait for the end of the work first. */
export function rendered(
  fixture: ComponentFixture<unknown>,
  assertion: () => void | Promise<void>,
): Promise<void> {
  return vi.waitFor(
    () => {
      fixture.detectChanges();
      return assertion();
    },
    { timeout: 4000, interval: 10 },
  );
}

/* A row's pencil takes focus back last, so its edit is over by then. */
export function editClosed(
  fixture: ComponentFixture<unknown>,
  pencil: () => HTMLButtonElement | null,
): Promise<void> {
  return rendered(fixture, () => {
    expect(pencil()).toBeTruthy();
    expect(document.activeElement).toBe(pencil());
  });
}

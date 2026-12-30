import { db } from '../db/database';

/* GLOSSARY.md, Default Account: deleting the Account clears the choice. Runs
   inside the caller's transaction, which must include the profile table. */
export async function clearDefaultAccount(accountId: number): Promise<void> {
  await db.profile
    .filter((profile) => profile.defaultAccountId === accountId)
    .modify({ defaultAccountId: undefined });
}

/* The translation keys that differ between the Cash Account and Credit Card
   rows: a card's initial balance is its opening debt (ADR 0022). */
interface AccountRowCopy {
  editAria: string;
  balance: string;
}

export const ACCOUNT_ROW_COPY: Record<'account' | 'card', AccountRowCopy> = {
  account: { editAria: 'settings.editAccountAria', balance: 'settings.initialBalance' },
  card: { editAria: 'settings.editCardAria', balance: 'settings.startingDebt' },
};

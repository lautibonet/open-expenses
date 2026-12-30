/* The translation keys that differ between the Cash Account and Credit Card
   rows: a card's Opening Balance is its starting debt (ADR 0022). */
interface AccountRowCopy {
  editAria: string;
  openingBalance: string;
}

export const ACCOUNT_ROW_COPY: Record<'account' | 'card', AccountRowCopy> = {
  account: { editAria: 'settings.editAccountAria', openingBalance: 'settings.initialBalance' },
  card: { editAria: 'settings.editCardAria', openingBalance: 'settings.startingDebt' },
};

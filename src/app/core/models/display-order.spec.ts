import { describe, expect, it } from 'vitest';
import { Account } from './account.model';
import { Category, CategoryType } from './category.model';
import { accountGroups, accountPickerGroups, categoryGroups, sortAccounts, sortCategories } from './display-order';

function category(id: number, name: string, type: CategoryType): Category {
  return { id, name, type, active: true, createdAt: new Date() };
}

function account(id: number, name: string, kind: Account['kind'] = 'cash', currency = 'EUR'): Account {
  return { id, name, currency, initialBalance: 0, active: true, kind, createdAt: new Date() };
}

const names = (items: { name: string }[]) => items.map((i) => i.name);

describe('sortCategories', () => {
  it('lists Expense first, then Income, each alphabetically', () => {
    const categories = [
      category(1, 'Payroll', 'income'),
      category(2, 'Transport', 'expense'),
      category(3, 'Bonus', 'income'),
      category(4, 'Food', 'expense'),
    ];
    expect(names(sortCategories(categories, 'en'))).toEqual(['Food', 'Transport', 'Bonus', 'Payroll']);
  });

  it('ignores letter case and accents', () => {
    const categories = [
      category(1, 'ocio', 'expense'),
      category(2, 'Óptica', 'expense'),
      category(3, 'Comida', 'expense'),
      category(4, 'Alquiler', 'expense'),
    ];
    expect(names(sortCategories(categories, 'es'))).toEqual(['Alquiler', 'Comida', 'ocio', 'Óptica']);
  });

  it('keeps deactivated categories in their alphabetical place', () => {
    const categories = [category(1, 'Zoo', 'expense'), { ...category(2, 'Bar', 'expense'), active: false }];
    expect(names(sortCategories(categories, 'en'))).toEqual(['Bar', 'Zoo']);
  });

  it('never mutates its input', () => {
    const categories = [category(1, 'B', 'expense'), category(2, 'A', 'expense')];
    sortCategories(categories, 'en');
    expect(names(categories)).toEqual(['B', 'A']);
  });
});

describe('categoryGroups', () => {
  it('labels the Expense group, then the Income group', () => {
    const groups = categoryGroups([category(1, 'Payroll', 'income'), category(2, 'Food', 'expense')], 'en');
    expect(groups.map((g) => g.labelKey)).toEqual(['type.expense', 'type.income']);
  });

  it('leaves out an empty group', () => {
    const groups = categoryGroups([category(1, 'Food', 'expense')], 'en');
    expect(groups.map((g) => g.labelKey)).toEqual(['type.expense']);
  });
});

describe('sortAccounts', () => {
  it('lists Cash Accounts first, then Credit Cards, each alphabetically', () => {
    const accounts = [
      account(1, 'Visa', 'credit-card'),
      account(2, 'Wallet'),
      account(3, 'Amex', 'credit-card'),
      account(4, 'bank'),
    ];
    expect(names(sortAccounts(accounts, 'en'))).toEqual(['bank', 'Wallet', 'Amex', 'Visa']);
  });
});

describe('accountGroups', () => {
  it('labels Cash Accounts, then Credit Cards, leaving out an empty group', () => {
    expect(accountGroups([account(1, 'Visa', 'credit-card'), account(2, 'Bank')], 'en').map((g) => g.labelKey)).toEqual([
      'accountGroup.cash',
      'accountGroup.creditCard',
    ]);
    expect(accountGroups([account(1, 'Bank')], 'en').map((g) => g.labelKey)).toEqual(['accountGroup.cash']);
  });
});

describe('accountPickerGroups', () => {
  const pick = (accounts: Account[], allAccounts = accounts, baseCurrency = 'EUR') =>
    accountPickerGroups(accounts, { allAccounts, baseCurrency, language: 'en', translate: (key) => key }).map((g) => [
      g.label,
      ...names(g.items),
    ]);

  const bank = account(1, 'Bank');
  const visa = account(2, 'Visa', 'credit-card');
  const amex = account(3, 'Amex', 'credit-card', 'USD');
  const wallet = account(4, 'Wallet', 'cash', 'USD');
  const pounds = account(5, 'Pounds', 'cash', 'GBP');

  it('groups by currency, the Base Currency first, then by code, Cash Accounts before Credit Cards', () => {
    expect(pick([amex, wallet, pounds, visa, bank])).toEqual([
      ['EUR', 'Bank', 'Visa'],
      ['GBP', 'Pounds'],
      ['USD', 'Wallet', 'Amex'],
    ]);
    expect(pick([amex, pounds, bank], undefined, 'USD').map(([label]) => label)).toEqual(['USD', 'EUR', 'GBP']);
  });

  it('orders by code when no account is in the Base Currency', () => {
    expect(pick([wallet, pounds]).map(([label]) => label)).toEqual(['GBP', 'USD']);
  });

  it('groups by kind with a single currency', () => {
    expect(pick([visa, bank])).toEqual([
      ['accountGroup.cash', 'Bank'],
      ['accountGroup.creditCard', 'Visa'],
    ]);
  });

  it('shows no heading with a single currency and a single kind', () => {
    expect(pick([bank])).toEqual([[null, 'Bank']]);
  });

  it('keeps the currency heading when the offered accounts are down to one currency', () => {
    expect(pick([bank, visa], [bank, visa, wallet])).toEqual([['EUR', 'Bank', 'Visa']]);
  });
});

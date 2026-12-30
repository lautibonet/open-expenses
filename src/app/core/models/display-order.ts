import { Account, isCreditCard } from './account.model';
import { Category } from './category.model';
import { Language, localeFor } from '../types/language.type';

/* GLOSSARY.md, Account and Category: wherever they are listed, Accounts come
   Cash Accounts first, then Credit Cards, and Categories Expense first, then
   Income — each group alphabetical in the active Language, ignoring letter
   case and accents. Every list shares this one rule; the account pickers
   group by currency on top of it (accountPickerGroups). */

/* A run of items listed under one heading. `labelKey` is a translation key. */
export interface DisplayGroup<T> {
  labelKey: string;
  items: T[];
}

function byName(language: Language): (a: { name: string }, b: { name: string }) => number {
  const collator = new Intl.Collator(localeFor(language), { sensitivity: 'base' });
  return (a, b) => collator.compare(a.name, b.name);
}

/* Groups in their fixed order, each sorted by name; empty groups are left
   out so a picker never shows a heading over nothing. */
function grouped<T extends { name: string }>(
  items: readonly T[],
  language: Language,
  groups: { labelKey: string; belongs: (item: T) => boolean }[],
): DisplayGroup<T>[] {
  const compare = byName(language);
  return groups
    .map((g) => ({ labelKey: g.labelKey, items: items.filter(g.belongs).sort(compare) }))
    .filter((g) => g.items.length > 0);
}

export function categoryGroups(categories: readonly Category[], language: Language): DisplayGroup<Category>[] {
  return grouped(categories, language, [
    { labelKey: 'type.expense', belongs: (c) => c.type !== 'income' },
    { labelKey: 'type.income', belongs: (c) => c.type === 'income' },
  ]);
}

export function accountGroups(accounts: readonly Account[], language: Language): DisplayGroup<Account>[] {
  return grouped(accounts, language, [
    { labelKey: 'accountGroup.cash', belongs: (a) => !isCreditCard(a) },
    { labelKey: 'accountGroup.creditCard', belongs: (a) => isCreditCard(a) },
  ]);
}

/* A run of picker options. `label` is display text, null for no heading. */
export interface PickerGroup<T> {
  label: string | null;
  items: T[];
}

export interface AccountPickerContext {
  /* Every Account the user can pick from. It alone decides how to group, so a
     picker offering only some of them keeps the same kind of headings. */
  allAccounts: readonly Account[];
  baseCurrency: string;
  language: Language;
  translate: (key: string) => string;
}

/* GLOSSARY.md, Account: when the user's Accounts span several currencies, a
   picker groups them by currency, the Base Currency first and the rest by
   code. With a single currency it groups them by kind, with headings only
   when both kinds are present. */
export function accountPickerGroups(
  accounts: readonly Account[],
  { allAccounts, baseCurrency, language, translate }: AccountPickerContext,
): PickerGroup<Account>[] {
  const currencies = [...new Set(allAccounts.map((a) => a.currency))];
  if (currencies.length > 1) {
    const rank = (currency: string) => (currency === baseCurrency ? 0 : 1);
    return currencies
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'en'))
      .map((currency) => ({
        label: currency,
        items: sortAccounts(accounts.filter((a) => a.currency === currency), language),
      }))
      .filter((g) => g.items.length > 0);
  }
  const groups = accountGroups(accounts, language);
  return groups.map((g) => ({
    label: groups.length > 1 ? translate(g.labelKey) : null,
    items: g.items,
  }));
}

export function sortCategories(categories: readonly Category[], language: Language): Category[] {
  return categoryGroups(categories, language).flatMap((g) => g.items);
}

export function sortAccounts(accounts: readonly Account[], language: Language): Account[] {
  return accountGroups(accounts, language).flatMap((g) => g.items);
}

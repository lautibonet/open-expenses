import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Location } from '@angular/common';
import { provideRouter } from '@angular/router';
import { MockInstance, vi } from 'vitest';
import { MovementsComponent } from './movements.component';
import { NetFlowCardComponent } from './net-flow-card/net-flow-card.component';
import { TransactionService } from '../../core/services/transaction.service';
import { TransferService } from '../../core/services/transfer.service';
import { AccountService } from '../../core/services/account.service';
import { CategoryService } from '../../core/services/category.service';
import { ProfileService } from '../../core/services/profile.service';
import { ExchangeRateService } from '../../core/services/exchange-rate.service';
import { LanguageService } from '../../core/services/language.service';
import { db } from '../../core/db/database';
import { Transaction } from '../../core/models/transaction.model';
import { Transfer } from '../../core/models/transfer.model';
import { CaptureFormService } from '../../core/services/capture-form.service';
import { DataVersionService } from '../../core/services/data-version.service';
import {
  MONTH_NAMES,
  MonthNumber,
  getCurrentPeriod,
  getCurrentYear,
  shiftPeriod,
} from '../../core/types/period.type';
import { Scope, defaultMovementsScope } from '../../core/scope/scope';

/* A Scope from one Period through another; the To defaults to the From. */
function scopeOf(fromMonth: number, fromYear: number, toMonth = fromMonth, toYear = fromYear): Scope {
  return {
    from: { year: fromYear, month: fromMonth as MonthNumber },
    to: { year: toYear, month: toMonth as MonthNumber },
  };
}

/* The one-Period Scope on the current Period, shifted by some months. */
function currentPeriodScope(shift = 0): Scope {
  const period = shiftPeriod({ year: getCurrentYear(), month: getCurrentPeriod() }, shift);
  return { from: period, to: period };
}
import { TransactionRow, movementOf } from '../../core/movements/movement-list';
import { todayLocalISO } from '../../core/format/local-date';
import { rendered, resetDb } from '../../../testing/component-testing';

/* The page announces a save last, once the list has refreshed. */
function saveAnnounced(fixture: ComponentFixture<MovementsComponent>): Promise<void> {
  return rendered(fixture, () =>
    expect(fixture.componentInstance.movementAnnouncement()).not.toBe(''),
  );
}

function transferPrefilled(
  fixture: ComponentFixture<MovementsComponent>,
  transfer: Transfer,
): Promise<void> {
  return rendered(fixture, () =>
    expect(fixture.componentInstance.transferFormCard()?.editingId()).toBe(transfer.id),
  );
}

/* A complete row for tests that set the undo toast directly: the toast
   renders its amount, so a partial stub throws during change detection. */
function undoneTransactionRow(): TransactionRow {
  return {
    kind: 'transaction',
    transaction: { id: 1 } as Transaction,
    categoryName: 'Food',
    accountName: 'Cash',
    flow: 'expense',
    onCard: false,
    amount: { kind: 'single', amount: 500, currency: 'EUR' },
  };
}

describe('MovementsComponent - filtering', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId1: number;
  let accountId2: number;
  let categoryId1: number;
  let categoryId2: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const acc1 = await accountService.create('Cash', 'EUR', 100000);
    accountId1 = acc1.id!;
    const acc2 = await accountService.create('Card', 'EUR', 50000);
    accountId2 = acc2.id!;
    const cat1 = await categoryService.create('Food', 'expense');
    categoryId1 = cat1.id!;
    const cat2 = await categoryService.create('Transport', 'expense');
    categoryId2 = cat2.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  async function seedMovements(): Promise<void> {
    const period = getCurrentPeriod();
    await transactionService.create(accountId1, categoryId1, 500, new Date(), period);
    await transactionService.create(accountId2, categoryId2, 300, new Date(), period);
    await transactionService.create(accountId1, categoryId2, 200, new Date(), period);
    await transferService.create(accountId1, accountId2, 1000, new Date(), period, 'savings');
    await component.ngOnInit();
  }

  it('should show all movements when no filters are set', async () => {
    await seedMovements();
    expect(component.rows().length).toBe(4);
  });

  it('should filter by category', async () => {
    await seedMovements();
    component.filterCategory.set(categoryId1);
    expect(component.rows().length).toBe(1);
    const item = component.rows()[0];
    expect(item.kind).toBe('transaction');
    expect((movementOf(item) as any).categoryId).toBe(categoryId1);
  });

  it('should filter by account', async () => {
    await seedMovements();
    component.filterAccount.set(accountId2);
    const filtered = component.rows();
    expect(filtered.length).toBe(2);
    for (const item of filtered) {
      if (item.kind === 'transaction') {
        expect((movementOf(item) as any).accountId).toBe(accountId2);
      } else {
        const tr = movementOf(item) as any;
        expect(tr.sourceAccountId === accountId2 || tr.destinationAccountId === accountId2).toBe(
          true,
        );
      }
    }
  });

  it('should compose filters with AND logic', async () => {
    await seedMovements();
    component.filterCategory.set(categoryId2);
    component.filterAccount.set(accountId1);
    expect(component.rows().length).toBe(1);
    const item = component.rows()[0];
    expect((movementOf(item) as any).categoryId).toBe(categoryId2);
    expect((movementOf(item) as any).accountId).toBe(accountId1);
  });

  it('should return empty when no movements match all filters', async () => {
    await seedMovements();
    component.filterCategory.set(categoryId1);
    component.filterAccount.set(accountId2);
    expect(component.rows().length).toBe(0);
  });

  it('should clear all filters', async () => {
    await seedMovements();
    component.filterCategory.set(categoryId1);
    component.filterAccount.set(accountId2);
    component.searchQuery.set('cash');
    expect(component.activeFilterCount()).toBeGreaterThan(0);
    component.clearFilters();
    expect(component.filterCategory()).toBeNull();
    expect(component.filterAccount()).toBeNull();
    expect(component.searchQuery()).toBe('');
    expect(component.rows().length).toBe(4);
  });

  it('should compute activeFilterCount', async () => {
    await seedMovements();
    expect(component.activeFilterCount()).toBe(0);
    component.filterCategory.set(categoryId1);
    expect(component.activeFilterCount()).toBe(1);
    component.filterAccount.set(accountId2);
    expect(component.activeFilterCount()).toBe(2);
  });

  it('states that Transfers are excluded while a category filter is active', async () => {
    await seedMovements();
    component.toggleFilters(); // the hint lives inside the revealed filter panel (#102)
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Transfers are not shown');

    component.filterCategory.set(categoryId1);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      'Transfers are not shown while a category filter is active',
    );

    component.clearFilters();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Transfers are not shown');
  });
});

describe('MovementsComponent - payment categories vanish from ordinary pickers (#174)', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let paymentCategoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    await accountService.create('Cash', 'EUR', 100000);
    await categoryService.create('Food', 'expense');
    await categoryService.create('Payroll', 'income');
    await accountService.createCard({ name: 'Visa', currency: 'EUR' });
    const payment = (await categoryService.getAll()).find((c) => c.name === 'Visa payment')!;
    paymentCategoryId = payment.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  async function categoryOptionNames(): Promise<string[]> {
    await component.ngOnInit();
    component.toggleFilters();
    fixture.detectChanges();
    const select = fixture.nativeElement.querySelector(
      '.filter-panel select',
    ) as HTMLSelectElement;
    return Array.from(select.options)
      .map((o) => o.textContent!.trim())
      .filter((t) => t !== 'All categories');
  }

  it('excludes the card payment category from the movements filter dropdown', async () => {
    const names = await categoryOptionNames();
    expect(names).toContain('Food');
    expect(names).toContain('Payroll');
    expect(names).not.toContain('Visa payment');
  });

  it('excludes the card payment category from the transaction form picker', async () => {
    await component.ngOnInit();
    component.toggleTransactionForm();
    fixture.detectChanges();
    const select = fixture.nativeElement.querySelector(
      'select[name="category"]',
    ) as HTMLSelectElement;
    const names = Array.from(select.options).map((o) => o.textContent!.trim());
    expect(names).toContain('Food');
    expect(names).toContain('Payroll');
    expect(names.some((n) => n.startsWith('Visa payment'))).toBe(false);
  });

  it('groups the transaction form pickers under headings, each group alphabetically', async () => {
    await categoryService.create('Bonus', 'income');
    await categoryService.create('Coffee', 'expense');
    await accountService.create('Bank', 'EUR', 0);
    await component.ngOnInit();
    component.toggleTransactionForm();
    fixture.detectChanges();

    const groups = (name: string) =>
      Array.from(
        fixture.nativeElement.querySelectorAll(`select[name="${name}"] optgroup`) as NodeListOf<HTMLOptGroupElement>,
      ).map((g) => [g.label, ...Array.from(g.querySelectorAll('option')).map((o) => o.textContent!.trim())]);

    expect(groups('category')).toEqual([
      ['Expense', 'Coffee', 'Food'],
      ['Income', 'Bonus', 'Payroll'],
    ]);
    expect(groups('account')).toEqual([
      ['Accounts', 'Bank (EUR)', 'Cash (EUR)'],
      ['Credit Cards', 'Visa (EUR)'],
    ]);
  });

  it('groups the movements filter dropdowns, keeping the All option above the headings', async () => {
    await component.ngOnInit();
    component.toggleFilters();
    fixture.detectChanges();

    const [categorySelect, accountSelect] = Array.from(
      fixture.nativeElement.querySelectorAll('.filter-panel select') as NodeListOf<HTMLSelectElement>,
    );
    const firstChild = (select: HTMLSelectElement) => select.firstElementChild!.textContent!.trim();
    const labels = (select: HTMLSelectElement) =>
      Array.from(select.querySelectorAll('optgroup')).map((g) => g.label);

    expect(firstChild(categorySelect)).toBe('All categories');
    expect(labels(categorySelect)).toEqual(['Expense', 'Income']);
    expect(firstChild(accountSelect)).toBe('All accounts');
    expect(labels(accountSelect)).toEqual(['Accounts', 'Credit Cards']);
  });

  it('groups the account pickers by currency once the accounts span several', async () => {
    await accountService.create('Bank', 'USD', 0);
    await component.ngOnInit();
    component.toggleTransactionForm();
    component.toggleFilters();
    fixture.detectChanges();

    const labels = (selector: string) =>
      Array.from(
        fixture.nativeElement.querySelectorAll(`${selector} optgroup`) as NodeListOf<HTMLOptGroupElement>,
      ).map((g) => g.label);

    expect(labels('select[name="account"]')).toEqual(['EUR', 'USD']);
    expect(labels('.filter-panel label:nth-of-type(2) select')).toEqual(['EUR', 'USD']);
  });

  it('keeps the Payment Category available to the transfer form and the Movement list', async () => {
    await component.ngOnInit();
    expect(component.allCategories().some((c) => c.id === paymentCategoryId)).toBe(
      true,
    );
  });

  it('keeps the full category list for the transfer form payment-category resolution', async () => {
    await component.ngOnInit();
    // The transfer form resolves a card's payment category from this list;
    // only the transaction form and the filter dropdown get the filtered one.
    expect(component.categories().some((c) => c.id === paymentCategoryId)).toBe(true);
    expect(component.pickableCategories().some((c) => c.id === paymentCategoryId)).toBe(false);
  });
});

describe('MovementsComponent - no tag affordances', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('renders no tag chips on transaction rows', async () => {
    await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.tag').length).toBe(0);
    expect(fixture.nativeElement.querySelectorAll('.tags').length).toBe(0);
  });

  it('offers no All tags filter in the filter bar', async () => {
    await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('All tags');
  });

  it('counts only category, account, and search as active filters', async () => {
    await component.ngOnInit();
    component.filterCategory.set(categoryId);
    component.filterAccount.set(accountId);
    component.searchQuery.set('cash');

    expect(component.activeFilterCount()).toBe(3);
  });

  it('matches search against note text', async () => {
    await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
      null,
      null,
      getCurrentYear(),
      'Coffee beans',
    );
    await component.ngOnInit();

    component.searchQuery.set('beans');
    expect(component.rows().length).toBe(1);

    component.searchQuery.set('nothing-matches-this');
    expect(component.rows().length).toBe(0);
  });
});

describe('MovementsComponent - category deactivation and income sign', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let profileService: ProfileService;
  let accountId: number;
  let expenseCategoryId: number;
  let incomeCategoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    profileService = TestBed.inject(ProfileService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const expenseCat = await categoryService.create('Food', 'expense');
    expenseCategoryId = expenseCat.id!;
    const incomeCat = await categoryService.create('Payroll', 'income');
    incomeCategoryId = incomeCat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('should resolve name of deactivated category on existing transactions', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(accountId, expenseCategoryId, 500, new Date(), period);
    await categoryService.setActive(expenseCategoryId, false);

    await component.ngOnInit();

    expect((component.rows()[0] as TransactionRow).categoryName).toBe('Food');
  });

  it('should feed all categories to the Movement list but active-only to the form', async () => {
    await component.ngOnInit();

    expect(component.allCategories().length).toBe(2);
    expect(component.categories().length).toBe(2);

    await categoryService.setActive(expenseCategoryId, false);
    await component.ngOnInit();

    expect(component.allCategories().length).toBe(2);
    expect(component.categories().length).toBe(1);
  });

  it('should keep a deactivated category among all categories', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(accountId, expenseCategoryId, 500, new Date(), period);
    await categoryService.setActive(expenseCategoryId, false);
    await component.ngOnInit();

    expect(
      component.allCategories().find((c) => c.id === expenseCategoryId),
    ).toBeDefined();
  });

  it('should show income amount as positive without minus prefix', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(accountId, incomeCategoryId, 3000, new Date(), period);
    await component.ngOnInit();

    expect((component.rows()[0] as TransactionRow).flow).toBe('income');
    expect(component.formatAmount(component.rows()[0].amount)).not.toContain('-');
  });

  it('should show expense amount as positive without minus prefix', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(accountId, expenseCategoryId, 500, new Date(), period);
    await component.ngOnInit();

    expect((component.rows()[0] as TransactionRow).flow).toBe('expense');
    expect(component.formatAmount(component.rows()[0].amount)).not.toContain('-');
  });
});

describe('MovementsComponent - direction arrows and display amounts', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let profileService: ProfileService;
  let eurAccountId: number;
  let usdAccountId: number;
  let expenseCategoryId: number;
  let incomeCategoryId: number;

  beforeEach(async () => {
    await resetDb();

    const mockExchangeRateService = {
      getRate: vi
        .fn()
        .mockResolvedValue({ rate: 1.08, from: 'USD', to: 'EUR', date: '2026-08-26' }),
    };

    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
      providers: [{ provide: ExchangeRateService, useValue: mockExchangeRateService }],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    profileService = TestBed.inject(ProfileService);

    const eurAcc = await accountService.create('Cash EUR', 'EUR', 100000);
    eurAccountId = eurAcc.id!;
    const usdAcc = await accountService.create('Cash USD', 'USD', 50000);
    usdAccountId = usdAcc.id!;
    const expenseCat = await categoryService.create('Food', 'expense');
    expenseCategoryId = expenseCat.id!;
    const incomeCat = await categoryService.create('Payroll', 'income');
    incomeCategoryId = incomeCat.id!;
  });

  afterEach(async () => {
    await resetDb();
    vi.restoreAllMocks();
  });

  it('opens a new Transaction on the Default Account', async () => {
    await profileService.completeOnboarding('EUR');
    await profileService.setDefaultAccountId(usdAccountId);
    await component.ngOnInit();
    component.openTransactionForm();
    fixture.detectChanges();
    await fixture.whenStable();

    const select = (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>(
      'app-transaction-form select[name="account"]',
    )!;
    expect(select.selectedOptions[0].textContent).toContain('Cash USD');
  });

  it('opens on the Default Account even when requested before the data has loaded', async () => {
    await profileService.completeOnboarding('EUR');
    await profileService.setDefaultAccountId(usdAccountId);
    const opened = TestBed.createComponent(MovementsComponent);
    opened.componentInstance.openTransactionForm();
    opened.detectChanges();
    expect(opened.componentInstance.isLoaded()).toBe(false);

    await vi.waitFor(() => {
      opened.detectChanges();
      const select = (opened.nativeElement as HTMLElement).querySelector<HTMLSelectElement>(
        'app-transaction-form select[name="account"]',
      );
      expect(select?.selectedOptions[0]?.textContent).toContain('Cash USD');
    });
  });

  it('should show positive amount for expenses (no minus prefix)', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(eurAccountId, expenseCategoryId, 500, new Date(), period);
    await component.ngOnInit();

    expect(component.formatAmount(component.rows()[0].amount)).not.toContain('-');
    expect(component.formatAmount(component.rows()[0].amount)).toContain('500');
  });

  it('should show positive amount for income', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(eurAccountId, incomeCategoryId, 3000, new Date(), period);
    await component.ngOnInit();

    expect(component.formatAmount(component.rows()[0].amount)).not.toContain('-');
    expect(component.formatAmount(component.rows()[0].amount)).toContain('3,000');
  });

  it('should show just base currency amount for same-currency transactions', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(eurAccountId, expenseCategoryId, 50, new Date(), period);
    await component.ngOnInit();

    const display = component.formatAmount(component.rows()[0].amount);
    expect(display).not.toContain('→');
    expect(display).toContain('50');
  });

  it('should show both currencies for cross-currency transactions', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(
      usdAccountId,
      expenseCategoryId,
      10,
      new Date('2026-08-20'),
      period,
      1.08,
      10.8,
    );
    await component.ngOnInit();

    const display = component.formatAmount(component.rows()[0].amount);
    expect(display).toContain('→');
    expect(display).toContain('$');
    expect(display).toContain('€');
  });

  it('should show a foreign currency transaction in its own currency', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(usdAccountId, expenseCategoryId, 10, new Date(), period);
    await component.ngOnInit();

    expect(component.rows()[0].amount).toEqual({ kind: 'single', amount: 10, currency: 'USD' });
  });

  it('should fall back to source-only display when baseCurrencyAmount is null', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(
      usdAccountId,
      expenseCategoryId,
      10,
      new Date('2026-08-20'),
      period,
      null,
      null,
    );
    await component.ngOnInit();

    const display = component.formatAmount(component.rows()[0].amount);
    expect(display).toContain('$');
    expect(display).not.toContain('→');
  });

  it('should show a same-currency transaction in Base Currency', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(eurAccountId, expenseCategoryId, 50, new Date(), period);
    await component.ngOnInit();

    expect(component.rows()[0].amount).toEqual({ kind: 'single', amount: 50, currency: 'EUR' });
  });

  it('should show a cross-currency transfer from its source currency', async () => {
    const period = getCurrentPeriod();
    await transferService.create(usdAccountId, eurAccountId, 100, new Date(), period, 'test', 1.08);
    await component.ngOnInit();

    expect(component.rows()[0].amount).toMatchObject({ from: { currency: 'USD' } });
  });

  it('should show source → dest amounts for cross-currency transfers', async () => {
    const period = getCurrentPeriod();
    await transferService.create(usdAccountId, eurAccountId, 100, new Date(), period, 'test', 1.08);
    await component.ngOnInit();

    const display = component.formatAmount(component.rows()[0].amount);
    expect(display).toContain('→');
    expect(display).toContain('$');
    expect(display).toContain('€');
  });

  it('should show just amount for same-currency transfers', async () => {
    const period = getCurrentPeriod();
    const acc2 = await accountService.create('Cash EUR 2', 'EUR', 50000);
    await transferService.create(eurAccountId, acc2.id!, 500, new Date(), period, 'savings');
    await component.ngOnInit();

    const display = component.formatAmount(component.rows()[0].amount);
    expect(display).not.toContain('→');
    expect(display).toContain('500');
  });

  it('renders Date as the first column and drops the Type column', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(eurAccountId, expenseCategoryId, 100, new Date(), period);
    await component.ngOnInit();
    fixture.detectChanges();

    const headers = Array.from(fixture.nativeElement.querySelectorAll('th')).map((el: any) =>
      el.textContent.trim(),
    );
    expect(headers[0]).toContain('Date');
    expect(headers.some((h: string) => h.includes('Type'))).toBe(false);
  });

  it('renders no direction arrow cells and starts each data row with its date', async () => {
    const period = getCurrentPeriod();
    const acc2 = await accountService.create('Cash EUR 2', 'EUR', 50000);
    await transactionService.create(eurAccountId, expenseCategoryId, 100, new Date(), period);
    await transferService.create(eurAccountId, acc2.id!, 200, new Date(), period, 'move');
    await component.ngOnInit();
    fixture.detectChanges();

    // One caps day divider announces the shared day; the two data rows follow.
    const dividers = fixture.nativeElement.querySelectorAll('tbody tr.day-divider');
    expect(dividers.length).toBe(1);

    const rows = Array.from(
      fixture.nativeElement.querySelectorAll('tbody tr'),
    ).filter((row: any) => !row.classList.contains('day-divider'));
    expect(rows.length).toBe(2);

    expect(fixture.nativeElement.querySelectorAll('td.arrow').length).toBe(0);

    const firstCells = Array.from(rows).map((row: any) => row.querySelector('td').textContent.trim());
    for (const cell of firstCells) {
      expect(cell).not.toBe('←');
      expect(cell).not.toBe('=');
    }
  });
});

describe('MovementsComponent - period year', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  function transferForm() {
    return component.transferFormCard()!;
  }

  it('should file a transfer captured today under an old scope under today\'s period', async () => {
    await component.ngOnInit();
    component.openTransferForm();
    fixture.detectChanges();
    component.scope.set(scopeOf(3, 2025));

    component.cancelTransferForm();
    component.openTransferForm();
    fixture.detectChanges();

    expect(transferForm().form().date).toBe(todayLocalISO());
    expect(transferForm().form().period).toBe(getCurrentPeriod());
    expect(transferForm().form().year).toBe(getCurrentYear());
  });

  it('should filter movements by the selected period year', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(
      accountId,
      categoryId,
      100,
      new Date(),
      period,
      null,
      null,
      getCurrentYear() - 1,
    );
    await transactionService.create(accountId, categoryId, 200, new Date(), period);

    await component.ngOnInit();
    expect(component.rows().length).toBe(1);
    expect((movementOf(component.rows()[0]) as any).amount).toBe(200);

    component.onScopeChange(scopeOf(period, getCurrentYear() - 1));
    expect(component.rows().length).toBe(1);
    expect((movementOf(component.rows()[0]) as any).amount).toBe(100);
  });

  it('should save the period year from the transaction form', async () => {
    await component.ngOnInit();
    component.toggleTransactionForm();
    fixture.detectChanges();
    const card = component.transactionFormCard()!;
    card.form.update((f) => ({
      ...f,
      accountId,
      categoryId,
      amount: 500,
      date: '2025-12-22',
      period: 1,
      year: 2026,
    }));
    await card.onSubmit();
    await saveAnnounced(fixture);

    const txns = await transactionService.getAll();
    expect(txns[0].year).toBe(2026);
    expect(txns[0].date.getFullYear()).toBe(2025);
  });

  /* Issue #184: the Transfer Form resolves the payment category over every
     category, as the service does, so a card linked to a deactivated
     category shows the one the saved Transfer will wear. */
  it('shows a deactivated linked payment category in the transfer form', async () => {
    const card = await accountService.createCard({ name: 'Visa', currency: 'EUR' });
    await db.categories.update(card.paymentCategoryId!, { name: 'Tarjeta', active: false });
    await component.ngOnInit();
    component.openTransferForm();
    fixture.detectChanges();

    component.transferFormCard()!.onDestChange(card.id!);

    expect(component.transferFormCard()!.paymentCategoryName()).toBe('Tarjeta');
  });

  it('should save the period year from the transfer form', async () => {
    const acc2 = await accountService.create('Savings', 'EUR', 50000);
    await component.ngOnInit();
    component.openTransferForm();
    fixture.detectChanges();
    component.transferFormCard()!.form.update((f) => ({
      ...f,
      sourceAccountId: accountId,
      destAccountId: acc2.id!,
      sourceAmount: 500,
      date: '2025-12-22',
      period: 1,
      year: 2026,
    }));
    await component.transferFormCard()!.onSubmit();
    await saveAnnounced(fixture);

    const transfers = await transferService.getAll();
    expect(transfers[0].year).toBe(2026);
    expect(transfers[0].date.getFullYear()).toBe(2025);
  });

  it('should populate the form year when editing a transfer', async () => {
    const acc2 = await accountService.create('Savings', 'EUR', 50000);
    const t = await transferService.create(
      accountId,
      acc2.id!,
      500,
      new Date('2025-12-22'),
      1,
      'savings',
      1,
      2026,
    );
    await component.ngOnInit();
    component.openTransferForm(t);
    await transferPrefilled(fixture, t);

    expect(component.transferFormCard()!.form().year).toBe(2026);
  });
});

describe('MovementsComponent - page header and scope control', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    const acc = await TestBed.inject(AccountService).create('Cash', 'EUR', 100000);
    accountId = acc.id!;
    const cat = await TestBed.inject(CategoryService).create('Food', 'expense');
    categoryId = cat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('renders the display headline with its subtitle', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const h1 = fixture.nativeElement.querySelector('.page-header h1');
    expect(h1).toBeTruthy();
    expect(h1.textContent.trim()).toBe('Movements');

    const subtitle = fixture.nativeElement.querySelector('.page-header .subtitle');
    expect(subtitle.textContent.trim()).toBe('Track and categorize your financial flow.');
  });

  it('keeps accessible names on the preset and, for a run of Periods, the From and To selects', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('select[aria-label="Scope preset"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('select[aria-label="From month"]')).toBeNull();

    component.onScopeChange(scopeOf(11, 2025, 1, 2026));
    fixture.detectChanges();

    for (const label of ['From month', 'From year', 'To month', 'To year']) {
      expect(fixture.nativeElement.querySelector(`select[aria-label="${label}"]`), label).toBeTruthy();
    }
  });

  it('renders plain month and year selects with no chevron stepper', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.step-btn').length).toBe(0);
    expect(
      fixture.nativeElement.querySelector('button[aria-label="Previous month"]'),
    ).toBeNull();
    expect(fixture.nativeElement.querySelector('button[aria-label="Next month"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('app-scope-control select')).toBeTruthy();
  });

  it('leads the content with the Net Flow card', async () => {
    await transactionService.create(accountId, categoryId, 500, new Date(), getCurrentPeriod());
    await component.ngOnInit();
    component.toggleTransactionForm();
    fixture.detectChanges();

    const card = fixture.nativeElement.querySelector('app-net-flow-card .net-flow-card');
    expect(card).toBeTruthy();

    const movements = fixture.nativeElement.querySelector('.movements');
    const units = Array.from(movements.children).map((el) =>
      (el as Element).tagName.toLowerCase(),
    );
    expect(units.indexOf('app-net-flow-card')).toBeGreaterThanOrEqual(0);
    expect(units.indexOf('app-net-flow-card')).toBeLessThan(units.indexOf('app-transaction-form'));
  });
});

describe('MovementsComponent - transaction note', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('should save transaction with note from the card', async () => {
    await component.ngOnInit();
    component.toggleTransactionForm();
    fixture.detectChanges();
    const card = component.transactionFormCard()!;
    card.form.update((f) => ({
      ...f,
      accountId,
      categoryId,
      amount: 500,
      date: '2026-01-15',
      period: 1,
      year: getCurrentYear(),
      note: 'Weekly groceries',
    }));
    await card.onSubmit();
    await saveAnnounced(fixture);

    const transactions = await transactionService.getAll();
    expect(transactions.length).toBe(1);
    expect(transactions[0].note).toBe('Weekly groceries');
  });

  it('should preserve an updated note when updating an existing transaction', async () => {
    const t = await transactionService.create(
      accountId,
      categoryId,
      1500,
      new Date('2026-01-15'),
      1,
    );
    await component.ngOnInit();
    component.openTransactionFormForEdit(t);
    fixture.detectChanges();
    const card = component.transactionFormCard()!;
    card.form.update((f) => ({ ...f, note: 'Updated note' }));

    await card.onSubmit();
    await saveAnnounced(fixture);

    const updated = await transactionService.getById(t.id!);
    expect(updated!.note).toBe('Updated note');
  });

  it('should render note on transaction rows', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      period,
      null,
      null,
      getCurrentYear(),
      'Dinner with friends',
    );
    await component.ngOnInit();
    fixture.detectChanges();

    const noteEl = fixture.nativeElement.querySelector('.note');
    expect(noteEl).toBeTruthy();
    expect(noteEl.textContent.trim()).toBe('Dinner with friends');
  });
});

describe('MovementsComponent - shared scope', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('should default to the current Period when nothing is recorded', async () => {
    await component.ngOnInit();
    expect(component.scope()).toEqual(defaultMovementsScope());
    expect(component.scope()).toEqual(currentPeriodScope());
  });

  it('should open on the latest Period with movements, even one ahead of the calendar', async () => {
    const nextYear = getCurrentYear() + 1;
    await transactionService.create(accountId, categoryId, 100, new Date(), 2, null, null, nextYear);
    await transactionService.create(accountId, categoryId, 100, new Date('2016-05-15'), 5, null, null, 2016);

    await component.ngOnInit();

    expect(component.scope()).toEqual(scopeOf(2, nextYear));
  });

  it('should keep the selection when a movement is recorded in a later Period', async () => {
    await transactionService.create(accountId, categoryId, 100, new Date(), 3, null, null, 2016);
    await component.ngOnInit();
    expect(component.scope()).toEqual(scopeOf(3, 2016));

    await transactionService.create(accountId, categoryId, 100, new Date(), 9, null, null, 2016);
    await component.refresh();

    expect(component.scope()).toEqual(scopeOf(3, 2016));
  });

  it('should pick the default again when the data is replaced by a Restore', async () => {
    await transactionService.create(accountId, categoryId, 100, new Date(), 3, null, null, 2016);
    fixture.detectChanges();
    await vi.waitFor(() => expect(component.isLoaded()).toBe(true));
    component.onScopeChange(scopeOf(1, 2016, 12, 2016));

    await transactionService.create(accountId, categoryId, 100, new Date(), 9, null, null, 2017);
    TestBed.inject(DataVersionService).bump();
    fixture.detectChanges();

    await vi.waitFor(() => expect(component.scope()).toEqual(scopeOf(9, 2017)));
  });

  it('should not show the Scope selector until the data has loaded', async () => {
    await transactionService.create(accountId, categoryId, 100, new Date(), 3, null, null, 2016);

    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-scope-control')).toBeNull();

    await vi.waitFor(() => expect(component.isLoaded()).toBe(true));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-scope-control')).not.toBeNull();
  });

  it('should offer every year from the earliest with data to the current year, with no gaps', async () => {
    await transactionService.create(accountId, categoryId, 100, new Date('2012-01-15'), 1, null, null, 2012);
    await transactionService.create(accountId, categoryId, 200, new Date('2016-01-15'), 1, null, null, 2016);
    await component.ngOnInit();
    component.onScopeChange(scopeOf(1, 2016, 2, 2016));
    fixture.detectChanges();

    const yearSelect = fixture.nativeElement.querySelector('select[aria-label="From year"]') as HTMLSelectElement;
    const years = Array.from(yearSelect.options).map(o => Number(o.textContent));
    const expected = Array.from({ length: getCurrentYear() - 2012 + 1 }, (_, i) => 2012 + i);
    expect(years).toEqual(expected);
  });

  it('should stay on a picked Period without movements', async () => {
    await transactionService.create(accountId, categoryId, 200, new Date('2016-07-15'), 7, null, null, 2016);
    await component.ngOnInit();

    component.onScopeChange(scopeOf(2, 2015));
    expect(component.scope()).toEqual(scopeOf(2, 2015));
    expect(component.rows()).toEqual([]);
  });

  it('should show movements from a chosen past period', async () => {
    await transactionService.create(
      accountId,
      categoryId,
      100,
      new Date('2012-01-15'),
      1,
      null,
      null,
      2012,
    );
    await transactionService.create(
      accountId,
      categoryId,
      200,
      new Date('2016-05-15'),
      5,
      null,
      null,
      2016,
    );
    await component.ngOnInit();
    expect(component.scope()).toEqual(scopeOf(5, 2016));

    component.onScopeChange(scopeOf(1, 2012));
    expect(component.rows().length).toBe(1);
  });

  it('should include movements older than ten years when their year is selected', async () => {
    const oldYear = getCurrentYear() - 20;
    await transactionService.create(
      accountId,
      categoryId,
      100,
      new Date(`${oldYear}-01-15`),
      1,
      null,
      null,
      oldYear,
    );
    await component.ngOnInit();

    component.onScopeChange(scopeOf(1, oldYear));
    expect(component.rows().length).toBe(1);
    expect((movementOf(component.rows()[0]) as any).year).toBe(oldYear);
  });

  it('should switch to the same Period of another year', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(
      accountId,
      categoryId,
      100,
      new Date(),
      period,
      null,
      null,
      getCurrentYear() - 1,
    );
    await transactionService.create(accountId, categoryId, 200, new Date(), period);
    await component.ngOnInit();

    component.onScopeChange(scopeOf(period, getCurrentYear() - 1));
    expect(component.rows().length).toBe(1);
  });

  it('should switch to another Period and filter accordingly', async () => {
    const year = getCurrentYear();
    await transactionService.create(
      accountId,
      categoryId,
      100,
      new Date(`${year}-01-15`),
      1,
      null,
      null,
      year,
    );
    await transactionService.create(
      accountId,
      categoryId,
      200,
      new Date(`${year}-02-15`),
      2,
      null,
      null,
      year,
    );
    await component.ngOnInit();

    component.onScopeChange(scopeOf(1, year));
    expect(component.rows().length).toBe(1);
  });

  it('shows the whole year when the Whole year preset fills in January to December', async () => {
    const year = getCurrentYear();
    await transactionService.create(
      accountId,
      categoryId,
      100,
      new Date(`${year}-01-15`),
      1,
      null,
      null,
      year,
    );
    await transactionService.create(
      accountId,
      categoryId,
      200,
      new Date(`${year}-02-15`),
      2,
      null,
      null,
      year,
    );
    await component.ngOnInit();
    component.onScopeChange(scopeOf(1, year));
    expect(component.rows().length).toBe(1);

    component.onScopeChange(scopeOf(1, year, 12, year));
    expect(component.rows().length).toBe(2);
  });

  it('lists the movements of a Scope across a year boundary, and its Net covers exactly them', async () => {
    const salary = await categoryService.create('Salary', 'income');
    const at = (month: number, year: number) => new Date(`${year}-${String(month).padStart(2, '0')}-15`);
    await transactionService.create(accountId, categoryId, 999, at(10, 2025), 10, null, null, 2025);
    await transactionService.create(accountId, salary.id!, 3000, at(11, 2025), 11, null, null, 2025);
    await transactionService.create(accountId, categoryId, 400, at(12, 2025), 12, null, null, 2025);
    await transactionService.create(accountId, categoryId, 600, at(1, 2026), 1, null, null, 2026);
    await transactionService.create(accountId, categoryId, 888, at(2, 2026), 2, null, null, 2026);
    await component.ngOnInit();

    component.onScopeChange(scopeOf(11, 2025, 1, 2026));
    fixture.detectChanges();

    expect(component.rows().map(row => (movementOf(row) as Transaction).amount).sort()).toEqual([3000, 400, 600]);
    const card = fixture.debugElement.query(By.directive(NetFlowCardComponent)).componentInstance as NetFlowCardComponent;
    expect(card.incomeTotal()).toBe(3000);
    expect(card.expenseTotal()).toBe(1000);
    expect(card.netTotal()).toBe(2000);
  });

  it('opens the preset select on Last period', async () => {
    await component.ngOnInit();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const preset = fixture.nativeElement.querySelector('select[aria-label="Scope preset"]') as HTMLSelectElement;
    expect(preset.options[preset.selectedIndex].textContent?.trim()).toBe('Last period');
  });

  it('announces a whole-year Scope with the year label', async () => {
    await component.ngOnInit();

    component.onScopeChange(scopeOf(1, getCurrentYear(), 12, getCurrentYear()));

    expect(component.scopeAnnouncement()).toBe(`${getCurrentYear()}`);
  });

  it('should announce the scope to assistive tech on change', async () => {
    await component.ngOnInit();
    expect(component.scopeAnnouncement()).toBe('');

    const period = getCurrentPeriod();
    component.onScopeChange(scopeOf(period, getCurrentYear() - 1));
    expect(component.scopeAnnouncement()).toBe(
      `${MONTH_NAMES[period - 1]} ${getCurrentYear() - 1}`,
    );

    component.onScopeChange(scopeOf(11, 2025, 1, 2026));
    expect(component.scopeAnnouncement()).toBe('November 2025 – January 2026');
  });

  it('should title a heading with the current period label', async () => {
    await component.ngOnInit();
    expect(component.scopeLabelText()).toBe(
      `${MONTH_NAMES[getCurrentPeriod() - 1]} ${getCurrentYear()}`,
    );
  });
});

describe('MovementsComponent - contextual delete confirmation and undo', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    vi.useRealTimers();
    fixture.destroy();
    await resetDb();
  });

  it('should set and clear the inline confirmation target', async () => {
    const txn = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    expect(component.confirmingDelete()).toBe(item);

    component.cancelDelete();
    expect(component.confirmingDelete()).toBeNull();
  });

  it('should name amount and account in the transaction delete confirmation', async () => {
    const txn = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    const label = component.deleteConfirmationLabel(item);
    expect(label).toContain('€500.00');
    expect(label).toContain('Cash');
  });

  it('should name the end accounts in the transfer delete confirmation', async () => {
    const acc2 = await accountService.create('Savings', 'EUR', 50000);
    await transferService.create(accountId, acc2.id!, 1000, new Date(), getCurrentPeriod());
    await component.ngOnInit();
    const item = component.rows()[0];

    const label = component.deleteConfirmationLabel(item);
    expect(label).toContain('€1,000.00');
    expect(label).toContain('Cash');
    expect(label).toContain('Savings');
  });

  it('should delete a transaction only after confirming, then expose an undo', async () => {
    const txn = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    expect(await transactionService.getAll()).toHaveLength(1);

    component.requestDelete(item);
    await component.confirmDelete();

    expect(await transactionService.getAll()).toHaveLength(0);
    expect(component.confirmingDelete()).toBeNull();
    expect((component.undo() && movementOf(component.undo()!).id)).toBe(txn.id);
  });

  it('should not delete a transaction until confirmed', async () => {
    const txn = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    component.cancelDelete();

    expect(await transactionService.getAll()).toHaveLength(1);
    expect(component.undo()).toBeNull();
  });

  it('should restore a deleted transaction via undo', async () => {
    const txn = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    await component.confirmDelete();
    expect(await transactionService.getAll()).toHaveLength(0);

    await component.undoDelete();

    const restored = await transactionService.getById(txn.id!);
    expect(restored).toBeDefined();
    expect(restored!.amount).toBe(500);
    expect(component.undo()).toBeNull();
  });

  it('should delete a transfer only after confirming, then expose an undo and restore', async () => {
    const acc2 = await accountService.create('Savings', 'EUR', 50000);
    const tr = await transferService.create(
      accountId,
      acc2.id!,
      1000,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows()[0];

    component.requestDelete(item);
    await component.confirmDelete();
    expect(await transferService.getAll()).toHaveLength(0);

    await component.undoDelete();
    const restored = await transferService.getById(tr.id!);
    expect(restored).toBeDefined();
    expect(restored!.sourceAmount).toBe(1000);
  });

  it('should auto-dismiss the undo affordance after the window', async () => {
    component.undoWindowMs = 20;
    component.undo.set(undoneTransactionRow());
    component.scheduleUndoAutoDismiss();
    expect(component.undo()).not.toBeNull();

    await rendered(fixture, () => expect(component.undo()).toBeNull());

    expect(component.undo()).toBeNull();
  });

  it('announces the undo window when a deletion is confirmed', async () => {
    const txn = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    await component.confirmDelete();
    fixture.detectChanges();

    expect(component.undoAnnouncement()).toContain('10 seconds');
    const live = fixture.nativeElement.querySelector('.undo-announcement');
    expect(live).toBeTruthy();
  });

  it('announces when the undo window expires', async () => {
    component.undoWindowMs = 20;
    component.undo.set(undoneTransactionRow());
    component.scheduleUndoAutoDismiss();

    await rendered(fixture, () => expect(component.undoAnnouncement()).not.toBe(''));

    expect(component.undoAnnouncement()).toContain('Undo window closed');
  });

  it('does not announce an expiry when the toast is dismissed manually', async () => {
    const txn = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    // Only the undo window: the database keeps its own timers.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    component.requestDelete(item);
    await component.confirmDelete();
    component.dismissUndo();

    vi.advanceTimersByTime(component.undoWindowMs + 1);

    expect(component.undoAnnouncement()).not.toContain('Undo window closed');
  });

  it('should dismiss the undo toast via its close affordance without undoing', async () => {
    const txn = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    // Only the undo window: the database keeps its own timers.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    component.requestDelete(item);
    await component.confirmDelete();
    fixture.detectChanges();
    expect(component.undo()).not.toBeNull();

    const toast = fixture.nativeElement.querySelector('.undo-toast') as HTMLElement;
    const dismiss = toast.querySelector('.toast-dismiss') as HTMLButtonElement;
    expect(dismiss).toBeTruthy();
    expect(dismiss.querySelector('svg')).toBeTruthy();
    expect(dismiss.textContent!.trim()).toBe('');
    expect(dismiss.getAttribute('aria-label')).toBeTruthy();

    dismiss.click();
    fixture.detectChanges();

    expect(component.undo()).toBeNull();
    expect(await transactionService.getAll()).toHaveLength(0);

    vi.advanceTimersByTime(component.undoWindowMs + 1);
    expect(component.undo()).toBeNull();
    expect(component.undoAnnouncement()).toBe('');
  });
});

describe('MovementsComponent - icon row actions', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    fixture.destroy();
    await resetDb();
  });

  async function seedTransaction(): Promise<Transaction> {
    return transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
  }

  /* The list refreshes last, after the delete and its undo are in place. */
  async function rowsGone(): Promise<void> {
    await rendered(fixture, () => expect(component.rows()).toHaveLength(0));
  }

  function actionButtons(): HTMLButtonElement[] {
    return Array.from(
      fixture.nativeElement.querySelectorAll('tbody td:last-child button'),
    ) as HTMLButtonElement[];
  }

  it('renders pencil and trash icon buttons with accessible names', async () => {
    await seedTransaction();
    await component.ngOnInit();
    fixture.detectChanges();

    const buttons = actionButtons();
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute('aria-label')).toBe('Edit movement');
    expect(buttons[0].querySelector('svg')).toBeTruthy();
    expect(buttons[1].getAttribute('aria-label')).toBe('Delete movement');
    expect(buttons[1].querySelector('svg')).toBeTruthy();
    // The idle delete affordance is never red (1a33a36): red appears only on
    // the confirm tick, at the moment of destructive intent.
    expect(buttons[1].classList.contains('danger')).toBe(false);
    expect(buttons.every((b) => (b.textContent ?? '').trim() === '')).toBe(true);
  });

  it('swaps the row actions to tick and X icon buttons when trash is clicked', async () => {
    const txn = await seedTransaction();
    await component.ngOnInit();
    fixture.detectChanges();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    fixture.detectChanges();

    const buttons = actionButtons();
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute('aria-label')).toBe('Confirm transaction deletion');
    expect(buttons[0].querySelector('svg')).toBeTruthy();
    expect(buttons[1].getAttribute('aria-label')).toBe('Cancel deletion');
    expect(buttons[1].querySelector('svg')).toBeTruthy();
    expect(buttons.every((b) => (b.textContent ?? '').trim() === '')).toBe(true);
  });

  it('keeps the delete prompt off-screen and announces it politely, with no visible message text', async () => {
    const txn = await seedTransaction();
    await component.ngOnInit();
    fixture.detectChanges();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    fixture.detectChanges();

    const actionsCell = fixture.nativeElement.querySelector(
      'tbody tr:not(.day-divider) td:last-child',
    );
    const live = actionsCell.querySelector('span[aria-live="polite"]');
    expect(live).toBeTruthy();
    expect(live.classList.contains('visually-hidden')).toBe(true);
    expect(live.textContent).toContain('€500.00');
    expect(live.textContent).toContain('Cash');
  });

  it('moves focus to the tick button when the inline confirmation opens', async () => {
    const txn = await seedTransaction();
    await component.ngOnInit();
    fixture.detectChanges();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    fixture.detectChanges();
    await fixture.whenStable();

    const tick = actionButtons()[0];
    expect(document.activeElement).toBe(tick);
  });

  it('deletes from the tick button and exposes the undo', async () => {
    const txn = await seedTransaction();
    await component.ngOnInit();
    fixture.detectChanges();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    fixture.detectChanges();
    await actionButtons()[0].click();
    await rowsGone();

    expect(await transactionService.getAll()).toHaveLength(0);
    expect((component.undo() && movementOf(component.undo()!).id)).toBe(txn.id);
  });

  it('cancels from the X button and restores the pencil and trash icons', async () => {
    const txn = await seedTransaction();
    await component.ngOnInit();
    fixture.detectChanges();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    fixture.detectChanges();
    await actionButtons()[1].click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.confirmingDelete()).toBeNull();
    expect(await transactionService.getAll()).toHaveLength(1);
    const buttons = actionButtons();
    expect(buttons[0].getAttribute('aria-label')).toBe('Edit movement');
    expect(buttons[1].getAttribute('aria-label')).toBe('Delete movement');
  });

  it('confirms a transfer deletion via tick and X icons', async () => {
    const acc2 = await accountService.create('Savings', 'EUR', 50000);
    const tr = await transferService.create(
      accountId,
      acc2.id!,
      1000,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    fixture.detectChanges();
    const item = component.rows()[0];

    component.requestDelete(item);
    fixture.detectChanges();

    const buttons = actionButtons();
    expect(buttons[0].getAttribute('aria-label')).toBe('Confirm transfer deletion');
    expect(buttons[1].getAttribute('aria-label')).toBe('Cancel deletion');

    await buttons[0].click();
    await rowsGone();

    expect(await transferService.getAll()).toHaveLength(0);
    expect((component.undo() && movementOf(component.undo()!).id)).toBe(tr.id);
  });
});

describe('MovementsComponent - assistive tech', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let accountId2: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const account2 = await accountService.create('Savings', 'EUR', 50000);
    accountId2 = account2.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  function accessibleName(select: HTMLSelectElement): string {
    const labelledBy = select.getAttribute('aria-labelledby');
    if (labelledBy) {
      return labelledBy
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
        .trim();
    }
    const ariaLabel = select.getAttribute('aria-label');
    if (ariaLabel) return ariaLabel.trim();
    return (select.closest('label')?.textContent ?? '').trim();
  }

  it('gives every select an accessible name', async () => {
    await component.ngOnInit();
    component.openTransferForm();
    fixture.detectChanges();

    const selects = fixture.nativeElement.querySelectorAll('select');
    expect(selects.length).toBeGreaterThan(0);
    for (const select of selects) {
      expect(accessibleName(select)).toBeTruthy();
    }
  });

  it('gives every transaction-form select an accessible name', async () => {
    await component.ngOnInit();
    component.toggleTransactionForm();
    fixture.detectChanges();

    const selects = fixture.nativeElement.querySelectorAll('.transaction-form select');
    expect(selects.length).toBeGreaterThan(0);
    for (const select of selects) {
      expect(accessibleName(select)).toBeTruthy();
    }
  });

  it('announces a saved transfer via a polite live region', async () => {
    await component.ngOnInit();
    component.openTransferForm();
    fixture.detectChanges();
    const form = component.transferFormCard()!;
    form.onSourceChange(accountId);
    form.form.update((f) => ({ ...f, destAccountId: accountId2, sourceAmount: 100 }));

    await form.onSubmit();
    await saveAnnounced(fixture);

    expect(component.movementAnnouncement()).toContain('Transfer saved');
    const live = fixture.nativeElement.querySelector('[aria-live="polite"]');
    expect(live).toBeTruthy();
  });

  it('announces a deleted movement via the undo live region', async () => {
    const txn = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    const item = component.rows().find((m) => (movementOf(m) as Transaction).id === txn.id)!;

    component.requestDelete(item);
    await component.confirmDelete();
    fixture.detectChanges();

    const toast = fixture.nativeElement.querySelector('.undo-toast');
    expect(toast).toBeTruthy();
    expect(toast.getAttribute('role')).toBe('status');
    expect(toast.getAttribute('aria-live')).toBe('polite');
  });
});

describe('MovementsComponent - transaction-form integration', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('saves a new transaction from the card and refreshes the list', async () => {
    await component.ngOnInit();
    component.toggleTransactionForm();
    fixture.detectChanges();
    const card = component.transactionFormCard()!;
    card.form.update((f) => ({
      ...f,
      accountId,
      categoryId,
      amount: 42,
      date: '2026-08-15',
      period: getCurrentPeriod(),
      year: getCurrentYear(),
    }));

    await card.onSubmit();
    await saveAnnounced(fixture);

    const txns = await transactionService.getAll();
    expect(txns.length).toBe(1);
    expect(txns[0].amount).toBe(42);
    expect(component.rows().length).toBe(1);
    expect((movementOf(component.rows()[0]) as any).amount).toBe(42);
  });

  it('updates an existing transaction when the card is opened for edit', async () => {
    const t = await transactionService.create(
      accountId,
      categoryId,
      10,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    component.openTransactionFormForEdit(t);
    fixture.detectChanges();
    const card = component.transactionFormCard()!;
    card.form.update((f) => ({ ...f, amount: 99 }));

    await card.onSubmit();
    await saveAnnounced(fixture);

    expect(await transactionService.getAll()).toHaveLength(1);
    const updated = await transactionService.getById(t.id!);
    expect(updated!.amount).toBe(99);
  });

  it('clears editTransaction on cancel', async () => {
    await component.ngOnInit();
    const t = await transactionService.create(
      accountId,
      categoryId,
      10,
      new Date(),
      getCurrentPeriod(),
    );
    component.editTransaction.set(t);

    component.closeTransactionForm();

    expect(component.editTransaction()).toBeNull();
  });
});

describe('MovementsComponent - translations', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let refresh: MockInstance<MovementsComponent['refresh']>;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    refresh = vi.spyOn(component, 'refresh');
  });

  afterEach(async () => {
    /* Angular's own load and the one the test awaits both end in a refresh. */
    await rendered(fixture, () => expect(refresh).toHaveResolvedTimes(2));
    await resetDb();
  });

  it('renders in Spanish when the active Language is Spanish', async () => {
    await TestBed.inject(LanguageService).setLanguage('es');
    await component.ngOnInit();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('+ Transferencia');
    expect(text).toContain('No hay movimientos de');
    expect(text).toContain('Último período');
    expect(fixture.nativeElement.querySelector('[aria-label="Ámbito predefinido"]')).toBeTruthy();
  });

  it('re-renders in Spanish immediately when the Language changes after render', async () => {
    await component.ngOnInit();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No movements for');

    await TestBed.inject(LanguageService).setLanguage('es');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No hay movimientos de');
  });
});

describe('MovementsComponent - ledger table styling', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let incomeCategoryId: number;
  let expenseCategoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const acc = await accountService.create('Cash', 'EUR', 100000);
    accountId = acc.id!;
    const incomeCat = await categoryService.create('Payroll', 'income');
    incomeCategoryId = incomeCat.id!;
    const expenseCat = await categoryService.create('Food', 'expense');
    expenseCategoryId = expenseCat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('stripes transaction rows by direction with income and expense row classes', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(accountId, incomeCategoryId, 3000, new Date(), period);
    await transactionService.create(accountId, expenseCategoryId, 500, new Date(), period);
    await component.ngOnInit();
    fixture.detectChanges();

    const incomeRow = fixture.nativeElement.querySelector('tr.row-income');
    expect(incomeRow).toBeTruthy();
    expect(incomeRow.querySelector('.income')).toBeTruthy();

    const expenseRow = fixture.nativeElement.querySelector('tr.row-expense');
    expect(expenseRow).toBeTruthy();
    expect(expenseRow.querySelector('.expense')).toBeTruthy();

    expect(incomeRow.classList.contains('row-expense')).toBe(false);
    expect(expenseRow.classList.contains('row-income')).toBe(false);
  });

  it('marks transfer rows with their own grey stripe treatment', async () => {
    const acc2 = await accountService.create('Savings', 'EUR', 50000);
    const period = getCurrentPeriod();
    await transferService.create(accountId, acc2.id!, 100, new Date(), period);
    await component.ngOnInit();
    fixture.detectChanges();

    const transferRow = fixture.nativeElement.querySelector('tr.transfer-row');
    expect(transferRow).toBeTruthy();
    expect(transferRow.classList.contains('row-income')).toBe(false);
    expect(transferRow.classList.contains('row-expense')).toBe(false);
    expect(transferRow.querySelector('.amount-cell')).toBeTruthy();
  });

  it('renders the category as a square chip inside the transaction row', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(accountId, expenseCategoryId, 500, new Date(), period);
    await component.ngOnInit();
    fixture.detectChanges();

    const chip = fixture.nativeElement.querySelector('tbody .cat-chip');
    expect(chip).toBeTruthy();
    expect(chip.textContent.trim()).toBe('Food');
  });
});

describe('MovementsComponent - row kind announcements', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let incomeCategoryId: number;
  let expenseCategoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const acc = await accountService.create('Cash', 'EUR', 100000);
    accountId = acc.id!;
    const incomeCat = await categoryService.create('Payroll', 'income');
    incomeCategoryId = incomeCat.id!;
    const expenseCat = await categoryService.create('Food', 'expense');
    expenseCategoryId = expenseCat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  async function seedOneOfEachKind(): Promise<void> {
    const period = getCurrentPeriod();
    await transactionService.create(accountId, incomeCategoryId, 3000, new Date(), period);
    await transactionService.create(accountId, expenseCategoryId, 500, new Date(), period);
    const savings = await accountService.create('Savings', 'EUR', 50000);
    await transferService.create(accountId, savings.id!, 100, new Date(), period);
    await component.ngOnInit();
    fixture.detectChanges();
  }

  function kindAnnouncement(row: Element | null): string {
    expect(row).toBeTruthy();
    const badge = row!.querySelector('.visually-hidden');
    expect(badge).toBeTruthy();
    return (badge!.textContent ?? '').trim();
  }

  it('announces each row kind to assistive technology', async () => {
    await seedOneOfEachKind();

    expect(kindAnnouncement(fixture.nativeElement.querySelector('tr.row-income'))).toBe('Income');
    expect(kindAnnouncement(fixture.nativeElement.querySelector('tr.row-expense'))).toBe('Expense');
    expect(kindAnnouncement(fixture.nativeElement.querySelector('tr.transfer-row'))).toBe(
      'Transfer',
    );
  });

  it('announces row kinds localized in Spanish', async () => {
    await TestBed.inject(LanguageService).setLanguage('es');
    await seedOneOfEachKind();

    expect(kindAnnouncement(fixture.nativeElement.querySelector('tr.row-income'))).toBe('Ingreso');
    expect(kindAnnouncement(fixture.nativeElement.querySelector('tr.row-expense'))).toBe('Gasto');
    expect(kindAnnouncement(fixture.nativeElement.querySelector('tr.transfer-row'))).toBe(
      'Transferencia',
    );
  });
});

describe('MovementsComponent - date header sorting', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);

    const acc = await TestBed.inject(AccountService).create('Cash', 'EUR', 100000);
    accountId = acc.id!;
    const cat = await TestBed.inject(CategoryService).create('Food', 'expense');
    categoryId = cat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  async function seedDatedTransactions(): Promise<void> {
    const year = getCurrentYear();
    const period = getCurrentPeriod();
    await transactionService.create(accountId, categoryId, 100, new Date(`${year}-01-05`), period, null, null, year);
    await transactionService.create(accountId, categoryId, 200, new Date(`${year}-03-10`), period, null, null, year);
    await transactionService.create(accountId, categoryId, 300, new Date(`${year}-02-20`), period, null, null, year);
    await component.ngOnInit();
  }

  function movementAmounts(): number[] {
    return component
      .rows()
      .map((r) => (movementOf(r) as Transaction).amount);
  }

  it('orders movements newest first by date (default)', async () => {
    await seedDatedTransactions();
    const rows = component.rows();
    expect(movementAmounts()).toEqual([200, 300, 100]);
  });

  it('orders oldest first after clicking the date header', async () => {
    await seedDatedTransactions();
    component.toggleSort();
    expect(component.sortDir()).toBe('asc');
    expect(movementAmounts()).toEqual([100, 300, 200]);
  });

  it('returns to newest first after a second click', async () => {
    await seedDatedTransactions();
    component.toggleSort();
    component.toggleSort();
    expect(component.sortDir()).toBe('desc');
    expect(movementAmounts()).toEqual([200, 300, 100]);
  });

  it('orders same-day movements newest creation first in the default descending view', async () => {
    const year = getCurrentYear();
    const period = getCurrentPeriod();
    const sameDay = new Date(`${year}-01-05`);
    await transactionService.create(accountId, categoryId, 100, sameDay, period, null, null, year);
    await transactionService.create(accountId, categoryId, 200, sameDay, period, null, null, year);
    await transactionService.create(accountId, categoryId, 300, sameDay, period, null, null, year);
    await component.ngOnInit();

    expect(movementAmounts()).toEqual([300, 200, 100]);

    component.toggleSort();
    expect(movementAmounts()).toEqual([100, 200, 300]);
  });

  it('reflects the sort direction via aria-sort and the header button', async () => {
    await seedDatedTransactions();
    fixture.detectChanges();
    const th = fixture.nativeElement.querySelector('th[aria-sort]') as HTMLElement;
    const button = th.querySelector('button') as HTMLButtonElement;
    expect(th.getAttribute('aria-sort')).toBe('descending');
    expect(button.textContent).toContain('Date');

    button.click();
    fixture.detectChanges();
    expect(th.getAttribute('aria-sort')).toBe('ascending');

    button.click();
    fixture.detectChanges();
    expect(th.getAttribute('aria-sort')).toBe('descending');
  });
});

describe('MovementsComponent - Transaction Form capture form', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let captureFormService: CaptureFormService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    captureFormService = TestBed.inject(CaptureFormService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('hides the Transaction Form on page load', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    expect(component.showForm()).toBe('none');
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeNull();
  });

  it('reveals the Transaction Form via the New Transaction button and toggles it closed', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const button = (
      Array.from(fixture.nativeElement.querySelectorAll('.controls button')) as HTMLButtonElement[]
    ).find((b) => b.textContent!.trim() === '+ Transaction')!;
    button.click();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transaction');
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeTruthy();

    button.click();

    expect(component.showForm()).toBe('none');
  });

  it('keeps the Transaction Form inline on the desktop layout (no bottom sheet)', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.toggleTransactionForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transaction');
    expect(component.isMobileLayout()).toBe(false);
    expect(fixture.nativeElement.querySelector('app-bottom-sheet')).toBeNull();
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeTruthy();
  });

  it('opens only one capture form at a time', async () => {
    await component.ngOnInit();

    component.toggleTransactionForm();
    expect(component.showForm()).toBe('transaction');

    component.openTransferForm();
    expect(component.showForm()).toBe('transfer');

    component.openTransactionForm();
    expect(component.showForm()).toBe('transaction');
  });

  it('closes after a successful create', async () => {
    await component.ngOnInit();
    component.toggleTransactionForm();
    fixture.detectChanges();
    const card = component.transactionFormCard()!;
    card.form.update((f) => ({
      ...f,
      accountId,
      categoryId,
      amount: 500,
      date: '2026-08-15',
      period: getCurrentPeriod(),
      year: getCurrentYear(),
    }));

    await card.onSubmit();
    await saveAnnounced(fixture);

    expect(component.showForm()).toBe('none');
    expect(component.editTransaction()).toBeNull();
  });

  it('closes after a successful edit', async () => {
    const t = await transactionService.create(
      accountId,
      categoryId,
      500,
      new Date(),
      getCurrentPeriod(),
    );
    await component.ngOnInit();
    component.openTransactionFormForEdit(t);
    fixture.detectChanges();
    expect(component.showForm()).toBe('transaction');

    const card = component.transactionFormCard()!;
    await card.onSubmit();
    await saveAnnounced(fixture);

    expect(component.showForm()).toBe('none');
    expect(component.editTransaction()).toBeNull();
  });

  it('opens the form prefilled when editing a transaction', async () => {
    const t = await transactionService.create(
      accountId,
      categoryId,
      1200,
      new Date(),
      getCurrentPeriod(),
      null,
      null,
      getCurrentYear(),
      'coffee',
    );
    await component.ngOnInit();

    component.openTransactionFormForEdit(t);
    fixture.detectChanges();

    expect(component.showForm()).toBe('transaction');
    expect(component.transactionFormCard()!.editingId()).toBe(t.id);
    expect(component.transactionFormCard()!.form().amount).toBe(1200);
    expect(component.transactionFormCard()!.form().note).toBe('coffee');
  });

  it("does not focus the amount field when the 'n' shortcut opens the form", async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }));
    fixture.detectChanges();

    expect(component.showForm()).toBe('transaction');
    const amountInput = fixture.nativeElement.querySelector(
      'app-transaction-form input[aria-label="Amount"]',
    );
    expect(amountInput).toBeTruthy();
    expect(document.activeElement).not.toBe(amountInput);
  });

  it('opens the form when the sidebar New Transaction action requests it', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    captureFormService.requestTransactionForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transaction');
    expect(captureFormService.pendingTransactionFormRequests()).toBe(0);
  });

  it('opens the transfer form when the sidebar transfer action requests it', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    captureFormService.requestTransfer();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transfer');
    expect(captureFormService.pendingTransferRequests()).toBe(0);
  });

  it('keeps the t shortcut opening the transfer form', async () => {
    await component.ngOnInit();

    component.onDocKeydown(new KeyboardEvent('keydown', { key: 't' }));

    expect(component.showForm()).toBe('transfer');
  });
});

describe('MovementsComponent - data version refresh', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let dataVersion: DataVersionService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    dataVersion = TestBed.inject(DataVersionService);

    await accountService.create('Cash', 'EUR', 100000);
    await categoryService.create('Food', 'expense');
    await component.ngOnInit();
    fixture.detectChanges();
  });

  afterEach(async () => {
    await resetDb();
  });

  it('reloads accounts and categories when the data version changes while mounted', async () => {
    expect(component.accounts().some((a) => a.name === 'Bank')).toBe(false);
    expect(component.categories().some((c) => c.name === 'Transport')).toBe(false);

    await accountService.create('Bank', 'EUR', 0);
    await categoryService.create('Transport', 'expense');

    dataVersion.bump();
    fixture.detectChanges();
    await rendered(fixture, () =>
      expect(component.categories().some((c) => c.name === 'Transport')).toBe(true),
    );

    expect(component.accounts().some((a) => a.name === 'Bank')).toBe(true);
    expect(component.categories().some((c) => c.name === 'Transport')).toBe(true);
  });

  it('does not reload while the data version stays unchanged', async () => {
    /* A reload starts with the Base Currency, as soon as the change renders. */
    const reload = vi.spyOn(TestBed.inject(ProfileService), 'getBaseCurrency');
    await accountService.create('Bank', 'EUR', 0);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(reload).not.toHaveBeenCalled();

    expect(component.accounts().some((a) => a.name === 'Bank')).toBe(false);

    // The same spy does see a real reload.
    dataVersion.bump();
    await rendered(fixture, () => expect(reload).toHaveBeenCalled());
  });
});

describe('MovementsComponent - async load gate', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;

    // Create the fixture only after seeding: in zoneless tests the initial
    // change detection is scheduled and flushes on any await, so a fixture
    // created before seeding would silently finish loading mid-test.
    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('first paint shows a busy loading region, never the empty state or net flow card', async () => {
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    const loadingRegion = el.querySelector('[aria-busy="true"]');
    expect(loadingRegion).toBeTruthy();
    expect(el.textContent).not.toContain('No movements for');
    expect(el.querySelector('app-net-flow-card')).toBeNull();

    await component.ngOnInit();
    fixture.detectChanges();

    expect(el.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('shows the empty state only once an empty scope has genuinely loaded', async () => {
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('No movements for');

    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No movements for');
  });

  it('offers an actionable button as the empty state next step', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const cta = fixture.nativeElement.querySelector('.empty button') as HTMLButtonElement;
    expect(cta).toBeTruthy();

    cta.click();
    fixture.detectChanges();
    await rendered(fixture, () => expect(component.showForm()).toBe('transaction'));

    expect(component.showForm()).toBe('transaction');
  });

  it('renders the net flow card and rows once a populated scope has loaded', async () => {
    await transactionServiceStub();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-net-flow-card .net-flow-card')).toBeNull();

    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-net-flow-card .net-flow-card')).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
  });

  it('shows the new Scope rows and empty state at once on scope change, never the old Scope', async () => {
    await transactionServiceStub();
    fixture.detectChanges();
    await component.ngOnInit();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBeGreaterThan(0);

    component.onScopeChange(currentPeriodScope(1));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[aria-busy="true"]')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('tbody tr').length).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('No movements for');
  });

  async function transactionServiceStub(): Promise<void> {
    const second = await accountService.create('Card', 'EUR', 50000);
    const transactions = TestBed.inject(TransactionService);
    const transfers = TestBed.inject(TransferService);
    await transactions.create(accountId, categoryId, 500, new Date(), getCurrentPeriod());
    await transfers.create(accountId, second.id!, 1000, new Date(), getCurrentPeriod());
  }
});

describe('MovementsComponent - capture form draft protection', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId1: number;
  let accountId2: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const acc1 = await accountService.create('Cash', 'EUR', 100000);
    accountId1 = acc1.id!;
    const acc2 = await accountService.create('Card', 'EUR', 50000);
    accountId2 = acc2.id!;
    const cat = await categoryService.create('Food', 'expense');
    categoryId = cat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  function transferButton(): HTMLButtonElement {
    return (
      Array.from(fixture.nativeElement.querySelectorAll('.controls button')) as HTMLButtonElement[]
    ).find((b) => b.textContent!.trim() === '+ Transfer')!;
  }

  function transactionButton(): HTMLButtonElement {
    return (
      Array.from(fixture.nativeElement.querySelectorAll('.controls button')) as HTMLButtonElement[]
    ).find((b) => b.textContent!.trim() === '+ Transaction')!;
  }

  it('toggles the transfer form closed and back open via the + Transfer button', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    transferButton().click();
    fixture.detectChanges();
    expect(component.showForm()).toBe('transfer');
    expect(transferButton().getAttribute('aria-expanded')).toBe('true');

    transferButton().click();
    fixture.detectChanges();
    expect(component.showForm()).toBe('none');
    expect(transferButton().getAttribute('aria-expanded')).toBe('false');

    transferButton().click();
    fixture.detectChanges();
    expect(component.showForm()).toBe('transfer');
  });

  it('preserves typed transfer input across a toggle close and reopen', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    component.transferFormCard()!.form.update((f) => ({ ...f, sourceAmount: 250, note: 'rent split' }));

    component.toggleTransferForm();
    expect(component.showForm()).toBe('none');

    component.openTransferForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transfer');
    expect(component.transferFormCard()!.form().sourceAmount).toBe(250);
    expect(component.transferFormCard()!.form().note).toBe('rent split');
  });

  it('keeps the transfer draft when switching to the Transaction Form and back', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    component.transferFormCard()!.form.update((f) => ({ ...f, sourceAmount: 90, note: 'bus pass' }));

    component.openTransactionForm();
    expect(component.showForm()).toBe('transaction');

    component.openTransferForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transfer');
    expect(component.transferFormCard()!.form().sourceAmount).toBe(90);
    expect(component.transferFormCard()!.form().note).toBe('bus pass');
  });

  it('preserves typed Transaction Form input when switching to the transfer form and back', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.toggleTransactionForm();
    fixture.detectChanges();
    const card = component.transactionFormCard()!;
    card.form.update((f) => ({ ...f, amount: 42, note: 'cinema tickets' }));

    component.openTransferForm();
    fixture.detectChanges();
    expect(component.showForm()).toBe('transfer');
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeNull();

    component.toggleTransactionForm();
    fixture.detectChanges();
    const restored = component.transactionFormCard()!;

    expect(restored.form().amount).toBe(42);
    expect(restored.form().note).toBe('cinema tickets');
    expect(restored.editingId()).toBeNull();
  });

  it('preserves transfer input even when only the accounts were changed', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    component.transferFormCard()!.onSourceChange(accountId2);

    component.toggleTransferForm();
    component.openTransferForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transfer');
    expect(component.transferFormCard()!.form().sourceAccountId).toBe(accountId2);
    expect(component.transferFormCard()!.form().sourceAmount).toBeNull();
  });

  it('never restores a Transaction Form draft stuck in a loading rate fetch', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.toggleTransactionForm();
    fixture.detectChanges();
    const card = component.transactionFormCard()!;
    card.form.update((f) => ({ ...f, amount: 42 }));
    card.rateState.set({ loading: true, error: '', rate: null, date: '' });

    component.openTransferForm();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeNull();

    component.toggleTransactionForm();
    fixture.detectChanges();

    expect(component.transactionFormCard()!.form().amount).toBe(42);
    expect(component.transactionFormCard()!.rateState().loading).toBe(false);
  });

  it('clears the Transaction Form draft once the card is cancelled', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.toggleTransactionForm();
    fixture.detectChanges();
    component.transactionFormCard()!.form.update((f) => ({ ...f, amount: 42, note: 'cinema tickets' }));

    component.openTransferForm();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeNull();

    component.toggleTransactionForm();
    fixture.detectChanges();
    expect(component.transactionFormCard()!.form().amount).toBe(42);

    component.transactionFormCard()!.cancel();
    fixture.detectChanges();

    component.toggleTransactionForm();
    fixture.detectChanges();

    expect(component.transactionFormCard()!.form().amount).toBeNull();
    expect(component.transactionFormCard()!.form().note).toBe('');
  });

  it('starts a fresh transfer form after a saved transfer', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    const form = component.transferFormCard()!;
    form.onSourceChange(accountId1);
    form.form.update((f) => ({
      ...f,
      destAccountId: accountId2,
      sourceAmount: 300,
      note: 'savings',
    }));
    await form.onSubmit();
    await saveAnnounced(fixture);

    component.openTransferForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transfer');
    expect(component.transferFormCard()!.form().sourceAmount).toBeNull();
    expect(component.transferFormCard()!.form().note).toBe('');
    expect(component.transferFormCard()!.editingId()).toBeNull();
  });

  it('still prefills the transfer form when editing an existing transfer', async () => {
    const t = await transferService.create(
      accountId1,
      accountId2,
      500,
      new Date('2025-12-22'),
      1,
      'savings',
    );
    await component.ngOnInit();

    component.openTransferForm(t);
    await transferPrefilled(fixture, t);

    expect(component.showForm()).toBe('transfer');
    expect(component.editTransfer()).toBe(t);
    const f = component.transferFormCard()!.form();
    expect(f.sourceAccountId).toBe(accountId1);
    expect(f.destAccountId).toBe(accountId2);
    expect(f.sourceAmount).toBe(500);
    expect(f.note).toBe('savings');
  });

  it('reopening a toggled-closed transfer edit keeps the edit context and typed input', async () => {
    const t = await transferService.create(
      accountId1,
      accountId2,
      500,
      new Date('2025-12-22'),
      1,
      'savings',
    );
    await component.ngOnInit();

    component.openTransferForm(t);
    await transferPrefilled(fixture, t);
    component.transferFormCard()!.form.update((f) => ({ ...f, sourceAmount: 750 }));

    component.toggleTransferForm();
    component.openTransferForm();
    fixture.detectChanges();

    expect(component.transferFormCard()!.editingId()).toBe(t.id);
    expect(component.transferFormCard()!.form().sourceAmount).toBe(750);
    expect(component.transferFormCard()!.form().note).toBe('savings');
  });

  it('keeps only one capture form open when switching in either direction', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    transactionButton().click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.form-card')).toBeNull();

    transferButton().click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeNull();
    expect(fixture.nativeElement.querySelector('.form-card')).toBeTruthy();

    transactionButton().click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.form-card')).toBeNull();
  });
});

describe('MovementsComponent - mobile ledger layout', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let incomeCategoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const acc = await accountService.create('Cash', 'EUR', 100000);
    accountId = acc.id!;
    const incomeCat = await categoryService.create('Payroll', 'income');
    incomeCategoryId = incomeCat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  function compiledComponentCss(): string {
    return Array.from(document.querySelectorAll('style'))
      .map(s => s.textContent ?? '')
      .join('\n');
  }

  async function seedOneTransactionAndOneTransfer(): Promise<void> {
    const period = getCurrentPeriod();
    await transactionService.create(accountId, incomeCategoryId, 3000, new Date(), period);
    const savings = await accountService.create('Savings', 'EUR', 50000);
    await transferService.create(accountId, savings.id!, 100, new Date(), period, 'savings');
    await component.ngOnInit();
    fixture.detectChanges();
  }

  // jsdom does no layout, so "Edit/Delete are reachable at 375px" can't be
  // asserted geometrically; the stacked-layout declarations in the compiled
  // stylesheet are the seam (same approach as the dashboard KPI row spec).
  it('stacks every row into a one-thumb card below 480px and hides the header row', async () => {
    await seedOneTransactionAndOneTransfer();

    const css = compiledComponentCss();
    expect(css).toMatch(
      /@media \(max-width: 480px\)\s*\{[\s\S]*?thead[^{]*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?grid-template-areas:\s*['"]amount\s+amount[^'"]*['"]/,
    );
  });

  it('groups the ledger under day dividers that only render on mobile', async () => {
    await seedOneTransactionAndOneTransfer();

    const css = compiledComponentCss();
    // Desktop: the divider row is hidden, the table stays untouched.
    expect(css).toMatch(/day-divider[^{]*\{[^}]*display:\s*none/);
    // Mobile: the divider announces the day as a caps label.
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?tr\.day-divider[^{]*\{[^}]*display:\s*block/,
    );
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?tr\.day-divider[^{]*\{[^}]*text-transform:\s*uppercase/,
    );
  });

  it('hides the per-row caps labels and date cell below 480px while keeping them for screen readers', async () => {
    await seedOneTransactionAndOneTransfer();

    const css = compiledComponentCss();
    // The data-label mechanism stays (announced), only clipped from view.
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?td\[data-label\][^{]*::before\s*\{[^}]*content:\s*attr\(data-label\)[^}]*clip:\s*rect\(0/,
    );
    // The row's own date cell drops out visually; the day divider carries it.
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?td[^{]*:nth-child\(1\)[^{]*\{[^}]*clip:\s*rect\(0/,
    );
  });

  it('renders mobile amounts at 1rem mono with category and account on one muted line', async () => {
    await seedOneTransactionAndOneTransfer();

    const css = compiledComponentCss();
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?font-size:\s*var\(--type-body\)/,
    );
    // Category and account share one grid line.
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?grid-template-areas:[^;]*category\s+account/,
    );
    // The shared line reads as muted metadata.
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?td[^{]*:nth-child\(4\)[^{]*\{[^}]*color:\s*var\(--on-surface-variant\)/,
    );
  });

  it('moves the directional stripe to the row edge and keeps the transfer tint below 480px', async () => {
    await seedOneTransactionAndOneTransfer();

    // Compiled component CSS carries [_ngcontent-*] scoping attributes
    // between compound selectors, hence the [^{]* gaps.
    const css = compiledComponentCss();
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?tbody[^{]*tr\.row-income[^{]*\{[^}]*border-left:\s*var\(--stripe-income\)/,
    );
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?tbody[^{]*tr\.row-expense[^{]*\{[^}]*border-left:\s*var\(--stripe-expense\)/,
    );
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?tbody[^{]*tr\.transfer-row[^{]*\{[^}]*border-left:\s*var\(--stripe-transfer\)/,
    );
    expect(css).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?tbody[^{]*tr\.transfer-row[^{]*\{[^}]*background:\s*var\(--background\)/,
    );
  });

  it('gives the icon row actions a 44px touch target on coarse pointers', async () => {
    await seedOneTransactionAndOneTransfer();

    const css = compiledComponentCss();
    expect(css).toMatch(
      /@media[^{]*pointer:\s*coarse[^{]*\{[\s\S]*?width:\s*2\.75rem/,
    );
  });

  it('labels the ambiguous stacked cells so the headerless rows stay self-describing', async () => {
    await seedOneTransactionAndOneTransfer();

    const transactionCells = fixture.nativeElement.querySelector('tr.row-income')
      .querySelectorAll('td');
    expect(transactionCells[1].getAttribute('data-label')).toBe('Category / Accounts');
    expect(transactionCells[3].getAttribute('data-label')).toBe('Account');

    // Transfer rows merge the note into the same slot as transactions (#98),
    // and carry the same five-cell grammar so the action buttons sit in the
    // Actions column instead of straddling Account and Actions.
    const transferCells = fixture.nativeElement.querySelector('tr.transfer-row')
      .querySelectorAll('td');
    expect(transferCells.length).toBe(5);
    expect(transferCells[1].getAttribute('data-label')).toBe('Category / Accounts');
    expect(transferCells[1].textContent).toContain('savings');
  });
});

describe('MovementsComponent - day sections', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const acc = await accountService.create('Cash', 'EUR', 100000);
    accountId = acc.id!;
    const cat = await categoryService.create('Food', 'expense');
    categoryId = cat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  function localDayKey(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  async function seedAcrossTwoDays(): Promise<void> {
    const period = getCurrentPeriod();
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await transactionService.create(accountId, categoryId, 500, new Date(), period);
    await transactionService.create(accountId, categoryId, 300, new Date(), period);
    await transactionService.create(accountId, categoryId, 200, yesterday, period);
    await component.ngOnInit();
  }

  it('groups movements into day sections in view order, newest day first', async () => {
    await seedAcrossTwoDays();

    const sections = component.movementDaySections();
    expect(sections.length).toBe(2);

    const today = new Date();
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    expect(sections[0].key).toBe(localDayKey(today));
    expect(sections[0].rows.length).toBe(2);
    expect(sections[1].key).toBe(localDayKey(yesterday));
    expect(sections[1].rows.length).toBe(1);
  });

  it('preserves the movement order within each day section', async () => {
    await seedAcrossTwoDays();

    const today = new Date();
    const todayItems = component.movementDaySections()[0].rows;
    expect(todayItems.map((i) => (movementOf(i) as Transaction).amount)).toEqual(
      component
        .rows()
        .filter((i) => localDayKey(movementOf(i).date) === localDayKey(today))
        .map((i) => (movementOf(i) as Transaction).amount),
    );
  });

  it('flips section order with the date sort direction', async () => {
    await seedAcrossTwoDays();
    component.toggleSort();

    const sections = component.movementDaySections();
    const today = new Date();
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    expect(sections[0].key).toBe(localDayKey(yesterday));
    expect(sections[1].key).toBe(localDayKey(today));
  });

  it('labels each section with its localized day', async () => {
    await seedAcrossTwoDays();

    const today = new Date();
    const label = component.movementDaySections()[0].label;
    expect(label).toBe(
      component.language.formatDate(today, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    );
  });

  it('renders one caps day divider row per distinct day in the tbody', async () => {
    await seedAcrossTwoDays();
    fixture.detectChanges();

    const dividers = fixture.nativeElement.querySelectorAll('tbody tr.day-divider');
    expect(dividers.length).toBe(2);
    expect(dividers[0].textContent.trim()).toBe(component.movementDaySections()[0].label);
  });

  it('renders no divider rows when the ledger is empty', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('tbody tr.day-divider').length).toBe(0);
  });
});

describe('MovementsComponent - capture-form consistency', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let eurAccountId: number;
  let eurAccountId2: number;
  let usdAccountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();

    const mockExchangeRateService = {
      getRate: vi
        .fn()
        .mockResolvedValue({ rate: 1.08, from: 'USD', to: 'EUR', date: '2026-08-26' }),
    };

    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
      providers: [{ provide: ExchangeRateService, useValue: mockExchangeRateService }],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const acc1 = await accountService.create('Cash', 'EUR', 100000);
    eurAccountId = acc1.id!;
    const acc2 = await accountService.create('Card', 'EUR', 50000);
    eurAccountId2 = acc2.id!;
    const acc3 = await accountService.create('Dollars', 'USD', 1000);
    usdAccountId = acc3.id!;
    const cat = await categoryService.create('Payroll', 'income');
    categoryId = cat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  function controlsButton(label: string): HTMLButtonElement {
    return (
      Array.from(fixture.nativeElement.querySelectorAll('.controls button')) as HTMLButtonElement[]
    ).find((b) => b.textContent!.trim() === label)!;
  }

  function transactionButton(): HTMLButtonElement {
    return controlsButton('+ Transaction');
  }

  function transferButton(): HTMLButtonElement {
    return controlsButton('+ Transfer');
  }

  function saveHint(): HTMLElement | null {
    return fixture.nativeElement.querySelector('.save-hint');
  }

  async function seedNotedRows(): Promise<void> {
    const period = getCurrentPeriod();
    await transactionService.create(
      eurAccountId, categoryId, 3000, new Date(), period, null, null, undefined, 'groceries',
    );
    await transferService.create(eurAccountId, eurAccountId2, 100, new Date(), period, 'savings');
    await component.ngOnInit();
    fixture.detectChanges();
  }

  it('renders the transfer note in the same slot as the transaction note', async () => {
    await seedNotedRows();

    const transactionCells = fixture.nativeElement.querySelector('tr.row-income')
      .querySelectorAll('td');
    expect(transactionCells[1].textContent).toContain('groceries');
    expect(transactionCells[1].querySelector('.note')).toBeTruthy();

    // Same slot: the note lives under the route in the second column, not in
    // its own cell (it used to land under the Account header on desktop).
    const transferCells = fixture.nativeElement.querySelector('tr.transfer-row')
      .querySelectorAll('td');
    expect(transferCells.length).toBe(5);
    expect(transferCells[1].querySelector('.note')!.textContent).toContain('savings');
    // The actions cell no longer spans the account column: the transfer
    // buttons render in the Actions column exactly where the transaction
    // buttons render.
    expect(transferCells[3].getAttribute('colspan')).toBeNull();
    expect(transferCells[4].classList.contains('actions-cell')).toBe(true);
  });

  it('aligns the action buttons of both row kinds in the Actions column', async () => {
    await seedNotedRows();

    const transactionCells = fixture.nativeElement.querySelector('tr.row-income')
      .querySelectorAll('td');
    const transferCells = fixture.nativeElement.querySelector('tr.transfer-row')
      .querySelectorAll('td');

    expect(transactionCells.length).toBe(transferCells.length);
    expect(transactionCells[4].classList.contains('actions-cell')).toBe(true);
    expect(transferCells[4].classList.contains('actions-cell')).toBe(true);
    expect(transferCells[3].getAttribute('colspan')).toBeNull();
  });

  it('labels the note column honestly for both row kinds', async () => {
    await seedNotedRows();

    const headerCells = fixture.nativeElement.querySelectorAll('thead th');
    expect(headerCells[1].textContent.trim()).toBe('Category / Accounts');

    const transactionCells = fixture.nativeElement.querySelector('tr.row-income')
      .querySelectorAll('td');
    expect(transactionCells[1].getAttribute('data-label')).toBe('Category / Accounts');

    const transferCells = fixture.nativeElement.querySelector('tr.transfer-row')
      .querySelectorAll('td');
    expect(transferCells[1].getAttribute('data-label')).toBe('Category / Accounts');
  });

  it('renders the transfer destination amount readonly like the Transaction Form equivalent', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    const form = component.transferFormCard()!;
    form.onSourceChange(usdAccountId);
    form.form.update((f) => ({
      ...f,
      destAccountId: eurAccountId,
      sourceAmount: 250,
      date: '2026-08-20',
    }));
    fixture.detectChanges();
    // NgModel defers the model→view write, so the input is the last to change.
    await rendered(fixture, () =>
      expect(
        fixture.nativeElement.querySelector('.exchange-rate-grid input.readonly')?.value,
      ).toBe('270'),
    );

    expect(form.form().exchangeRate).toBe(1.08);
    expect(form.form().destinationAmount).toBe(270);

    const destInput = fixture.nativeElement.querySelector(
      '.exchange-rate-grid input.readonly',
    ) as HTMLInputElement;
    expect(destInput).toBeTruthy();
    expect(destInput.readOnly).toBe(true);
    expect(destInput.value).toBe('270');
  });

  it('states why the transfer save button is disabled next to the button', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    const form = component.transferFormCard()!;

    expect(form.canSubmit()).toBe(false);
    expect(saveHint()?.textContent).toContain('Choose two accounts.');

    const [source, destination] = component.accounts();
    form.onSourceChange(source.id!);
    form.onDestChange(destination.id!);
    fixture.detectChanges();

    expect(form.canSubmit()).toBe(false);
    expect(saveHint()?.textContent).toContain('Enter an amount greater than zero.');

    form.form.update((f) => ({ ...f, sourceAmount: 100 }));
    fixture.detectChanges();

    expect(saveHint()).toBeNull();
    expect(form.canSubmit()).toBe(true);
  });

  it('states why the transaction form save button is disabled next to the button', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.toggleTransactionForm();
    fixture.detectChanges();

    const card = component.transactionFormCard()!;
    expect(card.canSubmit()).toBe(false);
    expect(saveHint()?.textContent).toContain('Enter an amount greater than zero.');

    card.form.update((f) => ({ ...f, amount: 25 }));
    fixture.detectChanges();

    expect(saveHint()).toBeNull();
  });

  it('names the two-accounts reason when the transfer route is incomplete', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    // Changing the source to the current destination zeroes the destination,
    // leaving the route incomplete.
    component.transferFormCard()!.onSourceChange(eurAccountId);
    fixture.detectChanges();

    expect(saveHint()?.textContent).toContain('Choose two accounts.');
  });

  it('toggles the transaction form with the n key', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.onDocKeydown(new KeyboardEvent('keydown', { key: 'n' }));
    expect(component.showForm()).toBe('transaction');

    component.onDocKeydown(new KeyboardEvent('keydown', { key: 'n' }));
    expect(component.showForm()).toBe('none');
  });

  it('toggles the transfer form with the t key', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.onDocKeydown(new KeyboardEvent('keydown', { key: 't' }));
    expect(component.showForm()).toBe('transfer');

    component.onDocKeydown(new KeyboardEvent('keydown', { key: 't' }));
    expect(component.showForm()).toBe('none');
  });

  it('closes the open capture form with Escape', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransactionForm();
    component.onDocKeydown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(component.showForm()).toBe('none');

    component.openTransferForm();
    component.onDocKeydown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(component.showForm()).toBe('none');

    component.onDocKeydown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(component.showForm()).toBe('none');
  });

  it('keeps typed input when Escape closes the transaction form', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.toggleTransactionForm();
    fixture.detectChanges();
    component.transactionFormCard()!.form.update((f) => ({ ...f, amount: 42, note: 'cinema tickets' }));

    component.onDocKeydown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(component.showForm()).toBe('none');

    component.toggleTransactionForm();
    fixture.detectChanges();

    expect(component.transactionFormCard()!.form().amount).toBe(42);
    expect(component.transactionFormCard()!.form().note).toBe('cinema tickets');
  });

  it('keeps typed transfer input when Escape closes the transfer form', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    component.transferFormCard()!.form.update((f) => ({ ...f, sourceAmount: 250, note: 'rent split' }));

    component.onDocKeydown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(component.showForm()).toBe('none');

    component.openTransferForm();
    fixture.detectChanges();

    expect(component.transferFormCard()!.form().sourceAmount).toBe(250);
    expect(component.transferFormCard()!.form().note).toBe('rent split');
  });

  it('toggles the capture form when the sidebar New Transaction action requests it', async () => {
    await component.ngOnInit();
    fixture.detectChanges();
    const captureFormService = TestBed.inject(CaptureFormService);

    captureFormService.requestTransactionForm();
    fixture.detectChanges();
    expect(component.showForm()).toBe('transaction');

    captureFormService.requestTransactionForm();
    fixture.detectChanges();
    expect(component.showForm()).toBe('none');
  });

  it('documents the capture shortcuts on the trigger buttons', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    expect(transactionButton().getAttribute('title')).toBe('Shortcut: N');
    expect(transactionButton().getAttribute('aria-keyshortcuts')).toBe('n');
    expect(transferButton().getAttribute('title')).toBe('Shortcut: T');
    expect(transferButton().getAttribute('aria-keyshortcuts')).toBe('t');
  });

  it('shows the capture shortcuts visibly in the controls row', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const hint = fixture.nativeElement.querySelector('.shortcut-hint');
    expect(hint?.textContent).toContain('N transaction');
    expect(hint?.textContent).toContain('T transfer');
    expect(hint?.textContent).toContain('Esc close');
  });
});

describe('MovementsComponent - scope URL state', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('restores the Scope from from and to query params', async () => {
    TestBed.inject(Location).replaceState('/movements?from=2025-11&to=2026-01');

    await component.ngOnInit();

    expect(component.scope()).toEqual(scopeOf(11, 2025, 1, 2026));
  });

  it('still restores the Scope from old period and year query params', async () => {
    TestBed.inject(Location).replaceState('/movements?period=3&year=2025');

    await component.ngOnInit();

    expect(component.scope()).toEqual(scopeOf(3, 2025));
  });

  it('lets a Scope in the link win over the latest Period with movements', async () => {
    const account = await TestBed.inject(AccountService).create('Cash', 'EUR', 0);
    const category = await TestBed.inject(CategoryService).create('Food', 'expense');
    await TestBed.inject(TransactionService).create(
      account.id!, category.id!, 100, new Date(), 9, null, null, 2025,
    );
    TestBed.inject(Location).replaceState('/movements?from=2025-03&to=2025-03');

    await component.ngOnInit();

    expect(component.scope()).toEqual(scopeOf(3, 2025));
  });

  it('keeps the Scope in the link when the data fails to load', async () => {
    fixture.detectChanges();
    await vi.waitFor(() => expect(component.isLoaded()).toBe(true));
    vi.spyOn(TestBed.inject(TransactionService), 'getAll').mockRejectedValueOnce(new Error('boom'));
    TestBed.inject(Location).replaceState('/movements?from=2025-03&to=2025-04');

    await expect(component.ngOnInit()).rejects.toThrow('boom');

    expect(component.scope()).toEqual(scopeOf(3, 2025, 4, 2025));
  });

  it('ignores malformed or out-of-range scope params and falls back to the current Scope', async () => {
    TestBed.inject(Location).replaceState('/movements?period=13&year=notayear');
    await component.ngOnInit();
    expect(component.scope()).toEqual(defaultMovementsScope());

    TestBed.inject(Location).replaceState('/movements?from=2025-13&to=2026-01');
    await component.ngOnInit();
    expect(component.scope()).toEqual(defaultMovementsScope());
  });

  it('keeps the current Scope for legacy links without params', async () => {
    await component.ngOnInit();

    expect(component.scope()).toEqual(defaultMovementsScope());
  });

  it('reflects a Scope change in the URL as from and to query params', async () => {
    await component.ngOnInit();

    component.onScopeChange(scopeOf(11, 2025, 1, 2026));

    expect(TestBed.inject(Location).path(true)).toContain('?from=2025-11&to=2026-01');
  });

  it('round-trips a Scope through its link', async () => {
    await component.ngOnInit();
    component.onScopeChange(scopeOf(12, 2024, 3, 2025));
    component.scope.set(defaultMovementsScope());

    /* Entering the screen again reads the Scope back from the link. */
    await component.ngOnInit();

    expect(component.scope()).toEqual(scopeOf(12, 2024, 3, 2025));
  });

  it('opens an old period=all link on January through December of its year', async () => {
    TestBed.inject(Location).replaceState('/movements?period=all&year=2025');

    await component.ngOnInit();

    expect(component.scope()).toEqual(scopeOf(1, 2025, 12, 2025));
  });
});

describe('MovementsComponent - filter card disclosure (#102)', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    const acc = await TestBed.inject(AccountService).create('Cash', 'EUR', 100000);
    accountId = acc.id!;
    const cat = await TestBed.inject(CategoryService).create('Food', 'expense');
    categoryId = cat.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('starts collapsed and reveals the selects only on demand', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    expect(component.filtersExpanded()).toBe(false);
    expect(fixture.nativeElement.querySelector('.filter-panel')).toBeNull();
    expect(fixture.nativeElement.querySelector('.filter-toggle')).toBeTruthy();

    component.toggleFilters();
    fixture.detectChanges();

    expect(component.filtersExpanded()).toBe(true);
    expect(fixture.nativeElement.querySelector('.filter-panel')).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('.filter-panel select').length).toBe(2);
  });

  it('shows the All… option on both filter selects by default', async () => {
    await component.ngOnInit();
    component.toggleFilters();
    fixture.detectChanges();
    await fixture.whenStable();

    const selects = fixture.nativeElement.querySelectorAll(
      '.filter-panel select',
    ) as NodeListOf<HTMLSelectElement>;
    expect(selects.length).toBe(2);
    expect(selects[0].value).toBe('0');
    expect(selects[1].value).toBe('0');
  });

  it('lists active filters as chips while collapsed and hides them when expanded', async () => {
    await component.ngOnInit();
    component.filterCategory.set(categoryId);
    component.searchQuery.set('cash');
    fixture.detectChanges();

    const chips = fixture.nativeElement.querySelectorAll('.filter-chip');
    expect(chips.length).toBe(2);
    expect(chips[0].textContent).toContain('Category');
    expect(chips[1].textContent).toContain('Search');

    component.toggleFilters();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.filter-chip').length).toBe(0);
  });

  it('carries the active filter count on the toggle as a badge', async () => {
    await component.ngOnInit();
    component.filterAccount.set(accountId);
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.filter-toggle .filter-badge');
    expect(badge?.textContent).toContain('1');
    expect(badge?.textContent).toContain('filters active');
  });

  it('removes a single filter from its chip', async () => {
    await component.ngOnInit();
    component.filterCategory.set(categoryId);
    component.filterAccount.set(accountId);
    component.searchQuery.set('cash');

    component.removeFilter('category');
    expect(component.filterCategory()).toBeNull();
    expect(component.filterAccount()).toBe(accountId);
    expect(component.searchQuery()).toBe('cash');

    component.removeFilter('search');
    expect(component.searchQuery()).toBe('');

    component.removeFilter('account');
    expect(component.filterAccount()).toBeNull();
  });

  it('renders the scope selectors as one labeled pair', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const label = fixture.nativeElement.querySelector('.scope-control .scope-label');
    expect(label?.textContent?.trim()).toBe('Scope');
  });
});

function stubMatchMedia(matches: boolean): void {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  (window as any).matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    addEventListener: (_: string, cb: (event: MediaQueryListEvent) => void) =>
      listeners.add(cb),
    removeEventListener: (_: string, cb: (event: MediaQueryListEvent) => void) =>
      listeners.delete(cb),
  }));
  (window as any).__matchMediaListeners = listeners;
}

function pointerEvent(type: string, clientY: number, pointerId = 1): PointerEvent {
  const event = new Event(type, { bubbles: true }) as PointerEvent;
  Object.defineProperty(event, 'clientY', { value: clientY });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
}

describe('MovementsComponent - mobile capture sheet (#103)', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transactionService: TransactionService;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let accountId: number;
  let categoryId: number;

  beforeEach(async () => {
    await resetDb();
    stubMatchMedia(true);

    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transactionService = TestBed.inject(TransactionService);
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);

    const account = await accountService.create('Cash', 'EUR', 100000);
    accountId = account.id!;
    const category = await categoryService.create('Food', 'expense');
    categoryId = category.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  function sheetEl(): HTMLElement {
    return fixture.nativeElement.querySelector('app-bottom-sheet .sheet') as HTMLElement;
  }

  it('opens the Transaction Form inside the bottom sheet on mobile', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.toggleTransactionForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transaction');
    expect(component.isMobileLayout()).toBe(true);

    const sheet = sheetEl();
    expect(sheet).toBeTruthy();
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.getAttribute('aria-label')).toBeTruthy();
    expect(sheet.querySelector('app-transaction-form')).toBeTruthy();
  });

  it('opens the sheet prefilled when editing a transaction on mobile', async () => {
    const t = await transactionService.create(
      accountId,
      categoryId,
      1200,
      new Date(),
      getCurrentPeriod(),
      null,
      null,
      getCurrentYear(),
      'coffee',
    );
    await component.ngOnInit();

    component.openTransactionFormForEdit(t);
    fixture.detectChanges();

    expect(component.showForm()).toBe('transaction');
    const sheet = sheetEl();
    expect(sheet).toBeTruthy();
    expect(component.transactionFormCard()!.editingId()).toBe(t.id);
    expect(component.transactionFormCard()!.form().amount).toBe(1200);
    expect(component.transactionFormCard()!.form().note).toBe('coffee');
  });

  it('dismisses the sheet on drag-down without saving', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.toggleTransactionForm();
    fixture.detectChanges();

    const handle = sheetEl().querySelector('.sheet-handle') as HTMLElement;
    handle.dispatchEvent(pointerEvent('pointerdown', 10));
    handle.dispatchEvent(pointerEvent('pointermove', 10 + 200));
    handle.dispatchEvent(pointerEvent('pointerup', 10 + 200));
    fixture.detectChanges();

    expect(component.showForm()).toBe('none');
    expect(fixture.nativeElement.querySelector('app-bottom-sheet')).toBeNull();
    expect(await transactionService.getAll()).toHaveLength(0);
  });

  it('keeps only one capture form open at a time on mobile', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.toggleTransactionForm();
    expect(component.showForm()).toBe('transaction');

    component.openTransferForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transfer');
    // The transfer presents in its own sheet on mobile (#104); the Transaction Form is gone.
    expect(sheetEl()).toBeTruthy();
    expect(sheetEl().querySelector('.form-card')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('app-transaction-form')).toBeNull();
  });
});

describe('MovementsComponent - mobile transfer sheet (#104)', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let transferService: TransferService;
  let accountService: AccountService;
  let exchangeRateService: ExchangeRateService;
  let accountId: number;
  let accountId2: number;
  let usdAccountId: number;

  beforeEach(async () => {
    await resetDb();
    stubMatchMedia(true);

    const mockExchangeRateService = {
      getRate: vi
        .fn()
        .mockResolvedValue({ rate: 1.08, from: 'USD', to: 'EUR', date: '2026-08-26' }),
    };

    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
      providers: [{ provide: ExchangeRateService, useValue: mockExchangeRateService }],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    transferService = TestBed.inject(TransferService);
    accountService = TestBed.inject(AccountService);
    exchangeRateService = TestBed.inject(ExchangeRateService);

    const acc1 = await accountService.create('Cash', 'EUR', 100000);
    accountId = acc1.id!;
    const acc2 = await accountService.create('Savings', 'EUR', 50000);
    accountId2 = acc2.id!;
    const usdAcc = await accountService.create('Dollars', 'USD', 1000);
    usdAccountId = usdAcc.id!;
  });

  afterEach(async () => {
    await resetDb();
    vi.restoreAllMocks();
  });

  function sheetEl(): HTMLElement {
    return fixture.nativeElement.querySelector('app-bottom-sheet .sheet') as HTMLElement;
  }

  function compiledComponentCss(): string {
    return Array.from(document.querySelectorAll('style'))
      .map((s) => s.textContent ?? '')
      .join('\n');
  }

  it('opens the Transfer form inside the bottom sheet on mobile', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transfer');
    const sheet = sheetEl();
    expect(sheet).toBeTruthy();
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.getAttribute('aria-label')).toBe('Transfer form');
    expect(sheet.querySelector('.form-card')).toBeTruthy();
    expect(sheet.querySelector('.form-grid')).toBeTruthy();
  });

  it('opens the sheet prefilled when editing a transfer on mobile and saves the edit', async () => {
    const t = await transferService.create(
      accountId,
      accountId2,
      500,
      new Date('2025-12-22'),
      1,
      'savings',
    );
    await component.ngOnInit();

    component.openTransferForm(t);
    await transferPrefilled(fixture, t);

    expect(component.showForm()).toBe('transfer');
    expect(sheetEl()).toBeTruthy();
    const form = component.transferFormCard()!;
    expect(form.editingId()).toBe(t.id);
    expect(form.form().sourceAmount).toBe(500);
    expect(form.form().note).toBe('savings');

    form.form.update((f) => ({ ...f, sourceAmount: 750 }));
    await form.onSubmit();
    await saveAnnounced(fixture);

    expect(component.showForm()).toBe('none');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-bottom-sheet')).toBeNull();
    const transfers = await transferService.getAll();
    expect(transfers).toHaveLength(1);
    expect(transfers[0].sourceAmount).toBe(750);
  });

  it('saves a same-currency transfer from the sheet with no exchange-rate section', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    const form = component.transferFormCard()!;
    form.onSourceChange(accountId);
    form.form.update((f) => ({
      ...f,
      destAccountId: accountId2,
      sourceAmount: 300,
      note: 'rent',
    }));
    fixture.detectChanges();

    expect(sheetEl()!.querySelector('.exchange-rate-section')).toBeNull();

    await form.onSubmit();
    await saveAnnounced(fixture);

    expect(component.showForm()).toBe('none');
    const transfers = await transferService.getAll();
    expect(transfers).toHaveLength(1);
    expect(transfers[0].sourceAmount).toBe(300);
  });

  it('shows the exchange-rate capture only for cross-currency transfers in the sheet', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();
    const form = component.transferFormCard()!;
    form.onSourceChange(usdAccountId);
    form.form.update((f) => ({
      ...f,
      destAccountId: accountId,
      sourceAmount: 100,
    }));
    form.onDateChange('2026-08-20');
    fixture.detectChanges();
    await rendered(fixture, () => expect(form.form().exchangeRate).toBe(1.08));

    expect(exchangeRateService.getRate).toHaveBeenCalledWith('USD', 'EUR', '2026-08-20');
    expect(form.form().exchangeRate).toBe(1.08);
    expect(sheetEl()!.querySelector('.exchange-rate-section')).toBeTruthy();

    await form.onSubmit();
    await saveAnnounced(fixture);

    const transfers = await transferService.getAll();
    expect(transfers).toHaveLength(1);
    expect(transfers[0].exchangeRate).toBe(1.08);
  });

  it('saves a cross-currency transfer edit from the sheet with the stored rate prefilled', async () => {
    const t = await transferService.create(
      usdAccountId,
      accountId,
      100,
      new Date('2025-12-22'),
      1,
      'abroad',
      1.05,
    );
    await component.ngOnInit();

    component.openTransferForm(t);
    await rendered(fixture, () =>
      expect(component.transferFormCard()?.rateState()).toMatchObject({ loading: false, rate: 1.05 }),
    );
    expect(exchangeRateService.getRate).not.toHaveBeenCalled();

    const form = component.transferFormCard()!;
    expect(sheetEl()!.querySelector('.exchange-rate-section')).toBeTruthy();
    expect(form.form().exchangeRate).toBe(1.05);

    form.form.update((f) => ({ ...f, sourceAmount: 200, destinationAmount: 210 }));
    await form.onSubmit();
    await saveAnnounced(fixture);

    const transfers = await transferService.getAll();
    expect(transfers).toHaveLength(1);
    expect(transfers[0].sourceAmount).toBe(200);
    expect(transfers[0].destinationAmount).toBe(210);
    expect(transfers[0].exchangeRate).toBe(1.05);
  });

  it('dismisses the transfer sheet on drag-down without saving', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();

    const handle = sheetEl().querySelector('.sheet-handle') as HTMLElement;
    handle.dispatchEvent(pointerEvent('pointerdown', 10));
    handle.dispatchEvent(pointerEvent('pointermove', 10 + 200));
    handle.dispatchEvent(pointerEvent('pointerup', 10 + 200));
    fixture.detectChanges();

    expect(component.showForm()).toBe('none');
    expect(fixture.nativeElement.querySelector('app-bottom-sheet')).toBeNull();
    expect(await transferService.getAll()).toHaveLength(0);
  });

  it('keeps the transfer form inline on the desktop layout (no sheet)', async () => {
    stubMatchMedia(false);
    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;

    await component.ngOnInit();
    fixture.detectChanges();

    component.openTransferForm();
    fixture.detectChanges();

    expect(component.showForm()).toBe('transfer');
    expect(component.isMobileLayout()).toBe(false);
    expect(fixture.nativeElement.querySelector('app-bottom-sheet')).toBeNull();
    expect(fixture.nativeElement.querySelector('.form-card')).toBeTruthy();
  });

  it('pins the transfer Cancel/Save to the sheet bottom below 768px', async () => {
    await component.ngOnInit();
    // The form's styles compile with its component: render it once.
    component.openTransferForm();
    fixture.detectChanges();

    const css = compiledComponentCss();
    expect(css).toMatch(
      /@media \(max-width: 768px\)[\s\S]*?\.form-actions[^{]*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/,
    );
  });

  // jsdom does no layout, so "inputs and selects resolve to the same
  // rendered width" is asserted at the compiled-stylesheet seam (same
  // approach as the stacked-ledger spec above).
  it('gives the transfer form grids the minmax(0, 1fr) overflow guard (#107)', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    // The rate-grid rules compile with the shared well (#108), so render it
    // once with a cross-currency pair.
    component.openTransferForm();
    fixture.detectChanges();
    const form = component.transferFormCard()!;
    form.onSourceChange(usdAccountId);
    form.form.update((f) => ({
      ...f,
      destAccountId: accountId,
    }));
    fixture.detectChanges();

    const css = compiledComponentCss();
    expect(css).toMatch(
      /\.form-grid[^{]*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*minmax\(0,\s*1fr\)/,
    );
    expect(css).toMatch(
      /\.exchange-rate-grid[^{]*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*minmax\(0,\s*1fr\)/,
    );
  });

  it('resolves transfer-form text inputs and selects to the same rendered width (box-sizing)', async () => {
    await component.ngOnInit();
    // The form's styles compile with its component: render it once.
    component.openTransferForm();
    fixture.detectChanges();

    const css = compiledComponentCss();
    // Angular's emulated encapsulation inserts [_ngcontent-*] attributes
    // between the selector parts, so the descendant chain is matched
    // piecewise.
    expect(css).toMatch(
      /\.form-grid[^{]*label[^{]*input[^{]*\{[^}]*box-sizing:\s*border-box/,
    );
    expect(css).toMatch(
      /\.form-grid[^{]*label[^{]*select[^{]*\{[^}]*box-sizing:\s*border-box/,
    );
  });

  it('stops the movements filter search input overflowing its card (same root cause)', async () => {
    await component.ngOnInit();

    const css = compiledComponentCss();
    expect(css).toMatch(
      /\.filter-search[^{]*input[^{]*\{[^}]*box-sizing:\s*border-box/,
    );
  });

  it('pins the transfer sheet actions with the transaction form spacing tokens (#107)', async () => {
    await component.ngOnInit();
    // The form's styles compile with its component: render it once.
    component.openTransferForm();
    fixture.detectChanges();

    const css = compiledComponentCss();
    expect(css).toMatch(
      /@media \(max-width: 768px\)[\s\S]*?\.form-actions[^{]*\{[^}]*calc\(-1 \* var\(--space-md\)\)/,
    );
  });
});

describe('MovementsComponent - cash-basis KPIs (ADR 0022)', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
  });

  afterEach(async () => {
    await resetDb();
  });

  it("keeps a deactivated card's purchases out of the Net Flow figures", async () => {
    const cash = await accountService.create('Cash', 'EUR', 0);
    const card = await accountService.createCard({ name: 'Visa', currency: 'EUR' });
    const cat = await categoryService.create('Food', 'expense');
    const period = getCurrentPeriod();
    await transactionService.create(cash.id!, cat.id!, 100, new Date(), period);
    await transactionService.create(card.id!, cat.id!, 400, new Date(), period);
    await accountService.setActive(card.id!, false);

    await component.ngOnInit();
    fixture.detectChanges();

    const netFlow = fixture.debugElement.query(By.directive(NetFlowCardComponent))
      .componentInstance as NetFlowCardComponent;
    expect(netFlow.expenseTotal()).toBe(100);
  });
});

describe('MovementsComponent - card movement display treatment (#168)', () => {
  let fixture: ComponentFixture<MovementsComponent>;
  let component: MovementsComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;
  let transferService: TransferService;
  let cashId: number;
  let cardId: number;
  let paymentCategoryId: number;
  let foodCategoryId: number;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [MovementsComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(MovementsComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);

    const cash = await accountService.create('Checking', 'EUR', 100000);
    cashId = cash.id!;
    const card = await accountService.createCard({ name: 'Visa', currency: 'EUR' });
    cardId = card.id!;
    paymentCategoryId = card.paymentCategoryId!;
    const food = await categoryService.create('Food', 'expense');
    foodCategoryId = food.id!;
  });

  afterEach(async () => {
    await resetDb();
  });

  it('marks a card purchase with a Card badge beside its category', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(cardId, foodCategoryId, 300, new Date(), period);
    await component.ngOnInit();
    fixture.detectChanges();

    const row = fixture.nativeElement.querySelector('tr.row-expense');
    expect(row).toBeTruthy();
    expect(row.querySelector('.cat-chip')!.textContent.trim()).toBe('Food');
    const badge = row.querySelector('.card-badge');
    expect(badge).toBeTruthy();
    expect(badge.textContent.trim()).toBe('Card');
  });

  it('leaves a cash expense unbadged', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(cashId, foodCategoryId, 100, new Date(), period);
    await component.ngOnInit();
    fixture.detectChanges();

    const row = fixture.nativeElement.querySelector('tr.row-expense');
    expect(row.querySelector('.card-badge')).toBeNull();
  });

  it('shows the payment category on a Card Payment row', async () => {
    const period = getCurrentPeriod();
    await transferService.create(
      cashId,
      cardId,
      300,
      new Date(),
      period,
      '',
      1,
    );
    await component.ngOnInit();
    fixture.detectChanges();

    const row = fixture.nativeElement.querySelector('tr.transfer-row');
    const chip = row.querySelector('.cat-chip');
    expect(chip).toBeTruthy();
    expect(chip.textContent.trim()).toBe('Visa payment');
    // The route survives as context beside the category.
    expect(row.textContent).toContain('Checking');
    expect(row.textContent).toContain('Visa');
  });

  it('leaves an ordinary transfer without a category chip', async () => {
    const savings = await accountService.create('Savings', 'EUR', 0);
    const period = getCurrentPeriod();
    await transferService.create(cashId, savings.id!, 100, new Date(), period, '');
    await component.ngOnInit();
    fixture.detectChanges();

    const row = fixture.nativeElement.querySelector('tr.transfer-row');
    expect(row.querySelector('.cat-chip')).toBeNull();
  });

  it('marks a card refund with the same badge on its income stripe', async () => {
    const refundCategory = await categoryService.create('Refund', 'income');
    const period = getCurrentPeriod();
    await transactionService.create(cardId, refundCategory.id!, 50, new Date(), period);
    await component.ngOnInit();
    fixture.detectChanges();

    const row = fixture.nativeElement.querySelector('tr.row-income');
    expect(row.querySelector('.card-badge')).toBeTruthy();
    const hidden = row.querySelector('.visually-hidden');
    expect(hidden.textContent.trim()).toBe('Card refund');
  });

  it('announces a card purchase as a card purchase, not an expense', async () => {
    const period = getCurrentPeriod();
    await transactionService.create(cardId, foodCategoryId, 300, new Date(), period);
    await component.ngOnInit();
    fixture.detectChanges();

    const hidden = fixture.nativeElement.querySelector('tr.row-expense .visually-hidden');
    expect(hidden.textContent.trim()).toBe('Card purchase');
  });
});

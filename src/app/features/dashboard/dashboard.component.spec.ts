import { ComponentFixture, TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { DashboardComponent } from './dashboard.component';
import { TransactionService } from '../../core/services/transaction.service';
import { TransferService } from '../../core/services/transfer.service';
import { AccountService } from '../../core/services/account.service';
import { CategoryService } from '../../core/services/category.service';
import { ProfileService } from '../../core/services/profile.service';
import { ExchangeRateService } from '../../core/services/exchange-rate.service';
import { NetworkService } from '../../core/services/network.service';
import { LanguageService } from '../../core/services/language.service';
import { DataVersionService } from '../../core/services/data-version.service';
import { db } from '../../core/db/database';
import {
  MONTH_NAMES,
  MonthNumber,
  getCurrentPeriod,
  getCurrentYear,
  shiftPeriod,
} from '../../core/types/period.type';
import { Scope, defaultStatsScope } from '../../core/scope/scope';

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

/** Keep the Dexie connection open for the whole file and just clear the
 * tables between tests. Closing/recreating the db (delete + open) aborts
 * whatever component chain Angular's change detection started but the test
 * never awaited (ngOnInit is also invoked by the first detectChanges), and
 * that abort surfaces as an unhandled DatabaseClosedError. */
async function resetDb(): Promise<void> {
  await db.open();
  await Promise.all(db.tables.map(t => t.clear()));
}

describe('DashboardComponent', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
  });

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });

  it('titles the surface Stats, not Dashboard', async () => {
    await component.ngOnInit();
    fixture.detectChanges();
    const heading = fixture.nativeElement.querySelector('h1');
    expect(heading).toBeTruthy();
    expect(heading.textContent?.trim()).toBe('Stats');
  });

  it('should format account balance with the account currency', async () => {
    const eur = await accountService.create('Cash', 'EUR', 100000);
    const usd = await accountService.create('USD Account', 'USD', 50000);
    /* Account rows need no rates; keep the test off the network. */
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    await component.ngOnInit();

    const balances = component.report().balances.accounts;
    const eurBalance = balances.find(b => b.account.id === eur.id);
    const usdBalance = balances.find(b => b.account.id === usd.id);

    expect(eurBalance).toBeDefined();
    expect(usdBalance).toBeDefined();
    expect(component.formatAccountBalance(eurBalance!.balance, eurBalance!.account.currency)).toContain('€');
    expect(component.formatAccountBalance(usdBalance!.balance, usdBalance!.account.currency)).toContain('$');
  });

  it('should keep year totals in base currency', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const cat = await categoryService.create('Payroll', 'income');
    const period = getCurrentPeriod();
    await transactionService.create(acc.id!, cat.id!, 3000, new Date(), period);

    await component.ngOnInit();

    expect(component.formatMoney(3000)).toContain('€');
    expect(component.report().kpis.totals.income).toBe(3000);
  });

  describe('KPI trio follows the Scope', () => {
    async function seedIncome(period: number, year: number = getCurrentYear()): Promise<void> {
      const acc = await accountService.create('Cash', 'EUR', 0);
      const cat = await categoryService.create('Payroll', 'income');
      await transactionService.create(
        acc.id!, cat.id!, 3000, new Date(`${year}-${String(period).padStart(2, '0')}-15`), period, null, null, year,
      );
    }

    it('visually states the covered range as a caps label over the KPI ledger', async () => {
      const acc = await accountService.create('Cash', 'EUR', 0);
      const cat = await categoryService.create('Payroll', 'income');
      const year = getCurrentYear();
      for (const period of [1, 8]) {
        await transactionService.create(
          acc.id!, cat.id!, 3000, new Date(`${year}-${String(period).padStart(2, '0')}-15`), period,
        );
      }

      await component.ngOnInit();
      component.onScopeChange(scopeOf(1, year, 8, year));
      fixture.detectChanges();

      const scopes = Array.from(
        fixture.nativeElement.querySelectorAll('.kpi-scope') as NodeListOf<HTMLElement>,
      );
      expect(scopes.length).toBe(1);
      expect(scopes[0].textContent).toContain(String(getCurrentYear()));
      expect(scopes[0].textContent).toContain('JAN');
      expect(scopes[0].textContent).toContain('AUG');
    });

    it('shows the KPI empty state and the Net chart zero state when the Scope has no data', async () => {
      await seedIncome(getCurrentPeriod());
      await component.ngOnInit();
      const next = { from: currentPeriodScope(1).from, to: currentPeriodScope(2).to };
      component.onScopeChange(next);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.kpi-ledger')).toBeNull();
      const empty = fixture.nativeElement.querySelector('.kpi-card .empty-state');
      expect(empty).toBeTruthy();
      expect(empty.textContent).toContain(MONTH_NAMES[next.to.month - 1]);

      expect(fixture.nativeElement.querySelector('.net-chart-tracks')).toBeNull();
      expect(fixture.nativeElement.querySelector('.net-chart-zero')).toBeTruthy();
    });
  });

  describe('Exchange Rate fetch', () => {
    let networkService: NetworkService;

    beforeEach(() => {
      networkService = TestBed.inject(NetworkService);
    });

    it('should convert non-base currency accounts using latest exchange rate', async () => {
      await accountService.create('Cash', 'EUR', 100000);
      await accountService.create('USD Account', 'USD', 50000);

      const mockResponse = {
        ok: true,
        json: async () => [
          { base: 'EUR', quote: 'USD', date: '2026-01-15', rate: 1.08 },
        ],
      };
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as Response);

      await component.ngOnInit();

      // USD 50000 converted to EUR: 50000 / 1.08 = 46296.30
      const expected = 100000 + Math.round(50000 / 1.08 * 100) / 100;
      expect(component.report().balances.total).toBeCloseTo(expected, 0);
    });

    it('should format total balance in base currency', async () => {
      await accountService.create('Cash', 'EUR', 100000);

      await component.ngOnInit();

      expect(component.formatMoney(component.report().balances.total)).toContain('€');
    });

    it('should flag excluded accounts when offline with multi-currency accounts', async () => {
      await accountService.create('Cash', 'EUR', 100000);
      await accountService.create('USD Account', 'USD', 50000);
      networkService.isOnline.set(false);

      await component.ngOnInit();

      expect(component.report().degradation.accountsExcluded).toBe(true);
    });

    it('should flag excluded accounts when API call fails', async () => {
      await accountService.create('Cash', 'EUR', 100000);
      await accountService.create('USD Account', 'USD', 50000);

      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

      await component.ngOnInit();

      expect(component.report().degradation.accountsExcluded).toBe(true);
    });

    it('fetches no rates when every account is in the base currency', async () => {
      await accountService.create('Cash', 'EUR', 100000);
      /* Earlier tests leave `fetch` spied; start from a clean call record. */
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      fetchSpy.mockClear();

      await component.ngOnInit();

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(component.report().balances.total).toBe(100000);
    });

    it('shows every figure while the rates are on their way, holding only the total back', async () => {
      const cash = await accountService.create('Cash', 'EUR', 100000);
      await accountService.create('USD Account', 'USD', 50000);
      const food = await categoryService.create('Food', 'expense');
      await transactionService.create(cash.id!, food.id!, 2500, new Date(), getCurrentPeriod());
      let answer!: (response: Response) => void;
      vi.spyOn(globalThis, 'fetch').mockReturnValue(
        new Promise<Response>(resolve => (answer = resolve)),
      );

      const loading = component.ngOnInit();
      await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;

      expect(component.report().kpis.totals.expenses).toBe(2500);
      expect(el.querySelector('.kpi-ledger')).not.toBeNull();
      expect(el.querySelectorAll('.category-bar-row')).toHaveLength(1);
      expect(el.querySelectorAll('.balance-row')).toHaveLength(2);
      expect(el.querySelector('.total-balance-card .rates-pending')).not.toBeNull();
      expect(component.conversionWarningMessage()).toBe('');

      answer({
        ok: true,
        json: async () => [{ base: 'EUR', quote: 'USD', date: '2026-01-15', rate: 1.25 }],
      } as Response);
      await loading;
      fixture.detectChanges();

      expect(el.querySelector('.total-balance-card .rates-pending')).toBeNull();
      expect(component.report().balances.total).toBe(137500);
    });

    it('keeps converting with the rates already fetched after going offline', async () => {
      await accountService.create('Cash', 'EUR', 100000);
      await accountService.create('USD Account', 'USD', 50000);
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [{ base: 'EUR', quote: 'USD', date: '2026-01-15', rate: 1.25 }],
      } as Response);

      await component.ngOnInit();
      networkService.isOnline.set(false);
      component.onScopeChange(currentPeriodScope(-1));

      expect(component.report().degradation.accountsExcluded).toBe(false);
      expect(component.report().balances.total).toBe(140000);
    });
  });
});

describe('DashboardComponent - period-end balances', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;
  let transferService: TransferService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
  });

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });

  it('shows balances as of the end of the selected Period', async () => {
    const acc = await accountService.create('Cash', 'EUR', 1000);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(), getCurrentPeriod(), null, null, year);
    await transactionService.create(acc.id!, incomeCat.id!, 700, new Date(), 1, null, null, year + 1);

    await component.ngOnInit();
    component.onScopeChange(currentPeriodScope());
    expect(component.report().balances.accounts.find(b => b.account.id === acc.id)!.balance).toBe(4000);
    expect(component.report().balances.total).toBe(4000);

    component.onScopeChange(scopeOf(1, year, 1, year + 1));
    expect(component.report().balances.accounts.find(b => b.account.id === acc.id)!.balance).toBe(4700);
    expect(component.report().balances.total).toBe(4700);
  });

});

describe('DashboardComponent - shared scope', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
  });

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });

  let seedCounter = 0;

  async function seedIncome(period: number, year: number = getCurrentYear()): Promise<void> {
    const acc = await accountService.create(`Cash ${++seedCounter}`, 'EUR', 0);
    const cat = await categoryService.create(`Payroll ${seedCounter}`, 'income');
    await transactionService.create(
      acc.id!, cat.id!, 3000, new Date(`${year}-${String(period).padStart(2, '0')}-15`), period, null, null, year,
    );
  }

  it('should default to Year to date ending at the current Period when nothing is recorded', async () => {
    await component.ngOnInit();
    expect(component.scope()).toEqual(defaultStatsScope());
    expect(component.scope()).toEqual(scopeOf(1, getCurrentYear(), getCurrentPeriod(), getCurrentYear()));
  });

  it('should open on Year to date ending at the latest Period with movements, even one ahead of the calendar', async () => {
    const nextYear = getCurrentYear() + 1;
    await seedIncome(5, 2016);
    await seedIncome(2, nextYear);

    await component.ngOnInit();

    expect(component.scope()).toEqual(scopeOf(1, nextYear, 2, nextYear));
  });

  it('should pick the default again when the data is replaced by a Restore', async () => {
    await seedIncome(5, 2016);
    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await vi.waitFor(() => expect(component.scope()).toEqual(scopeOf(1, 2016, 5, 2016)));
    component.onScopeChange(scopeOf(1, 2016));

    await seedIncome(9, 2017);
    TestBed.inject(DataVersionService).bump();
    fixture.detectChanges();

    await vi.waitFor(() => expect(component.scope()).toEqual(scopeOf(1, 2017, 9, 2017)));
  });

  it('should not show the Scope selector until the data has loaded', async () => {
    await seedIncome(5, 2016);
    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;

    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-scope-control')).toBeNull();

    await vi.waitFor(() => expect(component.scope().to.year).toBe(2016));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-scope-control')).not.toBeNull();
  });

  it('should offer every year from the earliest with data to the current year, with no gaps', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date('2012-01-15'), 1, null, null, 2012);
    await transactionService.create(acc.id!, incomeCat.id!, 5000, new Date('2016-03-15'), 3, null, null, 2016);

    await component.ngOnInit();
    fixture.detectChanges();
    const preset = fixture.nativeElement.querySelector('select[aria-label="Scope preset"]') as HTMLSelectElement;
    preset.selectedIndex = preset.options.length - 1; /* Custom */
    preset.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    const yearSelect = fixture.nativeElement.querySelector('select[aria-label="To year"]') as HTMLSelectElement;
    const years = Array.from(yearSelect.options).map(o => Number(o.textContent));
    const expected = Array.from({ length: getCurrentYear() - 2012 + 1 }, (_, i) => 2012 + i);
    expect(years).toEqual(expected);
  });

  it('should stay on a picked Scope without movements', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date('2016-05-15'), 5, null, null, 2016);
    await component.ngOnInit();

    component.onScopeChange(scopeOf(8, 2015));

    expect(component.scope()).toEqual(scopeOf(8, 2015));
    expect(component.report().kpis.totals.income).toBe(0);
  });

  it('should show only the totals of the Scope Periods', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const year = getCurrentYear();
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date('2012-01-15'), 1, null, null, 2012);
    await transactionService.create(acc.id!, incomeCat.id!, 4000, new Date(`${year}-03-15`), 3);

    await component.ngOnInit();
    expect(component.report().kpis.totals.income).toBe(4000);

    component.onScopeChange(scopeOf(1, 2012));

    expect(component.report().kpis.totals.income).toBe(3000);
  });

  it('should report exactly the Periods of a Scope that crosses a year boundary', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const food = await categoryService.create('Food', 'expense');
    await transactionService.create(acc.id!, incomeCat.id!, 9000, new Date('2024-10-15'), 10, null, null, 2024);
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date('2024-11-15'), 11, null, null, 2024);
    await transactionService.create(acc.id!, food.id!, 400, new Date('2024-12-15'), 12, null, null, 2024);
    await transactionService.create(acc.id!, food.id!, 600, new Date('2025-01-15'), 1, null, null, 2025);
    await transactionService.create(acc.id!, food.id!, 5000, new Date('2025-02-15'), 2, null, null, 2025);

    await component.ngOnInit();
    component.onScopeChange(scopeOf(11, 2024, 1, 2025));
    const report = component.report();

    expect(report.kpis.totals).toEqual({ income: 3000, expenses: 1000, net: 2000, periodsWithMovements: 3 });
    expect(report.categorySpending.map(c => c.total)).toEqual([1000]);
    /* 9000 + 3000 - 400 - 600: February's 5000 comes after the To Period. */
    expect(report.balances.total).toBe(11000);
    expect(report.netChart.periods.at(-1)).toMatchObject({ year: 2025, month: 1 });
    expect(report.netChart.periods).toHaveLength(3);
  });

  it('should announce the scope to assistive tech on change', async () => {
    await component.ngOnInit();
    expect(component.scopeAnnouncement()).toBe('');

    const period = getCurrentPeriod();
    component.onScopeChange(scopeOf(period, getCurrentYear() - 1));
    expect(component.scopeAnnouncement()).toBe(
      `${MONTH_NAMES[period - 1]} ${getCurrentYear() - 1}`,
    );
  });

  it('should label the totals card with the current scope', async () => {
    await component.ngOnInit();
    component.onScopeChange(currentPeriodScope());
    expect(component.scopeLabelText()).toBe(
      `${MONTH_NAMES[getCurrentPeriod() - 1]} ${getCurrentYear()}`,
    );
  });

  it('should render the preset select and no extra averages dropdown', async () => {
    await component.ngOnInit();
    component.onScopeChange(currentPeriodScope());
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const selects = fixture.nativeElement.querySelectorAll('select');
    const labels = Array.from(selects as NodeListOf<HTMLSelectElement>).map(s => s.getAttribute('aria-label'));
    expect(labels).toEqual(['Scope preset']);
  });

  it('should name the Scope in its spending heading and the To Period in the balance headings', async () => {
    await component.ngOnInit();
    component.onScopeChange(scopeOf(11, 2024, 1, 2025));
    fixture.detectChanges();

    const headings = Array.from(
      fixture.nativeElement.querySelectorAll('section.card h2') as NodeListOf<HTMLElement>,
    ).map(h => h.textContent!.trim());
    expect(headings).toContain('November 2024 – January 2025 Spending by Category');
    expect(headings).toContain('January 2025 Total Balance');
    expect(headings).toContain('January 2025 Account Balances');
    expect(headings).toContain('Net by Period · November 2024 – January 2025');
  });

  it('should render the page heading as an h1', async () => {
    await component.ngOnInit();
    fixture.detectChanges();
    const headings = fixture.nativeElement.querySelectorAll('h1');
    expect(headings.length).toBe(1);
  });

  it('renders Net as the ledger\'s last ink line', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(), getCurrentPeriod());
    await transactionService.create(acc.id!, expenseCat.id!, 500, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();

    const net = fixture.nativeElement.querySelector('.kpi-line.kpi-net .value');
    expect(net).toBeTruthy();
    expect(net.textContent).toContain(component.formatMoney(component.report().kpis.totals.net));
    expect(component.report().kpis.totals.net).toBe(2500);
  });

  it('renders the KPI ledger as three striped lines: income, expenses, net', async () => {
    await seedIncome(getCurrentPeriod());
    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.kpi-line.kpi-income')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.kpi-line.kpi-expense')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.kpi-line.kpi-net')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.kpi-line.kpi-income .value')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.kpi-line.kpi-expense .value')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.kpi-line.kpi-net .value')).toBeTruthy();
  });

  it('renders the year total as the KPI headline with the monthly average beneath', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1);
    await transactionService.create(acc.id!, incomeCat.id!, 2000, new Date(`${year}-02-15`), 2);
    await transactionService.create(acc.id!, expenseCat.id!, 500, new Date(`${year}-01-15`), 1);

    await component.ngOnInit();
    fixture.detectChanges();

    const incomeValue = fixture.nativeElement.querySelector('.kpi-line.kpi-income .value');
    expect(incomeValue.textContent).toContain(component.formatMoney(5000));

    const incomeSecondary = fixture.nativeElement.querySelector('.kpi-line.kpi-income .secondary');
    expect(incomeSecondary.textContent).toContain('AVG');
    expect(incomeSecondary.textContent).toContain(component.formatMoney(2500));

    const netValue = fixture.nativeElement.querySelector('.kpi-line.kpi-net .value');
    expect(netValue.textContent).toContain(component.formatMoney(4500));
  });

  it('shows the KPI empty state, not the ledger, when the Scope has no movements', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.kpi-ledger')).toBeNull();
    const empty = fixture.nativeElement.querySelector('.kpi-card .empty-state');
    expect(empty).toBeTruthy();
    expect(empty.textContent).toContain(String(getCurrentYear()));
  });

  it('keeps the KPI scope label in sync when the Scope changes', async () => {
    await seedIncome(getCurrentPeriod());
    const previousYear = getCurrentYear() - 1;
    await seedIncome(1, previousYear);
    await component.ngOnInit();
    fixture.detectChanges();
    component.onScopeChange(scopeOf(1, previousYear, 3, previousYear));
    fixture.detectChanges();

    const scope = fixture.nativeElement.querySelector('.kpi-scope');
    expect(scope.textContent).toContain(String(previousYear));
    expect(scope.textContent).toContain('JAN–MAR');
  });

  it('states a one-Period KPI scope by its single month', async () => {
    await seedIncome(3, 2024);
    await component.ngOnInit();
    component.onScopeChange(scopeOf(3, 2024));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.kpi-scope').textContent.trim()).toBe('2024 · MAR');
  });

  it('states a KPI scope across a year boundary with both years', async () => {
    await seedIncome(12, 2024);
    await component.ngOnInit();
    component.onScopeChange(scopeOf(11, 2024, 1, 2025));
    fixture.detectChanges();

    const scope = fixture.nativeElement.querySelector('.kpi-scope');
    expect(scope.textContent.trim()).toBe('NOV 2024–JAN 2025');
  });

  it('associates each KPI label, value and average in one ledger definition list', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();

    const ledger = fixture.nativeElement.querySelector('dl.kpi-ledger');
    expect(ledger).toBeTruthy();

    const incomeLine = ledger.querySelector('.kpi-line.kpi-income');
    expect(incomeLine.querySelector('dt').textContent).toContain('Income');
    expect(incomeLine.querySelector('dd .value').textContent).toContain(
      component.formatMoney(component.report().kpis.totals.income),
    );
    expect(incomeLine.querySelector('dd .secondary').textContent).toContain('AVG');
  });

  it('hides the savings rate when there is no income', async () => {
    await component.ngOnInit();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.kpi-savings')).toBeNull();
  });

  it('shows the savings rate as the ledger footer line when there is income', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.kpi-savings .savings-rate')).toBeTruthy();
  });

  it('should switch the Scope via the preset select', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const year = getCurrentYear();
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();

    const presetSelect = fixture.nativeElement.querySelector('select[aria-label="Scope preset"]') as HTMLSelectElement;
    const flush = () => new Promise<void>(resolve => setTimeout(resolve, 10));

    presetSelect.selectedIndex = Array.from(presetSelect.options).findIndex(
      o => o.textContent?.trim() === 'Whole year',
    );
    presetSelect.dispatchEvent(new Event('change'));
    await flush();
    fixture.detectChanges();

    expect(component.scope()).toEqual(scopeOf(1, year, 12, year));
    expect(component.report().kpis.totals.income).toBe(3000);
    expect(component.report().kpis.totals.expenses).toBe(0);
    expect(component.report().kpis.totals.net).toBe(3000);
  });

  it('should open the select on Year to date', async () => {
    await seedIncome(1, 2016);
    await component.ngOnInit();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const presetSelect = fixture.nativeElement.querySelector('select[aria-label="Scope preset"]') as HTMLSelectElement;
    expect(presetSelect.options[presetSelect.selectedIndex].textContent?.trim()).toBe('Year to date');
  });
});

describe('DashboardComponent - page header, scope control and restyled cards', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;
  let networkService: NetworkService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
    networkService = TestBed.inject(NetworkService);
  });

  function cardByHeading(text: string): HTMLElement | null {
    const headings = Array.from(
      fixture.nativeElement.querySelectorAll('h2') as NodeListOf<HTMLElement>,
    );
    const heading = headings.find(h => h.textContent?.includes(text));
    return heading ? (heading.closest('section') as HTMLElement | null) : null;
  }

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });


  it('renders the display headline with its subtitle', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const h1 = fixture.nativeElement.querySelector('.page-header h1');
    expect(h1).toBeTruthy();
    expect(h1.textContent.trim()).toBe('Stats');

    const subtitle = fixture.nativeElement.querySelector('.page-header .subtitle');
    expect(subtitle.textContent.trim()).toBe('Your totals, averages and balances at a glance.');
  });

  it('keeps accessible names on the preset and the From and To selects', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('select[aria-label="Scope preset"]')).toBeTruthy();
    const preset = fixture.nativeElement.querySelector('select[aria-label="Scope preset"]') as HTMLSelectElement;
    preset.selectedIndex = preset.options.length - 1; /* Custom */
    preset.dispatchEvent(new Event('change'));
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

  it('refreshes averages when the Scope changes, following the covered Periods', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1);
    await transactionService.create(acc.id!, incomeCat.id!, 6000, new Date(`${year}-02-15`), 2);

    await component.ngOnInit();
    component.onScopeChange(scopeOf(1, year));
    expect(component.report().kpis.averages.income).toBe(3000);

    component.onScopeChange(scopeOf(1, year, 2, year));
    expect(component.report().kpis.averages.income).toBe(4500);
  });

  it('renders category totals as pure CSS horizontal bars', async () => {
    const acc = await accountService.create('Cash', 'EUR', 100000);
    const food = await categoryService.create('Food', 'expense');
    const rent = await categoryService.create('Rent', 'expense');
    const period = getCurrentPeriod();

    await transactionService.create(acc.id!, rent.id!, 1500, new Date(), period);
    await transactionService.create(acc.id!, food.id!, 500, new Date(), period);

    await component.ngOnInit();
    fixture.detectChanges();

    const tracks = fixture.nativeElement.querySelectorAll('.category-bar-row .bar-track');
    const fills = fixture.nativeElement.querySelectorAll('.category-bar-row .bar-fill');
    expect(tracks.length).toBe(2);
    expect(fills.length).toBe(2);

    // Largest category first, bar at 100%; the second at its relative share.
    expect(fills[0].style.width).toBe('100%');
    expect(Number.parseFloat(fills[1].style.width)).toBeCloseTo(33.33, 1);

    // No chart dependency: bars are plain divs.
    expect(fixture.nativeElement.querySelector('canvas')).toBeNull();
  });

  it('splits a category bar into cash-paid and credit-paid segments', async () => {
    const cash = await accountService.create('Cash', 'EUR', 0);
    const card = await accountService.createCard({ name: 'Visa', currency: 'EUR' });
    const food = await categoryService.create('Food', 'expense');
    const period = getCurrentPeriod();
    await transactionService.create(cash.id!, food.id!, 200, new Date(), period);
    await transactionService.create(card.id!, food.id!, 600, new Date(), period);

    await component.ngOnInit();
    fixture.detectChanges();

    const cashSegment = fixture.nativeElement.querySelector(
      '.category-bar-row .bar-segment.cash',
    ) as HTMLElement;
    const creditSegment = fixture.nativeElement.querySelector(
      '.category-bar-row .bar-segment.credit',
    ) as HTMLElement;
    expect(cashSegment).toBeTruthy();
    expect(creditSegment).toBeTruthy();
    expect(cashSegment.style.width).toBe('25%');
    expect(creditSegment.style.width).toBe('75%');

    const legend = fixture.nativeElement.querySelector('.spending-legend');
    expect(legend).toBeTruthy();
    expect(legend.textContent).toContain('cash');
    expect(legend.textContent).toContain('credit');
  });

  it('renders no credit segment for cash-only spending', async () => {
    const cash = await accountService.create('Cash', 'EUR', 0);
    const food = await categoryService.create('Food', 'expense');
    await transactionService.create(cash.id!, food.id!, 200, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.category-bar-row .bar-segment.cash')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.category-bar-row .bar-segment.credit')).toBeNull();
  });

  it('keeps the category card, showing the empty state, when the Period has no expenses', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const card = cardByHeading('Spending by Category');
    expect(card).toBeTruthy();
    expect(card!.querySelector('.category-bars')).toBeNull();
    const empty = card!.querySelector('.empty-state');
    expect(empty).toBeTruthy();
    expect(empty!.textContent).toContain(String(getCurrentYear()));
  });

  it('shows the empty state in the balances card when there are no accounts', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const card = cardByHeading('Account Balances');
    expect(card).toBeTruthy();
    expect(card!.querySelector('.balance-list')).toBeNull();
    const empty = card!.querySelector('.empty-state');
    expect(empty).toBeTruthy();
  });

  it('styles the Stats empty states with the shared empty-state pattern', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const css = Array.from(document.querySelectorAll('style'))
      .map(s => s.textContent ?? '')
      .join('\n');
    expect(css).toMatch(/\.empty-state[^{]*\{[^}]*border:\s*1px dashed var\(--outline\)/);
    expect(css).toMatch(/\.empty-state[^{]*\{[^}]*color:\s*var\(--on-surface-variant\)/);
  });

  it('shows negative account balances on error tiles', async () => {
    await accountService.create('Cash', 'EUR', 100000);
    const credit = await accountService.create('Credit Card', 'EUR', 0);
    const expenseCat = await categoryService.create('Card Spend', 'expense');
    await transactionService.create(credit.id!, expenseCat.id!, 124000, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();

    const rows = fixture.nativeElement.querySelectorAll('.balance-row');
    expect(rows.length).toBe(2);

    const negative = fixture.nativeElement.querySelectorAll('.balance-row.negative');
    expect(negative.length).toBe(1);
    expect(negative[0].querySelector('.balance-tile')).toBeTruthy();
    expect(negative[0].textContent).toContain('Credit Card');
    expect(component.report().balances.accounts.find(b => b.account.id === credit.id)!.balance).toBeLessThan(0);
  });

  it('keeps positive balances off the error tiles', async () => {
    await accountService.create('Cash', 'EUR', 100000);

    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.balance-row').length).toBe(1);
    expect(fixture.nativeElement.querySelector('.balance-row.negative')).toBeNull();
  });

  it('renders the conversion-failure warning on the error ramp when offline', async () => {
    await accountService.create('Cash', 'EUR', 100000);
    await accountService.create('USD Account', 'USD', 50000);
    networkService.isOnline.set(false);

    await component.ngOnInit();
    fixture.detectChanges();

    const warning = fixture.nativeElement.querySelector('.conversion-warning');
    expect(warning).toBeTruthy();
    expect(warning.textContent).toContain('EUR');
  });

  it('hides the conversion warning when every account is in base currency', async () => {
    await accountService.create('Cash', 'EUR', 100000);

    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.conversion-warning .alert')).toBeNull();
  });

  it('dismisses the conversion warning and keeps it hidden while the failure persists', async () => {
    await accountService.create('Cash', 'EUR', 100000);
    await accountService.create('USD Account', 'USD', 50000);
    networkService.isOnline.set(false);

    await component.ngOnInit();
    fixture.detectChanges();

    const dismiss = fixture.nativeElement.querySelector(
      '.conversion-warning .alert-dismiss',
    ) as HTMLButtonElement;
    expect(dismiss).toBeTruthy();
    dismiss.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.conversion-warning .alert')).toBeNull();
  });
});

describe('DashboardComponent - translations', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
  });

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });

  it('renders in Spanish when the active Language is Spanish', async () => {
    const acc = await TestBed.inject(AccountService).create('Cash', 'EUR', 100000);
    const cat = await TestBed.inject(CategoryService).create('Comida', 'expense');
    await TestBed.inject(TransactionService).create(acc.id!, cat.id!, 500, new Date(), getCurrentPeriod());

    await TestBed.inject(LanguageService).setLanguage('es');
    await component.ngOnInit();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Estadísticas');
    expect(text).toContain('Tus totales, medias y saldos de un vistazo.');
    expect(text).toContain('Gasto de');
    expect(text).toContain('Ingresos');
    expect(text).toContain('Gastos');
    expect(text).toContain('Neto');
    expect(text).toContain('MEDIA');
    expect(text).toContain('Saldo total de');
    expect(text).toContain('Saldos de cuentas de');
    expect(text).toContain('Año hasta la fecha');
    expect(fixture.nativeElement.querySelector('[aria-label="Ámbito predefinido"]')).toBeTruthy();
  });

  it('re-renders in Spanish immediately when the Language changes after render', async () => {
    await component.ngOnInit();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('h1')?.textContent?.trim()).toBe('Stats');

    await TestBed.inject(LanguageService).setLanguage('es');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('h1')?.textContent?.trim()).toBe('Estadísticas');
  });
});

describe('DashboardComponent - KPI row layout and mono weights', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
  });

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });

  async function renderWithData(): Promise<void> {
    const acc = await accountService.create('Cash', 'EUR', 100000);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');
    // Six-figure yearly total: "1.234.567,89 EUR" — the widest headline the
    // grid must absorb without widening the row.
    await transactionService.create(acc.id!, incomeCat.id!, 123456789, new Date(), getCurrentPeriod());
    await transactionService.create(acc.id!, expenseCat.id!, 500, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();
  }

  function compiledComponentCss(): string {
    return Array.from(document.querySelectorAll('style'))
      .map(s => s.textContent ?? '')
      .join('\n');
  }

  // jsdom does no layout, so the ledger alignment can't be asserted
  // geometrically; the compiled stylesheet declarations are the seam.
  it('right-aligns the KPI figures into one ledger column with directional stripes', async () => {
    await renderWithData();

    const css = compiledComponentCss();
    expect(css).toMatch(/\.figures[^{]*\{[^}]*text-align:\s*right/);
    expect(css).toMatch(/\.kpi-income[^{]*\{[^}]*border-left:\s*var\(--stripe-income\)/);
    expect(css).toMatch(/\.kpi-expense[^{]*\{[^}]*border-left:\s*var\(--stripe-expense\)/);
    expect(css).toMatch(/\.kpi-net[^{]*\{[^}]*border-left:\s*var\(--stripe-transfer\)/);
  });

  // The KPI ledger presents as the page's shared card (Background section
  // rhythm via the .card margin) with zero padding of its own: the stripes
  // touch the card edge and the rows carry the 1rem gutter instead. jsdom
  // does no layout, so the compiled declarations are the seam; --space-lg's
  // own value is asserted so the 24px section rhythm cannot silently drift.
  it('presents the KPI ledger as a shared card whose rows carry the 1rem gutter', async () => {
    await renderWithData();

    const tokens = readFileSync('src/styles.scss', 'utf-8');
    expect(tokens).toMatch(/--space-lg:\s*1\.5rem/);

    const css = compiledComponentCss();
    expect(css).toMatch(/\.card[^{]*\{[^}]*margin-bottom:\s*var\(--space-lg\)/);
    expect(css).toMatch(/\.card\.kpi-card[^{]*\{[^}]*padding:\s*0/);
    expect(css).toMatch(/\.kpi-line[^{]*\{[^}]*padding:\s*var\(--space-sm\)\s+var\(--space-md\)/);
  });

  it('renders every mono figure on Stats at the data spec weight (500, no faux bold)', async () => {
    await renderWithData();
    /* Year to date is one Period in January, which leaves the charts out (ADR 0030). */
    component.onScopeChange(scopeOf(1, getCurrentYear(), 12, getCurrentYear()));
    fixture.detectChanges();

    const figures = [
      '.kpi-line.kpi-income .value',
      '.kpi-line.kpi-expense .value',
      '.kpi-line.kpi-net .value',
      '.kpi-line .secondary',
      '.kpi-line.kpi-savings .savings-rate',
      '.stat .value',
      '.category-bar-row .cat-amount',
      '.net-chart-caption .value',
      '.balance-tile',
      '.balance-amount',
    ] as const;

    for (const selector of figures) {
      const el = fixture.nativeElement.querySelector(selector) as HTMLElement | null;
      expect(el, selector).toBeTruthy();
      expect(getComputedStyle(el!).fontWeight, selector).toBe('500');
    }
  });
});

describe('DashboardComponent - Net chart and balance strip (ADR 0030)', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;
  let languageService: LanguageService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
    languageService = TestBed.inject(LanguageService);
  });

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });

  function compiledComponentCss(): string {
    return Array.from(document.querySelectorAll('style'))
      .map(s => s.textContent ?? '')
      .join('\n');
  }

  async function seedMovement(period: number, amount = 3000): Promise<void> {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    await transactionService.create(
      acc.id!, incomeCat.id!, amount, new Date(), period, null, null, getCurrentYear(),
    );
  }

  /* Opens the screen on January through a To Period, December of the current
     year by default, so both charts cover January through that Period. */
  async function openOn(month = 12, year = getCurrentYear()): Promise<void> {
    await component.ngOnInit();
    component.onScopeChange(scopeOf(1, year, month, year));
  }

  function yearLabels(selector: string): { text: string; column: string; atEnd: boolean }[] {
    return Array.from(fixture.nativeElement.querySelectorAll(`${selector} span`) as NodeListOf<HTMLElement>)
      .map(label => ({
        text: label.textContent!.trim(),
        column: label.style.gridColumnStart,
        atEnd: label.classList.contains('at-end'),
      }));
  }

  function tracks(): NodeListOf<HTMLElement> {
    return fixture.nativeElement.querySelectorAll('.net-chart-track');
  }

  it('renders one track for each Period of the Scope', async () => {
    /* October is in both Scopes below: a Scope without movements draws no tracks. */
    await seedMovement(10);
    await openOn();
    fixture.detectChanges();
    expect(tracks().length).toBe(12);

    component.onScopeChange(scopeOf(10, getCurrentYear(), 12, getCurrentYear()));
    fixture.detectChanges();
    expect(tracks().length).toBe(3);
    expect(fixture.nativeElement.querySelectorAll('.balance-track').length).toBe(3);
  });

  it('leaves both charts out of a one-Period Scope, keeping the Total Balance figures', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    component.onScopeChange(scopeOf(getCurrentPeriod(), getCurrentYear()));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.net-chart-card')).toBeNull();
    const card = fixture.nativeElement.querySelector('.total-balance-card');
    expect(card.querySelector('.balance-strip')).toBeNull();
    expect(card.querySelector('.stat .value').textContent).toContain(component.formatMoney(3000));
  });

  it('sizes each plot to its Periods at the twelve-Period track width, scrolling inside its card', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    component.onScopeChange(scopeOf(1, getCurrentYear() - 1, 12, getCurrentYear()));
    fixture.detectChanges();

    for (const selector of ['.net-chart', '.balance-strip']) {
      const plot = fixture.nativeElement.querySelector(selector) as HTMLElement;
      expect(plot.style.getPropertyValue('--periods')).toBe('24');
      expect(plot.parentElement!.classList).toContain('chart-scroll');
    }
    const css = compiledComponentCss();
    expect(css).toMatch(/\.chart-scroll[^{]*\{[^}]*overflow-x:\s*auto/);
  });

  it('labels each January with its year on a row of its own when the Scope crosses a year boundary', async () => {
    const year = getCurrentYear();
    await seedMovement(1);
    await openOn();
    component.onScopeChange(scopeOf(11, year - 2, 2, year));
    fixture.detectChanges();

    for (const selector of ['.net-chart-years', '.balance-years']) {
      expect(yearLabels(selector)).toEqual([
        { text: String(year - 1), column: '3', atEnd: false },
        { text: String(year), column: '15', atEnd: false },
      ]);
    }
  });

  it('keeps a January in the last column inside the card', async () => {
    const year = getCurrentYear();
    await seedMovement(1);
    await openOn();
    component.onScopeChange(scopeOf(11, year - 1, 1, year));
    fixture.detectChanges();

    expect(yearLabels('.net-chart-years')).toEqual([{ text: String(year), column: '3', atEnd: true }]);
  });

  it('shows no year row for a Scope inside one year', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.net-chart-years')).toBeNull();
    expect(fixture.nativeElement.querySelector('.balance-years')).toBeNull();
  });

  it('renders three columns rising from the midline, only net crossing it', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1, null, null, year);
    await transactionService.create(acc.id!, expenseCat.id!, 1500, new Date(`${year}-02-15`), 2, null, null, year);
    await transactionService.create(acc.id!, incomeCat.id!, 1000, new Date(`${year}-03-15`), 3, null, null, year);
    await transactionService.create(acc.id!, expenseCat.id!, 3000, new Date(`${year}-03-15`), 3, null, null, year);

    await openOn();
    fixture.detectChanges();

    const [january, february, march] = Array.from(tracks());

    expect(january.querySelector('.income .cell-fill')).toBeTruthy();
    expect(january.querySelector('.expense .cell-fill')).toBeNull();
    expect(january.querySelector('.net .cell-fill.up')).toBeTruthy();

    expect(february.querySelector('.expense .cell-fill')).toBeTruthy();
    expect(february.querySelector('.net .cell-fill.down')).toBeTruthy();

    expect(march.querySelector('.net .cell-fill.down')).toBeTruthy();
  });

  it('scales columns against the year extremes with the zero line raised by the negative share', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1, null, null, year);
    await transactionService.create(acc.id!, expenseCat.id!, 1500, new Date(`${year}-02-15`), 2, null, null, year);
    await transactionService.create(acc.id!, incomeCat.id!, 1000, new Date(`${year}-03-15`), 3, null, null, year);
    await transactionService.create(acc.id!, expenseCat.id!, 3000, new Date(`${year}-03-15`), 3, null, null, year);

    await openOn();
    fixture.detectChanges();

    // Year extremes: up 3000 (peak income), down 2000 (March's overdrawn net).
    // The zero line rises to 40% of the track; up fills share the 60% above it,
    // the down fill takes the 40% below it.
    expect(component.netChartZeroPct()).toBe(40);
    const [january, february, march] = Array.from(tracks());
    expect((january.querySelector('.income .cell-fill') as HTMLElement).style.height).toBe('60%');
    expect((february.querySelector('.expense .cell-fill') as HTMLElement).style.height).toBe('30%');
    expect((march.querySelector('.net .cell-fill.down') as HTMLElement).style.height).toBe('40%');
  });

  it('pins the zero line to the bottom edge when every month is positive, giving the fills the full track', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1, null, null, year);

    await openOn();
    fixture.detectChanges();

    expect(component.netChartZeroPct()).toBe(0);
    const chart = fixture.nativeElement.querySelector('.net-chart') as HTMLElement;
    expect(chart.style.getPropertyValue('--zero-pct')).toBe('0%');
    const january = tracks()[0];
    expect((january.querySelector('.income .cell-fill') as HTMLElement).style.height).toBe('100%');
  });

  it('never grows Income or Expense columns below the zero line; only Net does', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 1000, new Date(`${year}-01-15`), 1, null, null, year);
    await transactionService.create(acc.id!, expenseCat.id!, 3000, new Date(`${year}-02-15`), 2, null, null, year);

    await openOn();
    fixture.detectChanges();

    const [january, february] = Array.from(tracks());
    expect(january.querySelector('.income .cell-fill.down')).toBeNull();
    expect(january.querySelector('.expense .cell-fill.down')).toBeNull();
    expect(february.querySelector('.expense .cell-fill.down')).toBeNull();
    expect(february.querySelector('.net .cell-fill.down')).toBeTruthy();
  });

  it('leaves zero-figure Periods visible as empty tracks', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1, null, null, year);

    await openOn();
    fixture.detectChanges();

    const emptyTrack = tracks()[6];
    expect(emptyTrack).toBeTruthy();
    expect(emptyTrack.querySelector('.cell-fill')).toBeNull();
  });

  it('colors the columns by direction and keeps Net ink at every sign', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const css = compiledComponentCss();
    expect(css).toMatch(/\.income[^{]*\.cell-fill[^{]*\{[^}]*background:\s*var\(--income\)/);
    expect(css).toMatch(/\.expense[^{]*\.cell-fill[^{]*\{[^}]*background:\s*var\(--error\)/);
    expect(css).toMatch(/\.net[^{]*\.cell-fill[^{]*\{[^}]*background:\s*var\(--on-surface\)/);
    expect(css).toMatch(/\.balance-fill[^{]*\{[^}]*background:\s*var\(--on-surface\)/);
  });

  it('paints the midline above the fills at the data-driven zero position in both graphs', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const css = compiledComponentCss();
    expect(css).toMatch(/\.net-chart-track[^{]*::before\s*\{[^}]*bottom:\s*var\(--zero-pct/);
    expect(css).toMatch(/\.balance-track[^{]*::before\s*\{[^}]*bottom:\s*var\(--zero-pct/);
    expect(css).toMatch(/\.cell-fill[^{]*\{[^}]*bottom:\s*var\(--zero-pct/);
  });

  it('builds both graphs from the same one-column-per-Period track grammar', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const css = compiledComponentCss();

    // One construction for both graphs: one equal column per Period, the same
    // shared gap — a single plot each, not a strip of ad-hoc tiles.
    for (const selector of ['net-chart-tracks', 'balance-tracks', 'net-chart-initials', 'balance-initials']) {
      const rule = css.match(new RegExp(`\\.${selector}[^{]*\\{([^}]*)\\}`))!;
      expect(rule[1]).toContain('repeat(var(--periods), minmax(0, 1fr))');
      expect(rule[1]).toContain('gap: var(--space-xs)');
    }

    // The tracks carry no borders: the month cells read as tiles separated
    // by the gap, not as one bordered plot.
    expect(css).not.toMatch(/\.net-chart-track[^{]*\{[^}]*border/);
    expect(css).not.toMatch(/\.balance-track[^{]*\{[^}]*border/);
  });

  it('keeps the size hierarchy between the two graphs', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const css = compiledComponentCss();
    expect(css).toMatch(/\.net-chart-track[^{]*\{[^}]*height:\s*7rem/);
    expect(css).toMatch(/\.balance-track[^{]*\{[^}]*height:\s*4\.5rem/);
  });

  it('draws the current-month ring as a layoutless ink outline on both graphs', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const css = compiledComponentCss();
    for (const selector of ['net-chart-track', 'balance-track']) {
      // Sass hoists the placeholder's `&.current` to the front of the
      // compiled compound selector.
      const rule = css.match(new RegExp(`\\.current\\.${selector}[^{]*\\{([^}]*)\\}`))!;
      // The ring paints at the track's edge without layout: no borders, the
      // outline at its default offset, so the fills keep their full width.
      expect(rule[1]).toContain('outline: 1px solid var(--on-surface)');
      expect(rule[1]).not.toMatch(/outline-offset/);
      expect(rule[1]).not.toMatch(/border/);
    }
  });

  it('drops the ring below 480px so the emphasized month keeps its fills visible, and emphasizes the label instead', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const css = compiledComponentCss();
    for (const selector of ['net-chart-track', 'balance-track']) {
      // On a ~22px track the ring leaves nothing to close around: the
      // outline goes and emphasis moves to the month label.
      expect(css).toMatch(
        new RegExp(`@media \\(max-width: 480px\\)[\\s\\S]*?\\.${selector}\\.current[^{]*\\{[^}]*outline:\\s*none`),
      );
    }
    // The label carries the mobile emphasis: bold ink.
    for (const selector of ['balance-initial', 'net-chart-initial']) {
      const rule = css.match(new RegExp(`\\.${selector}\\.current[^{]*\\{([^}]*)\\}`))!;
      expect(rule[1]).toContain('font-weight: bold');
    }
  });

  it('heads the Net chart with its Scope', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn(3);
    fixture.detectChanges();

    const heading = fixture.nativeElement.querySelector('.net-chart-card h2');
    expect(heading.textContent.trim()).toBe(`Net by Period · January – March ${getCurrentYear()}`);
  });

  it('emphasizes only the To Period', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const all = Array.from(tracks());
    expect(all[11].classList).toContain('current');
    for (const other of all.slice(0, 11)) {
      expect(other.classList).not.toContain('current');
    }
  });

  it('shows the zero state, not an empty block, when the scope year has no movements', async () => {
    await openOn();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.net-chart-tracks')).toBeNull();
    const zero = fixture.nativeElement.querySelector('.net-chart-zero');
    expect(zero).toBeTruthy();
    expect(zero.textContent).toContain(String(getCurrentYear()));
  });

  function balanceTracks(): NodeListOf<HTMLElement> {
    return fixture.nativeElement.querySelectorAll('.balance-track');
  }

  it('renders the balance strip inside the total balance card when the scope year has movements', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const card = fixture.nativeElement.querySelector('.total-balance-card');
    expect(card.querySelector('.balance-strip')).toBeTruthy();
    expect(balanceTracks().length).toBe(12);
    expect(card.querySelector('.balance-initials .balance-initial')).toBeTruthy();

    const list = card.querySelector('.balance-figures');
    expect(list).toBeTruthy();
    expect(list.classList).toContain('visually-hidden');

    const items = Array.from(list.querySelectorAll('li') as NodeListOf<HTMLLIElement>);
    expect(items.length).toBe(12);
    expect(items[getCurrentPeriod() - 1].textContent).toContain(
      languageService.monthName(getCurrentPeriod()),
    );
    expect(items[getCurrentPeriod() - 1].textContent).toContain(component.formatMoney(3000));
  });

  it('marks the scope Period on the strip and freezes the tail at the last known balance', async () => {
    const acc = await accountService.create('Cash', 'EUR', 1000);
    const incomeCat = await categoryService.create('Payroll', 'income');
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(), getCurrentPeriod());

    await openOn();
    fixture.detectChanges();

    const currentPeriod = getCurrentPeriod();
    const all = Array.from(balanceTracks());
    expect(all[11].classList).toContain('current');
    expect(all[0].classList).not.toContain('current');

    // No movements after the seed Period: every later track freezes at the
    // same balance — same fill height as the seed month.
    const currentFill = all[currentPeriod - 1].querySelector('.balance-fill') as HTMLElement;
    const decemberFill = all[11].querySelector('.balance-fill') as HTMLElement;
    expect(decemberFill).toBeTruthy();
    expect(decemberFill.style.height).toBe(currentFill.style.height);
  });

  it('renders the months after the last Movement absent, not solid black', async () => {
    await seedMovement(2);
    await openOn();
    fixture.detectChanges();

    const all = Array.from(balanceTracks());
    // Months 1-2 carry real Accumulated data: solid ink, no frozen mark.
    for (const track of all.slice(0, 2)) {
      expect(track.classList).not.toContain('frozen');
    }
    // Months 3-12 are the frozen tail: absent, no ink at all.
    for (const track of all.slice(2)) {
      expect(track.classList).toContain('frozen');
    }
    const lastSolid = all[1].querySelector('.balance-fill') as HTMLElement;
    const frozenFill = all[11].querySelector('.balance-fill') as HTMLElement;
    expect(frozenFill).toBeTruthy();
    expect(frozenFill.style.height).toBe(lastSolid.style.height);

    // The frozen fill renders with no ink at all: transparent, no outline —
    // the month reads as absent, its frozen value stays in the hidden
    // figure list.
    const css = compiledComponentCss();
    expect(css).toMatch(
      /\.balance-track\.frozen[^{]*\.balance-fill[^{]*\{[^}]*background:\s*transparent/,
    );
    expect(css).not.toMatch(
      /\.balance-track\.frozen[^{]*\.balance-fill[^{]*\{[^}]*outline/,
    );
  });

  it('still announces the frozen balance per Period in the hidden figure list', async () => {
    await seedMovement(2);
    await openOn();
    fixture.detectChanges();

    const items = Array.from(
      fixture.nativeElement.querySelectorAll('.balance-figures li'),
    ) as unknown as HTMLLIElement[];
    expect(items.length).toBe(12);
    expect(items[11].textContent).toContain(languageService.monthName(12));
    expect(items[11].textContent).toContain(component.formatMoney(3000));
  });

  it('grows an overdrawn month down from the zero line, in ink', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const expenseCat = await categoryService.create('Food', 'expense');
    await transactionService.create(acc.id!, expenseCat.id!, 500, new Date(), 2);

    await openOn();
    fixture.detectChanges();

    // January: zero balance, bare track. February: overdrawn, fills downward.
    // A never-positive year raises the line to the top edge: the negative
    // share is the whole track.
    const [january, february] = Array.from(balanceTracks());
    expect(january.querySelector('.balance-fill')).toBeNull();
    expect(component.balanceZeroPct()).toBe(100);
    const down = february.querySelector('.balance-fill.down') as HTMLElement;
    expect(down).toBeTruthy();
    expect(down.style.height).toBe('100%');
  });

  it('pins the strip zero line to the bottom edge when the year never goes negative', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    expect(component.balanceZeroPct()).toBe(0);
    const strip = fixture.nativeElement.querySelector('.balance-strip') as HTMLElement;
    expect(strip.style.getPropertyValue('--zero-pct')).toBe('0%');
    const fill = balanceTracks()[getCurrentPeriod() - 1].querySelector('.balance-fill.up') as HTMLElement;
    expect(fill.style.height).toBe('100%');
  });

  it('raises the strip zero line in proportion to the negative share of the year extremes', async () => {
    const acc = await accountService.create('Cash', 'EUR', 1000);
    const expenseCat = await categoryService.create('Food', 'expense');
    await transactionService.create(acc.id!, expenseCat.id!, 3000, new Date(), 2);

    await openOn();
    fixture.detectChanges();

    // January 1000, February -2000, tail frozen at -2000: up extreme 1000,
    // down extreme 2000 — the line sits at two thirds of the track, the
    // positive fill shares the third above it.
    expect(component.balanceZeroPct()).toBe(66.67);
    const [january, february] = Array.from(balanceTracks());
    expect((january.querySelector('.balance-fill.up') as HTMLElement).style.height).toBe('33.33%');
    expect((february.querySelector('.balance-fill.down') as HTMLElement).style.height).toBe('66.67%');
  });

  it('shows no balance strip, legend or figures when the scope year has no movements', async () => {
    await openOn();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.balance-strip')).toBeNull();
    expect(fixture.nativeElement.querySelector('.balance-legend')).toBeNull();
    expect(fixture.nativeElement.querySelector('.balance-figures')).toBeNull();
  });

  it('explains the strip convention with a one-line caps legend', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const legend = fixture.nativeElement.querySelector('.balance-legend');
    expect(legend).toBeTruthy();
    expect(legend.textContent).toContain('balance');

    const css = compiledComponentCss();
    expect(css).toMatch(/\.balance-legend[^{]*\{[^}]*text-transform:\s*uppercase/);
  });

  it('gives both legends readable leading for the wrapped two-line mobile render', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    // Caps labels are single-line at leading 1, but the legends wrap to two
    // lines at 375px — 1.0 leading fuses the rows into unreadable ink.
    // They carry the caption ramp's leading instead (asserted so the value
    // cannot silently drift to a tighter step).
    const tokens = readFileSync('src/styles.scss', 'utf-8');
    expect(tokens).toMatch(/--leading-caption:\s*1\.4/);

    const css = compiledComponentCss();
    for (const selector of ['net-chart-legend', 'balance-legend']) {
      expect(css).toMatch(
        new RegExp(`\\.${selector}[^{]*\\{[^}]*line-height:\\s*var\\(--leading-caption\\)`),
      );
    }
  });

  it('keeps the balance strip matching the total balance figure at the Scope Period', async () => {
    const acc = await accountService.create('Cash', 'EUR', 1000);
    const incomeCat = await categoryService.create('Payroll', 'income');
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(), getCurrentPeriod());

    await openOn();
    fixture.detectChanges();

    expect(component.report().balanceStrip.accumulated.at(-1)).toBe(
      component.report().balances.total,
    );
  });

  it('announces Income, Expenses and Net per Period in an accessible equivalent', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1, null, null, year);
    await transactionService.create(acc.id!, expenseCat.id!, 500, new Date(`${year}-02-15`), 2, null, null, year);

    await openOn();
    fixture.detectChanges();

    const list = fixture.nativeElement.querySelector('.net-chart-figures');
    expect(list).toBeTruthy();
    expect(list.classList).toContain('visually-hidden');

    const items = Array.from(list.querySelectorAll('li') as NodeListOf<HTMLLIElement>);
    expect(items.length).toBe(12);
    expect(items[0].textContent).toContain('January');
    expect(items[0].textContent).toContain(component.formatMoney(3000));
    expect(items[1].textContent).toContain('February');
    expect(items[1].textContent).toContain(component.formatMoney(-500));
  });

  it('shows the To Period\'s Net figure as a visible mono caption on the card', async () => {
    const toPeriod = 3;
    await seedMovement(toPeriod);
    await openOn(toPeriod);
    fixture.detectChanges();

    const caption = fixture.nativeElement.querySelector('.net-chart-caption');
    expect(caption).toBeTruthy();

    const value = caption.querySelector('.value');
    expect(value).toBeTruthy();
    expect(value.textContent).toContain(
      component.formatMoney(
        component.report().netChart.periods.find(o => o.month === toPeriod)!.net,
      ),
    );

    const label = caption.querySelector('.label');
    expect(label).toBeTruthy();
    expect(label.textContent).toContain(languageService.monthName(toPeriod));
  });

  it('keeps the caption figure in the mono data voice', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const css = compiledComponentCss();
    expect(css).toMatch(/\.net-chart-caption[^{]*\.value[^{]*\{[^}]*font-family:\s*var\(--font-data\)/);
    expect(css).toMatch(/\.net-chart-caption[^{]*\.value[^{]*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  });

  it('explains the color grammar with a one-line caps legend', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const legend = fixture.nativeElement.querySelector('.net-chart-legend');
    expect(legend).toBeTruthy();

    const css = compiledComponentCss();
    expect(css).toMatch(/\.net-chart-legend[^{]*\{[^}]*text-transform:\s*uppercase/);
  });

  it('keeps the decorative graph aria-hidden and the screen-reader figure list beside the caption', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const graph = fixture.nativeElement.querySelector('.net-chart');
    expect(graph).toBeTruthy();
    expect(graph.getAttribute('aria-hidden')).toBe('true');

    const list = fixture.nativeElement.querySelector('.net-chart-figures');
    expect(list).toBeTruthy();
    expect(list.classList).toContain('visually-hidden');
    expect(list.querySelectorAll('li').length).toBe(12);
  });

  it('follows the scope month: the caption figure updates when the Scope changes', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1, null, null, year);
    await transactionService.create(acc.id!, expenseCat.id!, 500, new Date(`${year}-02-15`), 2, null, null, year);

    await openOn();
    component.onScopeChange(scopeOf(12, year - 1, 1, year));
    fixture.detectChanges();

    let value = fixture.nativeElement.querySelector('.net-chart-caption .value');
    expect(value.textContent).toContain(component.formatMoney(3000));
    expect(fixture.nativeElement.querySelector('.net-chart-caption .label').textContent)
      .toContain(languageService.monthName(1));

    component.onScopeChange(scopeOf(1, year, 2, year));
    fixture.detectChanges();

    value = fixture.nativeElement.querySelector('.net-chart-caption .value');
    expect(value.textContent).toContain(component.formatMoney(-500));
    expect(fixture.nativeElement.querySelector('.net-chart-caption .label').textContent)
      .toContain(languageService.monthName(2));
  });

  it('shows no caption or legend in the zero state', async () => {
    await openOn();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.net-chart-tracks')).toBeNull();
    expect(fixture.nativeElement.querySelector('.net-chart-caption')).toBeNull();
    expect(fixture.nativeElement.querySelector('.net-chart-legend')).toBeNull();
  });

  it('anchors the Net chart scale: the tallest column and the deepest overdrawn figure are worth their figures', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1, null, null, year);
    await transactionService.create(acc.id!, expenseCat.id!, 500, new Date(`${year}-02-15`), 2, null, null, year);

    await openOn();
    fixture.detectChanges();

    // Year extremes: up 3000 (the tallest column), down 500 (February's
    // overdrawn net) — the anchor names both signed.
    const scale = fixture.nativeElement.querySelector('.net-chart-scale');
    expect(scale).toBeTruthy();
    expect(scale.textContent).toContain('Tallest column');
    expect(scale.textContent).toContain(component.formatMoney(3000));
    expect(scale.textContent).toContain('Deepest overdrawn');
    expect(scale.textContent).toContain(component.formatMoney(-500));

    const css = compiledComponentCss();
    expect(css).toMatch(/\.net-chart-scale[^{]*\{[^}]*text-transform:\s*uppercase/);
    expect(css).toMatch(/\.net-chart-scale[^{]*\.value[^{]*\{[^}]*font-family:\s*var\(--font-data\)/);
    expect(css).toMatch(/\.net-chart-scale[^{]*\.value[^{]*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  });

  it('anchors the Net chart scale floor at zero when no Period dips below the line', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const scale = fixture.nativeElement.querySelector('.net-chart-scale');
    expect(scale.textContent).toContain('Deepest overdrawn');
    expect(scale.textContent).toContain(component.formatMoney(0));
  });

  it('anchors the strip scale at the track top when the positive peak is the year max magnitude', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const scale = fixture.nativeElement.querySelector('.balance-scale');
    expect(scale).toBeTruthy();
    expect(scale.textContent).toContain('Track top');
    expect(scale.textContent).toContain(component.formatMoney(3000));

    const css = compiledComponentCss();
    expect(css).toMatch(/\.balance-scale[^{]*\{[^}]*text-transform:\s*uppercase/);
    expect(css).toMatch(/\.balance-scale[^{]*\.value[^{]*\{[^}]*font-family:\s*var\(--font-data\)/);
  });

  it('anchors the strip scale at the overdrawn cap, naming the max magnitude whatever its sign', async () => {
    const acc = await accountService.create('Cash', 'EUR', 1000);
    const expenseCat = await categoryService.create('Food', 'expense');
    await transactionService.create(acc.id!, expenseCat.id!, 3000, new Date(), 2);

    await openOn();
    fixture.detectChanges();

    // January 1000, February -2000, tail frozen at -2000: the year's max
    // magnitude is the overdrawn balance, so the anchor names it.
    const scale = fixture.nativeElement.querySelector('.balance-scale');
    expect(scale.textContent).toContain('Deepest overdrawn');
    expect(scale.textContent).toContain(component.formatMoney(-2000));
  });

  it('mirrors the Net chart caption under the strip: the Scope Period\'s Balance', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const expenseCat = await categoryService.create('Food', 'expense');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1, null, null, year);
    await transactionService.create(acc.id!, expenseCat.id!, 500, new Date(`${year}-02-15`), 2, null, null, year);

    await openOn();
    component.onScopeChange(scopeOf(1, year, 2, year));
    fixture.detectChanges();

    const caption = fixture.nativeElement.querySelector('.balance-caption');
    expect(caption).toBeTruthy();
    expect(caption.querySelector('.label').textContent).toContain(`February ${year} Balance`);
    expect(caption.querySelector('.value').textContent).toContain(component.formatMoney(2500));

    component.onScopeChange(scopeOf(12, year - 1, 1, year));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.balance-caption .label').textContent)
      .toContain(`January ${year} Balance`);
    expect(fixture.nativeElement.querySelector('.balance-caption .value').textContent)
      .toContain(component.formatMoney(3000));

    // The mirrored caption pairs with the Net chart caption's grammar: caps
    // label left, mono figure right.
    const css = compiledComponentCss();
    expect(css).toMatch(/\.balance-caption[^{]*\{[^}]*text-transform:\s*uppercase/);
    expect(css).toMatch(/\.balance-caption[^{]*\.value[^{]*\{[^}]*font-family:\s*var\(--font-data\)/);
    expect(css).toMatch(/\.balance-caption[^{]*\.value[^{]*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  });

  it('shows no scale anchors or strip caption in the zero state', async () => {
    await openOn();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.net-chart-scale')).toBeNull();
    expect(fixture.nativeElement.querySelector('.balance-scale')).toBeNull();
    expect(fixture.nativeElement.querySelector('.balance-caption')).toBeNull();
  });

  it('aligns the scale anchors with the caption grammar: label left, value right, one spacing rhythm', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const css = compiledComponentCss();

    // Each scale figure sits on a justified row: label left, value right —
    // the caption's own grammar.
    for (const selector of ['net-chart-scale', 'balance-scale']) {
      expect(css).toMatch(
        new RegExp(`\\.${selector}[^{]*\\.scale-line[^{]*\\{[^}]*justify-content:\\s*space-between`),
      );
    }

    // The graph-to-caption gap is one shared rhythm both graphs hand down;
    // no card carries its own spacing.
    expect(css).toMatch(/\.net-chart[^{]*\{[^}]*margin-bottom:\s*var\(--space-md\)/);
    expect(css).toMatch(/\.balance-strip[^{]*\{[^}]*margin-bottom:\s*var\(--space-md\)/);

    // The legends carry their own shared step below the footer lines — the
    // same margin on both cards, so the footers still pair.
    expect(css).toMatch(/\.net-chart-legend[^{]*\{[^}]*margin:\s*var\(--space-sm\)/);
    expect(css).toMatch(/\.balance-legend[^{]*\{[^}]*margin:\s*var\(--space-sm\)/);
  });

  it('takes month initials from the Language service, correct in both Languages', async () => {
    await seedMovement(getCurrentPeriod());
    await openOn();
    fixture.detectChanges();

    const readInitials = () =>
      Array.from(
        fixture.nativeElement.querySelectorAll('.net-chart-initial') as NodeListOf<HTMLElement>,
      ).map(el => el.textContent?.trim());

    expect(readInitials()).toEqual(['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']);

    await languageService.setLanguage('es');
    fixture.detectChanges();

    expect(readInitials()).toEqual(['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']);
  });

  it('charts the Scope Periods when the Scope changes', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const year = getCurrentYear();

    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date(`${year}-01-15`), 1, null, null, year);
    await transactionService.create(acc.id!, incomeCat.id!, 4000, new Date('2012-03-15'), 3, null, null, 2012);

    await openOn();
    component.onScopeChange(scopeOf(11, 2011, 3, 2012));

    const periods = component.report().netChart.periods;
    expect(periods.at(-1)).toMatchObject({ year: 2012, month: 3, net: 4000 });
    expect(periods[0]).toMatchObject({ year: 2011, month: 11 });
    expect(periods.find(o => o.year === 2012 && o.month === 1)!.net).toBe(0);
  });

  it('charts a Scope across a year boundary, emphasizing its To Period on both charts', async () => {
    const acc = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    await transactionService.create(acc.id!, incomeCat.id!, 3000, new Date('2024-12-15'), 12, null, null, 2024);
    await openOn();
    component.onScopeChange(scopeOf(11, 2024, 1, 2025));
    fixture.detectChanges();

    const initials = Array.from(
      fixture.nativeElement.querySelectorAll('.net-chart-initial') as NodeListOf<HTMLElement>,
    );
    expect(initials.map(el => el.textContent?.trim())).toEqual(
      ['N', 'D', 'J'],
    );
    const marked = [false, false, true];
    expect(initials.map(el => el.classList.contains('current'))).toEqual(marked);
    expect(Array.from(balanceTracks()).map(el => el.classList.contains('current'))).toEqual(marked);
  });
});

describe('DashboardComponent - conversion degradation warnings', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;
  let networkService: NetworkService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
    networkService = TestBed.inject(NetworkService);
  });

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });

  function mockRates(rate: number): void {
    const mockResponse = {
      ok: true,
      json: async () => [
        { base: 'EUR', quote: 'USD', date: '2026-01-15', rate },
      ],
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as Response);
  }

  it('surfaces the warning when an offline-captured foreign transaction has no stored conversion', async () => {
    const usd = await accountService.create('USD Account', 'USD', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const period = getCurrentPeriod();

    // Captured offline: no exchange rate, no base amount.
    await transactionService.create(usd.id!, incomeCat.id!, 100, new Date(), period);
    mockRates(1.08);

    await component.ngOnInit();
    fixture.detectChanges();

    const warning = fixture.nativeElement.querySelector('.conversion-warning .alert');
    expect(warning).toBeTruthy();
    expect(warning.textContent).toContain('EUR');
  });

  it('keeps the warning hidden when the unconverted transaction sits on a base-currency account', async () => {
    const eur = await accountService.create('Cash', 'EUR', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');

    await transactionService.create(eur.id!, incomeCat.id!, 100, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.conversion-warning .alert')).toBeNull();
  });

  it('completes yearly KPI sums from the stored exchange rate instead of warning', async () => {
    const usd = await accountService.create('USD Account', 'USD', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const period = getCurrentPeriod();

    // Stored at capture time: 100 USD at 1.08; base amount never persisted.
    await transactionService.create(usd.id!, incomeCat.id!, 100, new Date(), period, 1.08, null);
    mockRates(1.08);

    await component.ngOnInit();

    expect(component.report().kpis.totals.income).toBe(108);
    expect(component.report().degradation.unconvertedMovements).toBe(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.conversion-warning .alert')).toBeNull();
  });

  it('covers Period-end balances when the unconverted transaction predates the scope', async () => {
    const usd = await accountService.create('USD Account', 'USD', 0);
    const incomeCat = await categoryService.create('Payroll', 'income');

    // Prior year: reaches the Period-end total (cumulative) but is outside
    // the scope year, so only the at-or-before branch can flag it.
    await transactionService.create(usd.id!, incomeCat.id!, 100, new Date(), 1, null, null, getCurrentYear() - 2);
    mockRates(1.08);

    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.conversion-warning .alert')).toBeTruthy();
  });

  it('produces one warning, not a stack, when accounts are dropped and conversions are missing', async () => {
    const usd = await accountService.create('USD Account', 'USD', 50000);
    const incomeCat = await categoryService.create('Payroll', 'income');
    const period = getCurrentPeriod();

    await transactionService.create(usd.id!, incomeCat.id!, 100, new Date(), period);
    networkService.isOnline.set(false);

    await component.ngOnInit();
    fixture.detectChanges();

    const warnings = fixture.nativeElement.querySelectorAll('.conversion-warning');
    expect(warnings.length).toBe(1);

    const message = warnings[0].textContent;
    expect(message).toContain('EUR');
    expect(message).toContain('face amount');
  });

  it('renders the warning strip above the KPI row so it vouches for every figure', async () => {
    const usd = await accountService.create('USD Account', 'USD', 50000);
    networkService.isOnline.set(false);

    await component.ngOnInit();
    fixture.detectChanges();

    const dashboard = fixture.nativeElement.querySelector('.dashboard');
    const children = Array.from(dashboard.children) as HTMLElement[];
    const kpiIndex = children.findIndex(el => el.classList.contains('kpi-card'));
    const warningIndex = children.findIndex(el => el.classList.contains('conversion-warning'));

    expect(warningIndex).toBeGreaterThan(-1);
    expect(kpiIndex).toBeGreaterThan(-1);
    expect(warningIndex).toBeLessThan(kpiIndex);
  });
});

describe('DashboardComponent - data version refresh', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;
  let dataVersion: DataVersionService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    dataVersion = TestBed.inject(DataVersionService);

    await accountService.create('Cash', 'EUR', 100000);
    await component.ngOnInit();
    fixture.detectChanges();
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    await resetDb();
  });

  it('reloads accounts when the data version changes while mounted', async () => {
    expect(component.report().balances.accounts.map(b => b.account).some((a) => a.name === 'Bank')).toBe(false);

    await accountService.create('Bank', 'EUR', 0);

    dataVersion.bump();
    fixture.detectChanges();
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    fixture.detectChanges();

    expect(component.report().balances.accounts.map(b => b.account).some((a) => a.name === 'Bank')).toBe(true);
  });

  it('does not reload while the data version stays unchanged', async () => {
    await accountService.create('Bank', 'EUR', 0);
    fixture.detectChanges();
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    fixture.detectChanges();

    expect(component.report().balances.accounts.map(b => b.account).some((a) => a.name === 'Bank')).toBe(false);
  });
});

describe('DashboardComponent - Stats design-spec conformance', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
  });

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });

  function compiledComponentCss(): string {
    return Array.from(document.querySelectorAll('style'))
      .map(s => s.textContent ?? '')
      .join('\n');
  }

  // DESIGN.md Cards & Containers: white surface, 1px hard border, 1rem
  // horizontal padding. The KPI ledger is the one exception: the card's own
  // padding drops to 0 so the direction stripes touch its edge, and the rows
  // carry the 1rem horizontal gutter instead. jsdom does no layout, so the
  // compiled declaration is the seam; the token's own value is asserted so
  // the var cannot silently drift away from the spec.
  it('pads every Stats card to the 1rem design-spec padding', async () => {
    await component.ngOnInit();
    fixture.detectChanges();

    const tokens = readFileSync('src/styles.scss', 'utf-8');
    expect(tokens).toMatch(/--space-md:\s*1rem/);

    const css = compiledComponentCss();
    expect(css).toMatch(/\.card\.kpi-card[^{]*\{[^}]*padding:\s*0/);
    expect(css).toMatch(/\.kpi-line[^{]*\{[^}]*padding:\s*var\(--space-sm\)\s+var\(--space-md\)/);
    expect(css).toMatch(/\.card[^{]*\{[^}]*padding:\s*var\(--space-md\)/);
  });

  /* The mono tile is the row's single currency display; the amount renders
     the locale symbol (€/$) as part of the monetary figure. What must appear
     once is the currency code, so this counts code occurrences in the row. */
  it('shows each balance row its currency exactly once', async () => {
    await accountService.create('Cash', 'EUR', 100000);
    await accountService.create('Credit Card', 'EUR', 0);

    await component.ngOnInit();
    fixture.detectChanges();

    const rows = fixture.nativeElement.querySelectorAll('.balance-row');
    expect(rows.length).toBe(2);

    for (const row of rows) {
      const text = (row as HTMLElement).textContent ?? '';
      expect(text.split('EUR').length - 1, text).toBe(1);
    }
  });
});

/* Issue #166 — Stats: conditional debt total + card rows (ADR 0022). */
describe('DashboardComponent - conditional debt total and card rows', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let component: DashboardComponent;
  let accountService: AccountService;
  let categoryService: CategoryService;
  let transactionService: TransactionService;
  let transferService: TransferService;

  beforeEach(async () => {
    await resetDb();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    accountService = TestBed.inject(AccountService);
    categoryService = TestBed.inject(CategoryService);
    transactionService = TestBed.inject(TransactionService);
    transferService = TestBed.inject(TransferService);
  });

  afterEach(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
    await resetDb();
  });

  it('collapses to a single Total when no card balance is negative', async () => {
    await accountService.create('Checking', 'EUR', 100000);

    await component.ngOnInit();
    fixture.detectChanges();

    expect((component.report().balances.debt != null)).toBe(false);
    expect((component.report().balances.debt ?? 0)).toBe(0);
    expect(fixture.nativeElement.querySelector('.balance-ledger')).toBeNull();
    const stat = fixture.nativeElement.querySelector('.stat .value');
    expect(stat).toBeTruthy();
    expect(stat.textContent).toContain(component.formatMoney(100000));
  });

  it('keeps a single Total when the only card is overpaid', async () => {
    const cash = await accountService.create('Checking', 'EUR', 100000);
    await accountService.createCard({
      name: 'Visa',
      currency: 'EUR',
      initialBalance: 5000,
    });

    await component.ngOnInit();
    fixture.detectChanges();

    expect((component.report().balances.debt != null)).toBe(false);
    expect((component.report().balances.debt ?? 0)).toBe(0);
    expect(component.report().balances.total).toBe(105000);
    expect(fixture.nativeElement.querySelector('.balance-ledger')).toBeNull();
    const stat = fixture.nativeElement.querySelector('.stat .value');
    expect(stat).toBeTruthy();
    expect(stat.textContent).toContain(component.formatMoney(105000));
  });

  it('shows the three-figure total when a card balance is negative', async () => {
    const cash = await accountService.create('Checking', 'EUR', 100000);
    const expenseCat = await categoryService.create('Groceries', 'expense');
    const card = await accountService.createCard({ name: 'Visa', currency: 'EUR' });
    await transactionService.create(card.id!, expenseCat.id!, 25000, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();

    expect((component.report().balances.debt != null)).toBe(true);
    expect((component.report().balances.debt ?? 0)).toBe(25000);
    expect(component.report().balances.total).toBe(75000);
    expect(component.report().balances.totalWithoutDebt).toBe(100000);

    expect(fixture.nativeElement.querySelector('.stat')).toBeNull();
    const lines = fixture.nativeElement.querySelectorAll('.balance-line');
    expect(lines.length).toBe(3);
    expect(lines[0].classList).toContain('without-debt');
    expect(lines[1].classList).toContain('debt');
    expect(lines[2].classList).toContain('with-debt');

    const text = fixture.nativeElement.querySelector('.balance-ledger').textContent;
    expect(text).toContain('Total without debt');
    expect(text).toContain('Debt');
    expect(text).toContain('Total with debt');
    expect(text).toContain(component.formatMoney(100000));
    expect(text).toContain(component.formatMoney(25000));
    expect(text).toContain(component.formatMoney(75000));
  });

  it('groups cards after cash accounts in the balance list, each alphabetically', async () => {
    const cash = await accountService.create('Checking', 'EUR', 1000);
    await accountService.createCard({ name: 'Visa', currency: 'EUR' });
    await accountService.create('Savings', 'EUR', 2000);
    await accountService.createCard({ name: 'Master', currency: 'EUR' });

    await component.ngOnInit();
    fixture.detectChanges();

    const order = component.report().balances.accounts.map(b => b.account.name);
    expect(order).toEqual(['Checking', 'Savings', 'Master', 'Visa']);

    const rendered = Array.from(
      fixture.nativeElement.querySelectorAll('.balance-row .account-name') as NodeListOf<HTMLElement>,
    ).map(el => el.textContent?.trim());
    expect(rendered).toEqual(order);
  });

  it('shows "used X of limit" on card rows carrying a Limit', async () => {
    const cash = await accountService.create('Checking', 'EUR', 100000);
    const expenseCat = await categoryService.create('Groceries', 'expense');
    const card = await accountService.createCard({
      name: 'Visa',
      currency: 'EUR',
      limit: 50000,
    });
    await transactionService.create(card.id!, expenseCat.id!, 25000, new Date(), getCurrentPeriod());

    await component.ngOnInit();
    fixture.detectChanges();

    const row = Array.from(
      fixture.nativeElement.querySelectorAll('.balance-row') as NodeListOf<HTMLElement>,
    ).find(r => r.textContent?.includes('Visa'))!;
    const caption = row.querySelector('.account-caption');
    expect(caption).toBeTruthy();
    expect(caption!.textContent).toContain('Used');
    expect(caption!.textContent).toContain(component.formatAccountBalance(25000, 'EUR'));
    expect(caption!.textContent).toContain(component.formatAccountBalance(50000, 'EUR'));
  });

  it('omits the used-of-limit caption on cards without a Limit', async () => {
    const cash = await accountService.create('Checking', 'EUR', 100000);
    await accountService.createCard({ name: 'Visa', currency: 'EUR' });

    await component.ngOnInit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.account-caption')).toBeNull();
  });

});

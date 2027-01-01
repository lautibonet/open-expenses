import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TransferFormComponent, TransferDraft } from './transfer-form.component';
import { ExchangeRateService } from '../../../core/services/exchange-rate.service';
import { TransferService } from '../../../core/services/transfer.service';
import { ProfileService } from '../../../core/services/profile.service';
import { LanguageService } from '../../../core/services/language.service';
import { db } from '../../../core/db/database';
import { Account } from '../../../core/models/account.model';
import { Transfer } from '../../../core/models/transfer.model';
import { getCurrentPeriod, getCurrentYear } from '../../../core/types/period.type';
import { todayLocalISO } from '../../../core/format/local-date';
import { rendered, resetDb } from '../../../../testing/component-testing';

describe('TransferFormComponent', () => {
  let fixture: ComponentFixture<TransferFormComponent>;
  let component: TransferFormComponent;
  let transferService: TransferService;
  let exchangeRateService: { getRate: ReturnType<typeof vi.fn> };
  let eurAccountId: number;
  let eur2AccountId: number;
  let usdAccountId: number;

  beforeEach(async () => {
    await resetDb();

    exchangeRateService = {
      getRate: vi
        .fn()
        .mockResolvedValue({ rate: 1.08, from: 'USD', to: 'EUR', date: '2026-08-26' }),
    };

    await TestBed.configureTestingModule({
      imports: [TransferFormComponent],
      providers: [{ provide: ExchangeRateService, useValue: exchangeRateService }],
    }).compileComponents();

    transferService = TestBed.inject(TransferService);

    const eur = await db.accounts.add({
      name: 'Cash',
      currency: 'EUR',
      initialBalance: 100000,
      active: true,
      kind: 'cash',
      createdAt: new Date(),
    });
    eurAccountId = eur;
    const eur2 = await db.accounts.add({
      name: 'Card',
      currency: 'EUR',
      initialBalance: 50000,
      active: true,
      kind: 'cash',
      createdAt: new Date(),
    });
    eur2AccountId = eur2;
    const usd = await db.accounts.add({
      name: 'Dollars',
      currency: 'USD',
      initialBalance: 1000,
      active: true,
      kind: 'cash',
      createdAt: new Date(),
    });
    usdAccountId = usd;

    fixture = TestBed.createComponent(TransferFormComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('accounts', await db.accounts.toArray());
  });

  afterEach(async () => {
    fixture.destroy();
    // The LanguageService is a worker-wide singleton: reset it so a Spanish
    // assertion here never leaks into later spec files.
    await TestBed.inject(LanguageService).setLanguage('en');
    await resetDb();
    vi.restoreAllMocks();
  });

  function rateSection(): Element | null {
    return fixture.nativeElement.querySelector('.exchange-rate-section');
  }

  function rateApplied(rate: number): Promise<void> {
    return rendered(fixture, () => expect(component.form().exchangeRate).toBe(rate));
  }

  function transferPrefilled(transfer: Transfer): Promise<void> {
    return rendered(fixture, () => expect(component.editingId()).toBe(transfer.id));
  }

  describe('fields and defaults', () => {
    it('renders the full form with a New Transfer heading', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      const el = fixture.nativeElement;
      expect(el.querySelector('h3').textContent).toContain('New Transfer');
      expect(el.querySelector('input[type="number"]')).toBeTruthy();
      expect(el.querySelector('input[type="date"]')).toBeTruthy();
      expect(el.querySelector('input[type="text"]')).toBeTruthy();
      expect(el.querySelectorAll('select').length).toBe(4);
    });

    function accountSelect(name: 'sourceAccount' | 'destAccount'): HTMLSelectElement {
      return fixture.nativeElement.querySelector(`select[name="${name}"]`);
    }

    function groups(name: 'sourceAccount' | 'destAccount'): string[][] {
      return Array.from(accountSelect(name).querySelectorAll('optgroup')).map((g) => [
        g.label,
        ...Array.from(g.querySelectorAll('option')).map((o) => o.textContent!.trim()),
      ]);
    }

    async function render(): Promise<void> {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it('groups the accounts by currency, on both sides', async () => {
      await render();

      expect(groups('sourceAccount')).toEqual([['EUR', 'Card', 'Cash'], ['USD', 'Dollars']]);
      expect(groups('destAccount')).toEqual([['EUR', 'Card', 'Cash'], ['USD', 'Dollars']]);
    });

    it('keeps the currency heading when the destinations are down to one currency', async () => {
      await render();
      component.onSourceChange(usdAccountId);
      await render();

      expect(groups('destAccount')).toEqual([['EUR', 'Card', 'Cash']]);
    });

    it('starts on a placeholder for both accounts and blocks Save until both are chosen', async () => {
      await render();
      const shown = (name: 'sourceAccount' | 'destAccount') =>
        accountSelect(name).selectedOptions[0]?.textContent!.trim();

      expect(shown('sourceAccount')).toBe('Choose an account');
      expect(shown('destAccount')).toBe('Choose an account');
      expect(accountSelect('sourceAccount').selectedOptions[0].disabled).toBe(true);

      component.onSourceAmountChange(10);
      expect(component.canSubmit()).toBe(false);
      expect(component.disabledReason()).toBe('Choose two accounts.');

      accountSelect('sourceAccount').value = String(eurAccountId);
      accountSelect('sourceAccount').dispatchEvent(new Event('change'));
      await render();
      expect(shown('sourceAccount')).toBe('Cash');
      expect(component.canSubmit()).toBe(false);

      accountSelect('destAccount').value = String(eur2AccountId);
      accountSelect('destAccount').dispatchEvent(new Event('change'));
      await render();
      expect(shown('destAccount')).toBe('Card');
      expect(component.canSubmit()).toBe(true);
    });

    it('returns the destination to the placeholder when the source takes its account', async () => {
      await render();
      component.onSourceChange(eurAccountId);
      component.onDestChange(eur2AccountId);
      await render();
      component.onSourceChange(eur2AccountId);
      await render();

      expect(accountSelect('destAccount').selectedOptions[0]?.textContent!.trim()).toBe('Choose an account');
    });

    it('names the currency in the amount label only once a source is chosen', async () => {
      await render();
      const label = () => fixture.nativeElement.querySelector('input[name="sourceAmount"]').getAttribute('aria-label');
      expect(label()).toBe('Amount');

      component.onSourceChange(usdAccountId);
      await render();
      expect(label()).toBe('Amount (USD)');
    });

    it('defaults to a blank route and today as period', async () => {
      await component.ngOnInit();

      const f = component.form();
      expect(f.sourceAccountId).toBe(0);
      expect(f.destAccountId).toBe(0);
      expect(f.date).toBe(todayLocalISO());
      expect(f.period).toBe(getCurrentPeriod());
      expect(f.year).toBe(getCurrentYear());
      expect(f.sourceAmount).toBeNull();
    });

    it('excludes the source account from the destination options', async () => {
      await component.ngOnInit();
      component.onSourceChange(usdAccountId);

      const filtered = component.filteredDestinationAccounts();
      expect(filtered.find((a) => a.id === usdAccountId)).toBeUndefined();
      expect(filtered.length).toBe(2);
    });

    it('shows every account as a destination while no source is chosen', async () => {
      await component.ngOnInit();
      component.onSourceChange(0);

      expect(component.filteredDestinationAccounts().length).toBe(3);
    });

    it('resets the destination when the source changes to match it', async () => {
      await component.ngOnInit();
      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId }));

      component.onSourceChange(eurAccountId);

      expect(component.form().sourceAccountId).toBe(eurAccountId);
      expect(component.form().destAccountId).not.toBe(eurAccountId);
    });

    it('keeps the destination when the source changes to a different account', async () => {
      await component.ngOnInit();
      component.onSourceChange(eurAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eur2AccountId }));

      component.onSourceChange(usdAccountId);

      expect(component.form().destAccountId).toBe(eur2AccountId);
    });

    it('re-derives the period and year when the date changes', async () => {
      await component.ngOnInit();

      component.onDateChange('2025-12-22');
      expect(component.form().period).toBe(12);
      expect(component.form().year).toBe(2025);

      component.onDateChange('2026-03-10');
      expect(component.form().period).toBe(3);
      expect(component.form().year).toBe(2026);
    });

    it('keeps a manually overridden period and year after the date derivation', async () => {
      await component.ngOnInit();

      component.onDateChange('2026-03-10');
      component.form.update((f) => ({ ...f, period: 1, year: 2024 }));

      expect(component.form().period).toBe(1);
      expect(component.form().year).toBe(2024);
    });
  });

  describe('year choices', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 18) });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function yearSelect(): HTMLSelectElement {
      return fixture.nativeElement.querySelector('select[name="year"]');
    }

    it('saves a December transfer to the January Period of next year', async () => {
      await component.ngOnInit();
      component.onDateChange('2026-12-18');
      component.onSourceChange(eurAccountId);
      component.form.update((f) => ({
        ...f,
        destAccountId: eur2AccountId,
        sourceAmount: 500,
        period: 1,
      }));
      fixture.detectChanges();
      await fixture.whenStable();

      yearSelect().value = '2027';
      yearSelect().dispatchEvent(new Event('change'));
      await component.onSubmit();

      const [saved] = await transferService.getAll();
      expect([saved.period, saved.year]).toEqual([1, 2027]);
      expect([saved.date.getFullYear(), saved.date.getMonth() + 1, saved.date.getDate()]).toEqual([2026, 12, 18]);
    });

    it('shows a year outside the usual choices when the date falls in it', async () => {
      await component.ngOnInit();
      component.onDateChange('2012-03-05');
      fixture.detectChanges();
      await fixture.whenStable();

      expect(yearSelect().value).toBe('2012');
    });
  });

  describe('exchange rate', () => {
    it('fetches the rate for a cross-currency pair and computes the destination amount', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId }));
      component.onDateChange('2026-08-20');
      fixture.detectChanges();
      await rateApplied(1.08);

      expect(exchangeRateService.getRate).toHaveBeenCalledWith('USD', 'EUR', '2026-08-20');
      expect(component.form().exchangeRate).toBe(1.08);

      component.onSourceAmountChange(250);
      expect(component.form().destinationAmount).toBe(270);
    });

    it('re-fetches the rate when the transfer date changes', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId }));
      component.onDateChange('2026-08-20');
      fixture.detectChanges();
      await rateApplied(1.08);
      expect(component.form().exchangeRate).toBe(1.08);

      exchangeRateService.getRate.mockResolvedValueOnce({
        rate: 1.12,
        from: 'USD',
        to: 'EUR',
        date: '2026-01-15',
      });

      component.onDateChange('2026-01-15');
      fixture.detectChanges();
      await rateApplied(1.12);

      expect(exchangeRateService.getRate).toHaveBeenCalledWith('USD', 'EUR', '2026-01-15');
      expect(component.form().exchangeRate).toBe(1.12);
    });

    it('fetches no rate when source and destination share a currency', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(eur2AccountId);
      component.onDestChange(eurAccountId);
      fixture.detectChanges();

      expect(exchangeRateService.getRate).not.toHaveBeenCalled();
      expect(component.form().exchangeRate).toBe(1);
      expect(rateSection()).toBeNull();

      // The next pair does fetch, and its rate is the only one ever asked for.
      component.onSourceChange(usdAccountId);
      await rateApplied(1.08);
      expect(exchangeRateService.getRate).toHaveBeenCalledTimes(1);
    });

    it('drops the rate when the pair changes to a shared currency', async () => {
      fixture.detectChanges();
      component.onSourceChange(usdAccountId);
      component.onDestChange(eurAccountId);
      component.onSourceAmountChange(100);
      fixture.detectChanges();
      await rateApplied(1.08);
      expect(component.form().destinationAmount).toBe(108);

      component.onSourceChange(eur2AccountId);
      fixture.detectChanges();
      await rateApplied(1);

      expect(component.form().exchangeRate).toBe(1);
      expect(component.form().destinationAmount).toBe(100);
    });

    it('ignores a rate that arrives after the pair changed to a shared currency', async () => {
      let resolveRate!: (value: unknown) => void;
      exchangeRateService.getRate.mockReturnValueOnce(new Promise((resolve) => (resolveRate = resolve)));
      fixture.detectChanges();
      component.onSourceChange(usdAccountId);
      component.onDestChange(eurAccountId);
      component.onSourceAmountChange(100);
      fixture.detectChanges();

      component.onSourceChange(eur2AccountId);
      fixture.detectChanges();
      resolveRate({ rate: 1.08, from: 'USD', to: 'EUR', date: '2026-08-26' });
      // The late rate has reached the form, which must not apply it.
      await rendered(fixture, () => expect(component.rateState().rate).toBe(1.08));

      expect(component.form().exchangeRate).toBe(1);
      expect(component.form().destinationAmount).toBe(100);
    });

    it('keeps the stored rate when editing a transfer whose account is deactivated', async () => {
      const transfer = await transferService.create(
        usdAccountId, eurAccountId, 100, new Date(2026, 7, 20), 8, '', 1.2, 2026,
      );
      fixture.componentRef.setInput(
        'accounts',
        (await db.accounts.toArray()).filter((a) => a.id !== usdAccountId),
      );
      fixture.detectChanges();
      const wellAnswer = vi.spyOn(component, 'onWellStateChange');
      fixture.componentRef.setInput('editTransfer', transfer);
      await transferPrefilled(transfer);
      // The well answers the prefilled pair, and the form must not take its rate.
      await rendered(fixture, () =>
        expect(wellAnswer).toHaveBeenLastCalledWith(expect.objectContaining({ loading: false })),
      );

      expect(exchangeRateService.getRate).not.toHaveBeenCalled();
      expect(component.form().exchangeRate).toBe(1.2);
    });

    it('recomputes the destination amount from a manually overridden rate', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId }));
      component.onDateChange('2026-08-20');
      fixture.detectChanges();
      await rateApplied(1.08);

      component.form.update((f) => ({ ...f, exchangeRate: 1.15 }));
      component.onSourceAmountChange(200);

      expect(component.form().destinationAmount).toBe(230);
    });

    it('shows the suggested rate text for a cross-currency pair', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId }));
      component.onDateChange('2026-08-20');
      fixture.detectChanges();
      await rateApplied(1.08);

      const rateText = fixture.nativeElement.querySelector('.rate-source');
      expect(rateText).toBeTruthy();
      expect(rateText.textContent).toContain('1 USD');
      expect(rateText.textContent).toContain('1.08');
      expect(rateText.textContent).toContain('EUR');
    });

    it('keeps the suggested rate text and date when a rate is typed manually', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId }));
      component.onDateChange('2026-08-20');
      fixture.detectChanges();
      await rateApplied(1.08);

      const el = fixture.nativeElement;
      const before = el.querySelector('.rate-source').textContent;

      const rateInput = el.querySelector('input[name="rate"]') as HTMLInputElement;
      rateInput.value = '1.2';
      rateInput.dispatchEvent(new Event('input'));
      fixture.detectChanges();

      expect(component.form().exchangeRate).toBe(1.2);
      expect(el.querySelector('.rate-source').textContent).toBe(before);
    });

    it('updates the suggested rate text when the transfer date changes', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId }));
      component.onDateChange('2026-08-20');
      fixture.detectChanges();
      await rateApplied(1.08);

      exchangeRateService.getRate.mockResolvedValueOnce({
        rate: 1.14,
        from: 'USD',
        to: 'EUR',
        date: '2026-02-01',
      });
      component.onDateChange('2026-02-01');
      fixture.detectChanges();
      await rateApplied(1.14);

      const rateText = fixture.nativeElement.querySelector('.rate-source');
      expect(rateText.textContent).toContain('1.14');
      expect(rateText.textContent).toContain('2026-02-01');
    });

    it('shows one Exchange Rate heading without a visible pair label on the rate input', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId }));
      fixture.detectChanges();
      await rateApplied(1.08);

      const el = fixture.nativeElement;
      const section = el.querySelector('.exchange-rate-section');
      const headings = section.querySelectorAll('h4');
      expect(headings.length).toBe(1);
      expect(headings[0].textContent).toContain('Exchange Rate');
      expect(section.textContent).not.toContain('Exchange Rate (USD → EUR)');
      const rateInput = el.querySelector('input[name="rate"]') as HTMLInputElement;
      expect(rateInput.getAttribute('aria-label')).toBe('Exchange rate');
    });

    it('gates the save on the rate fetch and states why', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId, sourceAmount: 100 }));
      component.rateState.set({ loading: true, error: '', rate: null, date: '' });

      expect(component.canSubmit()).toBe(false);
      expect(component.disabledReason()).toBe('The exchange rate is still loading.');
    });
  });

  describe('editing', () => {
    it('opens prefilled when an existing transfer is set for edit', async () => {
      const t = await transferService.create(
        eurAccountId,
        eur2AccountId,
        500,
        new Date('2025-12-22'),
        1,
        'savings',
        1,
        2026,
      );
      fixture.componentRef.setInput('editTransfer', t);
      await transferPrefilled(t);

      expect(component.editingId()).toBe(t.id);
      expect(component.form().sourceAccountId).toBe(eurAccountId);
      expect(component.form().destAccountId).toBe(eur2AccountId);
      expect(component.form().sourceAmount).toBe(500);
      expect(component.form().note).toBe('savings');
      expect(component.form().year).toBe(2026);
      expect(fixture.nativeElement.querySelector('h3').textContent).toContain('Edit Transfer');
    });

    it('seeds the well with the stored rate for a cross-currency edit without fetching', async () => {
      const t = await transferService.create(
        usdAccountId,
        eurAccountId,
        100,
        new Date('2025-12-22'),
        1,
        'abroad',
        1.05,
      );
      fixture.componentRef.setInput('editTransfer', t);
      // A fetch would show here as a loading state.
      await rendered(fixture, () =>
        expect(component.rateState()).toMatchObject({ loading: false, rate: 1.05 }),
      );

      expect(component.form().exchangeRate).toBe(1.05);
      expect(exchangeRateService.getRate).not.toHaveBeenCalled();
      expect(rateSection()).toBeTruthy();
    });

    it('shows no exchange-rate section for a same-currency edit', async () => {
      const t = await transferService.create(
        eurAccountId,
        eur2AccountId,
        500,
        new Date('2025-12-22'),
        1,
        'savings',
      );
      fixture.componentRef.setInput('editTransfer', t);
      await transferPrefilled(t);

      expect(rateSection()).toBeNull();
    });
  });

  describe('saving', () => {
    it('creates a transfer end to end and emits saved', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(eurAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eur2AccountId, sourceAmount: 300, note: 'rent' }));

      let savedCount = 0;
      let savedWasEdit: boolean | undefined;
      component.saved.subscribe((wasEdit) => {
        savedCount++;
        savedWasEdit = wasEdit;
      });
      await component.onSubmit();

      const transfers = await transferService.getAll();
      expect(transfers).toHaveLength(1);
      expect(transfers[0].sourceAccountId).toBe(eurAccountId);
      expect(transfers[0].destinationAccountId).toBe(eur2AccountId);
      expect(transfers[0].sourceAmount).toBe(300);
      expect(transfers[0].note).toBe('rent');
      expect(savedCount).toBe(1);
      expect(savedWasEdit).toBe(false);
      expect(component.saving()).toBe(false);
    });

    it('stores the fetched rate and the converted destination amount for a cross-currency transfer', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(usdAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eurAccountId, sourceAmount: 100 }));
      component.onDateChange('2026-08-20');
      fixture.detectChanges();
      await rateApplied(1.08);

      await component.onSubmit();

      const transfers = await transferService.getAll();
      expect(transfers).toHaveLength(1);
      expect(transfers[0].exchangeRate).toBe(1.08);
      expect(transfers[0].destinationAmount).toBe(108);
    });

    it('saves the form period and year, not the date-derived ones', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(eurAccountId);
      component.form.update((f) => ({
        ...f,
        destAccountId: eur2AccountId,
        sourceAmount: 500,
        date: '2025-12-22',
        period: 1,
        year: 2026,
      }));

      await component.onSubmit();

      const transfers = await transferService.getAll();
      expect(transfers[0].year).toBe(2026);
      expect(transfers[0].date.getFullYear()).toBe(2025);
    });

    it('updates the edited transfer and emits saved', async () => {
      const t = await transferService.create(
        eurAccountId,
        eur2AccountId,
        500,
        new Date('2025-12-22'),
        1,
        'savings',
      );
      fixture.componentRef.setInput('editTransfer', t);
      await transferPrefilled(t);

      component.form.update((f) => ({ ...f, sourceAmount: 750 }));

      let savedWasEdit: boolean | undefined;
      component.saved.subscribe((wasEdit) => (savedWasEdit = wasEdit));
      await component.onSubmit();

      const transfers = await transferService.getAll();
      expect(transfers).toHaveLength(1);
      expect(transfers[0].sourceAmount).toBe(750);
      expect(transfers[0].destinationAmount).toBe(750);
      expect(savedWasEdit).toBe(true);
    });

    it('keeps the form open with its values when the save fails', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(eurAccountId);
      component.form.update((f) => ({ ...f, destAccountId: 9999, sourceAmount: 10 }));

      let saved = 0;
      component.saved.subscribe(() => saved++);
      await component.onSubmit();

      expect(saved).toBe(0);
      expect(component.saving()).toBe(false);
      expect(component.errorMessage()).toContain('no longer exists');
      expect(component.form().sourceAmount).toBe(10);
      expect(component.form().destAccountId).toBe(9999);
    });    it('states the failure in the active Language', async () => {
      await TestBed.inject(LanguageService).setLanguage('es');
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(eurAccountId);
      component.form.update((f) => ({ ...f, destAccountId: 9999, sourceAmount: 10 }));

      await component.onSubmit();

      expect(component.errorMessage()).toBe(
        'La cuenta de destino ya no existe. Elige otra e inténtalo de nuevo.',
      );
    });

    it('explains why the save button is disabled while the form is incomplete', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      // Changing the source to the current destination zeroes the
      // destination, leaving the route incomplete.
      component.onSourceChange(eurAccountId);
      expect(component.disabledReason()).toBe('Choose two accounts.');

      component.form.update((f) => ({ ...f, destAccountId: eurAccountId }));
      expect(component.disabledReason()).toBe('Choose two different accounts.');

      component.form.update((f) => ({ ...f, destAccountId: eur2AccountId }));
      expect(component.disabledReason()).toBe('Enter an amount greater than zero.');

      component.form.update((f) => ({ ...f, sourceAmount: 100 }));
      expect(component.disabledReason()).toBe('');
    });

    it('stays quiet about the disabled save while a save is in flight', async () => {
      await component.ngOnInit();
      component.onSourceChange(eurAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eur2AccountId, sourceAmount: 0 }));
      component.saving.set(true);

      expect(component.disabledReason()).toBe('');
    });

    it('blocks submit while a save is in flight and unblocks after failure', async () => {
      await component.ngOnInit();
      fixture.detectChanges();
      component.onSourceChange(eurAccountId);
      component.form.update((f) => ({ ...f, destAccountId: eur2AccountId, sourceAmount: 25 }));

      component.saving.set(true);
      expect(component.canSubmit()).toBe(false);

      component.saving.set(false);
      component.form.update((f) => ({ ...f, destAccountId: 9999 }));
      await component.onSubmit();

      expect(component.saving()).toBe(false);
      expect(component.canSubmit()).toBe(true);
      expect(component.errorMessage()).toBeTruthy();
    });
  });

  describe('draft capture and restore', () => {
    it('captures the form, edit context, and rate state as a draft', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      component.onSourceChange(eurAccountId);
      component.form.update((f) => ({ ...f, sourceAmount: 90, note: 'bus pass' }));
      component.rateState.set({ loading: false, error: '', rate: 1.08, date: '2026-08-26' });

      const draft = component.draft();
      expect(draft.editingId).toBeNull();
      expect(draft.form.sourceAccountId).toBe(eurAccountId);
      expect(draft.form.sourceAmount).toBe(90);
      expect(draft.form.note).toBe('bus pass');
      expect(draft.rateState.rate).toBe(1.08);
    });

    it('restores a draft instead of the defaults when initialDraft is provided', async () => {
      const draft: TransferDraft = {
        form: {
          sourceAccountId: eur2AccountId,
          destAccountId: eurAccountId,
          sourceAmount: 90,
          destinationAmount: 90,
          exchangeRate: 1,
          baseExchangeRate: null,
          date: '2026-08-01',
          period: 8,
          year: 2026,
          note: 'bus pass',
        },
        editingId: null,
        rateState: { loading: false, error: '', rate: null, date: '' },
        baseRateState: { loading: false, error: '', rate: null, date: '' },
      };
      fixture.componentRef.setInput('initialDraft', draft);

      await component.ngOnInit();
      fixture.detectChanges();

      expect(component.editingId()).toBeNull();
      expect(component.form().sourceAccountId).toBe(eur2AccountId);
      expect(component.form().sourceAmount).toBe(90);
      expect(component.form().note).toBe('bus pass');
    });

    it('restores an edit draft so the save keeps the id', async () => {
      const t = await transferService.create(
        eurAccountId,
        eur2AccountId,
        500,
        new Date('2025-12-22'),
        1,
        'savings',
      );
      const draft: TransferDraft = {
        form: {
          sourceAccountId: eurAccountId,
          destAccountId: eur2AccountId,
          sourceAmount: 750,
          destinationAmount: 750,
          exchangeRate: 1,
          baseExchangeRate: null,
          date: '2025-12-22',
          period: 1,
          year: 2026,
          note: 'savings',
        },
        editingId: t.id!,
        rateState: { loading: false, error: '', rate: 1, date: 'stored' },
        baseRateState: { loading: false, error: '', rate: null, date: '' },
      };
      fixture.componentRef.setInput('initialDraft', draft);

      await component.ngOnInit();
      fixture.detectChanges();

      expect(component.editingId()).toBe(t.id);
      expect(component.form().sourceAmount).toBe(750);

      await component.onSubmit();

      const transfers = await transferService.getAll();
      expect(transfers[0].sourceAmount).toBe(750);
    });

    it('emits close when the user cancels', async () => {
      await component.ngOnInit();
      let closed = false;
      component.close.subscribe(() => (closed = true));

      component.cancel();

      expect(closed).toBe(true);
    });
  });

  describe('arrival focus', () => {
    it('focuses the form heading on arrival', async () => {
      await component.ngOnInit();
      fixture.detectChanges();

      const heading = fixture.nativeElement.querySelector('h3');
      expect(document.activeElement).toBe(heading);
    });
  });

  describe('Card Payment mode (ADR 0022)', () => {
    let cardAccountId: number;
    let paymentCategoryId: number;
    let otherExpenseId: number;

    beforeEach(async () => {
      cardAccountId = await db.accounts.add({
        name: 'Visa',
        currency: 'EUR',
        initialBalance: -200,
        active: true,
        kind: 'credit-card',
        createdAt: new Date(),
      });
      paymentCategoryId = await db.categories.add({
        name: 'Visa payment',
        type: 'expense',
        active: true,
        createdAt: new Date(),
      });
      await db.accounts.update(cardAccountId, { paymentCategoryId });
      otherExpenseId = await db.categories.add({
        name: 'Groceries',
        type: 'expense',
        active: true,
        createdAt: new Date(),
      });
      await db.categories.add({
        name: 'Payroll',
        type: 'income',
        active: true,
        createdAt: new Date(),
      });
      fixture.componentRef.setInput('accounts', await db.accounts.toArray());
      fixture.componentRef.setInput('categories', await db.categories.toArray());
    });

    function paymentCategoryInput(): HTMLInputElement {
      return fixture.nativeElement.querySelector('input[name="paymentCategory"]');
    }

    it('shows the card payment category as a readonly input when the destination is a card', async () => {
      await component.ngOnInit();
      fixture.detectChanges();
      component.onSourceChange(eurAccountId);
      component.onDestChange(cardAccountId);
      fixture.detectChanges();

      expect(component.cardDestination()?.id).toBe(cardAccountId);
      const input = paymentCategoryInput();
      expect(input).toBeTruthy();
      expect(input.readOnly).toBe(true);
      expect(input.value).toBe('Visa payment');
      // Greyed out with the shared readonly treatment so it reads as
      // static information, not an editable field.
      expect(input.classList).toContain('readonly');
      expect(fixture.nativeElement.querySelector('select[name="paymentCategory"]')).toBeNull();
    });

    it('pre-fills from the stored category link even after the category is renamed', async () => {
      await db.accounts.update(cardAccountId, { paymentCategoryId: otherExpenseId });
      await db.categories.update(otherExpenseId, { name: 'Tarjeta de crédito' });
      fixture.componentRef.setInput('accounts', await db.accounts.toArray());
      fixture.componentRef.setInput('categories', await db.categories.toArray());

      await component.ngOnInit();
      component.onSourceChange(eurAccountId);
      component.onDestChange(cardAccountId);
      fixture.detectChanges();

      expect(paymentCategoryInput().value).toBe('Tarjeta de crédito');
    });

    it('shows no category field when the destination is a cash account', async () => {
      await component.ngOnInit();
      fixture.detectChanges();
      component.onSourceChange(eurAccountId);
      component.onDestChange(eur2AccountId);
      fixture.detectChanges();

      expect(paymentCategoryInput()).toBeNull();
    });

    it('silently re-resolves the category when the destination changes to another card', async () => {
      const otherPaymentId = await db.categories.add({
        name: 'Amex payment',
        type: 'expense',
        active: true,
        createdAt: new Date(),
      });
      const otherCardId = await db.accounts.add({
        name: 'Amex',
        currency: 'EUR',
        initialBalance: 0,
        active: true,
        kind: 'credit-card',
        paymentCategoryId: otherPaymentId,
        createdAt: new Date(),
      });
      fixture.componentRef.setInput('accounts', await db.accounts.toArray());
      fixture.componentRef.setInput('categories', await db.categories.toArray());

      await component.ngOnInit();
      component.onSourceChange(eurAccountId);
      component.onDestChange(cardAccountId);
      fixture.detectChanges();
      component.onDestChange(otherCardId);
      fixture.detectChanges();
      expect(paymentCategoryInput().value).toBe('Amex payment');
    });

    it('clears the category when the destination changes from a card to a cash account', async () => {
      await component.ngOnInit();
      component.onSourceChange(eurAccountId);
      component.onDestChange(cardAccountId);
      component.onDestChange(eur2AccountId);
      fixture.detectChanges();

      expect(component.paymentCategoryName()).toBe('');
      expect(paymentCategoryInput()).toBeNull();
    });

    it('never blocks saving a card payment on a missing category choice', async () => {
      await component.ngOnInit();
      component.onSourceChange(eurAccountId);
      component.onDestChange(cardAccountId);
      component.form.update((f) => ({ ...f, sourceAmount: 100 }));

      expect(component.canSubmit()).toBe(true);
      expect(component.disabledReason()).toBe('');
    });

    it('shows the destination card outstanding balance without pre-filling the amount', async () => {
      await component.ngOnInit();
      fixture.detectChanges();
      component.onSourceChange(eurAccountId);
      component.onDestChange(cardAccountId);
      await rendered(fixture, () =>
        expect(fixture.nativeElement.querySelector('.card-balance-hint')).toBeTruthy(),
      );

      const hint = fixture.nativeElement.querySelector('.card-balance-hint');
      expect(hint).toBeTruthy();
      expect(hint.textContent).toContain('Outstanding balance');
      expect(hint.textContent).toContain('200.00');
      expect(hint.textContent).toContain('-');
      expect(component.form().sourceAmount).toBeNull();
    });

    it('saves the card payment wearing the card payment category', async () => {
      await component.ngOnInit();
      fixture.detectChanges();
      component.onSourceChange(eurAccountId);
      component.onDestChange(cardAccountId);
      component.form.update((f) => ({ ...f, sourceAmount: 150 }));

      await component.onSubmit();

      const transfers = await transferService.getAll();
      expect(transfers).toHaveLength(1);
      expect(transfers[0].destinationAccountId).toBe(cardAccountId);
      expect(transfers[0].categoryId).toBe(paymentCategoryId);
    });

    /* ADR 0026: the form shows only the card's stored link — never a
       category resolved by name. A card without a usable link cannot be paid:
       the field stays empty, Save is disabled, and the hint says why. */
    async function payUnlinkedCard(): Promise<void> {
      fixture.componentRef.setInput('accounts', await db.accounts.toArray());
      fixture.componentRef.setInput('categories', await db.categories.toArray());
      await component.ngOnInit();
      component.onSourceChange(eurAccountId);
      component.onDestChange(cardAccountId);
      fixture.detectChanges();
    }

    it('disables Save and says why when the card owns no Payment Category', async () => {
      await db.accounts.update(cardAccountId, { paymentCategoryId: undefined });
      await payUnlinkedCard();

      // Before any amount is typed: the card is what blocks the save.
      expect(paymentCategoryInput().value).toBe('');
      expect(component.canSubmit()).toBe(false);
      expect(fixture.nativeElement.querySelector('.save-hint').textContent).toContain(
        'This card has no payment category. Rename the card to give it one.',
      );
    });

    it('disables Save when the card link dangles, even with an Income category holding its payment name', async () => {
      await db.categories.delete(paymentCategoryId);
      await db.categories.add({
        name: 'Visa payment',
        type: 'income',
        active: true,
        createdAt: new Date(),
      });
      await payUnlinkedCard();
      component.form.update((f) => ({ ...f, sourceAmount: 150 }));

      expect(paymentCategoryInput().value).toBe('');
      expect(component.canSubmit()).toBe(false);
      await component.onSubmit();
      expect(await transferService.getAll()).toHaveLength(0);
    });

    it('re-resolves the category when an edited card payment is reopened with a stale one', async () => {
      const t = await transferService.create(
        eurAccountId, cardAccountId, 150, new Date('2025-12-22'), 1,
      );
      await db.transfers.update(t.id!, { categoryId: otherExpenseId });
      const stored = await transferService.getById(t.id!);
      fixture.componentRef.setInput('editTransfer', stored!);
      // NgModel defers the model→view write, so the input is the last to change.
      await rendered(fixture, () => expect(paymentCategoryInput()?.value).toBe('Visa payment'));

      expect(paymentCategoryInput().value).toBe('Visa payment');
    });
  });

  describe('base rate (ADR 0028)', () => {
    function rateSections(): Element[] {
      return Array.from(fixture.nativeElement.querySelectorAll('.exchange-rate-section'));
    }

    beforeEach(async () => {
      await TestBed.inject(ProfileService).completeOnboarding('GBP');
      fixture.componentRef.setInput('baseCurrency', 'GBP');
      exchangeRateService.getRate.mockImplementation(async (from: string, to: string) => ({
        rate: to === 'GBP' ? 0.85 : 1.08, from, to, date: '2026-08-20',
      }));
    });

    it('asks for the rate to the Base Currency when neither account is in it, and saves it', async () => {
      await component.ngOnInit();
      fixture.detectChanges();
      component.form.update((f) => ({ ...f, sourceAccountId: eurAccountId, destAccountId: eur2AccountId, sourceAmount: 100 }));
      component.onDateChange('2026-08-20');
      fixture.detectChanges();
      await rendered(fixture, () => expect(component.form().baseExchangeRate).toBe(0.85));

      expect(exchangeRateService.getRate).toHaveBeenCalledWith('EUR', 'GBP', '2026-08-20');
      expect(rateSections()).toHaveLength(1);
      expect(rateSections()[0].textContent).toContain('85');

      await component.onSubmit();

      const [saved] = await transferService.getAll();
      expect(saved.baseExchangeRate).toBe(0.85);
      expect(saved.baseCurrencyAmount).toBe(85);
    });

    it('asks for no base rate when an account is already in the Base Currency', async () => {
      fixture.componentRef.setInput('baseCurrency', 'EUR');
      await component.ngOnInit();
      fixture.detectChanges();
      component.form.update((f) => ({ ...f, sourceAccountId: usdAccountId, destAccountId: eurAccountId }));
      fixture.detectChanges();
      await rateApplied(1.08);

      expect(rateSections()).toHaveLength(1);
      expect(exchangeRateService.getRate).not.toHaveBeenCalledWith('USD', 'GBP', expect.anything());
      expect(exchangeRateService.getRate).toHaveBeenCalledTimes(1);
    });

    it('holds the save until a base rate is entered and states why', async () => {
      exchangeRateService.getRate.mockRejectedValue(new Error('down'));
      await component.ngOnInit();
      fixture.detectChanges();
      component.form.update((f) => ({ ...f, sourceAccountId: eurAccountId, destAccountId: eur2AccountId, sourceAmount: 100 }));
      fixture.detectChanges();
      await rendered(fixture, () => expect(component.baseRateState().error).not.toBe(''));

      expect(component.canSubmit()).toBe(false);
      expect(component.disabledReason()).toBe('Enter the exchange rate to your base currency.');
    });

    it('seeds the stored base rate when editing, without fetching', async () => {
      const t = await transferService.create(
        eurAccountId, eur2AccountId, 100, new Date('2025-12-22'), 1, '', 1, 2025, 0.9,
      );
      fixture.componentRef.setInput('editTransfer', t);
      // A fetch would show here as a loading state.
      await rendered(fixture, () =>
        expect(component.baseRateState()).toMatchObject({ loading: false, rate: 0.9 }),
      );

      expect(exchangeRateService.getRate).not.toHaveBeenCalled();
      expect(component.form().baseExchangeRate).toBe(0.9);
    });
  });
});

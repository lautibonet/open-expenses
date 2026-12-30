import { TestBed } from '@angular/core/testing';
import { ProfileService } from './profile.service';
import { db } from '../db/database';

describe('ProfileService', () => {
  let service: ProfileService;

  beforeEach(async () => {
    await db.delete();
    await db.open();
    TestBed.configureTestingModule({});
    service = TestBed.inject(ProfileService);
  });

  afterEach(async () => {
    await db.delete();
  });

  it('should return false when no profile exists', async () => {
    const completed = await service.isOnboardingCompleted();
    expect(completed).toBe(false);
  });

  it('should complete onboarding', async () => {
    const profile = await service.completeOnboarding('EUR');
    expect(profile.onboardingCompleted).toBe(true);
    expect(profile.baseCurrency).toBe('EUR');
  });

  it('should uppercase base currency', async () => {
    const profile = await service.completeOnboarding('eur');
    expect(profile.baseCurrency).toBe('EUR');
  });

  it('should update base currency', async () => {
    await service.completeOnboarding('EUR');
    await service.updateBaseCurrency('USD');
    const currency = await service.getBaseCurrency();
    expect(currency).toBe('USD');
  });

  function seedTransaction(): Promise<number> {
    return db.transactions.add({
      accountId: 1,
      categoryId: 1,
      amount: 1000,
      date: new Date(),
      period: 1,
      year: 2026,
      exchangeRate: null,
      baseCurrencyAmount: null,
      note: '',
      createdAt: new Date(),
    });
  }

  it('refuses a base currency change once a Transaction exists', async () => {
    await service.completeOnboarding('EUR');
    await seedTransaction();

    await expect(service.updateBaseCurrency('USD')).rejects.toThrow(
      'errors.baseCurrencyHasMovements',
    );
    expect(await service.getBaseCurrency()).toBe('EUR');
  });

  it('locks the base currency once a Transfer exists, even between deactivated accounts', async () => {
    await service.completeOnboarding('EUR');
    const sourceAccountId = await db.accounts.add({
      name: 'Old', kind: 'cash', currency: 'EUR', initialBalance: 0, active: false, createdAt: new Date(),
    });
    const destinationAccountId = await db.accounts.add({
      name: 'Older', kind: 'cash', currency: 'EUR', initialBalance: 0, active: false, createdAt: new Date(),
    });
    await db.transfers.add({
      sourceAccountId,
      destinationAccountId,
      sourceAmount: 1000,
      destinationAmount: 1000,
      exchangeRate: 1,
      baseCurrencyAmount: 1000,
      date: new Date(),
      period: 1,
      year: 2026,
      note: '',
      createdAt: new Date(),
    });

    expect(await service.isBaseCurrencyLocked()).toBe(true);
    await expect(service.updateBaseCurrency('USD')).rejects.toThrow(
      'errors.baseCurrencyHasMovements',
    );
  });

  it('unlocks the base currency once the last movement is deleted', async () => {
    await service.completeOnboarding('EUR');
    const id = await seedTransaction();
    await db.transactions.delete(id);

    expect(await service.isBaseCurrencyLocked()).toBe(false);
    await service.updateBaseCurrency('USD');
    expect(await service.getBaseCurrency()).toBe('USD');
  });

  it('leaves the base currency editable when only accounts and categories exist', async () => {
    await service.completeOnboarding('EUR');
    await db.accounts.add({
      name: 'Cash', kind: 'cash', currency: 'USD', initialBalance: 500, active: true, createdAt: new Date(),
    });
    await db.categories.add({ name: 'Food', type: 'expense', active: true, createdAt: new Date() });

    expect(await service.isBaseCurrencyLocked()).toBe(false);
    await service.updateBaseCurrency('USD');
    expect(await service.getBaseCurrency()).toBe('USD');
  });

  it('should default to EUR when no profile', async () => {
    const currency = await service.getBaseCurrency();
    expect(currency).toBe('EUR');
  });

  it('should update last backup timestamp', async () => {
    await service.completeOnboarding('EUR');
    const now = new Date();
    await service.updateLastBackupAt(now);
    const profile = await service.get();
    expect(profile!.lastBackupAt).toEqual(now);
  });

  it('should report onboarding completed', async () => {
    await service.completeOnboarding('EUR');
    const completed = await service.isOnboardingCompleted();
    expect(completed).toBe(true);
  });

  describe('language', () => {
    it('should default to English when no profile exists', async () => {
      expect(await service.getLanguage()).toBe('en');
    });

    it('should default to English when completing onboarding without a language', async () => {
      await service.completeOnboarding('EUR');
      expect((await service.get())!.language).toBe('en');
    });

    it('should store the chosen language when completing onboarding', async () => {
      await service.completeOnboarding('EUR', 'es');
      expect((await service.get())!.language).toBe('es');
      expect(await service.getLanguage()).toBe('es');
    });

    it('should update the language on the profile', async () => {
      await service.completeOnboarding('EUR', 'en');
      await service.updateLanguage('es');
      expect((await service.get())!.language).toBe('es');
      expect(await service.getLanguage()).toBe('es');
    });

    it('should default to English for an existing profile without a stored language', async () => {
      await db.profile.add({
        id: 1,
        baseCurrency: 'EUR',
        onboardingCompleted: true,
        lastBackupAt: null,
      } as never);
      expect(await service.getLanguage()).toBe('en');
    });
  });

  describe('Default Account', () => {
    it('is absent until one is chosen', async () => {
      await service.completeOnboarding('EUR');
      expect(await service.getDefaultAccountId()).toBeNull();
    });

    it('keeps only the latest choice', async () => {
      await service.completeOnboarding('EUR');
      await service.setDefaultAccountId(1);
      await service.setDefaultAccountId(2);
      expect(await service.getDefaultAccountId()).toBe(2);
    });

    it('can be cleared', async () => {
      await service.completeOnboarding('EUR');
      await service.setDefaultAccountId(1);
      await service.setDefaultAccountId(null);
      expect(await service.getDefaultAccountId()).toBeNull();
    });
  });
});

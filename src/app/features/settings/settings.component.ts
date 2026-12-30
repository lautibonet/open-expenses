import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  OnInit,
  signal,
  viewChild,
  WritableSignal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AccountService } from '../../core/services/account.service';
import {
  CardDeletionPlan,
  KeptPaymentCategory,
  deleteCard,
  namesPairedCategory,
  planCardDeletion,
} from '../../core/payment-category/payment-category';
import { CategoryService } from '../../core/services/category.service';
import { ProfileService } from '../../core/services/profile.service';
import { LanguageService } from '../../core/services/language.service';
import { DataVersionService } from '../../core/services/data-version.service';
import { SUPPORTED_CURRENCIES } from '../../core/constants/currencies';
import { Account, paymentCategoryIds } from '../../core/models/account.model';
import { Category, CategoryType } from '../../core/models/category.model';
import { sortAccounts, sortCategories } from '../../core/models/display-order';
import { errorCopy } from '../../core/models/translation-error';
import { DeletionPlan } from '../../core/models/deletion-plan';
import { BackupCardComponent } from './backup-card/backup-card.component';
import { LanguageCardComponent } from './language-card/language-card.component';
import { EraseCardComponent } from './erase-card/erase-card.component';
import { DismissibleAlertComponent } from '../../shared/components/dismissible-alert/dismissible-alert.component';
import { createDeleteFlow } from './delete-flow';
import { DeleteControlsComponent } from './delete-controls/delete-controls.component';
import { DeleteRefusalComponent } from './delete-controls/delete-refusal.component';

interface AccountEditState {
  id: number;
  name: string;
  currency: string;
  /* ADR 0022: an account's currency can change only while it has no
     movements; locked accounts show it as static text. */
  currencyLocked: boolean;
  initialBalance: number;
}

interface CardEditState {
  id: number;
  name: string;
  currency: string;
  currencyLocked: boolean;
  initialBalance: number;
  limit: number | null;
}

interface CategoryEditState {
  id: number;
  name: string;
}

type PencilTarget = { kind: 'account' | 'card' | 'category' | 'base-currency'; id: number };

@Component({
  selector: 'app-settings',
  imports: [
    FormsModule,
    NgTemplateOutlet,
    BackupCardComponent,
    LanguageCardComponent,
    EraseCardComponent,
    DismissibleAlertComponent,
    DeleteControlsComponent,
    DeleteRefusalComponent,
  ],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
})
export class SettingsComponent implements OnInit {
  private accountService = inject(AccountService);
  private categoryService = inject(CategoryService);
  private profileService = inject(ProfileService);
  private dataVersion = inject(DataVersionService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  language = inject(LanguageService);

  supportedCurrencies = SUPPORTED_CURRENCIES;
  accounts = signal<Account[]>([]);
  cards = signal<Account[]>([]);
  defaultAccountId = signal<number | null>(null);
  /* The categories the user curates. A card's Payment Category is a system
     category: managed only through its card, it never appears in Settings. */
  categories = signal<Category[]>([]);
  /* Every category, including system ones — the paired-deletion copies read
     the payment category's name from here. */
  allCategories = signal<Category[]>([]);
  /* GLOSSARY.md, Account and Category: the lists show each group
     alphabetically, Expense categories before Income ones; deactivated items
     keep their alphabetical place. */
  sortedAccounts = computed(() => sortAccounts(this.accounts(), this.language.activeLanguage()));
  sortedCards = computed(() => sortAccounts(this.cards(), this.language.activeLanguage()));
  sortedCategories = computed(() => sortCategories(this.categories(), this.language.activeLanguage()));
  baseCurrency = signal('EUR');

  newAccountName = signal('');
  newAccountCurrency = signal('EUR');
  /* Null while the field is empty; an empty field creates the account with balance 0. */
  newAccountBalance = signal<number | null>(null);
  newCardName = signal('');
  newCardCurrency = signal('EUR');
  newCardLimit = signal<number | null>(null);
  /* Null while the field is empty; an empty field creates the card with debt 0. */
  newCardBalance = signal<number | null>(null);
  newCategoryName = signal('');
  newCategoryType = signal<CategoryType>('expense');
  addingAccount = signal(false);
  addingCard = signal(false);
  addingCategory = signal(false);
  errorMessage = signal('');
  statusEpoch = signal(0);
  editingAccount = signal<AccountEditState | null>(null);
  editingCard = signal<CardEditState | null>(null);
  editingCategory = signal<CategoryEditState | null>(null);
  editingBaseCurrency = signal(false);
  /* ADR 0025: read-only while any Transaction or Transfer exists. */
  baseCurrencyLocked = signal(false);
  baseCurrencyDraft = signal('EUR');
  editError = signal('');
  /* Issue #189 (ADR 0018, ADR 0027): one Delete flow for every row, so at
     most one account, card or category is confirming or refused. */
  readonly deleteFlow = createDeleteFlow<DeletionPlan | CardDeletionPlan>();
  /* Issue #175, #184: the paired category's name when the card under
     confirm deletes it too — the confirm step warns visibly only then;
     empty otherwise. */
  pairedCategoryToDelete = computed(() => {
    const plan = this.deleteFlow.plan();
    return namesPairedCategory(plan) && plan.category === 'delete' ? plan.categoryName : '';
  });
  pageNotice = signal('');

  accountNameInput = viewChild<ElementRef<HTMLInputElement>>('accountNameInput');
  cardNameInput = viewChild<ElementRef<HTMLInputElement>>('cardNameInput');
  categoryNameInput = viewChild<ElementRef<HTMLInputElement>>('categoryNameInput');
  baseCurrencySelect = viewChild<ElementRef<HTMLSelectElement>>('baseCurrencySelect');
  newAccountNameInput = viewChild<ElementRef<HTMLInputElement>>('newAccountNameInput');
  newCardNameInput = viewChild<ElementRef<HTMLInputElement>>('newCardNameInput');
  newCategoryNameInput = viewChild<ElementRef<HTMLInputElement>>('newCategoryNameInput');

  /* Which item each edit state has open: a computed only notifies when its
     value changes, so typing into an open edit state never re-runs the
     focus effects below. */
  private editingAccountId = computed(() => this.editingAccount()?.id ?? null);
  private editingCardId = computed(() => this.editingCard()?.id ?? null);
  private editingCategoryId = computed(() => this.editingCategory()?.id ?? null);

  /* On open, focus the first input of the expanded edit state or of the
     New-button-revealed add form. One effect per surface, each tracking only
     whether it is open, so editing one surface never steals focus for
     another. The view query is tracked too: the input exists only once the
     opened state has rendered, and the query changes only when it appears. */
  private focusOnOpen(isOpen: () => unknown, target: () => ElementRef<HTMLElement> | undefined) {
    return effect(() => {
      if (isOpen() != null && isOpen() !== false) {
        target()?.nativeElement.focus();
      }
    });
  }

  private focusAccountEdit = this.focusOnOpen(this.editingAccountId, this.accountNameInput);
  private focusCardEdit = this.focusOnOpen(this.editingCardId, this.cardNameInput);
  private focusCategoryEdit = this.focusOnOpen(this.editingCategoryId, this.categoryNameInput);
  private focusBaseCurrencyEdit = this.focusOnOpen(this.editingBaseCurrency, this.baseCurrencySelect);
  private focusNewAccount = this.focusOnOpen(this.addingAccount, this.newAccountNameInput);
  private focusNewCard = this.focusOnOpen(this.addingCard, this.newCardNameInput);
  private focusNewCategory = this.focusOnOpen(this.addingCategory, this.newCategoryNameInput);

  private reloadDataOnVersionChange = this.dataVersion.reloadOnChange(() => this.loadAll());

  async ngOnInit(): Promise<void> {
    await this.loadAll();
  }

  private async loadAll(): Promise<void> {
    this.baseCurrency.set(await this.profileService.getBaseCurrency());
    this.baseCurrencyLocked.set(await this.profileService.isBaseCurrencyLocked());
    await this.refresh();
  }

  async refresh(): Promise<void> {
    this.accounts.set(await this.accountService.getCashAccounts());
    this.cards.set(await this.accountService.getCards());
    this.defaultAccountId.set(await this.profileService.getDefaultAccountId());
    const allCategories = await this.categoryService.getAll();
    this.allCategories.set(allCategories);
    const owned = paymentCategoryIds([...this.accounts(), ...this.cards()]);
    this.categories.set(allCategories.filter((c) => !owned.has(c.id!)));
  }

  /* Creation lives behind a New button: the reveal resets the draft so
     every open starts from a fresh form; saving or cancelling hides it. */
  startAddAccount(): void {
    this.newAccountName.set('');
    this.newAccountCurrency.set('EUR');
    this.newAccountBalance.set(null);
    this.clearStatus();
    this.addingAccount.set(true);
  }

  cancelAddAccount(): void {
    this.addingAccount.set(false);
    this.clearStatus();
  }

  async addAccount(): Promise<void> {
    this.clearStatus();
    try {
      await this.accountService.create(
        this.newAccountName(),
        this.newAccountCurrency(),
        this.newAccountBalance() ?? 0,
      );
      this.addingAccount.set(false);
      this.newAccountName.set('');
      this.newAccountBalance.set(null);
      await this.refresh();
    } catch (e: unknown) {
      this.errorMessage.set(
        errorCopy(e, this.language.translateFn, 'settings.failedAddAccount'),
      );
    }
  }

  startEditAccount(id: number): void {
    const account = this.accounts().find((a) => a.id === id);
    if (!account) return;
    this.editingCategory.set(null);
    this.editingCard.set(null);
    this.editingAccount.set({
      id,
      name: account.name,
      currency: account.currency,
      currencyLocked: true,
      initialBalance: account.initialBalance,
    });
    this.editError.set('');
    void this.resolveCurrencyLock(this.editingAccount);
  }

  /* ADR 0022: the currency opens for editing only once the account is known
     to have no movements; the draft starts locked so a slow check never
     flashes an editable field that the service would refuse. Failures leave
     the field locked — a closed database must not surface as an error. */
  private async resolveCurrencyLock(
    target: WritableSignal<AccountEditState | CardEditState | null>,
  ): Promise<void> {
    const id = target()?.id;
    if (id === undefined) return;
    try {
      const hasMovements = await this.accountService.hasMovements(id);
      if (target()?.id !== id) return;
      target.update((e) => (e ? { ...e, currencyLocked: hasMovements } : e));
    } catch {
      /* leave the currency locked */
    }
  }

  editAccountName(value: string): void {
    this.editingAccount.update((e) => (e ? { ...e, name: value } : e));
  }

  editAccountCurrency(value: string): void {
    this.editingAccount.update((e) => (e ? { ...e, currency: value } : e));
  }

  editAccountBalance(value: number): void {
    this.editingAccount.update((e) => (e ? { ...e, initialBalance: value } : e));
  }

  cancelEditAccount(): void {
    const id = this.editingAccount()?.id;
    this.editingAccount.set(null);
    this.editError.set('');
    if (id !== undefined) this.returnToPencil({ kind: 'account', id });
  }

  async saveAccountEdit(): Promise<void> {
    const editing = this.editingAccount();
    if (!editing) return;
    try {
      await this.accountService.update(editing.id, {
        name: editing.name,
        ...(editing.currencyLocked ? {} : { currency: editing.currency }),
        initialBalance: editing.initialBalance,
      });
      this.editingAccount.set(null);
      this.editError.set('');
      await this.refresh();
      this.returnToPencil({ kind: 'account', id: editing.id });
    } catch (e: unknown) {
      this.editError.set(
        errorCopy(e, this.language.translateFn, 'settings.failedSaveAccount'),
      );
    }
  }

  startEditCategory(id: number): void {
    const category = this.categories().find((c) => c.id === id);
    if (!category) return;
    this.editingAccount.set(null);
    this.editingCard.set(null);
    this.editingCategory.set({ id, name: category.name });
    this.editError.set('');
  }

  editCategoryName(value: string): void {
    this.editingCategory.update((c) => (c ? { ...c, name: value } : c));
  }

  cancelEditCategory(): void {
    const id = this.editingCategory()?.id;
    this.editingCategory.set(null);
    this.editError.set('');
    if (id !== undefined) this.returnToPencil({ kind: 'category', id });
  }

  async saveCategoryEdit(): Promise<void> {
    const editing = this.editingCategory();
    if (!editing) return;
    try {
      await this.categoryService.update(editing.id, { name: editing.name });
      this.editingCategory.set(null);
      this.editError.set('');
      await this.refresh();
      this.returnToPencil({ kind: 'category', id: editing.id });
    } catch (e: unknown) {
      this.editError.set(
        errorCopy(e, this.language.translateFn, 'settings.failedSaveCategory'),
      );
    }
  }

  startEditBaseCurrency(): void {
    this.baseCurrencyDraft.set(this.baseCurrency());
    this.editingBaseCurrency.set(true);
    this.editError.set('');
  }

  editBaseCurrency(currency: string): void {
    this.baseCurrencyDraft.set(currency);
  }

  cancelEditBaseCurrency(): void {
    this.editingBaseCurrency.set(false);
    this.editError.set('');
    this.returnToPencil({ kind: 'base-currency', id: 0 });
  }

  async saveBaseCurrency(): Promise<void> {
    try {
      await this.profileService.updateBaseCurrency(this.baseCurrencyDraft());
      this.baseCurrency.set(this.baseCurrencyDraft());
      this.editingBaseCurrency.set(false);
      this.editError.set('');
      this.returnToPencil({ kind: 'base-currency', id: 0 });
    } catch (e: unknown) {
      this.editError.set(
        errorCopy(e, this.language.translateFn, 'settings.failedSaveCurrency'),
      );
    }
  }

  /* ADR 0018: one remove action per row, branching on the data. An unused
     item opens the inline delete confirm; an item with movements is refused
     with an explanation that offers Deactivation as the fallback. */
  requestDeleteAccount(id: number): Promise<void> {
    return this.deleteFlow.request(
      { kind: 'account', id },
      {
        plan: () => this.accountService.planDeletion(id),
        remove: () => this.accountService.delete(id),
      },
    );
  }

  /* Closes the open confirm or refusal, whichever row holds it. */
  cancelDelete(): void {
    this.deleteFlow.cancel();
  }

  async confirmDelete(): Promise<void> {
    const deleted = await this.deleteFlow.confirm();
    if (!deleted) return;
    /* Issue #175: a paired category that carries transactions survives the
       card; the page-level notice explains why. */
    if (namesPairedCategory(deleted) && deleted.category === 'keep') {
      this.pageNotice.set(
        this.language.t('settings.cardDeleteCategoryKept', { name: deleted.categoryName }),
      );
    }
    await this.refresh();
  }

  /* Issue #196: a Language switch never fails over a Payment Category; each
     card whose category kept its name is named in the page-level notice. */
  onLanguageChanged(kept: KeptPaymentCategory[]): void {
    this.clearStatus();
    this.pageNotice.set(
      kept
        .map(({ cardName, takenName }) =>
          this.language.t('settings.languagePaymentCategoryKept', { card: cardName, name: takenName }),
        )
        .join(' '),
    );
  }

  /* Pressing the Default Account's own star clears the choice; any other
     star moves it there. Shown before it is saved, so a quick second press
     acts on the first. */
  async toggleDefaultAccount(id: number): Promise<void> {
    const chosen = this.defaultAccountId() === id ? null : id;
    this.defaultAccountId.set(chosen);
    await this.profileService.setDefaultAccountId(chosen);
  }

  async deactivateInstead(id: number): Promise<void> {
    this.deleteFlow.cancel();
    await this.accountService.setActive(id, false);
    await this.refresh();
  }

  async reactivateAccount(id: number): Promise<void> {
    await this.accountService.setActive(id, true);
    await this.refresh();
  }

  /* Credit Cards (ADR 0022): a card is an Account of kind credit-card, so it
     is created and managed through the AccountService, in its own section. */

  startAddCard(): void {
    this.newCardName.set('');
    this.newCardCurrency.set(this.baseCurrency());
    this.newCardLimit.set(null);
    this.newCardBalance.set(null);
    this.clearStatus();
    this.addingCard.set(true);
  }

  cancelAddCard(): void {
    this.addingCard.set(false);
    this.clearStatus();
  }

  async addCard(): Promise<void> {
    this.clearStatus();
    try {
      await this.accountService.createCard({
        name: this.newCardName(),
        currency: this.newCardCurrency(),
        limit: this.newCardLimit(),
        initialBalance: this.newCardBalance() ?? 0,
      });
      this.addingCard.set(false);
      this.newCardName.set('');
      this.newCardBalance.set(null);
      this.newCardLimit.set(null);
      await this.refresh();
    } catch (e: unknown) {
      this.errorMessage.set(errorCopy(e, this.language.translateFn, 'settings.failedAddCard'));
    }
  }

  startEditCard(id: number): void {
    const card = this.cards().find((c) => c.id === id);
    if (!card) return;
    this.editingAccount.set(null);
    this.editingCategory.set(null);
    this.editingCard.set({
      id,
      name: card.name,
      currency: card.currency,
      currencyLocked: true,
      initialBalance: card.initialBalance,
      limit: card.limit ?? null,
    });
    this.editError.set('');
    void this.resolveCurrencyLock(this.editingCard);
  }

  editCardName(value: string): void {
    this.editingCard.update((c) => (c ? { ...c, name: value } : c));
  }

  editCardCurrency(value: string): void {
    this.editingCard.update((c) => (c ? { ...c, currency: value } : c));
  }

  editCardBalance(value: number): void {
    this.editingCard.update((c) => (c ? { ...c, initialBalance: value } : c));
  }

  editCardLimit(value: number | null): void {
    this.editingCard.update((c) => (c ? { ...c, limit: value } : c));
  }

  cancelEditCard(): void {
    const id = this.editingCard()?.id;
    this.editingCard.set(null);
    this.editError.set('');
    if (id !== undefined) this.returnToPencil({ kind: 'card', id });
  }

  async saveCardEdit(): Promise<void> {
    const editing = this.editingCard();
    if (!editing) return;
    try {
      await this.accountService.update(editing.id, {
        name: editing.name,
        ...(editing.currencyLocked ? {} : { currency: editing.currency }),
        initialBalance: editing.initialBalance,
        limit: editing.limit,
      });
      this.editingCard.set(null);
      this.editError.set('');
      await this.refresh();
      this.returnToPencil({ kind: 'card', id: editing.id });
    } catch (e: unknown) {
      this.editError.set(errorCopy(e, this.language.translateFn, 'settings.failedSaveCard'));
    }
  }

  /* A card's plan comes from the Payment Category module (ADR 0024), which
     decides its paired category's fate with it. */
  requestDeleteCard(id: number): Promise<void> {
    return this.deleteFlow.request(
      { kind: 'card', id },
      { plan: () => planCardDeletion(id), remove: () => deleteCard(id) },
    );
  }

  async deactivateCardInstead(id: number): Promise<void> {
    this.deleteFlow.cancel();
    await this.accountService.setActive(id, false);
    await this.refresh();
  }

  async reactivateCard(id: number): Promise<void> {
    await this.accountService.setActive(id, true);
    await this.refresh();
  }

  startAddCategory(): void {
    this.newCategoryName.set('');
    this.newCategoryType.set('expense');
    this.clearStatus();
    this.addingCategory.set(true);
  }

  cancelAddCategory(): void {
    this.addingCategory.set(false);
    this.clearStatus();
  }

  async addCategory(): Promise<void> {
    this.clearStatus();
    try {
      await this.categoryService.create(this.newCategoryName(), this.newCategoryType());
      this.addingCategory.set(false);
      this.newCategoryName.set('');
      await this.refresh();
    } catch (e: unknown) {
      this.errorMessage.set(
        errorCopy(e, this.language.translateFn, 'settings.failedAddCategory'),
      );
    }
  }

  requestDeleteCategory(id: number): Promise<void> {
    return this.deleteFlow.request(
      { kind: 'category', id },
      {
        plan: () => this.categoryService.planDeletion(id),
        remove: () => this.categoryService.delete(id),
      },
    );
  }

  async deactivateCategoryInstead(id: number): Promise<void> {
    this.deleteFlow.cancel();
    await this.categoryService.setActive(id, false);
    await this.refresh();
  }

  async reactivateCategory(id: number): Promise<void> {
    await this.categoryService.setActive(id, true);
    await this.refresh();
  }

  /* After the edit state collapses, hand focus back to the pencil that
     opened it. Runs on a macrotask so the pencil element is back in the
     DOM before it is focused. */
  private returnToPencil(target: PencilTarget): void {
    setTimeout(() => {
      this.host.nativeElement
        .querySelector<HTMLButtonElement>(`[data-edit-pencil="${target.kind}-${target.id}"]`)
        ?.focus();
    });
  }

  private clearStatus(): void {
    this.statusEpoch.update((n) => n + 1);
    this.errorMessage.set('');
    this.pageNotice.set('');
  }
}

import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { SUPPORTED_CURRENCIES } from '../../../core/constants/currencies';
import { Account, isCreditCard } from '../../../core/models/account.model';
import { LanguageService } from '../../../core/services/language.service';
import { DeleteControlsComponent } from '../delete-controls/delete-controls.component';
import { DeleteRefusalComponent } from '../delete-controls/delete-refusal.component';
import { DeleteFlow, DeleteTarget } from '../delete-flow';
import { ACCOUNT_ROW_COPY } from './account-row-copy';

export interface AccountEditState {
  id: number;
  name: string;
  currency: string;
  /* ADR 0022: an account's currency can change only while it has no
     movements; locked accounts show it as static text. */
  currencyLocked: boolean;
  initialBalance: number;
  /* Credit Cards only; null while the card has no Limit. */
  limit?: number | null;
}

/* Issue #230: one row of the Settings Accounts and Credit Cards lists, in its
   display and edit states. The row holds no state of its own: Settings owns
   what is shared across rows (the open edit, the Delete flow, the Default
   Account) and decides what each request does. */
@Component({
  selector: 'li[app-account-row]',
  imports: [FormsModule, NgTemplateOutlet, DeleteControlsComponent, DeleteRefusalComponent],
  templateUrl: './account-row.component.html',
  styleUrl: './account-row.component.scss',
  host: {
    class: 'account-row',
    '[class.inactive]': '!account().active',
  },
})
export class AccountRowComponent {
  language = inject(LanguageService);
  supportedCurrencies = SUPPORTED_CURRENCIES;

  account = input.required<Account>();
  flow = input.required<DeleteFlow>();
  isDefault = input.required<boolean>();
  /* The open edit, when it is this row's; null shows the display state. */
  draft = input.required<AccountEditState | null>();
  editError = input.required<string>();
  /* Issue #175: the Payment Category that goes with the card under confirm;
     empty when none does. */
  pairedCategoryToDelete = input('');

  defaultToggled = output<void>();
  editRequested = output<void>();
  nameChanged = output<string>();
  currencyChanged = output<string>();
  openingBalanceChanged = output<number>();
  limitChanged = output<number | null>();
  editSaved = output<void>();
  editCancelled = output<void>();
  reactivated = output<void>();
  deleteRequested = output<void>();
  deleteConfirmed = output<void>();
  deactivated = output<void>();

  isCard = computed(() => isCreditCard(this.account()));
  kind = computed(() => (this.isCard() ? 'card' : 'account'));
  target = computed<DeleteTarget>(() => ({ kind: this.kind(), id: this.account().id! }));
  copy = computed(() => ACCOUNT_ROW_COPY[this.kind()]);

  nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

  /* The name input exists only in the edit state, and the query notifies
     only when it appears, so typing never pulls focus back to it. */
  private focusNameOnOpen = effect(() => this.nameInput()?.nativeElement.focus());
}

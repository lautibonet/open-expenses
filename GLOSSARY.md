# Open Expenses

A personal expense tracking app that replaces a manually maintained spreadsheet. Local-first, frontend-only, deployed as a static PWA with optional Google Drive backup.

## Language

**Transaction**:
A recorded movement of money linked to an account, a category, an amount, a date, and a period (month number 1-12). On a Cash Account it is classified as Income or Expense by its Category and counts in the Income and Expenses totals and the category graph alike. On a Credit Card it never touches the Income and Expenses totals: it moves the card's balance as card spending (a Card Purchase, which reaches the category graph marked as paid with credit) or as a refund that cancels debt.
_Avoid_: Entry, record, line item

**Transfer**:
A movement of money between two of the user's own accounts. Structurally separate from Transactions. Counts as an Expense only when it moves money from a Cash Account into a Credit Card — a Card Payment; every other Transfer (Cash to Cash, Card to Cash, Card to Card) never counts as Income or Expense. Stores `sourceAmount`, `destinationAmount`, `exchangeRate`, and `baseCurrencyAmount` — and, on a Transfer into a Credit Card, the destination card's Payment Category. For same-currency transfers, `sourceAmount` equals `destinationAmount`. Its base amount is always the source side — the money that left the source Account — expressed in the Base Currency, whatever the currencies of its two Accounts. When neither Account is in the Base Currency, the Transfer carries a second Exchange Rate, from the source currency to the Base Currency, captured with it; an older Transfer without one counts at its face source amount and is flagged as unconverted.
_Avoid_: Movement, internal transfer

**Account**:
A named place where the user holds money — a Cash Account — or owes money — a Credit Card. Defined by a name, a currency, and an Opening Balance; a Credit Card additionally has an optional Limit, and its Opening Balance is its starting debt. Its name is unique among Accounts ignoring letter case — "Visa" and "visa" cannot both exist. Its currency is chosen at creation and can change only while it has no movements. Its balance is computed from the Opening Balance plus Transactions and Transfers up to a given point in time; on Stats it is reported as of the end of the Scope's To Period. Wherever Accounts are listed, Cash Accounts come first, then Credit Cards, each alphabetically in the active Language. Where one is picked from a dropdown and the active Accounts span more than one currency, they are grouped by currency — the Base Currency first, then the rest alphabetically by code — keeping that order within each currency.
_Avoid_: Wallet, bank account, source

**Default Account**:
The one Account, Cash Account or Credit Card, that a new Transaction starts on. Optional: until the user chooses one in Settings, a new Transaction starts on the last-used Account. Choosing another replaces it, so there is never more than one. It never changes the order in which Accounts are listed, and never applies to a Transfer, whose Accounts are always chosen by hand. Deactivating the Account keeps the choice dormant until it is reactivated or another is chosen; deleting the Account clears it.
_Avoid_: Favorite, featured account, primary account, main account

**Opening Balance**:
What an Account held — or, on a Credit Card, owed — before its earliest movement. It has no date and is not tied to when the Account was created: it always sits before the Account's earliest Period, whenever that is. Recording movements in Periods earlier than any existing one therefore means moving the Opening Balance back to what the Account held before them; otherwise the money is counted twice. Never negative on a Cash Account; on a Credit Card it is the starting debt.
_Avoid_: initial balance, starting balance, balance at creation

**Credit Card**:
An Account that represents money the user owes rather than holds: spending on it uses the bank's credit, not the user's money. Created with a name, a currency, an optional Limit — a ceiling on its debt that warns and is shown as used-of-limit on Stats, but never blocks — and an opening debt defaulted to zero, together with its own Payment Category. Its balance is its outstanding debt: it goes negative with every Card Purchase and returns toward zero with every Card Payment. Managed in Settings; never created during Onboarding.
_Avoid_: credit line, revolving credit

**Card Payment**:
A Transfer from a Cash Account into a Credit Card that settles card debt — the moment the user pays a Statement, in full or in part, from any Account, possibly several times in one Period. It counts as an Expense in the Income and Expenses totals and in Net, under the card's Payment Category, at the cash that left the Cash Account expressed in the Base Currency — not at the debt it settled, which differs when the payment crosses currencies. That category labels the payment but never reaches the category graph, where it would double-count what the settled purchases already report. Interest and fees ride inside the Statement total and reach Expenses the same way — never recorded separately.
_Avoid_: statement payment, pay credit card, card settlement

**Payment Category**:
The system Expense category a Credit Card owns for labeling its Card Payments, named after the card in the active Language ("Visa payment" / "Pago Visa") and provisioned together with the card — created, or linked when an Expense category with that name already exists; a name taken by an Income category refuses the card. Its name always follows the card and the active Language: renaming the card or switching Language renames it, whoever first created the category under that name. A Restore brings it to the restored Language too. A Language switch never fails over it: when another category already holds the translated name, the card's category keeps its current name. Deleting the card deletes it when it has no Transactions, and keeps it otherwise. The user never curates it directly: it is plumbing for the Card Payment, so it never reaches the category graph, never appears where categories are picked for ordinary work, and never appears in Settings — it is created, renamed, and removed only through its card.
_Avoid_: card category, payment type, system category

**Statement**:
The monthly summary a card's issuer produces: what was billed, what is due, and by when. The app never stores or computes it — it is the source of truth the user reads from when recording. The card's balance always shows the total debt, not the Statement's due amount, and the app offers no statement-cycle view.
_Avoid_: bill, invoice, cycle

**Category**:
A mandatory classification label applied to every Transaction and to every Card Payment, marked as either Income or Expense. Flat list, no hierarchy. Its name is unique among Categories ignoring letter case. Pre-populated with defaults during onboarding. Wherever Categories are listed for picking or managing, Expense comes first, then Income, each alphabetically in the active Language.
_Avoid_: Type, group, classification

**Period**:
A month (January through December), together with a year, that the user assigns to a Transaction or Transfer to group it for reporting. What a Period covers is the user's own convention, such as a calendar month or the stretch from one payroll to the next, so it need not match the movement's date: a movement dated in late October may belong to a later Period. Months are stored locale-independently and displayed in the active Language. Not a separate entity — a month text field plus a `year` on the movement. Reporting (the Scope and every figure scoped to it) uses the stored year, not the movement's date; dates are purely informational. A new movement defaults to the Period its date falls in, and the user may assign another, including one in next year; pre-existing movements without a stored year fall back to their date's year.
_Avoid_: Cycle, fiscal period, date range

**Scope**:
The reporting window chosen on the Stats and Movements screens: a run of consecutive Periods from its From Period to its To Period, which may cross a year boundary (November 2025 through January 2026). A one-Period Scope has the same From and To Period; a whole year is January through December of that year. Every figure scoped to it — the Movements list and its Income, Expenses, and Net, and on Stats the Income, Expenses, and Net totals, the averages, taken over its Periods with movements, and the category breakdown — covers exactly its Periods, matched by stored Period year, never the movement's date. Balances are the exception: on Stats the total and per-account balances are cumulative as of the end of the To Period (Opening Balances plus every movement whose stored Period is at or before it), while the Stats charts show exactly the Scope's Periods, the To Period emphasised, and are left out for a one-Period Scope. There is no All Time Scope: a Scope ending at the latest Period shows the all-time balances. Each screen opens on its default Scope, anchored on the latest Period with movements, even one ahead of the calendar, or on the current Period when nothing is recorded: on Movements the one-Period Scope on that Period, unless a Scope named in the link wins over it; on Stats year to date, from January of that Period's year through that Period. The default is chosen once, on entering the screen, and again only when a Restore replaces the data; recording, editing, or deleting movements never moves the selection.
_Avoid_: Filter, range, timeframe, selection, span, window, All Time, year-to-period

**Base Currency**:
The single currency in which the Stats total balance and all period totals/averages are reported. Set during onboarding, and changeable only while no Transaction or Transfer exists — on any Account, active or deactivated — since every stored conversion is expressed in it and changing it would silently reinterpret history. Deleting the last movement makes it changeable again; Accounts, their Opening Balances, and Categories never lock it. Accounts may hold different currencies; amounts are converted using exchange rates recorded at transaction/transfer time. Wherever an amount is reported in the Base Currency (Income, Expenses, and Net, balances, the Accumulated line, the category breakdown), a Transaction on an Account already in the Base Currency counts at its face amount, so an Account's balance never depends on whether a foreign Account exists; Movements and Stats always report the same Income, Expenses, and Net for the same movements.
_Avoid_: Report currency, display currency

**Exchange Rate**:
The conversion factor between two currencies. Fetched from Frankfurter v2 (ECB rates) via `/rate/{FROM}/{TO}` for single pairs or `/rates?base={FROM}&quotes={TO1,TO2}` for batches. User-confirmed or manually overridden per Transaction or Transfer.
_Avoid_: Conversion rate, FX rate

**Suggested Rate**:
The reference Exchange Rate fetched for a currency pair and the movement's date, offered in the Transfer Form. It refreshes only when the currency pair or the date changes — never in response to the user typing a rate, which is an override, not a new suggestion.
_Avoid_: Recommended rate, default rate, auto rate

**Movement**:
The unified display of Transactions and Transfers in a single chronological list. Each row carries a colored edge stripe identifying its kind: green for Income, red for Expense, grey for Transfer. Amounts are always positive; cross-currency items show both original and converted amounts (e.g. `$10.00 → €8.57`). As a data predicate, an Account has movements when any Transaction or Transfer references it; a Category has movements when a Transaction references it — Transfers wearing the category as a label never count (a Card Payment's Payment Category is labeling, not classification). Having movements is what makes an item un-Deletable.
_Avoid_: Feed, timeline, history

**Movement Date**:
The user-selected calendar day of a Transaction or Transfer. A date, not an instant: it has no time of day and never shifts with the device's timezone — a movement created for September 1st stays September 1st on every device, in every timezone. Informational only; reporting uses the movement's stored Period.
_Avoid_: timestamp, datetime, created at

**Transaction Form**:
The Transaction capture form on the Movements screen — account, category, amount, note, date, and period shown all at once, with no compact/expanded distinction. When a Credit Card is selected as the account, a hint states that purchases on a card are counted when the Statement is paid. Revealed by the New Transaction button (the desktop sidebar's Quick Add action or the Movements controls row) or the empty-state CTA; presents as a bottom sheet on mobile and inline on desktop. Used for both recording and editing a Transaction.
_Avoid_: Quick Add, quick entry, mini form, inline add, more options

**Transfer Form**:
The Transfer capture form on the Movements screen — source account, destination account, source and destination amounts, note, date, and period shown all at once. When the destination is a Credit Card it becomes the Card Payment capture: a readonly category field showing the card's payment category and a hint showing the card's outstanding balance. Changing the destination re-resolves the category — another card wears that card's payment category; a cash account clears it. Revealed by the Add Transfer button; presents as a bottom sheet on mobile and inline on desktop, like the Transaction Form. Used for both recording and editing a Transfer.
_Avoid_: Transfer dialog, move-money form

**Net**:
Income minus Expenses aggregated over a Scope — one Period or a run of consecutive Periods — reported in Base Currency. Income and Expenses count cash: money that entered or left a Cash Account, with card spending reaching Expenses only through Card Payments. A positive Net means money kept; a negative Net means money overspent. The Savings Rate shown on Stats is Net divided by Income. Never a kind of Transaction or Transfer.
_Avoid_: profit, earnings, balance

**Stats** (formerly Dashboard):
A read-only summary screen showing a total balance in Base Currency as of the end of the Scope's To Period (per-account balances accumulated from Opening Balances and movements at or before that Period; cross-currency movements counted at their stored conversions), totals of Income, Expenses, and Net over the Scope's Periods and their averages over its Periods with movements, a per-category spending breakdown, and per-account balances as of the end of the Scope's To Period. The Income, Expenses, and Net figures count cash (Card Purchases excluded, Card Payments included), while the category breakdown counts spending (every purchase, cash or credit, each bar split into what was paid with cash and what with credit) — the two measure different things and can disagree within a Period or wherever debt is carried; they agree once every card is fully settled. When any Credit Card's balance is negative the total balance is shown as three figures — the total without debt, the Debt, and the total with debt — and collapses back to a single Total otherwise. Reached via the `/stats` route (legacy `/dashboard` redirects here).
_Avoid_: overview, summary page

**Language**:
The user's preferred display language (English or Spanish). Chosen during Onboarding, changeable in Settings, and included in a Backup so a Restore reproduces the original device's language. Governs all displayed words except the App Name, and the formatting of dates, numbers, and currency amounts.
_Avoid_: locale, i18n, translation setting

**App Name**:
"Open Expenses" — the product's brand name. Rendered identically in every Language and never translated; the sole exception to Language governing all displayed words.
_Avoid_: localized name, translated title

**Landing**:
The Public Page that introduces the product, with a single call to action that opens the app and a link to the Privacy page. Reached deliberately at the `/landing` route — via the app footer, the Privacy page, or a shared URL — and never as the default entry: the root URL enters the app directly. Opening the app from the Landing follows the same entry contract as any other navigation: an un-onboarded user is sent to Onboarding.
_Avoid_: home page, marketing page, poster

**Public Page**:
A screen reachable without completing Onboarding — the Landing and the Privacy page. The complement of the app's shell screens (Movements, Stats, Settings), which are gated by the Onboarding entry contract.
_Avoid_: public route, open page, unauthenticated page

**Onboarding**:
The first-run flow that collects language, base currency, initial accounts, and initial categories before the app is usable. Its first step asks the preferred Language; the second asks whether to restore a Backup from a cloud provider or from an uploaded file, before the wizard itself runs. Steps after the first carry a Back control; going back only navigates — it never undoes completed work (a completed Restore, the chosen Language, staged accounts and categories all persist). Restoring a Backup overwrites the chosen Language with the Backup's.
_Avoid_: Setup, wizard, first-time flow

**Draft**:
Values typed into an add form (an Onboarding account or category) that have not been added to the step's list. A Draft is never persisted and never preserved across steps: leaving the step or closing the form discards it. Drafts are deliberately not saved; typing without choosing Add is treated as no action.
_Avoid_: pending item, unsaved account

**Staged**:
An account or category added to an Onboarding step's list, pending persistence when Onboarding completes. Going back never un-stages it.
_Avoid_: temporary item, local copy

**Backup**:
A user-initiated snapshot of the full dataset saved off-device, either to a cloud provider or downloaded as a file. Backups are never triggered automatically — the user starts a cloud backup from the sidebar Backup action, the Settings backup card, or the mobile top bar quick actions, or downloads a Backup file from the sidebar action or the Settings backup card. _Avoid_: Sync, snapshot, export, autosave

**Backup Method**:
The destination of a cloud Backup — Google Drive today, with Dropbox and iCloud as future providers. Shown next to the last-backup time in the sidebar backup caption and the Settings backup card.
_Avoid_: Provider, cloud service, storage

**Restore**:
A user-initiated, full overwrite of local data from a prior Backup — from a cloud provider or an uploaded file. Restore replaces the entire local dataset and never triggers a new Backup. Restoring an older Backup ends with the same data a device that kept that data all along would hold.
_Avoid_: Recovery, import, rollback

**Pending Restore**:
A Backup fetched from a Backup Method or read from an uploaded file, waiting for the user to confirm the overwrite. There is at most one at a time, and every Restore entry point presents the same one: confirming or declining it from one place settles it everywhere. Onboarding has no Pending Restore — with no data to lose, it restores without a confirm.
_Avoid_: staged restore, restore preview

**Last Backup**:
The freshness figure shown in the sidebar caption and the Settings backup card: the time of the most recent Backup whose data this device holds. A Backup sets it to the backup's own time; a Restore sets it to the time the restored snapshot was taken — never to the restoring device's action time, and never inherited from the snapshot's mirrored profile. It answers "how fresh is the data I'm holding", not "when did this device last act".
_Avoid_: last sync, backup date of this device

**Cancelled Restore**:
A Restore attempt that ends before any data changes because the user backed out — closing the sign-in window, declining access, not picking a file, or declining a Pending Restore. It leaves local data untouched, re-enables the Restore controls, and is not a failed Restore. A sign-in window the browser blocked, or a sign-in that could not load, is not the user backing out: that Restore failed.
_Avoid_: Failed restore, restore error

**Deactivate**:
The reversible removal of an Account or Category from active use: it disappears from pickers, but every reference to it is kept intact and it can be reactivated at any time. The only form of removal available to items that have movements.
_Avoid_: Archive, disable, delete, hide

**Delete**:
The permanent, irreversible removal of an Account or Category that has no movements (a Category is un-used when no Transaction references it). Never cascades: if anything references the item, Delete is refused with an explanation and Deactivation is offered instead. One targeted exception: deleting a Credit Card also deletes its paired Payment Category in the same transaction, but only when that category itself has no Transactions (deactivated categories included); a category that carries Transactions is kept and a page-level notice explains why, while a dangling link (the category is already gone) is a silent no-op. Before deletion, the confirm step warns that the payment category will be deleted only when the pre-check says it actually will.
_Avoid_: Remove, erase, destroy

**Erase**:
A user-initiated, permanent wipe of all local data — Accounts, Categories, Transactions, Transfers, and the Profile — after which the app returns to Onboarding as a fresh start. Distinct from Restore: Erase never brings data back; it only throws it away.
_Avoid_: Reset, wipe, factory reset, clear data

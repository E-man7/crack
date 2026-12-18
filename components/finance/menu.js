// Finance area map (names only; screens.js attaches the components).
// perm: which finance_permissions() flag is needed to see the item.
export const FINANCE_MENU = [
  {
    group: 'Daily work',
    items: [
      { name: 'FinFeeDesk', title: 'Fee desk', icon: 'cash-register', perm: 'can_record', desc: 'Balances and record payments' },
      { name: 'FinLedger', title: 'Transactions', icon: 'format-list-bulleted', perm: 'can_record', desc: 'Every receipt, search and export' },
      { name: 'FinCashbook', title: 'Cashbook & day close', icon: 'book-open-variant', perm: 'can_record', desc: 'Daily totals, count cash, close the day' },
      { name: 'FinBanking', title: 'Banking & cheques', icon: 'bank-transfer', perm: 'can_record', desc: 'Deposits, cheques cleared or bounced' },
      { name: 'FinOtherIncome', title: 'Other income', icon: 'cash-plus', perm: 'can_record', desc: 'Uniform, shop, hire, grants' },
      { name: 'FinVerify', title: 'Verify a document', icon: 'shield-check-outline', perm: 'can_record', desc: 'Check a receipt or certificate code' },
    ],
  },
  {
    group: 'Billing',
    items: [
      { name: 'FinBilling', title: 'Fee structure & billing', icon: 'file-table-outline', perm: 'can_setup_fees', desc: 'Fee items, amounts per class, bill a term' },
      { name: 'FinInvoices', title: 'Invoices', icon: 'file-document-multiple-outline', perm: 'can_record', desc: 'Print and send term invoices' },
      { name: 'FinAdjustments', title: 'Discounts & adjustments', icon: 'tag-multiple-outline', perm: 'can_manage', desc: 'Discounts, waivers, credit/debit notes, refunds, transfers' },
      { name: 'FinSponsors', title: 'Sponsors & bursaries', icon: 'hand-heart-outline', perm: 'can_record', desc: 'CDF, county, NGO pledges and payments' },
    ],
  },
  {
    group: 'Collections',
    items: [
      { name: 'FinDefaulters', title: 'Defaulters & reminders', icon: 'account-alert-outline', perm: 'can_record', desc: 'Who owes, debt age, send reminders' },
      { name: 'FinPlans', title: 'Payment plans', icon: 'calendar-clock', perm: 'can_record', desc: 'Instalments agreed with parents' },
      { name: 'FinStatements', title: 'Statements & clearance', icon: 'file-certificate-outline', perm: 'can_record', desc: 'Statements, exam cards, gate passes' },
      { name: 'FinReconcile', title: 'Reconcile statements', icon: 'scale-balance', perm: 'can_manage', desc: 'Match M-PESA / bank statements' },
    ],
  },
  {
    group: 'Spending',
    items: [
      { name: 'FinExpenses', title: 'Expenses & petty cash', icon: 'cart-outline', perm: 'can_record', desc: 'Vouchers, approvals, petty cash' },
      { name: 'FinSuppliers', title: 'Suppliers', icon: 'truck-outline', perm: 'can_record', desc: 'Who you pay and what is owed' },
      { name: 'FinBudget', title: 'Budget', icon: 'chart-donut', perm: 'can_record', desc: 'Budget against actual spending' },
    ],
  },
  {
    group: 'Control',
    items: [
      { name: 'FinApprovals', title: 'Approvals', icon: 'check-decagram-outline', perm: 'can_record', desc: 'Voids, discounts, refunds waiting' },
      { name: 'FinReports', title: 'Reports & export', icon: 'chart-box-outline', perm: 'can_record', desc: 'Collections, income vs expenditure, ledger' },
      { name: 'FinAudit', title: 'Audit log', icon: 'history', perm: 'can_manage', desc: 'Who changed what, and when' },
      { name: 'FinSettings', title: 'Finance settings', icon: 'cog-outline', perm: 'can_manage', desc: 'Receipts, SMS, close the books' },
    ],
  },
];

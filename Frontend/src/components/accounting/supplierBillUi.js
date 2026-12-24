/** Shared by the supplier bill screens. */
export const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'mobile_money', label: 'Mobile money' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'check', label: 'Cheque' },
  { value: 'credit_card', label: 'Card' },
  { value: 'other', label: 'Other' },
];
export const methodLabel = (value) => PAYMENT_METHODS.find((item) => item.value === value)?.label || value;

export const billStatus = (bill) => {
  if (bill.isOverdue) return 'overdue';
  return { open: 'unpaid', partial: 'partially_paid', paid: 'paid', void: 'cancelled' }[bill.status] || bill.status;
};

export const toAmount = (value) => {
  const n = Math.round(Number(value) * 100) / 100;
  return Number.isFinite(n) ? n : 0;
};

/** Everything that shows a bill, its expenses, or the books. */
const AFFECTED = ['supplierBills', 'expenses', 'dashboard', 'journalEntries', 'ledgerReport', 'ledgerTransactions', 'booksCheck', 'accounts', 'banking', 'budget'];
export const refreshBills = (queryClient) => AFFECTED.forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));

/** Spread one amount over bills, oldest due first. */
export const spreadPayment = (bills, amount) => {
  let left = toAmount(amount);
  return Object.fromEntries(
    [...bills]
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.billNumber.localeCompare(b.billNumber))
      .map((bill) => {
        const part = Math.min(bill.balance, Math.max(left, 0));
        left = toAmount(left - part);
        return [bill.id, part > 0 ? String(toAmount(part)) : ''];
      }),
  );
};

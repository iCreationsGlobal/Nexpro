import dayjs from 'dayjs';
import { PAYMENT_TYPES } from './bankingUi';

export const RECORD_TYPES = [
  { value: 'sale', label: 'Sale' },
  { value: 'sale_return', label: 'Return' },
  { value: 'invoice', label: 'Invoice' },
  { value: 'payment', label: 'Payment' },
  { value: 'expense', label: 'Expense' },
  { value: 'bill', label: 'Supplier bill' },
  { value: 'bill_payment', label: 'Bill payment' },
  { value: 'journal', label: 'Journal entry' },
  { value: 'recurring', label: 'Recurring entry' },
  { value: 'account', label: 'Account' },
  { value: 'reconciliation', label: 'Reconciliation' },
  { value: 'asset', label: 'Fixed asset' },
  { value: 'payroll', label: 'Payroll' },
  { value: 'month', label: 'Month' },
  { value: 'payment_accounts', label: 'Payment accounts' },
  { value: 'budget', label: 'Budget' },
];
export const ACTIONS = [
  { value: 'added', label: 'Added' },
  { value: 'changed', label: 'Changed' },
  { value: 'deleted', label: 'Deleted' },
  { value: 'finished', label: 'Finished' },
  { value: 'closed', label: 'Closed' },
  { value: 'reopened', label: 'Reopened' },
];
const labelIn = (list, value) => list.find((item) => item.value === value)?.label || value;
export const typeLabel = (type) => labelIn(RECORD_TYPES, type);
export const actionLabel = (action) => labelIn(ACTIONS, action);
export const personLabel = (event) => {
  if (!event.userId) return 'Automatic';
  return `${event.userName || 'Unknown'}${event.isSupport ? ' (ABS support)' : ''}`;
};

const FIELD_LABELS = {
  total: 'Total', totalAmount: 'Total', totalGross: 'Gross pay', totalNet: 'Net pay', totalTax: 'Tax', tax: 'Tax', taxAmount: 'Tax',
  discount: 'Discount', discountAmount: 'Discount', refundAmount: 'Refund', collectAmount: 'Collected', closingBalance: 'Closing balance', amount: 'Amount',
  status: 'Status', approvalStatus: 'Approval', paymentMethod: 'Payment method', category: 'Category', description: 'Description',
  customerId: 'Customer', vendorId: 'Supplier', debitAccountId: 'Debit account', creditAccountId: 'Credit account',
  reference: 'Reference', referenceNumber: 'Reference', supplierReference: 'Supplier reference',
  invoiceDate: 'Invoice date', dueDate: 'Due date', paymentDate: 'Payment date', expenseDate: 'Expense date', billDate: 'Bill date', entryDate: 'Date',
  statementDate: 'Statement date', payDate: 'Pay date', startDate: 'Start date', endDate: 'End date',
  code: 'Code', name: 'Name', type: 'Type', isActive: 'In use', isArchived: 'Archived', autoPost: 'Post by itself', frequency: 'Repeats', interval: 'Every',
  cost: 'Cost', purchaseDate: 'Purchase date', salvageValue: 'Value at the end', lifeMonths: 'Months it lasts', disposalDate: 'Date it went', proceeds: 'Received for it',
};
const MONEY_FIELDS = new Set(['total', 'totalAmount', 'totalGross', 'totalNet', 'totalTax', 'tax', 'taxAmount', 'discount', 'discountAmount', 'refundAmount', 'collectAmount', 'closingBalance', 'amount', 'cost', 'salvageValue', 'proceeds']);
const CODE_FIELDS = new Set(['status', 'approvalStatus', 'paymentMethod', 'frequency', 'type']);

const showValue = (field, value, formatAmount) => {
  if (value === null || value === undefined) return 'nothing';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (MONEY_FIELDS.has(field)) return formatAmount(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dayjs(value).format('D MMM YYYY');
  return CODE_FIELDS.has(field) ? String(value).replace(/_/g, ' ') : String(value);
};

/** What changed, one line per field. */
export const describeChanges = (event, formatAmount) =>
  Object.entries(event.changes || {})
    .filter(([field]) => field !== 'deletedAt')
    .map(([field, { from, to }]) => {
      // A budget's changes are listed by account, as totals for the year.
      if (event.entityType === 'budget') return `${field}: ${formatAmount(from)} → ${formatAmount(to)} for the year`;
      const label = event.entityType === 'payment_accounts' ? labelIn(PAYMENT_TYPES, field) : FIELD_LABELS[field] || field;
      const empty = event.entityType === 'payment_accounts' ? 'the usual account' : null;
      return `${label}: ${(from === null && empty) || showValue(field, from, formatAmount)} → ${(to === null && empty) || showValue(field, to, formatAmount)}`;
    });

/** Where to open a record that still exists. */
export const eventLink = ({ entityType, entityId, action }) => {
  if (entityType === 'budget') return { to: '/accounting?tab=budget', feature: 'accounting' };
  if (!entityId || action === 'deleted') return null;
  if (entityType === 'sale') return { to: `/sales?open=${entityId}`, feature: 'paymentsExpenses' };
  if (entityType === 'invoice') return { to: `/invoices?openInvoiceId=${entityId}`, feature: 'invoices' };
  if (entityType === 'expense') return { to: `/expenses?open=${entityId}`, feature: 'expenses' };
  if (entityType === 'bill') return { to: `/accounting?tab=bills&bill=${entityId}`, feature: 'accounting' };
  if (entityType === 'asset') return { to: `/accounting?tab=assets&asset=${entityId}`, feature: 'accounting' };
  if (entityType === 'payroll') return { to: '/payroll', feature: 'payroll' };
  return null;
};

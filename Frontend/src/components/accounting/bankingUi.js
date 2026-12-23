import { refreshBills } from './supplierBillUi';

/** Shared by the banking screens. */
export const ACCOUNT_KINDS = [
  { value: 'bank', label: 'Bank account' },
  { value: 'mobile_money', label: 'Mobile money' },
  { value: 'cash', label: 'Cash' },
];
export const kindLabel = (kind) => ACCOUNT_KINDS.find((item) => item.value === kind)?.label || 'Waiting to reach the bank';

export const PAYMENT_TYPES = [
  { value: 'cash', label: 'Cash' },
  { value: 'mobile_money', label: 'Mobile money' },
  { value: 'card', label: 'Card' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cheque', label: 'Cheque' },
];

/** Columns a statement can have. */
export const STATEMENT_COLUMNS = [
  { key: 'date', label: 'Date' },
  { key: 'description', label: 'Description' },
  { key: 'reference', label: 'Reference' },
  { key: 'moneyIn', label: 'Money in (credit)' },
  { key: 'moneyOut', label: 'Money out (debit)' },
  { key: 'amount', label: 'Amount (one column for both)' },
  { key: 'direction', label: 'DR or CR' },
  { key: 'balance', label: 'Balance' },
  { key: 'balanceBefore', label: 'Balance before (mobile money)' },
];

export const refreshBanking = (queryClient) => {
  queryClient.invalidateQueries({ queryKey: ['banking'] });
  refreshBills(queryClient);
};

export const errorText = (error, fallback) => error?.response?.data?.message || fallback;

import dayjs from 'dayjs';

/** ₵ 1,234.50, as in the ABS web app; -₵ 12.00 when below nothing. */
export function formatAmount(amount) {
  const n = Number(amount) || 0;
  const text = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 && text !== '0.00' ? '-' : ''}₵ ${text}`;
}

export const METHOD_LABELS = { cash: 'Cash', mobile_money: 'Mobile Money', card: 'Card', pay_later: 'Pay later' };

export const receiptNumber = (n) => `#${String(n).padStart(6, '0')}`;

export const formatTime = (iso) => dayjs(iso).format('h:mm A');
export const formatDateTime = (iso) => dayjs(iso).format('D MMM YYYY, h:mm A');
export const formatDate = (date) => dayjs(date).format('D MMM YYYY');

/** Keeps digits and one dot, for money boxes. */
export const cleanMoney = (text) => {
  const cleaned = String(text).replace(/[^\d.]/g, '');
  const [whole, ...rest] = cleaned.split('.');
  return rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole;
};
export const cleanWhole = (text) => String(text).replace(/\D/g, '');

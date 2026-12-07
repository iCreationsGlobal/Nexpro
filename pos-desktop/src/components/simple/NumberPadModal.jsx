import { useCallback, useEffect, useState } from 'react';
import { Delete, X } from 'lucide-react';
import { formatAmount } from '@/lib/format';

/**
 * Number entry with big keys, from ABS Simple Mode's NumberPadModal: quick-sale amounts and stock
 * received. `money` adds a dot key for pesewas. The keyboard works too.
 */
export default function NumberPadModal({ open, title, confirmLabel = 'Add', money = false, onConfirm, onCancel }) {
  const [digits, setDigits] = useState('');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', money ? '.' : '', '0', 'del'];

  const press = useCallback((key) => {
    if (key === '') return;
    if (key === 'del') {
      setDigits((prev) => prev.slice(0, -1));
      return;
    }
    setDigits((prev) => {
      if (key === '.') return prev.includes('.') ? prev : `${prev || '0'}.`;
      if (prev.includes('.') && prev.split('.')[1].length >= 2) return prev;
      return prev.replace(/\./g, '').length >= 7 ? prev : prev + key;
    });
  }, []);

  const confirm = useCallback(() => {
    const value = Number(digits);
    if (!digits || !Number.isFinite(value) || value <= 0) return;
    onConfirm(value);
    setDigits('');
  }, [digits, onConfirm]);

  const cancel = useCallback(() => {
    setDigits('');
    onCancel();
  }, [onCancel]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (/^\d$/.test(e.key) || (money && e.key === '.')) press(e.key);
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Enter') confirm();
      else if (e.key === 'Escape') cancel();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, money, press, confirm, cancel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40" onClick={cancel}>
      <div className="relative flex w-full max-w-md flex-col items-center rounded-3xl bg-white pb-8 pt-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <button type="button" aria-label="Cancel" onClick={cancel} className="absolute right-4 top-4 p-2 text-gray-500">
          <X size={24} />
        </button>
        <p className="mb-2 text-lg font-semibold text-black">{title}</p>
        <p className="mb-4 text-[44px] font-bold leading-none text-brand">
          {money ? formatAmount(digits || 0) : digits || '0'}
        </p>
        <div className="grid w-[300px] grid-cols-3 justify-items-center">
          {keys.map((key, i) => (
            <button
              key={i}
              type="button"
              disabled={key === ''}
              onClick={() => press(key)}
              className="flex h-[72px] w-[88px] items-center justify-center rounded-xl text-3xl font-semibold text-black transition-colors hover:bg-gray-100 active:bg-gray-200 disabled:cursor-default"
              style={{ visibility: key === '' ? 'hidden' : 'visible' }}
            >
              {key === 'del' ? <Delete size={26} color="#166534" /> : key}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={!digits || Number(digits) <= 0}
          onClick={confirm}
          className="mt-4 w-4/5 rounded-2xl bg-brand py-[18px] text-xl font-bold text-white disabled:opacity-40"
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

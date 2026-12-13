import { useLayoutEffect, useRef } from 'react';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { call } from '@/lib/api';
import { cn } from '@/lib/utils';

/** Letters and numbers in a licence or support code from ABS (see electron/licence.js). */
export const CODE_CHARS = 112;

const clean = (text) => String(text || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

/** 4 rows of 7 groups of 4, the way the website and ABS write codes. */
const layout = (chars) => (chars.match(/.{1,4}/g) || [])
  .reduce((out, group, i) => out + (i === 0 ? '' : i % 7 === 0 ? '\n' : '-') + group, '');

/** The code in pasted text that has other words around it, such as an SMS. */
const findIn = (text) => {
  const match = String(text || '').toUpperCase()
    .match(/(?<![0-9A-Z])[0-9A-Z]{4}(?:[ \t\r\n-]+[0-9A-Z]{4}){27}(?![0-9A-Z])/);
  return match ? clean(match[0]) : null;
};

/**
 * The box for a code from ABS. Groups what is typed as it goes, keeps the cursor in place, counts
 * the characters, takes a pasted SMS, and can open the licence file instead of typing.
 * `value` is just the letters and numbers.
 */
export default function CodeInput({ value, onChange, onSubmit, allowFile = true, autoFocus = false, label = 'Code from ABS' }) {
  const toast = useToast();
  const ref = useRef(null);
  const caret = useRef(null);

  // Put the cursor back after the same number of letters and numbers it was after before grouping.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || caret.current == null) return;
    const shown = box.value;
    let seen = 0;
    let pos = 0;
    while (pos < shown.length && seen < caret.current) {
      if (/[0-9A-Z]/.test(shown[pos])) seen += 1;
      pos += 1;
    }
    box.setSelectionRange(pos, pos);
    caret.current = null;
  }, [value]);

  const handleChange = (e) => {
    const before = e.target.value.slice(0, e.target.selectionStart ?? e.target.value.length);
    caret.current = clean(before).length;
    onChange(clean(e.target.value));
  };

  const handlePaste = (e) => {
    const found = findIn(e.clipboardData.getData('text'));
    if (!found) return;
    e.preventDefault();
    caret.current = found.length;
    onChange(found);
  };

  const openFile = async () => {
    try {
      const code = await call('licence.openFile');
      if (code) onChange(clean(code));
    } catch (error) {
      toast.error(error.message);
    }
  };

  const count = value.length;
  const tone = count === CODE_CHARS ? 'text-emerald-700' : count > CODE_CHARS ? 'text-red-700' : 'text-muted-foreground';

  return (
    <div className="space-y-2">
      <div className="flex items-end justify-between gap-3">
        <span className="text-base font-semibold">{label}</span>
        {allowFile ? (
          <Button type="button" variant="outline" size="sm" onClick={openFile}>
            <FileText className="h-4 w-4" />
            Open licence file
          </Button>
        ) : null}
      </div>
      <textarea
        ref={ref}
        value={layout(value)}
        onChange={handleChange}
        onPaste={handlePaste}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (count === CODE_CHARS) onSubmit?.();
          }
        }}
        autoFocus={autoFocus}
        rows={4}
        aria-label={label}
        placeholder={'Type or paste the code here.\nIt has 4 lines of letters and numbers.'}
        spellCheck={false}
        autoCapitalize="characters"
        className="block w-full resize-none rounded-2xl border-2 border-border bg-card px-4 py-3 font-mono text-lg leading-8 tracking-wider outline-none focus:ring-2 focus:ring-brand"
      />
      <p className={cn('text-sm font-medium', tone)}>
        {count === CODE_CHARS
          ? 'All 112 letters and numbers are in.'
          : count > CODE_CHARS
            ? `${count - CODE_CHARS} too many. Check for a group typed twice.`
            : `${count} of 112 letters and numbers`}
      </p>
    </div>
  );
}

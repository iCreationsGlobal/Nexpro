import { forwardRef } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { formatMachineCode, normaliseMachineCode } from './posLicenceHelpers';

/**
 * Machine code field: takes it with or without the dash, in any case, and shows it as XXXX-XXXX.
 * `value` and `onChange` use the cleaned code without the dash (e.g. "7K3D9QWX").
 */
const PosMachineCodeInput = forwardRef(({ value, onChange, invalid, className, ...props }, ref) => (
  <Input
    ref={ref}
    value={formatMachineCode(value)}
    onChange={(event) => onChange(normaliseMachineCode(event.target.value))}
    placeholder="XXXX-XXXX"
    autoComplete="off"
    autoCorrect="off"
    autoCapitalize="characters"
    spellCheck={false}
    translate="no"
    aria-invalid={invalid ? 'true' : undefined}
    className={cn(
      'h-12 font-mono text-lg font-semibold uppercase tracking-[0.2em]',
      invalid && 'border-destructive focus-visible:ring-destructive',
      className,
    )}
    {...props}
  />
));

PosMachineCodeInput.displayName = 'PosMachineCodeInput';

export default PosMachineCodeInput;

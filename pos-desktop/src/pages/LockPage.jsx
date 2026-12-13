import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import PinPad from '@/components/simple/PinPad';
import { Field, inputClass } from '@/components/simple/bits';
import { LicenceDialog, licenceSummary } from '@/components/LicencePanel';
import CodeInput, { CODE_CHARS } from '@/components/CodeInput';
import { useApp } from '@/context/AppContext';
import { call } from '@/lib/api';
import { cn } from '@/lib/utils';
import logo from '@/assets/abs-logo-icon.png';

const initial = (name) => String(name || '?').trim().charAt(0).toUpperCase();

/**
 * The lock screen: tap your name, enter your PIN. Dark, like Simple Mode's PIN lock.
 */
export default function LockPage() {
  const { status, business, licence, refresh } = useApp();
  const staff = status?.staff || [];
  const [chosen, setChosen] = useState(staff.length === 1 ? staff[0] : null);
  const [resetSignal, setResetSignal] = useState(0);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [licenceOpen, setLicenceOpen] = useState(false);
  const shakeTimer = useRef(null);

  useEffect(() => () => clearTimeout(shakeTimer.current), []);

  const onPin = useCallback(async (pin) => {
    if (!chosen) return;
    setBusy(true);
    try {
      await call('auth.signIn', { staffId: chosen.id, pin });
      await refresh();
    } catch (e) {
      setError(e.message);
      setShake(true);
      clearTimeout(shakeTimer.current);
      shakeTimer.current = setTimeout(() => setShake(false), 220);
      setResetSignal((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }, [chosen, refresh]);

  const choose = (person) => {
    setChosen(person);
    setError('');
    setResetSignal((n) => n + 1);
  };

  return (
    <div className="relative flex min-h-full flex-col items-center justify-center bg-[#0f0f0f] px-6 py-10 text-white">
      {business?.logo ? (
        <img src={business.logo} alt="" className="mb-4 max-h-20 max-w-[220px] rounded-xl bg-white object-contain p-2" />
      ) : (
        <img src={logo} alt="ABS logo" className="mb-4 h-[84px] w-[84px] object-contain" />
      )}
      <p className="mb-8 text-2xl font-bold">{business?.name}</p>

      {!chosen ? (
        <>
          <p className="mb-6 text-xl font-semibold">Who is selling?</p>
          <div className="flex max-w-4xl flex-wrap justify-center gap-5">
            {staff.map((person) => (
              <button
                key={person.id}
                type="button"
                onClick={() => choose(person)}
                className="flex w-36 flex-col items-center gap-3 rounded-3xl p-4 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <span className={cn(
                  'flex h-24 w-24 items-center justify-center rounded-full text-4xl font-bold',
                  person.role === 'owner' ? 'bg-brand-lime text-black' : 'bg-white/15 text-white',
                )}
                >
                  {initial(person.name)}
                </span>
                <span className="text-center text-lg font-semibold leading-tight">{person.name}</span>
                {person.role === 'owner' ? <span className="-mt-2 text-sm text-white/60">Owner</span> : null}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className={cn('flex flex-col items-center', shake && 'animate-pin-shake')}>
          {staff.length > 1 ? (
            <button type="button" onClick={() => setChosen(null)} className="mb-4 flex items-center gap-2 text-base text-white/70 hover:text-white">
              <ArrowLeft className="h-4 w-4" />
              Not {chosen.name}?
            </button>
          ) : null}
          <p className="mb-3 text-xl font-semibold">Hi {chosen.name}, enter your PIN</p>
          <p className={cn('mb-3 h-6 text-base font-medium text-red-400', !error && 'invisible')}>{error || '.'}</p>
          <PinPad onComplete={onPin} resetSignal={resetSignal} disabled={busy} />
          <button
            type="button"
            onClick={() => (chosen.role === 'owner' ? setForgotOpen(true) : setError('Ask the owner to give you a new PIN in Settings.'))}
            className="mt-6 text-base font-medium text-white/70 underline-offset-4 hover:text-white hover:underline"
          >
            Forgot PIN?
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => setLicenceOpen(true)}
        className={cn(
          'absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-sm',
          licence?.canSell ? 'bg-white/10 text-white/80 hover:bg-white/15' : 'bg-red-600 text-white',
        )}
      >
        <ShieldCheck className="h-4 w-4" />
        {licence?.clockProblem ? "The computer's date is wrong" : licenceSummary(licence)}
      </button>

      <ForgotPinDialog open={forgotOpen} onOpenChange={setForgotOpen} />
      <LicenceDialog open={licenceOpen} onOpenChange={setLicenceOpen} />
    </div>
  );
}

/**
 * Owner forgot the PIN: the recovery code from setup, or a one-time code from ABS support.
 * Either way the owner gets a new recovery code to write down.
 */
function ForgotPinDialog({ open, onOpenChange }) {
  const { licence, refresh } = useApp();
  const toast = useToast();
  const [mode, setMode] = useState('recovery');
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [newRecovery, setNewRecovery] = useState('');

  useEffect(() => {
    if (!open) return;
    setCode('');
    setPin('');
    setPin2('');
    setError('');
    setNewRecovery('');
  }, [open, mode]);

  const submit = async () => {
    if (!/^\d{4}$/.test(pin)) return setError('The new PIN must be 4 numbers.');
    if (pin !== pin2) return setError('The two PINs are not the same.');
    setBusy(true);
    try {
      const result = mode === 'recovery'
        ? await call('auth.recover', { recoveryCode: code, newPin: pin })
        : await call('support.useCode', { code, newPin: pin });
      setNewRecovery(result.recoveryCode);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  const finish = async () => {
    onOpenChange(false);
    toast.success('Your new PIN is set.');
    await refresh();
  };

  const pinInput = (value, setValue, label) => (
    <Field label={label} icon={Lock}>
      <input
        type="password"
        inputMode="numeric"
        maxLength={4}
        value={value}
        onChange={(e) => { setValue(e.target.value.replace(/\D/g, '').slice(0, 4)); setError(''); }}
        className={`${inputClass} tracking-[0.5em]`}
      />
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] w-[min(94vw,44rem)] overflow-y-auto">
        <DialogTitle>{newRecovery ? 'Your new recovery code' : 'Set a new owner PIN'}</DialogTitle>
        <DialogDescription className="sr-only">Use your recovery code or a code from ABS.</DialogDescription>
        {newRecovery ? (
          <div className="space-y-5 text-center">
            <p className="text-lg">Your old recovery code no longer works. Write this new one down and keep it safe.</p>
            <p className="rounded-3xl border-2 border-dashed border-brand bg-brand-soft py-6 font-mono text-4xl font-bold tracking-widest text-brand">{newRecovery}</p>
            <Button type="button" variant="brand" onClick={finish} className="h-14 w-full rounded-2xl text-lg font-bold">I have written it down</Button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-muted p-1">
              {[['recovery', 'I have my recovery code'], ['support', 'Code from ABS']].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMode(key)}
                  className={cn('rounded-lg px-3 py-2.5 text-base font-medium', mode === key ? 'bg-card shadow-sm' : 'text-muted-foreground')}
                >
                  {label}
                </button>
              ))}
            </div>
            {mode === 'support' ? (
              <p className="rounded-2xl bg-muted/60 p-4 text-base">
                Call or WhatsApp ABS on <strong>{licence?.supportPhone}</strong> and read out this machine code:{' '}
                <strong className="font-mono text-lg tracking-widest">{licence?.machineCode}</strong>. ABS sends you a code that works once, today. Type it below.
              </p>
            ) : null}
            {mode === 'recovery' ? (
              <Field label="Recovery code" icon={KeyRound}>
                <input
                  autoFocus
                  value={code}
                  onChange={(e) => { setCode(e.target.value.toUpperCase()); setError(''); }}
                  placeholder="XXXX-XXXX-XXXX"
                  spellCheck={false}
                  className={`${inputClass} font-mono tracking-wider`}
                />
              </Field>
            ) : (
              <CodeInput value={code} onChange={(next) => { setCode(next); setError(''); }} allowFile={false} autoFocus />
            )}
            <div className="grid grid-cols-2 gap-4">
              {pinInput(pin, setPin, 'New PIN')}
              {pinInput(pin2, setPin2, 'New PIN again')}
            </div>
            {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
            <Button type="button" variant="brand" loading={busy} disabled={mode === 'support' ? code.length < CODE_CHARS : !code} onClick={submit} className="h-14 w-full rounded-2xl text-lg font-bold">
              Set new PIN
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

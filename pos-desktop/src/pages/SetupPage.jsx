import { useCallback, useState } from 'react';
import { MapPin, Phone, Printer, Store, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import PinPad from '@/components/simple/PinPad';
import { Field, inputClass } from '@/components/simple/bits';
import { useApp } from '@/context/AppContext';
import { call } from '@/lib/api';
import logo from '@/assets/abs-logo-icon.png';

/**
 * First run, no internet: the shop's details, the owner's PIN, then the recovery code to write
 * down (the only way back in if the owner forgets the PIN, apart from calling ABS).
 */
export default function SetupPage() {
  const { refresh } = useApp();
  const toast = useToast();
  const [step, setStep] = useState('details');
  const [details, setDetails] = useState({ name: '', phone: '', address: '', ownerName: '' });
  const [error, setError] = useState('');
  const [firstPin, setFirstPin] = useState(null);
  const [pinSignal, setPinSignal] = useState(0);
  const [pinMismatch, setPinMismatch] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [wroteItDown, setWroteItDown] = useState(false);

  const set = (key) => (e) => { setDetails((d) => ({ ...d, [key]: e.target.value })); setError(''); };

  const next = () => {
    if (details.name.trim().length < 2) return setError("Enter your shop's name.");
    if (details.ownerName.trim().length < 2) return setError('Enter your name.');
    setStep('pin');
    return undefined;
  };

  const onPin = useCallback(async (pin) => {
    if (!firstPin) {
      setFirstPin(pin);
      setPinMismatch(false);
      setPinSignal((n) => n + 1);
      return;
    }
    if (pin !== firstPin) {
      setPinMismatch(true);
      setFirstPin(null);
      setPinSignal((n) => n + 1);
      return;
    }
    setSaving(true);
    try {
      const result = await call('setup.create', {
        business: { name: details.name, phone: details.phone, address: details.address },
        owner: { name: details.ownerName, pin },
      });
      setRecoveryCode(result.recoveryCode);
      setStep('recovery');
    } catch (e) {
      toast.error(e.message);
      setFirstPin(null);
      setPinSignal((n) => n + 1);
      setStep('details');
    } finally {
      setSaving(false);
    }
  }, [firstPin, details, toast]);

  const printCode = async () => {
    try {
      await call('recovery.print', { recoveryCode });
    } catch (e) {
      toast.error(e.message);
    }
  };

  if (step === 'pin') {
    return (
      <div className="flex min-h-full flex-col items-center justify-center bg-white py-10">
        <p className="mb-2 text-2xl font-semibold text-black">{firstPin ? 'Confirm your PIN' : 'Create your 4-digit owner PIN'}</p>
        <p className="mb-6 max-w-sm text-center text-base text-gray-500">
          {firstPin ? 'Enter the same 4 numbers again' : 'You will use it to open ABS POS. Keep it secret from your cashiers.'}
        </p>
        {pinMismatch ? <p className="mb-3 text-base font-medium text-red-600">The PINs did not match. Try again.</p> : null}
        <PinPad onComplete={onPin} resetSignal={pinSignal} dotColor="#166534" keyColor="#166534" disabled={saving} />
        <Button type="button" variant="link" className="mt-6 text-base" onClick={() => { setFirstPin(null); setPinSignal((n) => n + 1); setStep('details'); }}>
          Back
        </Button>
      </div>
    );
  }

  if (step === 'recovery') {
    return (
      <div className="flex min-h-full flex-col items-center justify-center bg-white px-6 py-10">
        <div className="w-full max-w-xl space-y-6 text-center">
          <h1 className="text-3xl font-bold">Write down your recovery code</h1>
          <p className="text-lg text-muted-foreground">
            If you ever forget your owner PIN, this code lets you set a new one. Keep it somewhere safe, away from the counter.
            It is shown only now.
          </p>
          <p className="rounded-3xl border-2 border-dashed border-brand bg-brand-soft py-8 font-mono text-5xl font-bold tracking-widest text-brand">
            {recoveryCode}
          </p>
          <Button type="button" variant="outline" onClick={printCode} className="h-14 rounded-2xl px-6 text-lg">
            <Printer className="mr-2 h-5 w-5" />
            Print it
          </Button>
          <label className="flex items-center justify-center gap-3 text-lg">
            <input type="checkbox" checked={wroteItDown} onChange={(e) => setWroteItDown(e.target.checked)} className="h-6 w-6 accent-[#166534]" />
            I have written it down
          </label>
          <Button
            type="button"
            variant="brand"
            disabled={!wroteItDown}
            onClick={() => refresh()}
            className="h-16 w-full rounded-2xl text-xl font-bold"
          >
            Start using ABS POS
          </Button>
          <p className="text-base text-muted-foreground">You have a free 14-day trial. After that, ABS POS costs GH₵ 1,000 a year.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-muted/40 px-6 py-10">
      <div className="w-full max-w-2xl space-y-6 rounded-3xl bg-white p-8 shadow-sm">
        <div className="flex items-center gap-4">
          <img src={logo} alt="ABS" className="h-16 w-16" />
          <div>
            <h1 className="text-3xl font-bold">Welcome to ABS POS</h1>
            <p className="text-lg text-muted-foreground">Set up your shop. No internet needed.</p>
          </div>
        </div>
        <Field label="Shop name" icon={Store}>
          <input autoFocus value={details.name} onChange={set('name')} placeholder="e.g. Ama Provisions" className={inputClass} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Shop phone (optional)" icon={Phone}>
            <input value={details.phone} onChange={set('phone')} placeholder="e.g. 024 123 4567" className={inputClass} />
          </Field>
          <Field label="Where is the shop? (optional)" icon={MapPin}>
            <input value={details.address} onChange={set('address')} placeholder="e.g. Madina Market" className={inputClass} />
          </Field>
        </div>
        <Field label="Your name" icon={User} hint="You are the owner. You can add cashiers later.">
          <input value={details.ownerName} onChange={set('ownerName')} onKeyDown={(e) => e.key === 'Enter' && next()} placeholder="e.g. Ama Mensah" className={inputClass} />
        </Field>
        {error ? <p role="alert" className="text-base font-semibold text-red-700">{error}</p> : null}
        <Button type="button" variant="brand" onClick={next} className="h-16 w-full rounded-2xl text-xl font-bold">
          Next
        </Button>
      </div>
    </div>
  );
}

'use client'

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { CalendarCheck, CreditCard, Loader2, Lock, Smartphone, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import {
  POS_PRICE_GHS,
  addOneYear,
  cleanMachineCode,
  fetchMachine,
  formatDay,
  formatGhs,
  formatMachineCode,
  startCheckout,
  todayInGhana,
  type PaymentMethod,
  type PosMachine,
  type PosResult,
} from '@/lib/pos'
import { usePosInfo } from './usePosInfo'

type Field = 'machineCode' | 'name' | 'phone' | 'email'
type Errors = Partial<Record<Field, string>>

const METHODS: { value: PaymentMethod; label: string; note: string; icon: LucideIcon; button: string }[] = [
  { value: 'mobile_money', label: 'Mobile Money', note: 'MTN, Telecel, AirtelTigo', icon: Smartphone, button: 'with Mobile Money' },
  { value: 'card', label: 'Card', note: 'Visa or Mastercard', icon: CreditCard, button: 'by card' },
]

/** 024 123 4567, +233 24 123 4567 or +233 (0)24 123 4567, once spaces and dashes are gone. */
const GHANA_PHONE = /^(?:\+?2330?|0)\d{9}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function machineCodeError(machine: string): string | undefined {
  if (!machine) return 'Type the machine code from ABS POS.'
  if (machine.length < 8) return `The machine code has 8 letters and numbers. You typed ${machine.length}.`
  return undefined
}

function validate(values: { machine: string; name: string; phone: string; email: string }): Errors {
  const errors: Errors = {}
  errors.machineCode = machineCodeError(values.machine)
  if (values.name.trim().length < 2) errors.name = 'Type your name.'
  if (!GHANA_PHONE.test(values.phone.replace(/[\s()-]/g, '')))
    errors.phone = 'Type a Ghana phone number, like 024 123 4567.'
  if (values.email.trim() && !EMAIL.test(values.email.trim()))
    errors.email = 'Check the email address, or leave it empty.'
  return errors
}

/** "Works until X. Paying adds a year, to Y." for a computer that has had a licence. */
function renewalNote(licensedUntil: string): string {
  const today = todayInGhana()
  if (licensedUntil >= today) {
    return `This computer's licence works until ${formatDay(licensedUntil)}. Paying adds a year, to ${formatDay(addOneYear(licensedUntil))}.`
  }
  return `This computer's licence ended on ${formatDay(licensedUntil)}. Paying gives a year from today, to ${formatDay(addOneYear(today))}.`
}

const inputClass =
  'h-12 text-base border-gray-300 bg-white focus-visible:ring-2 focus-visible:ring-[#166534] aria-[invalid=true]:border-red-500'

export function PosBuyForm() {
  const info = usePosInfo()
  const price = info.status === 'ready' ? info.info.priceGhs : POS_PRICE_GHS

  /** Just the letters and numbers; shown as 7K3D-9QWX. */
  const [machine, setMachine] = useState('')
  const [name, setName] = useState('')
  const [businessName, setBusinessName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('mobile_money')
  const [errors, setErrors] = useState<Errors>({})
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [lookup, setLookup] = useState<{ code: string; result: PosResult<PosMachine> } | null>(null)

  const machineRef = useRef<HTMLInputElement>(null)
  const caret = useRef<number | null>(null)

  const machineCode = machine.length === 8 ? formatMachineCode(machine) : null
  const machineLookup = machineCode && lookup?.code === machineCode ? lookup.result : null

  // Ask the API about this computer once the whole machine code is in.
  useEffect(() => {
    if (!machineCode) return
    const controller = new AbortController()
    fetchMachine(machineCode, controller.signal).then((result) => {
      if (!controller.signal.aborted) setLookup({ code: machineCode, result })
    })
    return () => controller.abort()
  }, [machineCode])

  // Keep the cursor after the same letter when the dash is added or removed.
  useLayoutEffect(() => {
    const box = machineRef.current
    if (!box || caret.current == null) return
    const shown = box.value
    let seen = 0
    let pos = 0
    while (pos < shown.length && seen < caret.current) {
      if (shown[pos] !== '-') seen += 1
      pos += 1
    }
    box.setSelectionRange(pos, pos)
    caret.current = null
  }, [machine])

  // Back from Paystack with the browser's Back button: the page can come back from cache.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setSubmitting(false)
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])

  const clearError = (field: Field) =>
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev))

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    const found = validate({ machine, name, phone, email })
    setErrors(found)
    setSubmitError(null)
    const first = (['machineCode', 'name', 'phone', 'email'] as Field[]).find((f) => found[f])
    if (first) {
      document.getElementById(`pos-${first}`)?.focus()
      return
    }

    setSubmitting(true)
    const result = await startCheckout({
      machineCode: formatMachineCode(machine),
      name: name.trim(),
      businessName: businessName.trim() || undefined,
      phone: phone.trim(),
      email: email.trim() || undefined,
      paymentMethod: method,
    })
    if (!result.ok) {
      setSubmitError(result.message)
      setSubmitting(false)
      return
    }
    window.location.href = result.data.authorizationUrl
  }

  const machineError =
    errors.machineCode ||
    (machineLookup && !machineLookup.ok && machineLookup.status === 400 ? machineLookup.message : undefined)
  const licensedUntil = machineLookup?.ok ? machineLookup.data.licensedUntil : null
  const chosen = METHODS.find((m) => m.value === method) ?? METHODS[0]

  const describedBy = (...ids: (string | false | null | undefined)[]) => ids.filter(Boolean).join(' ') || undefined

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-5" aria-label="Buy or renew your ABS POS licence">
      {/* Machine code */}
      <div>
        <Label htmlFor="pos-machineCode" className="text-base text-gray-900">
          Machine code
        </Label>
        <p id="pos-machineCode-hint" className="mt-1 text-sm text-gray-600">
          In ABS POS: <strong>Settings &gt; Licence</strong>. It looks like{' '}
          <span className="font-mono font-semibold">7K3D-9QWX</span>
        </p>
        <Input
          ref={machineRef}
          id="pos-machineCode"
          name="machineCode"
          value={formatMachineCode(machine)}
          onChange={(e) => {
            const raw = e.target.value
            const before = raw.slice(0, e.target.selectionStart ?? raw.length)
            caret.current = Math.min(cleanMachineCode(before).length, 8)
            setMachine(cleanMachineCode(raw).slice(0, 8))
            clearError('machineCode')
          }}
          onBlur={() => {
            if (machine) setErrors((prev) => ({ ...prev, machineCode: machineCodeError(machine) }))
          }}
          placeholder="XXXX-XXXX"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={machineError ? true : undefined}
          aria-describedby={describedBy('pos-machineCode-hint', machineError && 'pos-machineCode-error', licensedUntil && 'pos-machineCode-note')}
          className={cn(inputClass, 'mt-2 h-14 max-w-xs font-mono text-2xl font-semibold tracking-[0.2em] uppercase placeholder:tracking-[0.2em] placeholder:text-gray-300')}
        />
        {machineError ? (
          <p id="pos-machineCode-error" className="mt-2 text-sm font-medium text-red-700">
            {machineError}
          </p>
        ) : null}
        {machineCode && !machineLookup ? (
          <p className="mt-2 text-sm text-gray-500" role="status">
            Checking this computer…
          </p>
        ) : null}
        {licensedUntil ? (
          <p
            id="pos-machineCode-note"
            role="status"
            className="mt-3 flex gap-2 rounded-xl bg-[#dcfce7] p-3 text-sm font-medium text-[#14532d]"
          >
            <CalendarCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {renewalNote(licensedUntil)}
          </p>
        ) : null}
      </div>

      {/* Buyer */}
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="pos-name" className="text-base text-gray-900">
            Your name
          </Label>
          <Input
            id="pos-name"
            name="name"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              clearError('name')
            }}
            autoComplete="name"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={describedBy(errors.name && 'pos-name-error')}
            className={cn(inputClass, 'mt-2')}
          />
          {errors.name ? (
            <p id="pos-name-error" className="mt-2 text-sm font-medium text-red-700">
              {errors.name}
            </p>
          ) : null}
        </div>
        <div>
          <Label htmlFor="pos-businessName" className="text-base text-gray-900">
            Business name <span className="font-normal text-gray-500">(optional)</span>
          </Label>
          <Input
            id="pos-businessName"
            name="businessName"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            autoComplete="organization"
            className={cn(inputClass, 'mt-2')}
          />
        </div>
        <div>
          <Label htmlFor="pos-phone" className="text-base text-gray-900">
            Phone number
          </Label>
          <p id="pos-phone-hint" className="mt-1 text-sm text-gray-600">
            We send your licence code here by SMS.
          </p>
          <Input
            id="pos-phone"
            name="phone"
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value)
              clearError('phone')
            }}
            autoComplete="tel"
            placeholder="024 123 4567"
            aria-invalid={errors.phone ? true : undefined}
            aria-describedby={describedBy('pos-phone-hint', errors.phone && 'pos-phone-error')}
            className={cn(inputClass, 'mt-2')}
          />
          {errors.phone ? (
            <p id="pos-phone-error" className="mt-2 text-sm font-medium text-red-700">
              {errors.phone}
            </p>
          ) : null}
        </div>
        <div>
          <Label htmlFor="pos-email" className="text-base text-gray-900">
            Email <span className="font-normal text-gray-500">(optional)</span>
          </Label>
          <p id="pos-email-hint" className="mt-1 text-sm text-gray-600">
            We also email the code and licence file.
          </p>
          <Input
            id="pos-email"
            name="email"
            type="email"
            inputMode="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              clearError('email')
            }}
            autoComplete="email"
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={describedBy('pos-email-hint', errors.email && 'pos-email-error')}
            className={cn(inputClass, 'mt-2')}
          />
          {errors.email ? (
            <p id="pos-email-error" className="mt-2 text-sm font-medium text-red-700">
              {errors.email}
            </p>
          ) : null}
        </div>
      </div>

      {/* Payment method */}
      <fieldset>
        <legend className="text-base font-medium text-gray-900">Pay with</legend>
        <div className="mt-2 grid grid-cols-2 gap-3">
          {METHODS.map((option) => {
            const Icon = option.icon
            const checked = method === option.value
            return (
              <label
                key={option.value}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3 sm:p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#166534] has-[:focus-visible]:ring-offset-2',
                  checked ? 'border-[#166534] bg-[#dcfce7]/60' : 'border-gray-200 bg-white hover:border-gray-300'
                )}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value={option.value}
                  checked={checked}
                  onChange={() => setMethod(option.value)}
                  className="mt-1 h-4 w-4 shrink-0 accent-[#166534]"
                />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 font-semibold text-gray-900">
                    <Icon className="h-4 w-4 text-[#166534]" aria-hidden="true" />
                    {option.label}
                  </span>
                  <span className="mt-0.5 block text-xs text-gray-600">{option.note}</span>
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>

      {submitError ? (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-800">
          {submitError}
        </p>
      ) : null}

      <div>
        <Button
          type="submit"
          size="lg"
          disabled={submitting}
          className="h-14 w-full text-base sm:text-lg font-semibold bg-[#166534] hover:bg-[#14532d] text-white focus-visible:ring-2 focus-visible:ring-[#166534] focus-visible:ring-offset-2"
        >
          {submitting ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              Opening Paystack…
            </>
          ) : (
            <>
              <Lock className="h-5 w-5" aria-hidden="true" />
              Pay {formatGhs(price)} {chosen.button}
            </>
          )}
        </Button>
        <p className="mt-3 text-center text-sm text-gray-600">
          Paystack opens so you can pay safely. Then you come back here to get your licence code.
        </p>
      </div>
    </form>
  )
}

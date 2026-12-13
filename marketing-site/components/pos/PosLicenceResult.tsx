'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Copy, FileDown, Loader2, Phone, RefreshCw, XCircle } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { WhatsAppIcon } from '@/components/ui/WhatsAppIcon'
import { CONTACT_PHONE_E164, WHATSAPP_SUPPORT_URL } from '@/lib/constants'
import { cn } from '@/lib/utils'
import { SUPPORT_PHONE_DISPLAY, fetchCheckout, formatDay, type PosCheckoutStatus } from '@/lib/pos'

const POLL_EVERY_MS = 3000
const POLL_FOR_MS = 60000

type View =
  | { kind: 'checking' }
  | { kind: 'pending' }
  | { kind: 'waited'; message?: string }
  | { kind: 'paid'; data: PosCheckoutStatus & { code: string; codeRows: string[] } }
  | { kind: 'failed' }
  | { kind: 'error'; message: string }

const primaryButton =
  'h-12 px-6 text-base font-semibold bg-[#166534] hover:bg-[#14532d] text-white focus-visible:ring-2 focus-visible:ring-[#166534] focus-visible:ring-offset-2'
const outlineButton =
  'h-12 px-6 text-base font-semibold border-[#166534] text-[#166534] hover:bg-[#dcfce7] focus-visible:ring-2 focus-visible:ring-[#166534] focus-visible:ring-offset-2'

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older phone browsers: copy through a hidden text box.
    const box = document.createElement('textarea')
    box.value = text
    box.setAttribute('readonly', '')
    box.style.position = 'fixed'
    box.style.opacity = '0'
    document.body.appendChild(box)
    box.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    box.remove()
    return ok
  }
}

function saveTextFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function HelpLine({ reference }: { reference?: string }) {
  return (
    <div className="mt-8 rounded-xl bg-gray-50 p-4 text-sm text-gray-700">
      <p>
        Need help? Call or WhatsApp <strong>{SUPPORT_PHONE_DISPLAY}</strong>
        {reference ? (
          <>
            {' '}
            and give this payment reference: <span className="font-mono break-all">{reference}</span>
          </>
        ) : null}
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <a
          href={`tel:${CONTACT_PHONE_E164}`}
          className="inline-flex items-center gap-2 rounded-md font-medium text-[#166534] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#166534]"
        >
          <Phone className="h-4 w-4" aria-hidden="true" />
          Call {SUPPORT_PHONE_DISPLAY}
        </a>
        <a
          href={WHATSAPP_SUPPORT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 rounded-md font-medium text-[#166534] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#166534]"
        >
          <WhatsAppIcon size={16} />
          WhatsApp us
        </a>
      </div>
    </div>
  )
}

/** The licence code as 4 rows of 7 groups, big enough to type from a phone screen. */
function LicenceCode({ rows }: { rows: string[] }) {
  return (
    <ol className="space-y-2" aria-label={`Licence code, ${rows.length} rows`}>
      {rows.map((row, i) => (
        <li
          key={i}
          className="flex flex-col gap-1 overflow-x-auto rounded-xl border border-gray-200 bg-white px-3 py-2.5 sm:flex-row sm:items-center sm:gap-4"
        >
          <span className="shrink-0 text-xs font-semibold uppercase tracking-wide text-gray-500 sm:w-12">
            Row {i + 1}
          </span>
          <span className="grid grid-cols-4 gap-x-2 gap-y-1 font-mono text-xl font-semibold tracking-wider text-gray-900 sm:grid-cols-7 sm:gap-x-3 md:text-2xl">
            {row.split('-').map((group, j) => (
              <span key={j}>{group}</span>
            ))}
          </span>
        </li>
      ))}
    </ol>
  )
}

function Paid({ data }: { data: Extract<View, { kind: 'paid' }>['data'] }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (copy === 'idle') return
    const timer = setTimeout(() => setCopy('idle'), 3000)
    return () => clearTimeout(timer)
  }, [copy])

  const sentTo = [
    data.sentBySms ? `by SMS to ${data.sentBySms}` : null,
    data.sentByEmail ? `by email to ${data.sentByEmail}` : null,
  ].filter(Boolean)

  return (
    <>
      <div className="mt-6 rounded-2xl border-2 border-[#166534]/30 bg-[#f0fdf4] p-3 sm:p-5">
        <h2 className="mb-3 text-base font-semibold text-gray-900">Your licence code</h2>
        <LicenceCode rows={data.codeRows} />
        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <Button
            type="button"
            className={primaryButton}
            onClick={async () => setCopy((await copyText(data.code)) ? 'copied' : 'failed')}
          >
            <Copy className="h-5 w-5" aria-hidden="true" />
            {copy === 'copied' ? 'Copied' : 'Copy code'}
          </Button>
          {data.licenceFile ? (
            <Button
              type="button"
              variant="outline"
              className={outlineButton}
              onClick={() => data.licenceFile && saveTextFile(data.licenceFile.name, data.licenceFile.text)}
            >
              <FileDown className="h-5 w-5" aria-hidden="true" />
              Download licence file
            </Button>
          ) : null}
        </div>
        <p className="mt-2 min-h-5 text-sm text-gray-700" aria-live="polite">
          {copy === 'copied' ? 'The code is copied. Paste it where you need it.' : null}
          {copy === 'failed' ? 'Could not copy. Write the code down or download the licence file.' : null}
        </p>
      </div>

      <p className="mt-5 text-base text-gray-800">
        Works until <strong>{formatDay(data.licensedUntil)}</strong> on machine{' '}
        <strong className="font-mono">{data.machineCode}</strong>
      </p>
      {sentTo.length > 0 ? (
        <p className="mt-1 text-base text-gray-800">We also sent it {sentTo.join(' and ')}.</p>
      ) : null}

      <div className="mt-8">
        <h2 className="text-lg font-semibold text-gray-900">Put the code into ABS POS</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-6 text-base text-gray-800 marker:font-semibold marker:text-[#166534]">
          <li>Open ABS POS on your computer.</li>
          <li>
            Go to <strong>Settings &gt; Licence</strong>.
          </li>
          <li>
            Type the code, one row at a time, then click <strong>Add code</strong>.
          </li>
        </ol>
        <p className="mt-3 text-base text-gray-800">
          Or save the licence file to a USB stick, put it in the computer and click{' '}
          <strong>Open licence file</strong>.
        </p>
      </div>
    </>
  )
}

export function PosLicenceResult({ reference }: { reference: string }) {
  const [view, setView] = useState<View>({ kind: 'checking' })
  const [round, setRound] = useState(0)
  const headingRef = useRef<HTMLHeadingElement>(null)

  // Ask every 3 s while the payment is pending, for about a minute.
  useEffect(() => {
    if (!reference) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const startedAt = Date.now()

    const check = async () => {
      const result = await fetchCheckout(reference)
      if (stopped) return
      const timeUp = Date.now() - startedAt >= POLL_FOR_MS

      if (result.ok) {
        const data = result.data
        if (data.status === 'paid' && data.code && data.codeRows?.length) {
          setView({ kind: 'paid', data: { ...data, code: data.code, codeRows: data.codeRows } })
          return
        }
        if (data.status === 'failed') {
          setView({ kind: 'failed' })
          return
        }
        if (timeUp) {
          setView({ kind: 'waited' })
          return
        }
        setView({ kind: 'pending' })
      } else if (result.status !== 0 && result.status < 500 && result.status !== 429) {
        // Unknown reference and the like: asking again will not help.
        setView({ kind: 'error', message: result.message })
        return
      } else if (timeUp) {
        setView({ kind: 'waited', message: result.message })
        return
      }
      timer = setTimeout(check, POLL_EVERY_MS)
    }

    check()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [reference, round])

  // Move focus to the answer so screen readers hear it.
  useEffect(() => {
    if (view.kind === 'paid' || view.kind === 'failed' || view.kind === 'error' || view.kind === 'waited') {
      headingRef.current?.focus()
    }
  }, [view.kind])

  const checkAgain = () => {
    setView({ kind: 'checking' })
    setRound((n) => n + 1)
  }

  const heading = 'text-2xl sm:text-3xl font-bold text-gray-900 outline-none'

  if (!reference) {
    return (
      <div>
        <h1 className={heading}>No payment to show</h1>
        <p className="mt-3 text-base text-gray-700">
          This page shows your ABS POS licence code after you pay. To buy or renew a licence, go to
          the ABS POS page.
        </p>
        <Link href="/pos" className={cn(buttonVariants({ size: 'lg' }), primaryButton, 'mt-6')}>
          Go to ABS POS
        </Link>
      </div>
    )
  }

  if (view.kind === 'checking' || view.kind === 'pending') {
    return (
      <div>
        <Loader2 className="h-10 w-10 animate-spin text-[#166534]" aria-hidden="true" />
        <div role="status">
          <h1 className={cn(heading, 'mt-4')}>
            {view.kind === 'checking' ? 'Checking your payment…' : 'Waiting for your payment'}
          </h1>
          <p className="mt-3 text-base text-gray-700">
            If you paid with Mobile Money, approve the payment on your phone. This page checks again
            by itself. Please keep it open.
          </p>
        </div>
        <HelpLine reference={reference} />
      </div>
    )
  }

  if (view.kind === 'waited') {
    return (
      <div>
        <h1 ref={headingRef} tabIndex={-1} className={heading}>
          We have not received your payment yet
        </h1>
        <p className="mt-3 text-base text-gray-700">
          {view.message ??
            'Mobile Money can take a few minutes. If you approved the payment, wait a moment and check again.'}
        </p>
        <Button type="button" size="lg" className={cn(primaryButton, 'mt-6')} onClick={checkAgain}>
          <RefreshCw className="h-5 w-5" aria-hidden="true" />
          Check again
        </Button>
        <HelpLine reference={reference} />
      </div>
    )
  }

  if (view.kind === 'failed') {
    return (
      <div>
        <XCircle className="h-10 w-10 text-red-600" aria-hidden="true" />
        <h1 ref={headingRef} tabIndex={-1} className={cn(heading, 'mt-4')}>
          Payment did not go through
        </h1>
        <p className="mt-3 text-base text-gray-700">
          Your payment was not completed, so no licence code was made. You can try again with Mobile
          Money or a card.
        </p>
        <Link href="/pos#buy" className={cn(buttonVariants({ size: 'lg' }), primaryButton, 'mt-6')}>
          Try paying again
        </Link>
        <HelpLine reference={reference} />
      </div>
    )
  }

  if (view.kind === 'error') {
    return (
      <div>
        <XCircle className="h-10 w-10 text-red-600" aria-hidden="true" />
        <h1 ref={headingRef} tabIndex={-1} className={cn(heading, 'mt-4')}>
          We could not show this payment
        </h1>
        <p className="mt-3 text-base text-gray-700">{view.message}</p>
        <Link href="/pos#buy" className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), outlineButton, 'mt-6')}>
          Back to ABS POS
        </Link>
        <HelpLine reference={reference} />
      </div>
    )
  }

  return (
    <div>
      <CheckCircle2 className="h-10 w-10 text-[#166534]" aria-hidden="true" />
      <h1 ref={headingRef} tabIndex={-1} className={cn(heading, 'mt-4')}>
        Payment received
      </h1>
      <Paid data={view.data} />
      <HelpLine />
    </div>
  )
}

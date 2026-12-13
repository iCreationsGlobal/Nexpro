import type { Metadata } from 'next'
import { PosLicenceResult } from '@/components/pos/PosLicenceResult'

/** Paystack sends buyers back here; the page holds a licence code, so keep it out of search. */
export const metadata: Metadata = {
  title: 'Your ABS POS licence',
  description: 'Your ABS POS licence code after paying.',
  alternates: {
    canonical: '/pos/licence',
  },
  robots: {
    index: false,
    follow: false,
  },
}

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

function firstValue(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() || ''
}

export default async function PosLicencePage({ searchParams }: PageProps) {
  const params = await searchParams
  // Paystack adds both ?reference= and ?trxref= with the same value.
  const reference = firstValue(params.reference) || firstValue(params.trxref)

  return (
    <main className="min-h-screen bg-white pt-24 sm:pt-32 pb-16 sm:pb-24 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <PosLicenceResult reference={reference} />
      </div>
    </main>
  )
}

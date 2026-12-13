import type { Metadata } from 'next'
import {
  ArrowRight,
  BarChart3,
  Banknote,
  Check,
  DatabaseBackup,
  Download,
  KeyRound,
  LayoutGrid,
  Lock,
  Monitor,
  Package,
  Phone,
  Printer,
  Smartphone,
  Users,
  Wallet,
  WifiOff,
} from 'lucide-react'
import { PosBuyForm } from '@/components/pos/PosBuyForm'
import { PosDownload } from '@/components/pos/PosDownload'
import { PosScreenMockup } from '@/components/pos/PosScreenMockup'
import { buttonVariants } from '@/components/ui/button'
import { WhatsAppIcon } from '@/components/ui/WhatsAppIcon'
import { CONTACT_PHONE_E164, SUPPORT_HOURS, WHATSAPP_SUPPORT_URL } from '@/lib/constants'
import { POS_PRICE_GHS, POS_TRIAL_DAYS, SUPPORT_PHONE_DISPLAY, formatGhs } from '@/lib/pos'
import { cn } from '@/lib/utils'

export const metadata: Metadata = {
  title: 'ABS POS for Windows',
  description:
    'ABS POS is a point of sale for Windows 10 and 11 that works with no internet. Sell with product photos, take cash, MoMo or card, print receipts and track stock. Free for 14 days, then GH₵ 1,000 a year.',
  alternates: {
    canonical: '/pos',
  },
}

const PRICE = formatGhs(POS_PRICE_GHS)

const offlinePoints = [
  {
    icon: WifiOff,
    title: 'No internet needed',
    description: 'Everything is on your shop computer. Sell all day with no data and no network.',
  },
  {
    icon: Monitor,
    title: 'Looks like ABS Simple Mode',
    description: 'If you use ABS Simple Mode, you already know how to use ABS POS.',
  },
  {
    icon: Smartphone,
    title: 'Pay for it on your phone',
    description: `Buy your licence here with MoMo or card. Then type the code into ABS POS.`,
  },
  {
    icon: KeyRound,
    title: 'One price a year',
    description: `${PRICE} a year for one computer. No monthly bills.`,
  },
]

const features = [
  {
    icon: LayoutGrid,
    title: 'Sell with photos',
    description: 'Tap a product photo to add it to the sale. Quick for you and your staff.',
  },
  {
    icon: Lock,
    title: 'PIN lock',
    description: 'Each person taps their name and types a PIN. You see who sold what.',
  },
  {
    icon: Banknote,
    title: 'Cash, MoMo or Card',
    description: 'Mark how each customer paid, so your cash and MoMo add up at closing.',
  },
  {
    icon: Printer,
    title: 'Printed receipts',
    description: 'Print a receipt for each sale, and your end-of-day summary.',
  },
  {
    icon: Package,
    title: 'Stock',
    description: 'Stock goes down with every sale, so you always know what is left.',
  },
  {
    icon: Users,
    title: 'Customers',
    description: 'Keep your customers’ names and phone numbers in one place.',
  },
  {
    icon: Wallet,
    title: 'Expenses',
    description: 'Write down what you spend, so you see your real profit.',
  },
  {
    icon: BarChart3,
    title: 'Reports',
    description: 'See sales and profit for today, this week or this month.',
  },
  {
    icon: DatabaseBackup,
    title: 'Backups',
    description: 'ABS POS saves a backup of your records every day.',
  },
]

const steps = [
  {
    title: 'Download and install',
    description:
      'Download ABS POS on your Windows 10 or 11 computer and install it. You need internet only for the download.',
  },
  {
    title: `Sell free for ${POS_TRIAL_DAYS} days`,
    description: `Use everything free for ${POS_TRIAL_DAYS} days. No code and no payment needed to start.`,
  },
  {
    title: 'Buy a licence with your machine code',
    description: `Find your machine code in Settings > Licence. Pay ${PRICE} below, then type the code we give you into ABS POS.`,
  },
]

const buyPoints = [
  'One year for one computer',
  'Already have a licence? Paying adds a year to it',
  'Your code shows on screen right after you pay',
  'We also send it to your phone by SMS',
]

export default function PosPage() {
  return (
    <main className="min-h-screen bg-white">
      {/* Hero: what it is + download */}
      <section
        className="pt-24 sm:pt-32 pb-12 sm:pb-20 px-4 sm:px-6 lg:px-8"
        style={{
          backgroundColor: '#faf9f6',
          backgroundImage:
            'linear-gradient(rgba(0,0,0,0.02) 1px, transparent 1px), linear-gradient(90deg, rgba(0,0,0,0.02) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      >
        <div className="mx-auto max-w-7xl grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-14 items-center">
          <div className="section-fade-in">
            <div className="inline-flex items-center gap-2 bg-[#166534]/10 text-[#166534] px-4 py-2 rounded-full text-sm font-medium mb-6">
              <WifiOff className="h-4 w-4" aria-hidden="true" />
              Works with no internet
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-gray-900 mb-4">
              ABS POS <span className="text-[#166534]">for Windows</span>
            </h1>
            <p className="text-lg sm:text-xl text-gray-600 mb-8 max-w-xl">
              Sell, print receipts and keep your stock right on your shop computer. No internet, no
              data. It looks and works like ABS Simple Mode.
            </p>
            <div id="download" className="scroll-mt-24">
              <PosDownload />
            </div>
            <p className="mt-6 text-base text-gray-700">
              <strong>Free for {POS_TRIAL_DAYS} days.</strong> Then {PRICE} a year.{' '}
              <a
                href="#buy"
                className="font-medium text-[#166534] underline underline-offset-4 hover:text-[#14532d] rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#166534]"
              >
                Buy or renew a licence
              </a>
            </p>
          </div>
          <div className="section-fade-in flex justify-center lg:justify-end" style={{ animationDelay: '0.1s' }}>
            <PosScreenMockup />
          </div>
        </div>
      </section>

      {/* No internet band */}
      <section className="py-10 sm:py-20 px-4 sm:px-6 lg:px-8 bg-[#166534]">
        <div className="mx-auto max-w-7xl">
          <div className="text-center mb-10 sm:mb-12">
            <h2 className="text-3xl sm:text-4xl font-bold text-white mb-4">No network? Keep selling.</h2>
            <p className="text-lg sm:text-xl text-green-100 max-w-2xl mx-auto">
              ABS POS is made for shops where the internet is slow, costly or not there at all.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
            {offlinePoints.map((point) => {
              const Icon = point.icon
              return (
                <div key={point.title} className="flex items-start gap-4 rounded-xl bg-white p-5 sm:p-6">
                  <div className="p-3 rounded-lg bg-[#166534]/10 shrink-0">
                    <Icon className="h-6 w-6 text-[#166534]" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-gray-900">{point.title}</h3>
                    <p className="mt-1 text-base text-gray-600">{point.description}</p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="py-10 sm:py-20 px-4 sm:px-6 lg:px-8 bg-gray-50">
        <div className="mx-auto max-w-7xl">
          <div className="text-center mb-10 sm:mb-12">
            <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 mb-4">Everything you need at the counter</h2>
            <p className="text-lg sm:text-xl text-gray-600 max-w-2xl mx-auto">
              Selling, stock, money and reports in one app on your computer.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {features.map((feature) => {
              const Icon = feature.icon
              return (
                <div
                  key={feature.title}
                  className="flex items-start gap-4 rounded-xl border border-gray-200 bg-white p-5 hover:border-[#166534]/50 transition-colors"
                >
                  <div className="inline-flex p-3 rounded-lg bg-[#a3e635]/20 text-[#166534] shrink-0">
                    <Icon className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-gray-900">{feature.title}</h3>
                    <p className="mt-1 text-base text-gray-600">{feature.description}</p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="py-10 sm:py-20 px-4 sm:px-6 lg:px-8 bg-white">
        <div className="mx-auto max-w-5xl">
          <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 mb-10 sm:mb-12 text-center">How it works</h2>
          <ol className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {steps.map((step, index) => (
              <li key={step.title} className="rounded-2xl border border-gray-200 bg-white p-6">
                <span
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-[#166534] text-xl font-bold text-white"
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                <h3 className="mt-4 text-lg font-semibold text-gray-900">
                  <span className="sr-only">Step {index + 1}: </span>
                  {step.title}
                </h3>
                <p className="mt-2 text-base text-gray-600">{step.description}</p>
              </li>
            ))}
          </ol>
          <div className="mt-8 text-center">
            <a
              href="#download"
              className={cn(
                buttonVariants({ variant: 'outline', size: 'lg' }),
                'h-12 px-6 text-base font-semibold border-[#166534] text-[#166534] hover:bg-[#dcfce7] focus-visible:ring-2 focus-visible:ring-[#166534] focus-visible:ring-offset-2'
              )}
            >
              <Download className="h-5 w-5" aria-hidden="true" />
              Go to the download
            </a>
          </div>
        </div>
      </section>

      {/* Buy or renew */}
      <section id="buy" className="scroll-mt-20 py-10 sm:py-20 px-4 sm:px-6 lg:px-8 bg-gray-50">
        <div className="mx-auto max-w-6xl">
          <div className="text-center mb-8 sm:mb-12">
            <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 mb-4">Buy or renew your licence</h2>
            <p className="text-lg sm:text-xl text-gray-600 max-w-2xl mx-auto">
              {PRICE} a year. Pay with Mobile Money or card and get your code straight away.
            </p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] gap-6 items-start">
            <div className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-8">
              <PosBuyForm />
            </div>
            <aside className="space-y-4">
              <div className="rounded-2xl bg-[#166534] p-6 text-white">
                <p className="text-sm font-medium text-green-100">ABS POS licence</p>
                <p className="mt-1 text-4xl font-bold">
                  {PRICE}
                  <span className="text-lg font-medium text-green-100"> / year</span>
                </p>
                <ul className="mt-5 space-y-3">
                  {buyPoints.map((point) => (
                    <li key={point} className="flex items-start gap-3">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#a3e635]">
                        <Check className="h-3.5 w-3.5 text-[#166534]" aria-hidden="true" />
                      </span>
                      <span className="text-base text-green-50">{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-2xl border border-gray-200 bg-white p-6">
                <h3 className="text-lg font-semibold text-gray-900">Where is my machine code?</h3>
                <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-base text-gray-700 marker:font-semibold marker:text-[#166534]">
                  <li>Open ABS POS on the shop computer.</li>
                  <li>
                    Go to <strong>Settings &gt; Licence</strong>.
                  </li>
                  <li>
                    Copy the 8 letters and numbers, like{' '}
                    <span className="font-mono font-semibold">7K3D-9QWX</span>.
                  </li>
                </ol>
                <p className="mt-3 text-sm text-gray-600">
                  Each computer has its own machine code and needs its own licence.
                </p>
              </div>
            </aside>
          </div>
        </div>
      </section>

      {/* Help */}
      <section className="py-10 sm:py-16 px-4 sm:px-6 lg:px-8 bg-white">
        <div className="mx-auto max-w-4xl rounded-2xl border border-gray-200 p-6 sm:p-8 text-center">
          <h2 className="text-2xl sm:text-3xl font-bold text-gray-900">Need help?</h2>
          <p className="mt-3 text-base sm:text-lg text-gray-600">
            Call or WhatsApp us on <strong className="text-gray-900">{SUPPORT_PHONE_DISPLAY}</strong>. We help you
            install ABS POS and add your licence. {SUPPORT_HOURS}.
          </p>
          <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
            <a
              href={`tel:${CONTACT_PHONE_E164}`}
              className={cn(
                buttonVariants({ size: 'lg' }),
                'h-12 px-6 text-base font-semibold bg-[#166534] hover:bg-[#14532d] text-white focus-visible:ring-2 focus-visible:ring-[#166534] focus-visible:ring-offset-2'
              )}
            >
              <Phone className="h-5 w-5" aria-hidden="true" />
              Call {SUPPORT_PHONE_DISPLAY}
            </a>
            <a
              href={WHATSAPP_SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                buttonVariants({ variant: 'outline', size: 'lg' }),
                'h-12 px-6 text-base font-semibold border-[#166534] text-[#166534] hover:bg-[#dcfce7] focus-visible:ring-2 focus-visible:ring-[#166534] focus-visible:ring-offset-2'
              )}
            >
              <WhatsAppIcon size={20} />
              WhatsApp us
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        </div>
      </section>
    </main>
  )
}

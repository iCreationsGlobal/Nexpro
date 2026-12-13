'use client'

import { Download, ShieldAlert } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  POS_DOWNLOAD_32_PATH,
  POS_DOWNLOAD_PATH,
  SUPPORT_PHONE_DISPLAY,
  formatSize,
} from '@/lib/pos'
import { usePosInfo } from './usePosInfo'

/**
 * The "Download for Windows" button with version and size from GET /info.
 * Plain <a> on purpose: /download/abs-pos is a redirect to the API, not a page to prefetch.
 */
export function PosDownload() {
  const state = usePosInfo()
  const download = state.status === 'ready' ? state.info.download : undefined

  if (state.status === 'ready' && !download) {
    return (
      <div className="max-w-md">
        <p
          className="inline-flex h-14 w-full sm:w-auto items-center justify-center gap-2 rounded-md border-2 border-dashed border-[#166534]/40 bg-white px-8 text-lg font-semibold text-[#166534]"
          role="status"
        >
          <Download className="h-5 w-5" aria-hidden="true" />
          Download coming soon
        </p>
        <p className="mt-3 text-sm text-gray-600">
          Call or WhatsApp {SUPPORT_PHONE_DISPLAY} and we will tell you when it is ready.
        </p>
      </div>
    )
  }

  const details = download
    ? [`Version ${download.version}`, formatSize(download.sizeBytes), 'Windows 10 and 11']
        .filter(Boolean)
        .join(' · ')
    : 'Windows 10 and 11'

  return (
    <div className="max-w-md">
      <a
        href={POS_DOWNLOAD_PATH}
        className={cn(
          buttonVariants({ size: 'lg' }),
          'h-14 w-full sm:w-auto px-8 text-lg font-semibold bg-[#166534] hover:bg-[#14532d] text-white focus-visible:ring-2 focus-visible:ring-[#166534] focus-visible:ring-offset-2'
        )}
      >
        <Download className="h-5 w-5" aria-hidden="true" />
        Download for Windows
      </a>
      <p className="mt-3 text-sm text-gray-600" aria-live="polite">
        {state.status === 'loading' ? 'Windows 10 and 11 · checking the latest version…' : details}
      </p>
      {download?.ia32Url ? (
        <p className="mt-1 text-sm">
          <a
            href={POS_DOWNLOAD_32_PATH}
            className="text-[#166534] underline underline-offset-4 hover:text-[#14532d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#166534] rounded-sm"
          >
            Older 32-bit Windows
          </a>
        </p>
      ) : null}
      <div className="mt-4 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          Windows may say <strong>&ldquo;Windows protected your PC&rdquo;</strong>. Click{' '}
          <strong>More info</strong>, then <strong>Run anyway</strong>. It says this because our
          installer is not signed yet.
        </p>
      </div>
    </div>
  )
}

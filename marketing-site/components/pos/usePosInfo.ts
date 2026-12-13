'use client'

import { useEffect, useState } from 'react'
import { fetchPosInfo, type PosInfo, type PosResult } from '@/lib/pos'

/** One GET /info per page load, shared by the download button and the buy form. */
let pending: Promise<PosResult<PosInfo>> | null = null

function loadPosInfo() {
  if (!pending) {
    pending = fetchPosInfo().then((result) => {
      if (!result.ok) pending = null // let the next mount try again
      return result
    })
  }
  return pending
}

export type PosInfoState =
  | { status: 'loading' }
  | { status: 'ready'; info: PosInfo }
  | { status: 'error' }

export function usePosInfo(): PosInfoState {
  const [state, setState] = useState<PosInfoState>({ status: 'loading' })

  useEffect(() => {
    let active = true
    loadPosInfo().then((result) => {
      if (!active) return
      setState(result.ok ? { status: 'ready', info: result.data } : { status: 'error' })
    })
    return () => {
      active = false
    }
  }, [])

  return state
}

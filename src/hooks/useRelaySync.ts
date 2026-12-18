import { useState, useEffect, useCallback, useRef } from 'react'
import { syncFromRelay } from '@/services/relaySync'
import type { IngestResult } from '@/services/ingest'

/** How often to re-sync while the app stays open on screen. */
const SYNC_INTERVAL_MS = 5 * 60 * 1000
const LAST_SYNC_KEY = 'seen.relay.lastSyncedAt'

function readLastSync(): number | null {
  try {
    const v = Number(localStorage.getItem(LAST_SYNC_KEY))
    return v > 0 ? v : null
  } catch {
    return null
  }
}

/**
 * Keeps Seen in step with the Overland relay without any user action: syncs
 * on launch, whenever the app comes back to the foreground, and every few
 * minutes while it's open. Calls onNewData when points were added, so the
 * map can reload.
 */
export function useRelaySync(relayUrl: string | undefined, token: string | undefined, onNewData: () => void) {
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(readLastSync)
  const [lastResult, setLastResult] = useState<IngestResult | null>(null)
  const running = useRef(false)
  const configured = Boolean(relayUrl?.trim() && token?.trim())

  const syncNow = useCallback(async () => {
    if (!relayUrl?.trim() || !token?.trim() || running.current) return
    running.current = true
    setSyncing(true)
    setError(null)
    try {
      const result = await syncFromRelay(relayUrl, token.trim())
      const now = Date.now()
      setLastResult(result)
      setLastSyncedAt(now)
      try { localStorage.setItem(LAST_SYNC_KEY, String(now)) } catch { /* display only */ }
      if (result.pointsAdded > 0) onNewData()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      running.current = false
      setSyncing(false)
    }
  }, [relayUrl, token, onNewData])

  useEffect(() => {
    if (!configured) return
    syncNow()
    const onVisible = () => { if (document.visibilityState === 'visible') syncNow() }
    document.addEventListener('visibilitychange', onVisible)
    const timer = setInterval(() => { if (document.visibilityState === 'visible') syncNow() }, SYNC_INTERVAL_MS)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(timer)
    }
  }, [configured, syncNow])

  return { configured, syncing, error, lastSyncedAt, lastResult, syncNow }
}

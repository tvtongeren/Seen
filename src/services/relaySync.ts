/**
 * Pulls points from the Seen relay — the Cloudflare Worker that Overland posts
 * to in the background — and stores them like any other tracked point.
 *
 * Each page is acknowledged only after it's saved here, and the relay deletes
 * acknowledged points. If the app is closed mid-sync, the unacknowledged page
 * is simply handed over again next time; ingest skips the duplicates.
 */
import type { LocationPoint } from '@/types'
import { ingestPoints, type IngestResult } from './ingest'

export class RelaySyncError extends Error {}

interface RelayPoint {
  id: number
  t: number
  lat: number
  lng: number
  acc: number | null
}

/** Safety stop — 50 pages of 1000 is far beyond any realistic backlog. */
const MAX_PAGES = 50

function toLocationPoint(p: RelayPoint): LocationPoint {
  return {
    id: `relay-${p.t}-${p.lat.toFixed(5)}-${p.lng.toFixed(5)}`,
    coords: { lat: p.lat, lng: p.lng },
    accuracy: p.acc ?? 0,
    timestamp: p.t,
    label: 'Overland',
  }
}

async function call(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    })
  } catch {
    throw new RelaySyncError("Couldn't reach the relay — check the address and your connection.")
  }
  if (res.status === 401) throw new RelaySyncError('The relay rejected the token — check it matches RELAY_TOKEN.')
  if (!res.ok) throw new RelaySyncError(`The relay answered with an error (${res.status}).`)
  return res
}

export async function syncFromRelay(relayUrl: string, token: string): Promise<IngestResult> {
  const base = relayUrl.trim().replace(/\/+$/, '')
  const total: IngestResult = { pointsAdded: 0, spotsAdded: 0 }

  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await call(`${base}/points`, token)
    const { points, more } = (await res.json()) as { points: RelayPoint[]; more: boolean }
    if (!points.length) break

    const r = await ingestPoints(points.map(toLocationPoint))
    total.pointsAdded += r.pointsAdded
    total.spotsAdded += r.spotsAdded

    await call(`${base}/ack`, token, {
      method: 'POST',
      body: JSON.stringify({ upTo: points[points.length - 1].id }),
    })
    if (!more) break
  }
  return total
}

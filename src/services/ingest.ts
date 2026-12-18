/**
 * The shared last step of every external location source (the Shortcuts log
 * file, the Overland relay): store the points and fold them into spots.
 *
 * Idempotent by point id, so a source can safely hand over the same points
 * twice — only ones not already stored are added or counted.
 */
import type { LocationPoint } from '@/types'
import { getLocationIds, saveLocations } from './db'
import { recordSpotVisits } from './spotService'

export interface IngestResult {
  pointsAdded: number
  spotsAdded: number
}

export async function ingestPoints(points: LocationPoint[]): Promise<IngestResult> {
  const existing = await getLocationIds()
  const seen = new Set<string>()
  const fresh = points
    .filter(p => !existing.has(p.id) && !seen.has(p.id) && seen.add(p.id))
    .sort((a, b) => a.timestamp - b.timestamp)

  if (!fresh.length) return { pointsAdded: 0, spotsAdded: 0 }
  await saveLocations(fresh)
  return { pointsAdded: fresh.length, spotsAdded: await recordSpotVisits(fresh) }
}

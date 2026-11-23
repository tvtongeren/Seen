/**
 * Import of the location log written by an iOS Shortcuts automation.
 *
 * A web app gets no location while it's in the background, so continuous
 * tracking is handed to Shortcuts: a time-of-day automation runs a shortcut
 * every 15 minutes that silently appends one line to a text file in iCloud
 * Drive, without opening Seen. This reads that file back in.
 *
 * One line per fix, semicolon-separated:
 *
 *   2026-11-23T10:15:00+01:00;52.37403;4.88969
 *
 * Semicolons rather than commas because Shortcuts formats numbers in the
 * phone's locale, and in many (Dutch, German, French…) the decimal separator
 * is itself a comma: "52,37403". Both decimal styles are accepted.
 *
 * Import is idempotent: each line gets an id derived from its timestamp and
 * coordinates, so re-importing the same (ever-growing) file only adds the
 * lines that are new since last time.
 */
import type { LocationPoint } from '@/types'
import { getLocationIds, saveLocations } from './db'
import { recordSpotVisits } from './spotService'

export class ShortcutsImportError extends Error {}

export interface ShortcutsImportResult {
  linesRead: number
  pointsAdded: number
  spotsAdded: number
  skippedLines: number
}

function parseNumber(raw: string): number {
  return Number(raw.trim().replace(',', '.'))
}

/** Parses one log line, or returns null if it isn't one. */
function parseLine(line: string): LocationPoint | null {
  const parts = line.split(/[;\t]/)
  if (parts.length < 3) return null

  const timestamp = Date.parse(parts[0].trim())
  const lat = parseNumber(parts[1])
  const lng = parseNumber(parts[2])
  if (!Number.isFinite(timestamp) || !Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null

  return {
    id: `shortcuts-${timestamp}-${lat.toFixed(5)}-${lng.toFixed(5)}`,
    coords: { lat, lng },
    accuracy: 0, // Shortcuts doesn't report accuracy
    timestamp,
    label: 'Shortcuts',
  }
}

export async function importShortcutsLog(file: File): Promise<ShortcutsImportResult> {
  const lines = (await file.text()).split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (!lines.length) throw new ShortcutsImportError('That file is empty — has the automation run yet?')

  const parsed: LocationPoint[] = []
  let skippedLines = 0
  for (const line of lines) {
    const point = parseLine(line)
    if (point) parsed.push(point); else skippedLines++
  }
  if (!parsed.length) {
    throw new ShortcutsImportError(
      "No location lines found. Each line should look like 2026-11-23T10:15:00+01:00;52.37403;4.88969."
    )
  }

  const existing = await getLocationIds()
  const seen = new Set<string>()
  const fresh = parsed
    .filter(p => !existing.has(p.id) && !seen.has(p.id) && seen.add(p.id))
    .sort((a, b) => a.timestamp - b.timestamp)

  if (fresh.length) await saveLocations(fresh)
  const spotsAdded = fresh.length ? await recordSpotVisits(fresh) : 0

  return { linesRead: lines.length, pointsAdded: fresh.length, spotsAdded, skippedLines }
}

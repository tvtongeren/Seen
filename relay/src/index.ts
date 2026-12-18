/**
 * Seen relay — the bridge between Overland and Seen.
 *
 * Seen is a web app, and iOS gives web apps no location in the background.
 * Overland (a native iOS logger) does track in the background, but can only
 * send its points to a web address. This Worker is that address: it holds
 * points until Seen next opens, hands them over, and deletes them once Seen
 * confirms they're saved. It is a mailbox, not a second copy of your history.
 *
 *   POST /ingest   Overland posts batches here (GeoJSON features)
 *   GET  /points   Seen fetches waiting points, oldest first
 *   POST /ack      Seen confirms it saved everything up to an id
 *
 * Every route needs the RELAY_TOKEN secret, either as
 * `Authorization: Bearer <token>` or as `?token=<token>` (Overland's receiver
 * URL is the easiest place to put it).
 */

export interface Env {
  DB: D1Database
  RELAY_TOKEN: string
}

/** Cap per GET so a long backlog arrives in a few manageable pages. */
const PAGE_SIZE = 1000

interface OverlandFeature {
  type?: string
  geometry?: { type?: string; coordinates?: unknown }
  properties?: { timestamp?: string; horizontal_accuracy?: number }
}

const CORS_HEADERS: Record<string, string> = {
  // Token-protected, so any origin may call it; Seen runs on GitHub Pages.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  })
}

function suppliedToken(request: Request, url: URL): string {
  const header = request.headers.get('Authorization') ?? ''
  if (header.startsWith('Bearer ')) return header.slice(7).trim()
  return url.searchParams.get('token') ?? ''
}

/** Constant-time comparison, so the token can't be guessed byte by byte from response timing. */
function tokenMatches(supplied: string, expected: string): boolean {
  if (!expected) return false
  const a = new TextEncoder().encode(supplied)
  const b = new TextEncoder().encode(expected)
  if (a.byteLength !== b.byteLength) return false
  return crypto.subtle.timingSafeEqual(a, b)
}

/** Turns one Overland feature into a row, or null if it isn't a usable fix. */
function toRow(f: OverlandFeature): { t: number; lat: number; lng: number; acc: number | null } | null {
  const coords = f?.geometry?.coordinates
  if (!Array.isArray(coords) || coords.length < 2) return null
  const [lng, lat] = coords as number[]
  const t = Date.parse(f.properties?.timestamp ?? '')
  if (!Number.isFinite(t) || !Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  const acc = f.properties?.horizontal_accuracy
  return { t, lat, lng, acc: typeof acc === 'number' && acc >= 0 ? acc : null }
}

async function handleIngest(request: Request, env: Env): Promise<Response> {
  let body: { locations?: OverlandFeature[] }
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Body must be JSON' }, 400)
  }

  const rows = (Array.isArray(body.locations) ? body.locations : [])
    .map(toRow)
    .filter((r): r is NonNullable<typeof r> => r !== null)

  if (rows.length) {
    const insert = env.DB.prepare('INSERT OR IGNORE INTO points (t, lat, lng, acc) VALUES (?, ?, ?, ?)')
    await env.DB.batch(rows.map(r => insert.bind(r.t, r.lat, r.lng, r.acc)))
  }

  // Overland only drops a batch from its on-phone queue when it sees exactly this.
  return json({ result: 'ok', received: rows.length })
}

async function handlePoints(url: URL, env: Env): Promise<Response> {
  const after = Number(url.searchParams.get('after') ?? 0) || 0
  const { results } = await env.DB
    .prepare('SELECT id, t, lat, lng, acc FROM points WHERE id > ? ORDER BY id LIMIT ?')
    .bind(after, PAGE_SIZE)
    .all<{ id: number; t: number; lat: number; lng: number; acc: number | null }>()
  return json({ points: results, more: results.length === PAGE_SIZE })
}

async function handleAck(request: Request, env: Env): Promise<Response> {
  let body: { upTo?: unknown }
  try {
    body = await request.json()
  } catch {
    return json({ error: 'Body must be JSON' }, 400)
  }
  const upTo = Number(body.upTo)
  if (!Number.isInteger(upTo) || upTo < 1) return json({ error: 'upTo must be a positive integer id' }, 400)

  const { meta } = await env.DB.prepare('DELETE FROM points WHERE id <= ?').bind(upTo).run()
  return json({ deleted: meta.changes ?? 0 })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS })

    const url = new URL(request.url)
    if (!tokenMatches(suppliedToken(request, url), env.RELAY_TOKEN)) {
      return json({ error: 'Unauthorized' }, 401)
    }

    const route = `${request.method} ${url.pathname.replace(/\/+$/, '')}`
    switch (route) {
      case 'POST /ingest': return handleIngest(request, env)
      case 'GET /points': return handlePoints(url, env)
      case 'POST /ack': return handleAck(request, env)
      default: return json({ error: 'Not found' }, 404)
    }
  },
} satisfies ExportedHandler<Env>

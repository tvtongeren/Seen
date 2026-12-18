# Seen relay

A tiny Cloudflare Worker that lets [Overland](https://overland.p3k.app/) feed
Seen automatically.

iOS gives web apps no location in the background, so Seen can't track you
while it's closed. Overland is a native iOS logger that *can*, but it can only
post its points to a web address. This Worker is that address: it holds the
points until Seen next opens, hands them over, and deletes them once Seen has
saved them.

```
Overland (phone, background) ──POST /ingest──▶ relay (D1) ◀──GET /points, POST /ack── Seen
```

Runs comfortably on Cloudflare's free plan.

## Deploy

```sh
cd relay
npm install
npx wrangler login                      # or set CLOUDFLARE_API_TOKEN
npx wrangler d1 create seen-relay       # copy the database_id into wrangler.toml
npx wrangler d1 execute seen-relay --remote --file schema.sql
npx wrangler deploy                     # prints https://seen-relay.<you>.workers.dev
npx wrangler secret put RELAY_TOKEN     # a long random string, e.g. `openssl rand -hex 24`
```

You can also set `RELAY_TOKEN` in the Cloudflare dashboard instead: Workers &
Pages → seen-relay → Settings → Variables and Secrets → Add → type *Secret*.

## Connect Seen and Overland

1. In Seen: **Settings → Automatic sync (Overland)**, enter the relay address
   and the token, tap **Save relay settings**, then **Copy address for
   Overland**.
2. In Overland: **Settings → Receiver Endpoint**, paste that address
   (`https://…/ingest?token=…`).
3. Allow Overland location access **Always**, and keep Background App
   Refresh on for it.

Seen then syncs on launch, whenever it comes back to the foreground, and every
five minutes while open.

## API

Every route needs the token, as `Authorization: Bearer <token>` or `?token=`.

| Route | Purpose |
|---|---|
| `POST /ingest` | Overland's batch (`{"locations": [GeoJSON Feature…]}`); answers `{"result":"ok"}` so Overland clears its queue. Repeated points are ignored. |
| `GET /points?after=<id>` | Waiting points, oldest first, up to 1000 per page; `more: true` means fetch again. |
| `POST /ack` | `{"upTo": <id>}` — deletes everything up to that id, once Seen has saved it. |

## Local development

```sh
echo 'RELAY_TOKEN=dev-token' > .dev.vars
npx wrangler d1 execute seen-relay --local --file schema.sql
npx wrangler dev
```

# PoBoo — Pocket Photobooth (Same Second)

> **"Type any place in history. You and someone anywhere on Earth will be standing in it together, in the same second."**

Live app: [https://poboo.vercel.app](https://poboo.vercel.app)

Built for Supabase Builder Day Seoul.

## How Sync Works

Phone clocks can drift by seconds, so Postgres is the single clock. When a phone joins a room, it calls `server_now()` five times and picks the sample with the shortest round-trip time to compute its clock offset (`serverNow = Date.now() + offset`). When anyone presses **Shoot**, the `start_round` RPC writes a `rounds` row with a server-chosen `shoot_at = now() + 6 seconds`; every phone receives it via Realtime Broadcast (with Postgres Changes as backup) and fires all 4 shutters at `shoot_at + n * 4000ms` in server time.

## Architecture

```
   PHONE A (participant)          PHONE B (participant)          PROJECTOR (wall)
   camera → segment → compose     camera → segment → compose     QR · count · mosaic
        │   ▲                          │   ▲                          │   ▲
        │   │ broadcast/presence       │   │                          │   │ postgres_changes
        ▼   │                          ▼   │                          ▼   │ (new shots)
   ┌──────────────────────────── SUPABASE ───────────────────────────────────────┐
   │  Realtime channel "session:KIMC"  (broadcast + presence)                    │
   │  Postgres: sessions · members · rounds · shots   (RLS on all)               │
   │  RPC: server_now() · join_session() · start_round()                         │
   │  Storage: shots/{uid}/{session}/{round}-{n}.jpg   scenes/{hash}.jpg         │
   │  Edge Function: generate-scene ───────────────► Image API (secret key)      │
   └─────────────────────────────────────────────────────────────────────────────┘
                     ▲
                     │ static files (HTML/JS/CSS) over HTTPS
                  VERCEL
```

## Supabase Features Used

- **Supabase Auth (Anonymous Sign-ins):** Instant visitor identity (`auth.uid()`) with no sign-up form; persists across refreshes in `localStorage`.
- **Supabase Postgres + RLS:** Source of truth for `sessions`, `members`, `rounds`, and `shots` with Row Level Security policies restricting writes to room members/owners.
- **Postgres RPCs (`security definer`):** `server_now()`, `join_session()`, and `start_round()` enforce room membership, atomic slot assignment, and server-authoritative shutter timestamps.
- **Supabase Realtime:** Channel `session:{CODE}` combines Broadcast (fast path for scenes, rounds, pair shots), Presence (live participant count + auto Solo/Pair/Group layout), and Postgres Changes (reliable backup + live projector wall mosaic).
- **Supabase Storage:** Public buckets `shots` (user-scoped upload policy) and `scenes` (content-addressed SHA-256 cache written only by the Edge Function).
- **Supabase Edge Functions:** `generate-scene` verifies the caller's JWT and room membership, caches generated scenes by prompt+mood hash, calls the image generation API with server-only secrets, and updates the session row.

## Local Development

```bash
npm install
npm run dev
```

Optional `.env.local` overrides:

```env
VITE_SUPABASE_URL=https://ncueqrqsxjhqjqnrpsfi.supabase.co
VITE_SUPABASE_ANON_KEY=<your-anon-key>
```

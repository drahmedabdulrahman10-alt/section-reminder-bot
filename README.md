# Section Reminder Bot — تذكير سكشن طب

Daily WhatsApp reminder for a university section: tomorrow's schedule, who is on clinical-case duty, exam countdowns, plus a small Arabic admin dashboard and a public week page.

Built from the V2 prompt (`Whatsapp Section Reminder Antigravity Prompt V2`). Everything here runs locally and dry until you supply your own credentials.

## What is in the box

```
section-reminder-bot/
├─ bot/                      Node + TypeScript worker (WhatsApp + Supabase)
│  ├─ src/
│  │  ├─ send.ts             the job: build tomorrow's message and send it
│  │  ├─ pair.ts             first-time WhatsApp pairing (code or QR)
│  │  ├─ list-groups.ts      print the groups this number is in, with JIDs
│  │  ├─ rotation.ts         who is on duty, rounds, swaps, skip rules
│  │  ├─ format.ts           the Arabic message itself (single source of truth)
│  │  ├─ auth-supabase.ts    WhatsApp session stored in Supabase, not on disk
│  │  ├─ supabase.ts         data loading, send log, rotation commit RPC
│  │  ├─ tasks.ts            recurring rules, per-date overrides
│  │  ├─ time.ts             Africa/Cairo time, DST-safe
│  │  ├─ countdown.ts        "النهاردة / بكرة / 15 يوم"
│  │  └─ __tests__/          48 unit tests
│  └─ fixtures/demo.json     fake dataset for dry runs
├─ web/                      React + Vite + TS + Tailwind dashboard (Arabic, RTL)
│  └─ src/pages/             بكرة، الأسبوع، الدور، الامتحانات، الطلاب، استيراد، الإعدادات، صفحة عامة
├─ supabase/
│  ├─ schema.sql             tables, RLS, two public views, rotation RPC
│  └─ functions/trigger-send Edge Function for the "send now" button (optional)
├─ .github/workflows/reminder.yml   hourly cron + weekly heartbeat
├─ SETUP_AR.md               step-by-step setup, in Egyptian Arabic
└─ README.md
```

## Requirements

- Node 22 or newer (the Supabase client uses Node's built-in WebSocket)
- A Supabase project (free tier is fine)
- A spare WhatsApp number for the bot (it links as a device; the number keeps working on the phone)
- A GitHub repo for the cron, and Vercel if you want the dashboard online

Full walkthrough: **[SETUP_AR.md](SETUP_AR.md)**.

## Run it locally

```bash
# 1. bot dependencies
cd bot && npm ci

# 2. print a message with fake data, send nothing, need no credentials
npm run send -- --mode=evening --fixture=fixtures/demo.json --date=2026-12-11 --dry-run

# 3. tests
npm test
npm run typecheck
npm run lint
```

Once `bot/.env` points at a real Supabase project:

```bash
npm run pair                      # link the WhatsApp number (pairing code, or --qr)
npm run groups                    # copy the group JID into Settings → Group JID
npm run send -- --mode=evening --dry-run   # real data, still nothing sent
npm run send -- --mode=evening            # actually send
```

Dashboard:

```bash
cd web && npm ci
cp .env.example .env              # fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev                       # http://localhost:5173
npm run build                     # static build in web/dist
```

The dashboard imports `bot/src/format.ts`, `rotation.ts`, `countdown.ts`, `time.ts` and `types.ts` through the Vite alias `@engine`, so the message it previews is produced by the exact code that sends it. That alias is why the Vercel project needs **Root Directory = repository root** and build command `cd web && npm ci && npm run build` with output `web/dist`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run pair` | Pair the WhatsApp number. `--phone=2010...` for a pairing code, `--qr` for a QR, `--reset` to wipe the stored session first. |
| `npm run groups` | List groups with their JIDs. |
| `npm run send -- --mode=auto` | What the hourly cron runs: exits unless the current Cairo hour is inside the daily draft window (`send_hour_cairo` plus the catch-up). |
| `npm run send -- --mode=evening` | Tomorrow's reminder (default 21:00 Cairo). |
| `npm run send -- --mode=morning` | Today's reminder (default 06:00 Cairo). |
| `npm run send -- --mode=manual --date=YYYY-MM-DD` | Rehearsal or resend for one date. |
| `npm run send -- --approve=<id>` | Send one pending message that was approved in the dashboard, then mark it sent. |
| `npm run send -- --reject=<id>` | Reject one pending message. Nothing is sent. |
| `--dry-run` | Print the message and the plan, write nothing, send nothing. |
| `--force` | Ignore the send-hour window and the "already sent today" guard. |
| `npm test` | Vitest, 53 tests over time, task rules, countdowns, rotation and message formatting. |

## How the schedule runs

GitHub Actions fires `reminder.yml` every hour at **:07**. A gate step (`bot/scripts/gate.mjs`) runs before `npm ci`: one REST read of the settings row, and if the daily draft is switched off or the Cairo hour is outside the window it stops the job in a couple of seconds. That keeps a month of hourly ticks inside the free Actions minutes.

`send.ts --mode=auto` repeats the check in code: the current **Africa/Cairo** hour must fall in `settings.send_hour_cairo` (default 14, editable from the dashboard) plus `send_catchup_hours` (2) for a late fire. No fixed UTC expression, so the Egypt DST switch does not shift the time. With the approval gate this hour gates **composing the draft**, never the group send. A partial unique index on `send_log (run_type, target_date) where status = 'sent'` stops a double send if two runs overlap.

## Approval before sending

A scheduled run does not send. It composes the message, writes it to `pending_messages` with `status = 'pending'`, and exits. The dashboard tab **الموافقات** lists every pending message with its exact text and two buttons: approve or reject.

* Approve sets `status = 'approved'` and records `decided_by` and `decided_at`. The text itself is frozen in the row, so a later edit of the template cannot change what gets sent.
* The next workflow tick (or a manual dispatch) sees the approved row, sends it, and marks it `sent` with the WhatsApp message id. A failed send is marked `failed` with the error, and can be re-approved.
* A partial unique index allows only one open (pending or approved) row per run type and date, so a second run cannot queue a duplicate.
* Both send toggles (`evening_enabled`, `morning_enabled`) stay off by default. With them off, no message is composed at all, approved or not.

A second job runs Sundays at 03:00 UTC and commits `.heartbeat`. GitHub disables scheduled workflows on repos with 60 days of no activity; that trivial commit keeps it alive.

## The message

Built by `bot/src/format.ts`: greeting, `*جدول بكرة — الخميس 10 ديسمبر*`, each task with its Arabic time range and place, case-prep lines with WhatsApp mentions (`2010...@s.whatsapp.net`) plus plain names, exam countdowns, the public week link, and a closing line. Messages over 3000 characters are split on line boundaries. `format.test.ts` pins the exact output.

## Security notes

- The WhatsApp session is stored in the `wa_auth` table, reachable only by the service role. It is not in the repo and not on disk.
- `SUPABASE_SERVICE_ROLE_KEY` belongs in `bot/.env` and in GitHub secrets only. The browser gets the anon key; RLS does the rest.
- Members can read nothing directly. The two public views expose first names only, no phone numbers, and go empty when `settings.public_view_enabled` is off.
- The bot uses Baileys, an unofficial WhatsApp client. It works, but WhatsApp can ban a number that automates. Keep the "copy the message" button in mind as the fallback: it produces the same text, and you send it from your own phone.

## Differences from the V2 prompt

1. Fixed UTC cron replaced by hourly trigger + Cairo send hour in settings (DST-safe).
2. `settings` gained `evening_send_hour`, `morning_send_hour`, `send_catchup_hours`.
3. `--mode=evening` / `--mode=morning` also respect the send-hour window unless `--force`.
4. Weekly heartbeat job added to stop GitHub disabling the cron.
5. A prominent "copy the message" card on the Tomorrow page and in Settings.
6. The dashboard shares the bot's engine through the `@engine` alias, which changes the Vercel build settings.
7. Exam countdowns count from the Cairo date the message is written, not from the target date.
8. The Phase 6 Edge Function ships as code plus steps; it has to be deployed with your project.

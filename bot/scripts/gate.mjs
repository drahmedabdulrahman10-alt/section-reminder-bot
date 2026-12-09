/**
 * Fast pre-check for the hourly GitHub Actions tick.
 *
 * It runs after checkout and before `npm ci`, so it uses Node built-ins only:
 * one REST read of the settings row, then the Cairo hour comparison. When this
 * hour is not the daily draft hour the workflow skips the rest of the job, which
 * is what keeps the month inside the free Actions minutes.
 *
 * The bot repeats this check in send.ts. This step is only a cheap filter, so a
 * failed read lets the bot decide instead of skipping the day.
 */

import { appendFileSync } from 'node:fs';

const TIME_ZONE = 'Africa/Cairo';

/** Current hour in Cairo, 0-23. GATE_NOW lets a test pin the clock. */
export function cairoHour(now = new Date()) {
  return Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', hourCycle: 'h23' }).format(
      now,
    ),
  );
}

/** Hours from `sendHour` forward to `hour`, 0 when equal, wrapping at midnight. */
function hoursSince(hour, sendHour) {
  return (((hour - sendHour) % 24) + 24) % 24;
}

/**
 * True when this tick should compose the daily draft: the daily draft is on and
 * the Cairo hour is the configured hour or inside the catch-up window after it.
 */
export function decide(settings, now = new Date()) {
  if (!settings) return { run: false, reason: 'no settings row' };
  if (!settings.evening_enabled) return { run: false, reason: 'daily draft is switched off' };

  const raw = settings.send_hour_cairo;
  if (raw === null || raw === undefined || raw === '') {
    return { run: false, reason: 'send_hour_cairo is missing' };
  }
  const sendHour = Number(raw);
  if (!Number.isInteger(sendHour) || sendHour < 0 || sendHour > 23) {
    return { run: false, reason: `send_hour_cairo is not an hour: ${settings.send_hour_cairo}` };
  }

  const catchup = Math.max(0, Number(settings.send_catchup_hours ?? 0));
  const hour = cairoHour(now);
  const distance = hoursSince(hour, sendHour);
  const run = distance <= catchup;
  const window = `${sendHour}..${(sendHour + catchup) % 24}`;
  return {
    run,
    hour,
    sendHour,
    catchup,
    reason: run
      ? `Cairo hour ${hour} is inside the ${window} window`
      : `Cairo hour ${hour} is outside the ${window} window`,
  };
}

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const now = process.env.GATE_NOW ? new Date(process.env.GATE_NOW) : new Date();
  let decision;

  if (!url || !key) {
    decision = { run: true, reason: 'settings credentials missing, letting the bot decide' };
  } else {
    try {
      const base = url.replace(/\/+$/, '');
      const response = await fetch(
        `${base}/rest/v1/settings?select=send_hour_cairo,evening_enabled,send_catchup_hours&id=eq.1`,
        { headers: { apikey: key, Authorization: `Bearer ${key}` } },
      );
      if (!response.ok) throw new Error(`settings read failed: HTTP ${response.status}`);
      const rows = await response.json();
      decision = decide(rows[0], now);
    } catch (error) {
      decision = { run: true, reason: `gate read failed (${error.message}), letting the bot decide` };
    }
  }

  console.log(`${decision.run ? '✅' : '⏭️'} ${decision.reason}`);
  const out = process.env.GITHUB_OUTPUT;
  if (out) appendFileSync(out, `run=${decision.run}\n`);
}

const invokedDirectly = Boolean(process.argv[1] && process.argv[1].endsWith('gate.mjs'));
if (invokedDirectly) {
  main().catch((error) => {
    console.error('gate failed:', error.message);
    const out = process.env.GITHUB_OUTPUT;
    if (out) appendFileSync(out, 'run=true\n');
  });
}

#!/usr/bin/env node
/**
 * validate-ai-audit.mjs
 *
 * Production validation for the shared AI-usage audit logging.
 *
 * What it does:
 *   1. Prints how to trigger report generation on the deployed app.
 *   2. Reads the shared `public.ai_api_usage` table in the Supabase project
 *      `modjoikyuhqzouxvieua` using a SERVICE-ROLE key (the publishable key
 *      cannot read), filtered to project="gainai" and the last 15 minutes.
 *   3. Prints PASS/FAIL.
 *
 * Why a service-role key: the table is written with the publishable key
 * (insert-only, RLS), but reading it back requires the service-role key.
 *
 * Usage:
 *   AI_USAGE_SERVICE_KEY=<service-role-key> node scripts/validate-ai-audit.mjs
 *
 * Optional env overrides:
 *   AI_USAGE_SUPABASE_URL   (default https://modjoikyuhqzouxvieua.supabase.co)
 *   GAINAI_APP_URL          (default https://app.gainai.co.uk) — for the
 *                           trigger instructions only.
 */

const SUPABASE_URL =
  process.env.AI_USAGE_SUPABASE_URL || 'https://modjoikyuhqzouxvieua.supabase.co'

const SERVICE_KEY = process.env.AI_USAGE_SERVICE_KEY

const APP_URL = process.env.GAINAI_APP_URL || 'https://app.gainai.co.uk'

const PROJECT = 'gainai'
const WINDOW_MINUTES = 15

function printTriggerInstructions() {
  console.log('='.repeat(72))
  console.log('STEP 1 — Trigger report generation on the deployed app')
  console.log('='.repeat(72))
  console.log(`
To produce an ai_api_usage row with feature="report_generate", trigger the
report-generation endpoint on the deployed app:

  1. Log in to the GainAI app as a team member (admin):
       ${APP_URL}

  2. POST to the report-generation API (the browser session cookie authorises
     the request — easiest from the app UI's "Generate report" action, or via
     curl with a copied session cookie):

       POST ${APP_URL}/api/reports/generate
       Content-Type: application/json

       {
         "clientId":    "<an existing client id>",
         "reportType":  "monthly",
         "periodStart": "2026-05-01",
         "periodEnd":   "2026-05-31"
       }

     The AI summary step calls the Anthropic API and logs a fire-and-forget
     row to the shared ai_api_usage table.

  3. You can also exercise the shared generateContent() chokepoint by running
     any AI feature (post generation, review responses, audit narration).

  Then run STEP 2 below within ${WINDOW_MINUTES} minutes.
`)
}

async function readRecentRows() {
  const sinceIso = new Date(Date.now() - WINDOW_MINUTES * 60 * 1000).toISOString()

  // PostgREST query: project=eq.gainai & created_at=gte.<since> ordered newest first.
  const url =
    `${SUPABASE_URL}/rest/v1/ai_api_usage` +
    `?project=eq.${encodeURIComponent(PROJECT)}` +
    `&created_at=gte.${encodeURIComponent(sinceIso)}` +
    `&order=created_at.desc`

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      Accept: 'application/json',
    },
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(
      `Read failed: HTTP ${res.status} ${res.statusText} — ${text.slice(0, 300)}`
    )
  }

  return res.json()
}

async function main() {
  printTriggerInstructions()

  console.log('='.repeat(72))
  console.log(`STEP 2 — Verify rows in ai_api_usage (project="${PROJECT}", last ${WINDOW_MINUTES} min)`)
  console.log('='.repeat(72))

  if (!SERVICE_KEY) {
    console.error(`
FAIL: AI_USAGE_SERVICE_KEY is not set.

The publishable key can insert but cannot read this table. Provide the
service-role key for the modjoikyuhqzouxvieua project:

  AI_USAGE_SERVICE_KEY=<service-role-key> node scripts/validate-ai-audit.mjs
`)
    process.exit(1)
  }

  let rows
  try {
    rows = await readRecentRows()
  } catch (err) {
    console.error(`\nFAIL: could not read ai_api_usage — ${err.message}`)
    process.exit(1)
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    console.error(`
FAIL: no ai_api_usage rows for project="${PROJECT}" in the last ${WINDOW_MINUTES} minutes.

  - Did you trigger an AI call (STEP 1) within the window?
  - Is the deployed app running the updated code with logging wired in?
  - Are AI_USAGE_SUPABASE_URL / AI_USAGE_SUPABASE_KEY correct in prod?
`)
    process.exit(1)
  }

  console.log(`\nFound ${rows.length} row(s):\n`)
  for (const r of rows) {
    const tokens =
      `in=${r.input_tokens ?? '-'} out=${r.output_tokens ?? '-'}` +
      ` cw=${r.cache_creation_input_tokens ?? '-'} cr=${r.cache_read_input_tokens ?? '-'}`
    console.log(
      `  [${r.created_at}] feature=${r.feature} model=${r.model ?? '-'} ` +
        `status=${r.status} ${tokens}` +
        (r.request_ms != null ? ` ms=${r.request_ms}` : '') +
        (r.error ? ` error="${r.error}"` : '')
    )
  }

  // Sanity checks: every row should be billing_source=api_key and project=gainai.
  const bad = rows.filter(
    (r) => r.project !== PROJECT || r.billing_source !== 'api_key'
  )
  if (bad.length > 0) {
    console.error(
      `\nFAIL: ${bad.length} row(s) had unexpected project/billing_source.`
    )
    process.exit(1)
  }

  const reportRows = rows.filter((r) => r.feature === 'report_generate')
  console.log(
    `\n  (${reportRows.length} of these are feature="report_generate")`
  )

  console.log('\nPASS: AI-usage audit logging is recording rows in production.')
  process.exit(0)
}

main().catch((err) => {
  console.error(`\nFAIL: unexpected error — ${err?.message ?? err}`)
  process.exit(1)
})

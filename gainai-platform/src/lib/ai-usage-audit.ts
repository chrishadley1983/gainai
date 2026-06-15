/**
 * Shared AI-usage audit logging.
 *
 * Every raw Anthropic-API-key call in this app should log a row to the shared
 * `public.ai_api_usage` table in the Supabase project `modjoikyuhqzouxvieua`.
 *
 * IMPORTANT: this is a DIFFERENT Supabase project from GainAI's own database,
 * so we POST directly with the publishable key rather than reusing the app's
 * Supabase client.
 *
 * The logging is strictly fire-and-forget: it must NEVER block, slow, or break
 * the request it is observing. All failures are swallowed. Nothing here is
 * awaited in the hot path and nothing throws.
 */

const AI_USAGE_SUPABASE_URL =
  process.env.AI_USAGE_SUPABASE_URL || 'https://modjoikyuhqzouxvieua.supabase.co'

const AI_USAGE_SUPABASE_KEY =
  process.env.AI_USAGE_SUPABASE_KEY ||
  'sb_publishable_ZfSKKyHywBhDtS4RLLUi5w_3Q_5Fu6v'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A minimal shape of the Anthropic `usage` object we care about. */
export interface AnthropicUsageLike {
  input_tokens?: number | null
  output_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
}

/** A row in the shared `public.ai_api_usage` table. */
export interface AiUsageRow {
  /** Always "gainai" for this app — defaulted if omitted. */
  project?: string
  /** Logical feature label, e.g. "report_generate". */
  feature: string
  /** The model actually used — read from `response.model`, never hardcoded. */
  model?: string | null
  /** Always "api_key" for raw Anthropic API-key calls — defaulted if omitted. */
  billing_source?: string
  input_tokens?: number | null
  output_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
  /** Optional wall-clock duration of the request, in milliseconds. */
  request_ms?: number | null
  /** "success" | "error". */
  status?: 'success' | 'error'
  /** Error message when status is "error". */
  error?: string | null
  /** Anthropic message id (`response.id`). */
  anthropic_message_id?: string | null
  /** Arbitrary extra context. */
  metadata?: Record<string, unknown> | null
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Extract the four token-usage fields from an Anthropic response `usage`
 * object, omitting any that are null/undefined. Safe to spread into a row.
 */
export function usageFields(
  usage: AnthropicUsageLike | null | undefined
): Pick<
  AiUsageRow,
  | 'input_tokens'
  | 'output_tokens'
  | 'cache_creation_input_tokens'
  | 'cache_read_input_tokens'
> {
  const out: Pick<
    AiUsageRow,
    | 'input_tokens'
    | 'output_tokens'
    | 'cache_creation_input_tokens'
    | 'cache_read_input_tokens'
  > = {}
  if (!usage) return out
  if (usage.input_tokens != null) out.input_tokens = usage.input_tokens
  if (usage.output_tokens != null) out.output_tokens = usage.output_tokens
  if (usage.cache_creation_input_tokens != null) {
    out.cache_creation_input_tokens = usage.cache_creation_input_tokens
  }
  if (usage.cache_read_input_tokens != null) {
    out.cache_read_input_tokens = usage.cache_read_input_tokens
  }
  return out
}

/** Strip keys whose value is null or undefined from a flat object. */
function stripNulls(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    if (value !== null && value !== undefined) {
      out[key] = value
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Write helper
// ---------------------------------------------------------------------------

/**
 * Log a single AI-usage row to the shared `public.ai_api_usage` table.
 *
 * Fire-and-forget by design:
 *  - Defaults `project`, `billing_source`, and `status` if omitted.
 *  - Strips null/undefined fields before sending.
 *  - Never awaited in the caller's hot path, never throws, swallows all errors.
 *
 * Call without `await` — e.g. `void logAiUsage({...})`.
 */
export function logAiUsage(row: AiUsageRow): void {
  // Build the row defensively so a malformed input can never throw.
  try {
    const body = stripNulls({
      project: row.project ?? 'gainai',
      billing_source: row.billing_source ?? 'api_key',
      status: row.status ?? 'success',
      feature: row.feature,
      model: row.model,
      input_tokens: row.input_tokens,
      output_tokens: row.output_tokens,
      cache_creation_input_tokens: row.cache_creation_input_tokens,
      cache_read_input_tokens: row.cache_read_input_tokens,
      request_ms: row.request_ms,
      error: row.error,
      anthropic_message_id: row.anthropic_message_id,
      metadata: row.metadata,
    })

    // Fire the request without awaiting. Any rejection is swallowed.
    void fetch(`${AI_USAGE_SUPABASE_URL}/rest/v1/ai_api_usage`, {
      method: 'POST',
      headers: {
        apikey: AI_USAGE_SUPABASE_KEY,
        Authorization: `Bearer ${AI_USAGE_SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(body),
    }).catch(() => {
      // Swallow — audit logging must never affect the request.
    })
  } catch {
    // Swallow — audit logging must never affect the request.
  }
}

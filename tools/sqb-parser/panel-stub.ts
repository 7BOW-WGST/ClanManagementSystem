export const PLANNED_VALIDATION_STATES = [
  'pending_validation',
  'resolved_session',
  'unresolved_matching_review',
  'consistent_with_observed_window',
  'partially_consistent',
  'conflict',
  'insufficient_evidence',
] as const

export const PLANNED_SESSION_INPUTS = [
  { name: 'submitter_discord_id', required: true, description: 'Discord-authorized submitter identity' },
  { name: 'replay_session_id', required: true, description: 'War Thunder replay / session ID (decimal session id or replay asset id)' },
  { name: 'map', required: false, description: 'Map name from replay metadata (optional confirmation)' },
  { name: 'opponent', required: false, description: 'Opponent squadron name/tag' },
  { name: 'result', required: false, description: 'win / loss / unknown' },
  { name: 'evidence', required: false, description: 'Screenshot link, replay link, or notes' },
] as const

export const PLANNED_POINT_INPUTS = [
  { name: 'replay_session_id', required: true, description: 'Links the point submission to a session submission/battle placeholder' },
  { name: 'username', required: true, description: 'War Thunder nickname at the time of battle' },
  { name: 'uid', required: false, description: 'Stable War Thunder UID if known' },
  { name: 'points_delta', required: true, description: 'Player-reported squadron rating point change (decimal allowed)' },
  { name: 'evidence', required: false, description: 'What evidence supports this point change' },
] as const

export function renderPanelStubHtml(): string {
  const sessionRows = PLANNED_SESSION_INPUTS.map(
    (field) =>
      `<tr><td><code>${field.name}</code></td><td>${field.required ? 'required' : 'optional'}</td><td>${field.description}</td></tr>`,
  ).join('\n')
  const pointRows = PLANNED_POINT_INPUTS.map(
    (field) =>
      `<tr><td><code>${field.name}</code></td><td>${field.required ? 'required' : 'optional'}</td><td>${field.description}</td></tr>`,
  ).join('\n')
  const statusItems = PLANNED_VALIDATION_STATES.map((status) => `<li><code>${status}</code></li>`).join('\n')

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>7BOW SQB Submissions - Stub</title>
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet">
</head>
<body class="bg-light">
  <div class="container py-4">
    <div class="alert alert-warning" role="alert">
      <strong>Read-only stub.</strong> Discord authorization, write endpoints, replay/session validation, and point-change
      validation are not implemented yet. Observed data is never overwritten by future submissions.
    </div>
    <h1 class="h3">7BOW SQB player submissions &mdash; data requirements</h1>
    <p class="text-muted">
      Future Discord-authorized panel input. Session IDs will be validated against public replay metadata and attached to
      a battle placeholder only when unambiguous; uncertain matches are flagged for clarification rather than guessed.
      Point changes are stored separately from observed rating snapshots and validated only against accumulated evidence.
    </p>

    <h2 class="h5 mt-4">Session submission fields</h2>
    <table class="table table-sm table-striped bg-white">
      <thead><tr><th>Field</th><th>Requirement</th><th>Purpose</th></tr></thead>
      <tbody>${sessionRows}</tbody>
    </table>

    <h2 class="h5 mt-4">Player point-change fields</h2>
    <table class="table table-sm table-striped bg-white">
      <thead><tr><th>Field</th><th>Requirement</th><th>Purpose</th></tr></thead>
      <tbody>${pointRows}</tbody>
    </table>

    <h2 class="h5 mt-4">Planned validation states</h2>
    <ul>${statusItems}</ul>

    <h2 class="h5 mt-4">Provenance model</h2>
    <ul>
      <li><code>observed_window</code> &mdash; detected from harvester snapshots; per-battle outcome/rating split may be unknown when multiple battles batched.</li>
      <li><code>player_submitted</code> &mdash; supplied by a player; never treated as truth until validated.</li>
      <li><code>session_verified</code> &mdash; replay session metadata matched to a battle placeholder.</li>
      <li>Future statuses include <code>partial</code>, <code>conflict</code>, and <code>pending_validation</code>.</li>
    </ul>
  </div>
</body>
</html>`
}

if (import.meta.main) {
  const port = Number(process.env.SQB_PANEL_PORT ?? '3200')
  Bun.serve({
    port,
    hostname: '127.0.0.1',
    fetch(request: Request): Response {
      const url = new URL(request.url)
      if (request.method !== 'GET' || url.pathname !== '/') {
        return new Response('Not found', { status: 404 })
      }
      return new Response(renderPanelStubHtml(), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })
    },
  })
  console.log(`Read-only SQB submissions stub listening on http://127.0.0.1:${port}/`)
}

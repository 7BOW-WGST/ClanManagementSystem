import { describe, expect, test } from 'bun:test'
import { renderPanelStubHtml } from './panel-stub'

describe('web panel stub', () => {
  test('documents session ID and point change fields and read-only status', () => {
    const html = renderPanelStubHtml()
    expect(html).toContain('Read-only stub')
    expect(html).toContain('replay_session_id')
    expect(html).toContain('points_delta')
    expect(html).toContain('submitter_discord_id')
    expect(html).toContain('pending_validation')
    expect(html).toContain('conflict')
    expect(html).not.toContain('method="post"')
  })
})

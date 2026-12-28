/** Together projects replies even when it cannot report a request/context. */
function isTogetherReply(source) {
  const replay = source?.replayState
  return source?.kind === 'model'
    && replay?.schema === 'dsh.federated.replay.v1'
    && typeof replay.harness === 'string' && replay.harness.length > 0
    && source.provider === `federated/${replay.harness}`
}

/** Observe Together's resolved route without adding text or awaiting title work. */
function watchFirstSend(ctx, onSend) {
  ctx?.inject?.(['togetherHost'], scope => {
    const host = scope.togetherHost
    if (typeof host.registerTurnHook !== 'function') return
    scope.effect(() => host.registerTurnHook({
      id: 'session-title-studio:first-title',
      appendUserSuffix({ session, harness, turn, signal }) {
        if (turn !== 1 || signal?.aborted || !harness || harness === 'dsh') return
        onSend(session)
      },
    }))
  })
}

/**
 * Wait for both the external route and the deferred first-prompt fallback,
 * in either order. Older Together releases only identify a route on reply.
 * Return true when a turn end belongs to the initial title path.
 */
export function togetherFirstTitle(onReady, ctx) {
  const pending = new WeakMap()
  const started = new WeakSet()
  function startIfReady(session, first) {
    if (!first.fallback || !(first.sending || first.ended)) return
    pending.delete(session)
    // Skip the ordinary turn-end refresh even if the request fails or is skipped.
    if (!first.ended) started.add(session)
    onReady(session)
  }

  watchFirstSend(ctx, session => {
    const first = pending.get(session)
    if (!first) return
    first.sending = true
    startIfReady(session, first)
  })

  return (session, { type, data }) => {
    if (type === 'turn/start') {
      pending.delete(session)
      started.delete(session)
      const header = session.header
      if (data?.turn === 1 && !header?.isSeeded && !header?.parentSession
          && header?.origin !== 'subagent' && (header?.delegationDepth ?? 0) === 0) {
        pending.set(session, { sending: false, projected: false, ended: false, fallback: false })
      }
      return false
    }
    if (type === 'turn/end' && started.delete(session)) return true
    const first = pending.get(session)
    if (!first) return false

    // Leave native requests, existing title attempts and manual renames alone.
    if (type === 'request/header' || type === 'session/title-llm-request'
        || (type === 'session/title' && data?.source?.kind !== 'fallback')) {
      pending.delete(session)
      return false
    }
    if (type === 'assistant/message' && data?.turn === 1 && isTogetherReply(data.message?.source)) {
      first.projected = true
    }
    if (type === 'session/title') first.fallback = true
    if (type === 'turn/end') {
      // Together settles its external leg by blocking the next native step.
      if (!first.projected || data?.turn !== 1 || !['blocked', 'completed'].includes(data.reason?.kind)) {
        pending.delete(session)
        return false
      }
      first.ended = true
    }
    startIfReady(session, first)
    return type === 'turn/end' && first.ended
  }
}

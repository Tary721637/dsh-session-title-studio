import test from 'node:test'
import assert from 'node:assert/strict'
import { togetherFirstTitle } from '../lib/together.js'

const start = { type: 'turn/start', data: { turn: 1 } }
const fallback = { type: 'session/title', data: { source: { kind: 'fallback' } } }
const end = (kind = 'blocked') => ({ type: 'turn/end', data: { turn: 1, reason: { kind } } })
const source = {
  kind: 'model', provider: 'federated/codex',
  replayState: { schema: 'dsh.federated.replay.v1', harness: 'codex' },
}
const reply = (overrides = {}) => ({
  type: 'assistant/message', data: { turn: 1, message: { source: { ...source, ...overrides } } },
})

function run(events, header = {}) {
  const session = { header }
  let calls = 0
  const handle = togetherFirstTitle(() => { calls++ })
  for (const event of events) handle(session, event)
  return calls
}

test('multiple Together steps and late fallback events produce only one first title', () => {
  assert.equal(run([start, fallback, reply(), reply(), end(), end(), fallback]), 1)
  assert.equal(run([start, reply(), end('completed'), fallback, fallback]), 1)
  assert.equal(run([start, reply(), fallback]), 0)
  assert.equal(run([start, reply(), end(), { type: 'turn/start', data: { turn: 2 } }, fallback]), 0)
})

test('a provider name, a request context or a replay marker alone cannot trigger a title', () => {
  for (const event of [
    reply({ provider: 'local', replayState: undefined }),
    reply({ replayState: undefined }),
    reply({ provider: 'local' }),
    reply({ provider: 'federated/other' }),
    { type: 'request/context', data: { provider: 'federated/codex' } },
  ]) {
    assert.equal(run([start, fallback, event, end()]), 0)
  }
})

test('native and previously attempted titles take precedence even in mixed turns', () => {
  for (const event of [
    { type: 'request/header' },
    { type: 'session/title-llm-request' },
    { type: 'session/title', data: { source: { kind: 'user' } } },
    { type: 'session/title', data: { source: { kind: 'provider' } } },
  ]) {
    assert.equal(run([start, fallback, reply(), event, end()]), 0)
  }
})

test('no first-title backfill on forks, subagents, interrupted turns or old sessions', () => {
  for (const header of [{ isSeeded: true }, { parentSession: 'parent' }, { origin: 'subagent' }, { delegationDepth: 1 }]) {
    assert.equal(run([start, fallback, reply(), end()], header), 0)
  }
  for (const kind of ['interrupted', 'aborted', 'error']) {
    assert.equal(run([start, fallback, reply(), end(kind)]), 0)
  }
  assert.equal(run([fallback, reply(), end()]), 0)
})

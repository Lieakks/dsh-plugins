import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'

function createHarness(ledgerPath, state) {
  const effects = []
  const handlers = new Map()
  let route = null
  const account = {
    getPlatformSession: async () => state.signedOut ? null : { token: state.token, userId: state.userId },
    getBalance: async () => state.signedOut
      ? null
      : { status: 'ready', value: [{ currency: 'CNY', balance: String(state.total) }], bonusWallets: [] },
    getProfile: async () => ({ status: 'failed' }),
  }
  const ctx = {
    logger: { warn() {} },
    effect(fn) {
      const dispose = fn()
      effects.push(dispose)
    },
    on(event, handler) {
      const set = handlers.get(event) ?? new Set()
      set.add(handler)
      handlers.set(event, set)
      return () => set.delete(handler)
    },
    get(name) {
      if (name === 'deepseekAccount') return account
      if (name === 'sessions') return { get: () => undefined }
      if (name === 'agents') return { list: () => [] }
      return undefined
    },
    connection: {
      fetch: {
        register(spec) {
          route = spec.fetch
          return () => {
            route = null
          }
        },
      },
    },
  }

  const post = async (body) => {
    const response = await route(new Request('http://localhost/api/quota-meter', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    return response.json()
  }
  const meta = { version: '0.3.0-rc.2', locale: 'zh', timezoneOffsetSeconds: 28800 }
  const status = (sessionId, running) => {
    for (const handler of handlers.get('api-session/status') ?? []) handler(sessionId, running)
  }
  const removeSession = (sessionId) => {
    for (const handler of handlers.get('api-session/removed') ?? []) handler(sessionId)
  }
  const close = () => {
    for (const dispose of effects.reverse()) {
      if (typeof dispose === 'function') dispose()
    }
  }
  return { ctx, account, post, meta, status, removeSession, close }
}

test('the Host keeps one durable ledger across reloads and accounts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'quota-meter-host-'))
  const ledgerPath = join(directory, 'ledger.json')
  const state = { token: 'token-1', userId: null, total: 100, signedOut: false }
  let harness = createHarness(ledgerPath, state)
  try {
    await apply(harness.ctx, { ledgerPath })

    const first = await harness.post({
      action: 'refresh',
      sessionIds: ['s1'],
      meta: harness.meta,
    })
    assert.equal(first.state, 'ready')
    assert.equal(typeof first.ledgerId, 'string')
    assert.ok(first.ledgerId.length > 0)
    assert.equal(first.sessions.s1.used, 0)

    const imported = await harness.post({
      action: 'import',
      sessionIds: ['legacy-1'],
      ledger: {
        sessions: {
          'legacy-1': { spent: 2.5, at: 100 },
          'zero-1': { spent: 0, at: 100 },
        },
        unattributed: 0.25,
      },
      meta: harness.meta,
    })
    assert.equal(imported.sessions['legacy-1'].used, 2.5)
    assert.equal(imported.unattributed, 0.25)

    state.total = 99.5
    harness.status('s1', true)
    const charged = await harness.post({
      action: 'refresh',
      sessionIds: ['s1'],
      meta: harness.meta,
    })
    assert.equal(charged.state, 'ready')
    assert.equal(charged.sessions.s1.used, 0.5)

    // A second reading after the run has ended still charges the interval.
    state.total = 99
    harness.status('s1', false)
    const settled = await harness.post({
      action: 'refresh',
      sessionIds: ['s1'],
      meta: harness.meta,
    })
    assert.equal(settled.sessions.s1.used, 1)

    // Once the account id is known, the temporary login bucket folds into it.
    state.userId = 'u1'
    const identified = await harness.post({ action: 'refresh', sessionIds: ['s1'], meta: harness.meta })
    assert.equal(identified.sessions.s1.used, 1)

    // A different account starts its own bucket; the first account's history stays.
    state.token = 'token-2'
    state.userId = 'u2'
    const switched = await harness.post({ action: 'refresh', sessionIds: ['s1'], meta: harness.meta })
    assert.equal(switched.sessions.s1.used, 0)

    // Signing out is not a reset.
    state.signedOut = true
    const signedOut = await harness.post({ action: 'refresh', sessionIds: ['s1'], meta: harness.meta })
    assert.equal(signedOut.state, 'signedOut')

    harness.close()
    harness = null

    // A new Host instance reads the same numbers from disk.
    const secondState = { token: 'token-1', userId: null, total: 99, signedOut: false }
    const second = createHarness(ledgerPath, secondState)
    try {
      await apply(second.ctx, { ledgerPath })
      const reread = await second.post({ action: 'refresh', sessionIds: ['s1', 'legacy-1'], meta: second.meta })
      assert.equal(reread.ledgerId, first.ledgerId)
      assert.equal(reread.sessions.s1.used, 1)
      assert.equal(reread.sessions['legacy-1'].used, 2.5)
      assert.equal(reread.unattributed, 0.25)
    } finally {
      second.close()
    }
  } finally {
    if (harness !== null) harness.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('rejects oversized bodies, cleans removed sessions, and flushes pending metadata writes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'quota-meter-limits-'))
  const ledgerPath = join(directory, 'ledger.json')
  const state = { token: 'token-1', userId: 'u1', total: 50, signedOut: false }
  let harness = createHarness(ledgerPath, state)
  try {
    let rawRoute = null
    harness.ctx.connection.fetch.register = (spec) => {
      rawRoute = spec.fetch
      return () => { rawRoute = null }
    }
    const postRaw = async (body) => {
      const response = await rawRoute(new Request('http://localhost/api/quota-meter', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }))
      return response
    }
    await apply(harness.ctx, { ledgerPath })

    // Oversized body returns 413
    const res413 = await postRaw({ action: 'snapshot', pad: 'x'.repeat(2 * 1024 * 1024 + 10) })
    assert.equal(res413.status, 413)

    // Removing a running session clears its running count safely
    harness.status('s-rem', true)
    harness.removeSession('s-rem')
    const afterRemove = await (await postRaw({ action: 'refresh', sessionIds: ['s-rem'], meta: harness.meta })).json()
    assert.equal(afterRemove.running, 0)
    assert.equal(afterRemove.sessions['s-rem'].used, 0)

    // Debounced metadata write flushes cleanly on close()
    const snap = await (await postRaw({ action: 'snapshot', sessionIds: ['s-flush'], meta: harness.meta })).json()
    assert.equal(snap.sessions['s-flush'].used, 0)
    harness.close()
    harness = null
    await new Promise((resolve) => setTimeout(resolve, 30))

    const second = createHarness(ledgerPath, state)
    try {
      await apply(second.ctx, { ledgerPath })
      const reread = await second.post({ action: 'snapshot', sessionIds: ['s-flush'], meta: second.meta })
      assert.ok(reread.sessions['s-flush'])
    } finally {
      second.close()
    }
  } finally {
    if (harness !== null) harness.close()
    await rm(directory, { recursive: true, force: true })
  }
})

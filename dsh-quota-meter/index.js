/**
 * Host half of the Quota Meter bundle.
 *
 * The browser used to keep the whole ledger in localStorage, which made one
 * browser the only owner of the numbers and let concurrent tabs overwrite each
 * other. This half owns one durable ledger below DSH's data directory, polls
 * the account balance itself, and answers the browser through one authenticated
 * route. The browser only renders what the Host reports.
 */

import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_ACCOUNT,
  DEFAULT_MAX_SESSIONS,
  EPSILON,
  GRACE_MS,
  activateAccount,
  applyReading,
  emptyAccount,
  ensureBucket,
  ensureSession,
  mergeAccountKeys,
  mergeImportedLedger,
  normalizeImportedLedger,
  pruneSessions,
  touchSession,
} from './lib/ledger.js'
import { loadLedgerFile, writeLedgerFile } from './lib/ledger-file.js'

/** Services this plugin cannot work without. */
export const inject = ['connection']

/** Absolute route below `/api` used by the Client half. */
const ROUTE_PATH = '/api/quota-meter'

/** Poll while something is running. */
const POLL_MS = 15_000

/** Idle poll interval while a browser is connected. */
const IDLE_POLL_MS = 60_000

/** Persist an unchanged balance baseline this often at most. */
const BASELINE_SAVE_MS = 60_000

/** Wait for billing to settle after a run ends. */
const SETTLE_MS = 2_000

/** Keep polling for late settlement this long after the last Client request. */
const CLIENT_ACTIVE_MS = 10 * 60_000

/** How long a companion plugin's model call keeps its Session counted. */
const SPEND_HOLD_MS = 5 * 60_000

/** Retry an account-identity read at most this often. */
const PROFILE_RETRY_MS = 5 * 60_000

/** Most session ids accepted in one Client request. */
const MAX_SESSION_IDS = 200

/** Upper bound for one JSON request body. */
const MAX_BODY_BYTES = 2 * 1024 * 1024

/** Coalesce high-frequency metadata-only ledger writes. */
const METADATA_SAVE_MS = 1_000

function dict() {
  return Object.create(null)
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function idOf(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 ? value : null
}

function textOf(value) {
  try {
    return String(value)
  } catch {
    return ''
  }
}

function messageOf(error) {
  if (error instanceof Error && error.message !== '') return error.message
  const text = String(error)
  return text === '' ? 'the request failed' : text
}

function json(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/** Coerce an account wallet balance string. */
function walletAmount(wallet) {
  const raw = wallet !== null && typeof wallet === 'object' && typeof wallet.balance === 'string' ? wallet.balance : ''
  const amount = Number.parseFloat(raw)
  return Number.isFinite(amount) ? amount : 0
}

/** Turn one ready balance outcome into the numbers the widget shows. */
function summarize(balance) {
  if (balance === null || balance === undefined || balance.status !== 'ready') return null
  const recharge = Array.isArray(balance.value) ? balance.value : []
  const bonus = Array.isArray(balance.bonusWallets) ? balance.bonusWallets : []
  const lead = recharge[0] || bonus[0] || null
  const currency = lead !== null && lead.currency === 'USD' ? 'USD' : 'CNY'
  const pick = (list) => list.filter((wallet) => wallet !== null && typeof wallet === 'object' && (wallet.currency || 'CNY') === currency)
  const sum = (list) => pick(list).reduce((total, wallet) => total + walletAmount(wallet), 0)
  return {
    currency,
    recharge: sum(recharge),
    bonus: sum(bonus),
    total: sum(recharge) + sum(bonus),
  }
}

function defaultMeta() {
  return {
    version: '0.0.0',
    locale: 'en',
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  }
}

function normalizeMeta(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const version = typeof value.version === 'string' && value.version !== ''
    ? value.version.replace(/[^\x20-\x7E]/g, '').slice(0, 64)
    : null
  const locale = typeof value.locale === 'string' && value.locale !== ''
    ? value.locale.replace(/[^\x20-\x7E]/g, '').slice(0, 32)
    : null
  const timezoneOffsetSeconds = finite(value.timezoneOffsetSeconds) ? value.timezoneOffsetSeconds : null
  if (version === null || locale === null || timezoneOffsetSeconds === null) return null
  return { version, locale, timezoneOffsetSeconds }
}

function tokenHashOf(token) {
  return createHash('sha256').update(token).digest('hex').slice(0, 32)
}

function parseSessionIds(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const ids = []
  for (const raw of value) {
    if (ids.length >= MAX_SESSION_IDS) break
    const id = idOf(raw)
    if (id === null || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

function defaultLedgerPath() {
  const home = (process.env.DSH_HOME ?? '').trim() || join(homedir(), '.dsh')
  return join(home, 'data', 'quota-meter', 'ledger.json')
}

function settingsOf(config) {
  const source = config !== null && typeof config === 'object' ? config : {}
  const ledgerPath = typeof source.ledgerPath === 'string' && source.ledgerPath.trim() !== ''
    ? source.ledgerPath.trim()
    : defaultLedgerPath()
  const maxSessions = Number.isInteger(source.maxSessions) && source.maxSessions > 0
    ? source.maxSessions
    : DEFAULT_MAX_SESSIONS
  const retentionDays = finite(source.retentionDays) && source.retentionDays > 0 ? source.retentionDays : 0
  return { ledgerPath, maxSessions, retentionMs: retentionDays * 86_400_000 }
}

async function readPlatformSession(account) {
  if (account === null || typeof account !== 'object' || typeof account.getPlatformSession !== 'function') return null
  try {
    const session = await account.getPlatformSession()
    if (session !== null && typeof session === 'object' && typeof session.token === 'string' && session.token !== '') {
      return session
    }
  } catch {}
  return null
}

/**
 * Register the ledger route and its accounting loop.
 * @param ctx - the Host plugin Context.
 * @param config - row config; `ledgerPath` names the durable JSON file.
 */
export async function apply(ctx, config = {}) {
  const settings = settingsOf(config)
  const warn = (message) => {
    try {
      ctx.logger?.warn?.(message)
    } catch {}
  }

  const loaded = await loadLedgerFile(settings.ledgerPath)
  const ledger = loaded.ledger
  if (loaded.reason !== undefined) {
    const moved = loaded.backup === undefined ? '' : `; the old file was moved to ${loaded.backup}`
    warn(`quota-meter: the ledger was unreadable (${loaded.reason}); starting a new one${moved}`)
  }
  if (ledger.id === null) {
    ledger.id = randomUUID()
    try {
      await writeLedgerFile(settings.ledgerPath, JSON.stringify(ledger))
    } catch (error) {
      warn(`quota-meter: could not save the new ledger identity: ${messageOf(error)}`)
    }
  }

  let disposed = false
  let snapshot = {
    state: 'reading',
    currency: 'CNY',
    recharge: 0,
    bonus: 0,
    total: 0,
    running: 0,
    pending: false,
    stale: false,
    updatedAt: 0,
  }

  /** Session id → whether its agent is currently running. */
  const statuses = new Map()
  /** Session id of a companion call in flight → its expiry. */
  const holds = new Map()
  /** Subagent id → parent id, learned from session summaries and headers. */
  const parents = new Map()
  /** Owners that ran at any point since the previous balance read. */
  let intervalOwners = new Set()
  let inFlight = null
  let lastAttemptAt = 0
  let lastClientAt = 0
  let lastBaselineSaveAt = 0
  let clientMeta = defaultMeta()
  let settleTimer = null
  let profileJob = null
  let lastProfileAttemptAt = 0
  let saveChain = Promise.resolve()
  let saveWarnAt = 0
  let ledgerLock = Promise.resolve()
  let persistTimer = null
  let persistDirty = false

  /** Persist a snapshot of the ledger in call order. */
  function persist(force = false) {
    if (disposed && !force) return Promise.resolve()
    persistDirty = false
    if (persistTimer !== null) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    const text = JSON.stringify(ledger)
    const run = saveChain.then(async () => {
      if (disposed && !force) return
      await writeLedgerFile(settings.ledgerPath, text)
    })
    saveChain = run.catch((error) => {
      const now = Date.now()
      if (now - saveWarnAt > 60_000) {
        saveWarnAt = now
        warn(`quota-meter: could not save the ledger: ${messageOf(error)}`)
      }
    })
    return saveChain
  }

  /** Coalesce metadata-only writes so frequent session toggles do not thrash disk. */
  function schedulePersist() {
    if (disposed) return
    persistDirty = true
    if (persistTimer !== null) return
    persistTimer = setTimeout(() => {
      persistTimer = null
      if (!disposed && persistDirty) void persist()
    }, METADATA_SAVE_MS)
  }

  /** Flush any pending coalesced write immediately (e.g. during Host shutdown). */
  function flushPersist() {
    if (persistTimer !== null) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    if (!persistDirty) return Promise.resolve()
    return persist(true)
  }

  /** Serialize account-identity work with balance reads. */
  function withLedgerLock(operation) {
    const run = ledgerLock.then(operation)
    ledgerLock = run.catch(() => {})
    return run
  }

  function bucket() {
    return ensureBucket(ledger, ledger.activeAccount)
  }

  function agentRunningCount() {
    let count = 0
    for (const active of statuses.values()) if (active) count += 1
    return count
  }

  function cleanupHolds(now) {
    let removed = false
    for (const [id, hold] of holds) {
      if (hold.expiresAt <= now) {
        holds.delete(id)
        removed = true
      }
    }
    return removed
  }

  function runningCount(now) {
    cleanupHolds(now)
    return agentRunningCount() + holds.size
  }

  /** The Session a spend owner folds into: subagent children belong to their parent. */
  function ownerOf(id) {
    const cached = parents.get(id)
    if (cached !== undefined) return cached
    try {
      const sessions = ctx.get('sessions')
      const session = sessions !== undefined && typeof sessions.get === 'function' ? sessions.get(id) : undefined
      const header = session !== null && session !== undefined ? session.header : undefined
      if (
        header !== null
        && header !== undefined
        && header.origin === 'subagent'
        && typeof header.parentSession === 'string'
        && header.parentSession !== ''
      ) {
        parents.set(id, header.parentSession)
        return header.parentSession
      }
    } catch {}
    return id
  }

  function runningOwnerSet(now) {
    cleanupHolds(now)
    const owners = new Set()
    for (const [id, active] of statuses) if (active) owners.add(ownerOf(id))
    for (const id of holds.keys()) owners.add(ownerOf(id))
    return owners
  }

  function updateRunning(now) {
    snapshot = { ...snapshot, running: runningCount(now) }
  }

  function noteOwner(owner, now) {
    const account = bucket()
    ensureSession(account, owner, now)
    account.lastRunAt[owner] = now
    touchSession(account, owner, now)
  }

  function markFailure() {
    const now = Date.now()
    if (snapshot.state === 'ready') {
      snapshot = { ...snapshot, pending: false, stale: true }
    } else {
      snapshot = { ...snapshot, state: 'failed', pending: false, stale: false, updatedAt: now }
    }
  }

  function markSignedOut() {
    snapshot = { ...snapshot, state: 'signedOut', pending: false, stale: false, updatedAt: Date.now() }
  }

  function updateClientMeta(value) {
    const meta = normalizeMeta(value)
    if (meta !== null) clientMeta = meta
  }

  /**
   * Resolve which durable bucket the current login belongs to.
   *
   * The token hash is used only until the account's stable user id is known;
   * once known, a login bucket is folded into the user bucket so a later login
   * of the same account keeps its history.
   */
  async function reconcileAccount(account) {
    const session = await readPlatformSession(account)
    if (session === null) {
      return { hash: null, userId: null, changed: false }
    }
    const hash = tokenHashOf(session.token)
    const userId = typeof session.userId === 'string' && session.userId !== '' ? session.userId : null
    const previous = ledger.tokens[hash]
    let identity
    let changed = false

    if (userId !== null) {
      const userKey = `user:${userId}`
      if (previous !== undefined && previous !== userKey) {
        if (previous.startsWith('login:')) mergeAccountKeys(ledger, previous, userKey)
        changed = true
      }
      if (ledger.tokens[hash] !== userKey) {
        ledger.tokens[hash] = userKey
        changed = true
      }
      identity = userKey
      if (ledger.accounts[identity] === undefined) {
        ledger.accounts[identity] = emptyAccount()
        changed = true
      }
    } else {
      identity = previous ?? `login:${hash}`
      if (previous === undefined) {
        ledger.tokens[hash] = identity
        if (ledger.accounts[identity] === undefined) ledger.accounts[identity] = emptyAccount()
        changed = true
      }
    }

    if (ledger.activeAccount !== identity) {
      const active = ledger.activeAccount
      if (active === DEFAULT_ACCOUNT) {
        activateAccount(ledger, identity)
      } else if (
        previous !== undefined
        && active === previous
        && active.startsWith('login:')
        && identity.startsWith('user:')
      ) {
        activateAccount(ledger, identity)
      } else {
        ledger.activeAccount = identity
        if (ledger.accounts[identity] === undefined) ledger.accounts[identity] = emptyAccount()
      }
      changed = true
    } else if (ledger.accounts[identity] === undefined) {
      ledger.accounts[identity] = emptyAccount()
      changed = true
    }
    if (ledger.accounts[ledger.activeAccount] === undefined) {
      ledger.accounts[ledger.activeAccount] = emptyAccount()
      changed = true
    }
    return { hash, userId, changed }
  }

  /**
   * Ask the account service for the stable user id in the background. This is
   * only needed while a login is tracked by its token hash; the balance loop
   * never waits for it.
   */
  function scheduleProfileResolution(account, hash) {
    if (disposed || profileJob !== null) return
    if (account === null || typeof account !== 'object' || typeof account.getProfile !== 'function') return
    const now = Date.now()
    if (now - lastProfileAttemptAt < PROFILE_RETRY_MS) return
    lastProfileAttemptAt = now
    profileJob = (async () => {
      let profile = null
      try {
        profile = await account.getProfile(clientMeta)
      } catch {}
      if (disposed) return
      const userId = profile !== null
        && typeof profile === 'object'
        && profile.status === 'ready'
        && profile.value !== null
        && typeof profile.value === 'object'
        && typeof profile.value.id === 'string'
        && profile.value.id !== ''
        ? profile.value.id
        : null
      if (userId === null) return

      await withLedgerLock(async () => {
        if (disposed) return
        const session = await readPlatformSession(account)
        if (session === null) return
        if (tokenHashOf(session.token) !== hash) return
        const mapping = ledger.tokens[hash]
        const userKey = `user:${userId}`
        let changed = false
        if (mapping !== userKey) {
          if (mapping !== undefined && mapping.startsWith('login:')) {
            mergeAccountKeys(ledger, mapping, userKey)
          } else {
            ledger.tokens[hash] = userKey
            if (ledger.accounts[userKey] === undefined) ledger.accounts[userKey] = emptyAccount()
          }
          changed = true
        }
        if (changed) {
          const now = Date.now()
          pruneSessions(bucket(), {
            maxSessions: settings.maxSessions,
            retentionMs: settings.retentionMs,
            now,
            running: runningOwnerSet(now),
          })
          await persist()
        }
      })
    })().catch((error) => {
      if (!disposed) warn(`quota-meter: account identity read failed: ${messageOf(error)}`)
    }).finally(() => {
      profileJob = null
    })
  }

  /** Read the account balance once; concurrent callers share one request. */
  function loadBalance() {
    if (disposed) return Promise.resolve()
    if (inFlight !== null) return inFlight
    lastAttemptAt = Date.now()
    snapshot = { ...snapshot, pending: true }

    const run = withLedgerLock(async () => {
      let changed = false
      try {
        if (disposed) return
        const account = ctx.get('deepseekAccount')
        if (account === null || account === undefined || typeof account.getBalance !== 'function') {
          markFailure()
          return
        }

        const reconciled = await reconcileAccount(account)
        if (disposed) return
        changed = reconciled.changed
        if (changed) await persist()
        if (reconciled.userId === null && reconciled.hash !== null) {
          const mapping = ledger.tokens[reconciled.hash]
          if (typeof mapping === 'string' && mapping.startsWith('login:')) {
            scheduleProfileResolution(account, reconciled.hash)
          }
        }

        let balance
        try {
          balance = await account.getBalance(clientMeta)
        } catch (error) {
          markFailure()
          return
        }
        if (disposed) return
        if (balance === null) {
          markSignedOut()
          return
        }
        if (balance === undefined || balance.status !== 'ready') {
          markFailure()
          return
        }
        const summary = summarize(balance)
        if (summary === null) {
          markFailure()
          return
        }

        const now = Date.now()
        const accountBucket = bucket()
        const running = runningOwnerSet(now)
        const reading = applyReading(accountBucket, {
          total: summary.total,
          now,
          runningOwners: running,
          intervalOwners,
          graceMs: GRACE_MS,
          epsilon: EPSILON,
        })
        intervalOwners = reading.nextIntervalOwners
        const removed = pruneSessions(accountBucket, {
          maxSessions: settings.maxSessions,
          retentionMs: settings.retentionMs,
          now,
          running,
        })
        snapshot = {
          ...snapshot,
          state: 'ready',
          currency: summary.currency,
          recharge: summary.recharge,
          bonus: summary.bonus,
          total: summary.total,
          pending: false,
          stale: false,
          updatedAt: now,
          running: runningCount(now),
        }
        if (reading.delta > 0 || removed > 0 || now - lastBaselineSaveAt >= BASELINE_SAVE_MS) {
          await persist()
          lastBaselineSaveAt = now
        }
      } catch (error) {
        warn(`quota-meter: balance read failed: ${messageOf(error)}`)
        markFailure()
        if (changed) await persist()
      } finally {
        if (!disposed) snapshot = { ...snapshot, pending: false }
      }
    }).finally(() => {
      inFlight = null
    })
    inFlight = run
    return run
  }

  function armSettle() {
    if (settleTimer !== null) clearTimeout(settleTimer)
    settleTimer = setTimeout(() => {
      settleTimer = null
      if (!disposed) void loadBalance()
    }, SETTLE_MS)
  }

  /**
   * Follow one Session's running state. A run starting takes a boundary
   * reading; its end records when it stopped and lets billing settle.
   */
  function noteStatus(sessionId, running) {
    const id = idOf(sessionId)
    if (id === null) return
    const next = running === true
    if (statuses.get(id) === next) return
    const now = Date.now()
    statuses.set(id, next)
    const owner = ownerOf(id)
    if (idOf(owner) === null) return
    noteOwner(owner, now)
    intervalOwners.add(owner)
    updateRunning(now)
    if (settleTimer !== null) {
      clearTimeout(settleTimer)
      settleTimer = null
    }
    schedulePersist()
    if (next) {
      void loadBalance()
      return
    }
    if (agentRunningCount() === 0 && holds.size === 0) armSettle()
  }

  /**
   * Charge a companion plugin's model call to the Session it started from.
   * `start` holds the Session counted and takes a boundary reading; `end`
   * closes the hold but leaves the Session in the interval until the closing
   * reading runs.
   */
  function noteSpendSource(sessionId, phase) {
    const id = idOf(sessionId)
    if (id === null) return
    const now = Date.now()
    const owner = ownerOf(id)
    if (idOf(owner) === null) return
    intervalOwners.add(owner)
    noteOwner(owner, now)
    if (phase === 'end') {
      holds.delete(id)
      armSettle()
    } else {
      holds.set(id, { expiresAt: now + SPEND_HOLD_MS })
      if (settleTimer !== null) {
        clearTimeout(settleTimer)
        settleTimer = null
      }
      void loadBalance()
    }
    updateRunning(now)
    schedulePersist()
  }

  /** Ensure one requested Session has a counter, and mark it recently active. */
  function prepareSessions(ids, now) {
    const accountBucket = bucket()
    let created = false
    for (const id of ids) {
      if (accountBucket.sessions[id] === undefined) {
        ensureSession(accountBucket, id, now)
        created = true
      } else {
        touchSession(accountBucket, id, now)
      }
    }
    if (created) {
      pruneSessions(accountBucket, {
        maxSessions: settings.maxSessions,
        retentionMs: settings.retentionMs,
        now,
        running: runningOwnerSet(now),
      })
    }
    return created
  }

  function snapshotBody(ids) {
    const accountBucket = bucket()
    const sessions = dict()
    for (const id of ids) {
      const entry = accountBucket.sessions[id]
      if (entry !== undefined) sessions[id] = { used: entry.spent, since: entry.at }
    }
    return {
      ok: true,
      state: snapshot.state,
      currency: snapshot.currency,
      recharge: snapshot.recharge,
      bonus: snapshot.bonus,
      total: snapshot.total,
      running: snapshot.running,
      pending: snapshot.pending,
      stale: snapshot.stale,
      updatedAt: snapshot.updatedAt,
      unattributed: accountBucket.unattributed,
      sessions,
      ledgerId: ledger.id,
    }
  }

  async function handleRequest(request) {
    const declaredLength = Number(request.headers?.get?.('content-length'))
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return json(413, { ok: false, code: 'payload-too-large', message: 'the request body is too large' })
    }
    let raw
    try {
      raw = await request.text()
    } catch {
      return json(400, { ok: false, code: 'bad-request', message: 'the request body is unreadable' })
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return json(413, { ok: false, code: 'payload-too-large', message: 'the request body is too large' })
    }
    let body
    try {
      body = JSON.parse(raw)
    } catch {
      return json(400, { ok: false, code: 'bad-request', message: 'the request body is not JSON' })
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json(400, { ok: false, code: 'bad-request', message: 'the request body must be an object' })
    }

    const now = Date.now()
    const wasInactive = now - lastClientAt > CLIENT_ACTIVE_MS
    lastClientAt = now
    updateClientMeta(body.meta)
    const ids = parseSessionIds(body.sessionIds)

    switch (body.action) {
      case 'snapshot': {
        if (prepareSessions(ids, now)) schedulePersist()
        if (wasInactive || lastAttemptAt === 0 || now - lastAttemptAt > IDLE_POLL_MS || snapshot.state === 'reading') {
          void loadBalance()
        }
        return json(200, snapshotBody(ids))
      }
      case 'refresh': {
        await loadBalance()
        if (prepareSessions(ids, Date.now())) schedulePersist()
        return json(200, snapshotBody(ids))
      }
      case 'import': {
        const imported = normalizeImportedLedger(body.ledger)
        const hasData = Object.keys(imported.sessions).length > 0 || imported.unattributed > 0
        if (hasData) {
          const accountBucket = bucket()
          mergeImportedLedger(accountBucket, imported, now)
          pruneSessions(accountBucket, {
            maxSessions: settings.maxSessions,
            retentionMs: settings.retentionMs,
            now,
            running: runningOwnerSet(now),
          })
          await persist()
        }
        if (prepareSessions(ids, now)) await persist()
        if (lastAttemptAt === 0 || snapshot.state === 'reading') void loadBalance()
        return json(200, snapshotBody(ids))
      }
      case 'spendSource': {
        const id = idOf(body.sessionId)
        if (id === null) {
          return json(400, { ok: false, code: 'bad-request', message: 'a spend source needs a session' })
        }
        noteSpendSource(id, body.phase === 'end' ? 'end' : 'start')
        return json(200, { ok: true })
      }
      default:
        return json(400, { ok: false, code: 'bad-request', message: 'unknown action' })
    }
  }

  ctx.effect(
    () => ctx.connection.fetch.register({
      path: ROUTE_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: handleRequest,
    }),
    'quota-meter: ledger route',
  )

  ctx.on('api-session/status', (sessionId, running) => {
    noteStatus(sessionId, running === true)
  })
  ctx.on('api-session/removed', (sessionId) => {
    const id = idOf(sessionId)
    noteStatus(sessionId, false)
    if (id !== null) {
      statuses.delete(id)
      parents.delete(id)
      updateRunning(Date.now())
    }
  })
  ctx.on('api-session/added', (summary) => {
    if (summary === null || typeof summary !== 'object') return
    if (summary.origin !== 'subagent') return
    const child = idOf(summary.sessionId)
    const parent = idOf(summary.parentSessionId)
    if (child !== null && parent !== null && child !== parent) parents.set(child, parent)
  })
  ctx.on('deepseek-account/session-expired', () => {
    void loadBalance()
  })
  ctx.on('deepseek-account/signed-out', () => {
    void loadBalance()
  })
  ctx.on('credentials/record-updated', (key) => {
    if (textOf(key) !== 'deepseek-account-platform/default') return
    lastProfileAttemptAt = 0
    void loadBalance()
  })

  ctx.effect(() => {
    const timer = setInterval(() => {
      if (disposed) return
      const now = Date.now()
      const expired = cleanupHolds(now)
      if (expired) {
        updateRunning(now)
        if (agentRunningCount() === 0 && holds.size === 0) armSettle()
      }
      if (runningCount(now) > 0) {
        void loadBalance()
        return
      }
      if (now - lastClientAt <= CLIENT_ACTIVE_MS && now - lastAttemptAt > IDLE_POLL_MS) {
        void loadBalance()
      }
    }, POLL_MS)
    return () => {
      void flushPersist()
      disposed = true
      clearInterval(timer)
      if (settleTimer !== null) {
        clearTimeout(settleTimer)
        settleTimer = null
      }
    }
  }, 'quota-meter: timers')

  // Pick up runs that were already active when this Host instance loaded.
  try {
    const agents = ctx.get('agents')
    if (agents !== undefined && agents !== null && typeof agents.list === 'function') {
      for (const agent of agents.list()) {
        if (agent !== null && agent !== undefined && agent.status === 'running') noteStatus(agent.id, true)
      }
    }
  } catch {}
}

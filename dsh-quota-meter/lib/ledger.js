/**
 * Pure state and accounting for the quota meter's Host-side ledger.
 *
 * Nothing here touches the filesystem, timers, or DSH services: the Host plugin
 * owns those, and the tests exercise these functions directly.
 */

/** Current on-disk ledger shape. */
export const LEDGER_VERSION = 4

/** Sessions kept per account before the least recently active ones are dropped. */
export const DEFAULT_MAX_SESSIONS = 2000

/** A reading gap longer than this only re-baselines instead of attributing spend. */
export const GRACE_MS = 5 * 60 * 1000

/** A balance drop smaller than this is floating-point noise. */
export const EPSILON = 0.000001

/** Account key used while the real identity is still unknown. */
export const DEFAULT_ACCOUNT = 'default'

const MAX_SESSION_ID_LENGTH = 512
const MAX_ACCOUNT_KEY_LENGTH = 256

/** A null-prototype map, so session ids can never touch a prototype. */
function dict() {
  return Object.create(null)
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function sessionId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_SESSION_ID_LENGTH ? value : null
}

function accountKey(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ACCOUNT_KEY_LENGTH ? value : null
}

/** One account's counters and balance baseline. */
export function emptyAccount() {
  return {
    sessions: dict(),
    lastTotal: null,
    lastReadAt: null,
    lastRunAt: dict(),
    unattributed: 0,
  }
}

/** A fresh, empty Host ledger. */
export function emptyLedger() {
  const ledger = {
    version: LEDGER_VERSION,
    id: null,
    activeAccount: DEFAULT_ACCOUNT,
    accounts: dict(),
    tokens: dict(),
  }
  ledger.accounts[DEFAULT_ACCOUNT] = emptyAccount()
  return ledger
}

/** Sanitize one stored account, dropping malformed records instead of failing the whole ledger. */
export function normalizeAccount(raw) {
  const account = emptyAccount()
  if (raw === null || typeof raw !== 'object') return account

  const sessions = raw.sessions !== null && typeof raw.sessions === 'object' ? raw.sessions : {}
  for (const [id, entry] of Object.entries(sessions)) {
    const key = sessionId(id)
    if (key === null || entry === null || typeof entry !== 'object') continue
    if (!finite(entry.spent) || entry.spent < 0) continue
    const at = finite(entry.at) ? entry.at : 0
    account.sessions[key] = {
      spent: entry.spent,
      at,
      activeAt: finite(entry.activeAt) ? entry.activeAt : at,
    }
  }

  const runs = raw.lastRunAt !== null && typeof raw.lastRunAt === 'object' ? raw.lastRunAt : {}
  for (const [id, value] of Object.entries(runs)) {
    const key = sessionId(id)
    if (key !== null && finite(value)) account.lastRunAt[key] = value
  }

  account.lastTotal = finite(raw.lastTotal) ? raw.lastTotal : null
  account.lastReadAt = finite(raw.lastReadAt) ? raw.lastReadAt : null
  account.unattributed = finite(raw.unattributed) && raw.unattributed > 0 ? raw.unattributed : 0
  return account
}

/** Validate an on-disk ledger; `null` means the file uses an unsupported shape. */
export function normalizeLedger(raw) {
  if (raw === null || typeof raw !== 'object' || raw.version !== LEDGER_VERSION) return null

  const ledger = emptyLedger()
  ledger.id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : null
  ledger.accounts = dict()

  const accounts = raw.accounts !== null && typeof raw.accounts === 'object' ? raw.accounts : {}
  for (const [key, value] of Object.entries(accounts)) {
    const valid = accountKey(key)
    if (valid === null) continue
    ledger.accounts[valid] = normalizeAccount(value)
  }
  if (Object.keys(ledger.accounts).length === 0) ledger.accounts[DEFAULT_ACCOUNT] = emptyAccount()

  const active = accountKey(raw.activeAccount)
  ledger.activeAccount = active !== null && ledger.accounts[active] !== undefined
    ? active
    : Object.keys(ledger.accounts)[0]

  const tokens = raw.tokens !== null && typeof raw.tokens === 'object' ? raw.tokens : {}
  for (const [hash, account] of Object.entries(tokens)) {
    if (sessionId(hash) === null) continue
    const key = accountKey(account)
    if (key !== null && ledger.accounts[key] !== undefined) ledger.tokens[hash] = key
  }
  return ledger
}

/** Return the bucket for an account key, creating it when absent. */
export function ensureBucket(ledger, key) {
  if (ledger.accounts[key] === undefined) ledger.accounts[key] = emptyAccount()
  return ledger.accounts[key]
}

/** Create or return one session's counter. */
export function ensureSession(account, id, now) {
  const key = sessionId(id)
  if (key === null) return null
  if (account.sessions[key] === undefined) {
    account.sessions[key] = { spent: 0, at: now, activeAt: now }
  }
  return account.sessions[key]
}

/** Mark a session as recently active, without changing what it spent. */
export function touchSession(account, id, now) {
  const entry = account.sessions[sessionId(id)]
  if (entry === undefined) return false
  if (now > entry.activeAt) {
    entry.activeAt = now
    return true
  }
  return false
}

/**
 * Merge a legacy browser ledger into `account`.
 *
 * The browser ledger is a snapshot from before Host storage existed, so it is
 * merged by taking the larger counter per session: applying the same snapshot
 * twice cannot double the spend.
 */
export function mergeImportedLedger(account, imported, now) {
  let changed = false
  if (imported === null || typeof imported !== 'object') return false
  const source = imported.sessions !== null && typeof imported.sessions === 'object' ? imported.sessions : {}
  for (const [id, entry] of Object.entries(source)) {
    const key = sessionId(id)
    if (key === null || entry === null || typeof entry !== 'object') continue
    if (!finite(entry.spent) || entry.spent <= 0) continue
    const at = finite(entry.at) ? entry.at : now
    const existing = account.sessions[key]
    if (existing === undefined) {
      account.sessions[key] = { spent: entry.spent, at, activeAt: now }
      changed = true
    } else {
      if (entry.spent > existing.spent) {
        existing.spent = entry.spent
        changed = true
      }
      // A counter may already exist because the Session started running before
      // the migration ran; keep the legacy (older) start time for display.
      if (finite(at) && at > 0 && (existing.at === 0 || at < existing.at)) {
        existing.at = at
        changed = true
      }
    }
  }
  if (finite(imported.unattributed) && imported.unattributed > account.unattributed) {
    account.unattributed = imported.unattributed
    changed = true
  }
  return changed
}

/** Sanitize the small payload a browser sends once for migration. */
export function normalizeImportedLedger(raw) {
  const imported = { sessions: Object.create(null), unattributed: 0 }
  if (raw === null || typeof raw !== 'object') return imported
  const source = raw.sessions !== null && typeof raw.sessions === 'object' ? raw.sessions : {}
  let count = 0
  for (const [id, entry] of Object.entries(source)) {
    if (count >= 10_000) break
    const key = sessionId(id)
    if (key === null || entry === null || typeof entry !== 'object') continue
    if (!finite(entry.spent) || entry.spent <= 0) continue
    imported.sessions[key] = { spent: entry.spent, at: finite(entry.at) ? entry.at : 0 }
    count += 1
  }
  if (finite(raw.unattributed) && raw.unattributed > 0) imported.unattributed = raw.unattributed
  return imported
}

/**
 * Add one account bucket into another.
 *
 * Used when the same real account was temporarily tracked under a login or
 * staging key. The two buckets cover disjoint time spans, so session counters
 * add; the balance baseline follows whichever bucket read the balance last.
 */
export function mergeAccount(target, source) {
  if (target === source) return target
  for (const [id, entry] of Object.entries(source.sessions)) {
    const existing = target.sessions[id]
    if (existing === undefined) {
      target.sessions[id] = { ...entry }
      continue
    }
    existing.spent += entry.spent
    const at = finite(existing.at) && finite(entry.at) ? Math.min(existing.at, entry.at) : existing.at || entry.at || 0
    existing.at = at
    existing.activeAt = Math.max(existing.activeAt, entry.activeAt)
  }
  for (const [id, at] of Object.entries(source.lastRunAt)) {
    const current = target.lastRunAt[id]
    if (current === undefined || at > current) target.lastRunAt[id] = at
  }
  target.unattributed += source.unattributed
  if (
    source.lastReadAt !== null
    && (target.lastReadAt === null || source.lastReadAt > target.lastReadAt)
  ) {
    target.lastTotal = source.lastTotal
    target.lastReadAt = source.lastReadAt
  }
  return target
}

/**
 * Merge `sourceKey` into `targetKey`, delete the source bucket, and redirect
 * token mappings. The active account follows the merge when it was the source.
 */
export function mergeAccountKeys(ledger, sourceKey, targetKey) {
  if (sourceKey === targetKey) {
    ledger.activeAccount = targetKey
    return ensureBucket(ledger, targetKey)
  }
  const source = ledger.accounts[sourceKey]
  const target = ensureBucket(ledger, targetKey)
  if (source !== undefined) {
    mergeAccount(target, source)
    delete ledger.accounts[sourceKey]
  }
  for (const [hash, account] of Object.entries(ledger.tokens)) {
    if (account === sourceKey) ledger.tokens[hash] = targetKey
  }
  if (ledger.activeAccount === sourceKey) ledger.activeAccount = targetKey
  return target
}

/**
 * Make `key` the active account. Leaving the staging bucket or a login bucket
 * for the real account folds its counters into the destination first.
 */
export function activateAccount(ledger, key) {
  if (ledger.activeAccount === key) return ensureBucket(ledger, key)
  const active = ledger.activeAccount
  const staging = active === DEFAULT_ACCOUNT
  const loginToUser = typeof active === 'string' && active.startsWith('login:')
    && typeof key === 'string' && key.startsWith('user:')
  if (staging || loginToUser) return mergeAccountKeys(ledger, active, key)
  ledger.activeAccount = key
  return ensureBucket(ledger, key)
}

/**
 * Drop sessions by last activity, never touching a session that is running.
 * Returns the number of removed session entries.
 */
export function pruneSessions(account, options = {}) {
  const maxSessions = Number.isInteger(options.maxSessions) && options.maxSessions > 0
    ? options.maxSessions
    : DEFAULT_MAX_SESSIONS
  const retentionMs = finite(options.retentionMs) && options.retentionMs > 0 ? options.retentionMs : 0
  const now = finite(options.now) ? options.now : Date.now()
  const running = options.running instanceof Set ? options.running : new Set()
  let removed = 0

  if (retentionMs > 0) {
    for (const [id, entry] of Object.entries(account.sessions)) {
      if (running.has(id)) continue
      if (now - entry.activeAt > retentionMs) {
        delete account.sessions[id]
        delete account.lastRunAt[id]
        removed += 1
      }
    }
  }

  const ids = Object.keys(account.sessions)
  const excess = ids.length - maxSessions
  if (excess > 0) {
    const removable = ids
      .filter((id) => !running.has(id))
      .sort((left, right) => account.sessions[left].activeAt - account.sessions[right].activeAt)
    for (const id of removable.slice(0, excess)) {
      delete account.sessions[id]
      delete account.lastRunAt[id]
      removed += 1
    }
  }

  for (const id of Object.keys(account.lastRunAt)) {
    if (account.sessions[id] === undefined) delete account.lastRunAt[id]
  }
  return removed
}

/**
 * Apply one balance reading to an account.
 *
 * The caller owns the running-state sets: `runningOwners` are the account
 * owners active right now, and `intervalOwners` are those that ran since the
 * previous reading. The return value's `nextIntervalOwners` becomes the next
 * interval's set. A rise, a first reading, or an unreadable gap never charges.
 */
export function applyReading(account, options = {}) {
  const total = options.total
  if (!finite(total)) throw new TypeError('a reading needs a finite total')
  const now = finite(options.now) ? options.now : Date.now()
  const graceMs = finite(options.graceMs) ? options.graceMs : GRACE_MS
  const epsilon = finite(options.epsilon) ? options.epsilon : EPSILON
  const runningOwners = new Set(options.runningOwners ?? [])
  const intervalOwners = new Set(options.intervalOwners ?? [])
  const known = (id) => account.sessions[id] !== undefined

  const nextIntervalOwners = new Set([...runningOwners].filter(known))
  const previous = account.lastTotal
  const readable = account.lastReadAt === null || now - account.lastReadAt <= graceMs
  account.lastTotal = total
  account.lastReadAt = now

  const result = {
    nextIntervalOwners,
    previous,
    delta: 0,
    targets: [],
    share: 0,
    late: false,
    rebaselined: !readable,
  }
  if (previous === null) return result

  const rawDelta = previous - total
  if (rawDelta <= epsilon) return result

  result.delta = rawDelta
  if (!readable) return result

  let targets = [...new Set([...intervalOwners, ...runningOwners])].filter(known)
  if (targets.length === 0) {
    let latest = 0
    let latestId = null
    for (const [id, at] of Object.entries(account.lastRunAt)) {
      if (!known(id) || now - at > graceMs) continue
      if (at > latest) {
        latest = at
        latestId = id
      }
    }
    if (latestId !== null) {
      targets = [latestId]
      result.late = true
    }
  }
  if (targets.length === 0) {
    account.unattributed += rawDelta
    return result
  }

  const share = rawDelta / targets.length
  for (const id of targets) {
    const entry = account.sessions[id]
    entry.spent += share
    entry.activeAt = now
  }
  result.targets = targets
  result.share = share
  return result
}

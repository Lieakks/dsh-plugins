import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  DEFAULT_ACCOUNT,
  activateAccount,
  applyReading,
  emptyAccount,
  emptyLedger,
  ensureSession,
  mergeAccountKeys,
  mergeImportedLedger,
  normalizeImportedLedger,
  normalizeLedger,
  pruneSessions,
} from '../lib/ledger.js'
import { loadLedgerFile, writeLedgerFile } from '../lib/ledger-file.js'

function accountWith(...ids) {
  const account = emptyAccount()
  for (const id of ids) ensureSession(account, id, 1)
  return account
}

test('normalizeLedger drops malformed records and repairs the active account', () => {
  assert.equal(normalizeLedger(null), null)
  assert.equal(normalizeLedger({ version: 3 }), null)

  const ledger = normalizeLedger({
    version: 4,
    id: 'ledger-1',
    activeAccount: 'id:1',
    accounts: {
      'id:1': {
        sessions: {
          a: { spent: 2, at: 10, activeAt: 20 },
          bad: { spent: -1, at: 1 },
          '': { spent: 1, at: 1 },
        },
        lastRunAt: { a: 30, bad: 'x' },
        lastTotal: 'nope',
        unattributed: -5,
      },
      'id:2': { sessions: { b: { spent: 1, at: 5 } } },
    },
    tokens: { hash1: 'id:1', hash2: 'missing', '': 'id:1' },
  })

  assert.equal(ledger.id, 'ledger-1')
  assert.equal(ledger.activeAccount, 'id:1')
  assert.deepEqual({ ...ledger.accounts['id:1'].sessions }, {
    a: { spent: 2, at: 10, activeAt: 20 },
  })
  assert.deepEqual({ ...ledger.accounts['id:1'].lastRunAt }, { a: 30 })
  assert.equal(ledger.accounts['id:1'].lastTotal, null)
  assert.equal(ledger.accounts['id:1'].unattributed, 0)
  assert.deepEqual({ ...ledger.tokens }, { hash1: 'id:1' })
})

test('a first reading only records the baseline', () => {
  const account = accountWith('a')
  const result = applyReading(account, {
    total: 100,
    now: 1000,
    runningOwners: ['a'],
    intervalOwners: new Set(),
  })
  assert.equal(result.previous, null)
  assert.equal(account.lastTotal, 100)
  assert.equal(account.lastReadAt, 1000)
  assert.equal(account.sessions.a.spent, 0)
  assert.equal(result.delta, 0)
})

test('a drop is split across every owner that ran in the interval', () => {
  const account = accountWith('a', 'b')
  account.lastTotal = 10
  account.lastReadAt = 500
  const result = applyReading(account, {
    total: 7,
    now: 1000,
    runningOwners: ['a', 'b'],
    intervalOwners: new Set(['a']),
  })
  assert.equal(result.delta, 3)
  assert.equal(account.sessions.a.spent, 1.5)
  assert.equal(account.sessions.b.spent, 1.5)
  assert.deepEqual([...result.nextIntervalOwners].sort(), ['a', 'b'])
  assert.equal(account.unattributed, 0)

  // A run that stopped before this reading is still charged for that interval.
  const next = applyReading(account, {
    total: 6,
    now: 2000,
    runningOwners: [],
    intervalOwners: new Set(['a', 'b']),
  })
  assert.equal(next.delta, 1)
  assert.equal(account.sessions.a.spent, 2)
  assert.equal(account.sessions.b.spent, 2)
  assert.equal(next.nextIntervalOwners.size, 0)
})

test('a balance rise and a long unobserved gap never charge sessions', () => {
  const account = accountWith('a')
  account.lastTotal = 10
  account.lastReadAt = 1000
  account.sessions.a.activeAt = 1000

  const rise = applyReading(account, {
    total: 20,
    now: 2000,
    runningOwners: ['a'],
    intervalOwners: new Set(['a']),
  })
  assert.equal(rise.delta, 0)
  assert.equal(account.sessions.a.spent, 0)

  const gap = applyReading(account, {
    total: 5,
    now: 2000 + 6 * 60 * 1000,
    runningOwners: ['a'],
    intervalOwners: new Set(['a']),
  })
  assert.equal(gap.rebaselined, true)
  assert.equal(gap.targets.length, 0)
  assert.equal(account.sessions.a.spent, 0)
  assert.equal(account.unattributed, 0)
})

test('a late drop goes to the most recent run inside the grace window', () => {
  const account = accountWith('a', 'b')
  account.lastTotal = 10
  account.lastReadAt = 1000
  account.lastRunAt.a = 2000
  account.lastRunAt.b = 5000

  const result = applyReading(account, {
    total: 9,
    now: 6000,
    runningOwners: [],
    intervalOwners: new Set(),
  })
  assert.equal(result.late, true)
  assert.deepEqual(result.targets, ['b'])
  assert.equal(account.sessions.b.spent, 1)
  assert.equal(account.sessions.a.spent, 0)
})

test('a drop with no recent run accumulates as unattributed', () => {
  const account = accountWith('a')
  const now = 1000 + 6 * 60 * 1000
  account.lastTotal = 10
  account.lastReadAt = now - 1000
  account.lastRunAt.a = now - 6 * 60 * 1000

  const result = applyReading(account, {
    total: 9,
    now,
    runningOwners: [],
    intervalOwners: new Set(),
  })
  assert.equal(result.delta, 1)
  assert.equal(account.unattributed, 1)
  assert.equal(account.sessions.a.spent, 0)
})

test('import keeps the larger counter and is idempotent', () => {
  const account = accountWith('a')
  account.sessions.a.spent = 3
  account.sessions.a.at = 100
  account.unattributed = 1

  const imported = normalizeImportedLedger({
    sessions: {
      a: { spent: 2, at: 10 },
      b: { spent: 4, at: 20 },
      zero: { spent: 0, at: 30 },
      bad: { spent: 'x', at: 1 },
    },
    unattributed: 2,
  })
  assert.equal(mergeImportedLedger(account, imported, 100), true)
  assert.equal(account.sessions.a.spent, 3)
  assert.equal(account.sessions.a.at, 10)
  assert.equal(account.sessions.b.spent, 4)
  assert.equal(account.sessions.zero, undefined)
  assert.equal(account.unattributed, 2)

  assert.equal(mergeImportedLedger(account, imported, 200), false)
  assert.equal(account.sessions.a.spent, 3)
  assert.equal(account.sessions.b.spent, 4)
})

test('a login bucket merges into the account bucket without losing either side', () => {
  const ledger = emptyLedger()
  ledger.accounts = {
    default: emptyAccount(),
    'login:abc': Object.assign(accountWith('a', 'shared'), { lastTotal: 8, lastReadAt: 200, unattributed: 1 }),
    'user:1': Object.assign(accountWith('b', 'shared'), { lastTotal: 20, lastReadAt: 100, unattributed: 2 }),
  }
  ledger.activeAccount = 'login:abc'
  ledger.accounts['login:abc'].sessions.a.spent = 3
  ledger.accounts['login:abc'].sessions.shared.spent = 1
  ledger.accounts['user:1'].sessions.b.spent = 4
  ledger.accounts['user:1'].sessions.shared.spent = 2
  ledger.tokens = { abc: 'login:abc' }

  mergeAccountKeys(ledger, 'login:abc', 'user:1')
  assert.equal(ledger.activeAccount, 'user:1')
  assert.equal(ledger.accounts['login:abc'], undefined)
  assert.equal(ledger.tokens.abc, 'user:1')
  assert.equal(ledger.accounts['user:1'].sessions.a.spent, 3)
  assert.equal(ledger.accounts['user:1'].sessions.b.spent, 4)
  assert.equal(ledger.accounts['user:1'].sessions.shared.spent, 3)
  assert.equal(ledger.accounts['user:1'].unattributed, 3)
  assert.equal(ledger.accounts['user:1'].lastTotal, 8)
  assert.equal(ledger.accounts['user:1'].lastReadAt, 200)
})

test('leaving the staging account folds it into the resolved account', () => {
  const ledger = emptyLedger()
  ledger.accounts.default = accountWith('a')
  ledger.accounts.default.sessions.a.spent = 5
  ledger.activeAccount = DEFAULT_ACCOUNT

  const target = activateAccount(ledger, 'user:7')
  assert.equal(ledger.activeAccount, 'user:7')
  assert.equal(ledger.accounts.default, undefined)
  assert.equal(target.sessions.a.spent, 5)
})

test('pruning keeps recent and running sessions', () => {
  const account = accountWith('old', 'running', 'middle', 'new')
  account.sessions.old.activeAt = 10
  account.sessions.running.activeAt = 20
  account.sessions.middle.activeAt = 30
  account.sessions.new.activeAt = 40

  pruneSessions(account, { maxSessions: 2, running: new Set(['running']), now: 100 })
  assert.deepEqual(Object.keys(account.sessions).sort(), ['new', 'running'])

  account.sessions.old2 = { spent: 1, at: 1, activeAt: 1 }
  pruneSessions(account, { maxSessions: 10, retentionMs: 50, running: new Set(), now: 1000 })
  assert.equal(account.sessions.old2, undefined)
})

test('the ledger file round-trips and a corrupt file is preserved', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'quota-meter-'))
  const path = join(directory, 'ledger.json')
  try {
    const missing = await loadLedgerFile(path)
    assert.equal(missing.existed, false)
    assert.equal(missing.ledger.version, 4)

    const ledger = emptyLedger()
    ledger.id = 'ledger-1'
    ledger.accounts = { 'user:1': accountWith('a') }
    ledger.activeAccount = 'user:1'
    ledger.accounts['user:1'].sessions.a.spent = 2.5
    await writeLedgerFile(path, JSON.stringify(ledger))

    const loaded = await loadLedgerFile(path)
    assert.equal(loaded.existed, true)
    assert.equal(loaded.ledger.id, 'ledger-1')
    assert.equal(loaded.ledger.activeAccount, 'user:1')
    assert.equal(loaded.ledger.accounts['user:1'].sessions.a.spent, 2.5)

    await writeFile(path, '{ not json', 'utf8')
    const broken = await loadLedgerFile(path)
    assert.equal(broken.existed, true)
    assert.equal(broken.ledger.version, 4)
    assert.equal(broken.ledger.id, null)
    assert.match(broken.backup ?? '', /ledger\.json\.corrupt-/)
    const names = await readdir(directory)
    assert.ok(names.some((name) => name.startsWith('ledger.json.corrupt-')))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

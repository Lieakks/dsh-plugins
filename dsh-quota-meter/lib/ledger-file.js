/**
 * Durable JSON file for the Host ledger.
 *
 * Writes publish through a synced temporary file and atomic rename, so a crash
 * leaves either the previous complete ledger or the new one, never a half-written
 * document. A malformed file is moved aside instead of being overwritten.
 */

import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { emptyLedger, normalizeLedger } from './ledger.js'

/**
 * Load one ledger file.
 * @param {string} path - absolute path to the ledger JSON.
 * @returns {Promise<{ ledger: object, existed: boolean, backup?: string, reason?: string }>}
 */
export async function loadLedgerFile(path) {
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') {
      return { ledger: emptyLedger(), existed: false }
    }
    throw error
  }

  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return backupAndEmpty(path, error instanceof Error ? error.message : 'the ledger is not JSON')
  }
  const ledger = normalizeLedger(parsed)
  if (ledger !== null) return { ledger, existed: true }
  return backupAndEmpty(path, 'the ledger uses an unsupported shape')
}

/**
 * Move an unreadable ledger aside so the next write cannot destroy it.
 * @param {string} path - ledger path.
 * @param {string} reason - short diagnostic.
 */
async function backupAndEmpty(path, reason) {
  const target = `${path}.corrupt-${Date.now()}`
  let backup = null
  try {
    await rename(path, target)
    backup = target
  } catch {}
  return { ledger: emptyLedger(), existed: true, reason, ...backup === null ? {} : { backup } }
}

/**
 * Atomically write one complete ledger document.
 * @param {string} path - absolute destination path.
 * @param {string} text - JSON text.
 */
export async function writeLedgerFile(path, text) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  let handle
  try {
    handle = await open(temporary, 'w', 0o600)
    await handle.writeFile(text, 'utf8')
    await handle.sync()
    await handle.close()
    handle = undefined
    await rename(temporary, path)
  } catch (error) {
    if (handle !== undefined) await handle.close().catch(() => {})
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
  // fsync the directory so the rename itself survives a crash. Windows cannot
  // open a directory this way, so a failure here stays best-effort.
  try {
    const directory = await open(dirname(path), 'r')
    try {
      await directory.sync()
    } finally {
      await directory.close()
    }
  } catch {}
}

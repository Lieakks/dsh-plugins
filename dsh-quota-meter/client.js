window.__ModuleLoader__.load({
  id: '@lieakks/dsh-quota-meter',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'quota-meter'
    const ROUTE = '/api/quota-meter'
    /** Ledger written by earlier browser-only versions, migrated once into the Host. */
    const LEGACY_KEY = 'dsh-quota-meter:ledger:v3'
    const LEGACY_V2_KEY = 'dsh-quota-meter:spend:v2'
    /** Last Host ledger id this browser already merged its legacy ledger into. */
    const IMPORT_MARKER = 'dsh-quota-meter:imported-ledger'
    const SPEND_EVENT = 'dsh:spend-source'
    const SPEND_SOURCES = new Set(['polish'])
    const SPEND_SOURCE_MODULES = ['input-polish']
    const POLL_MS = 15000
    const FAST_POLL_MS = 1500
    const HIDDEN_POLL_MS = 60000
    const STALE_MS = 60000
    const MAX_SESSIONS_PER_REQUEST = 200

    const DICT = {
      en: {
        reading: 'Reading balance…',
        signedOut: 'Not signed in',
        failed: 'Balance unavailable',
        stale: 'Last refresh failed — showing an earlier reading',
        retry: 'Retry',
        refresh: 'Refresh balance',
        bonus: 'bonus',
        used: 'this session',
        since: 'Counting since',
        updated: 'Updated',
        unattributed: 'Not attributed to any session',
      },
      zh: {
        reading: '额度读取中…',
        signedOut: '未登录',
        failed: '额度读取失败',
        stale: '上次刷新失败，显示的是较早的读数',
        retry: '重试',
        refresh: '刷新额度',
        bonus: '赠送',
        used: '本会话已用',
        since: '开始统计',
        updated: '更新于',
        unattributed: '未能归属到会话',
      },
    }

    const SYMBOLS = { CNY: '¥', USD: '$' }

    const CSS = [
      '.qm{display:inline-flex;align-items:center;gap:6px;font-size:11px;line-height:16px;',
      'color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.qm-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);flex:none}',
      '.qm[data-running="true"] .qm-dot{background:var(--dsw-alias-brand-primary);',
      'animation:qm-pulse 1.2s ease-in-out infinite}',
      '@keyframes qm-pulse{0%,100%{opacity:.3}50%{opacity:1}}',
      '.qm-amount{font-weight:500;color:var(--dsw-alias-label-primary)}',
      '.qm-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.qm-btn{appearance:none;border:0;background:none;padding:0 2px;font:inherit;color:inherit;',
      'cursor:pointer;border-radius:4px}',
      '.qm-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.qm-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '@media (prefers-reduced-motion: reduce){.qm[data-running="true"] .qm-dot{animation:none}}',
    ].join('')

    function dict() {
      return Object.create(null)
    }

    /** Coerce a possibly-branded identifier to plain text. */
    function text(value) {
      try {
        return String(value)
      } catch (error) {
        return ''
      }
    }

    function finite(value) {
      return typeof value === 'number' && Number.isFinite(value)
    }

    function amount(value) {
      return finite(value) ? value : 0
    }

    /** Format an amount the way the Platform balance card does. */
    function formatAmount(value) {
      const valueNumber = Number(value)
      if (!Number.isFinite(valueNumber)) return '0.00'
      const abs = Math.abs(valueNumber)
      if (abs > 0 && abs < 0.01) return '<0.01'
      const parts = abs.toFixed(2).split('.')
      const whole = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',')
      return (valueNumber < 0 ? '-' : '') + whole + '.' + parts[1]
    }

    /** Format an epoch millisecond value as a local wall-clock time. */
    function formatTime(ms) {
      const date = new Date(ms)
      return [date.getHours(), date.getMinutes(), date.getSeconds()]
        .map((part) => String(part).padStart(2, '0'))
        .join(':')
    }

    /** The Host release identity, reported to the Platform for account reads. */
    function versionOf() {
      try {
        const release = window.__DSH_BOOT__ && window.__DSH_BOOT__.release
        if (typeof release === 'string' && release) return release
        if (release && typeof release.version === 'string' && release.version) return release.version
      } catch (error) {}
      return '0.0.0'
    }

    /** The active locale id, reported to the Platform for account reads. */
    function localeOf(ctx) {
      try {
        const snapshot = ctx.locale.getSnapshot()
        const active = snapshot && snapshot.active
        if (typeof active === 'string' && active) return active
      } catch (error) {}
      return 'en'
    }

    /** Local storage access is allowed to fail (privacy mode, blocked storage). */
    function storageGet(key) {
      try {
        return window.localStorage.getItem(key)
      } catch (error) {
        return null
      }
    }

    function storageSet(key, value) {
      try {
        window.localStorage.setItem(key, value)
      } catch (error) {}
    }

    function addLegacySessions(target, source) {
      if (source === null || typeof source !== 'object') return
      let count = 0
      for (const [id, entry] of Object.entries(source)) {
        if (count >= 10000) break
        if (typeof id !== 'string' || id === '') continue
        if (entry === null || typeof entry !== 'object') continue
        if (!finite(entry.spent) || entry.spent <= 0) continue
        target[id] = { spent: entry.spent, at: finite(entry.at) ? entry.at : 0 }
        count += 1
      }
    }

    /**
     * Read the old browser ledger once, so upgrading keeps the spend that was
     * already recorded. The old keys stay in localStorage as a last-resort backup.
     */
    function readLegacyLedger() {
      const sessions = dict()
      let unattributed = 0
      try {
        const raw = storageGet(LEGACY_KEY)
        if (raw !== null) {
          const parsed = JSON.parse(raw)
          if (parsed !== null && typeof parsed === 'object') {
            addLegacySessions(sessions, parsed.sessions)
            if (finite(parsed.unattributed) && parsed.unattributed > 0) unattributed = parsed.unattributed
          }
        }
      } catch (error) {}
      if (Object.keys(sessions).length === 0) {
        try {
          const raw = storageGet(LEGACY_V2_KEY)
          if (raw !== null) {
            const parsed = JSON.parse(raw)
            addLegacySessions(sessions, parsed)
          }
        } catch (error) {}
      }
      return { sessions, unattributed }
    }

    /** Call one Host command. */
    async function call(ctx, action, payload) {
      const response = await fetch(new URL(ROUTE, document.baseURI), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      })
      let body
      try {
        body = await response.json()
      } catch (error) {
        throw new Error(`HTTP ${response.status}`)
      }
      if (!response.ok || body === null || typeof body !== 'object' || body.ok !== true) {
        throw Object.assign(
          new Error(body !== null && typeof body === 'object' && typeof body.message === 'string'
            ? body.message
            : `HTTP ${response.status}`),
          { code: body !== null && typeof body === 'object' && typeof body.code === 'string' ? body.code : '' },
        )
      }
      return body
    }

    function normalizeSnapshot(body) {
      const sessions = dict()
      const source = body.sessions !== null && typeof body.sessions === 'object' ? body.sessions : {}
      for (const [id, entry] of Object.entries(source)) {
        if (entry === null || typeof entry !== 'object') continue
        if (!finite(entry.used) || entry.used < 0) continue
        sessions[id] = {
          used: entry.used,
          since: finite(entry.since) ? entry.since : 0,
        }
      }
      const state = ['reading', 'ready', 'signedOut', 'failed'].includes(body.state) ? body.state : 'failed'
      return {
        state,
        currency: typeof body.currency === 'string' && body.currency !== '' ? body.currency : 'CNY',
        recharge: amount(body.recharge),
        bonus: amount(body.bonus),
        total: amount(body.total),
        running: finite(body.running) ? body.running : 0,
        pending: body.pending === true,
        stale: body.stale === true,
        updatedAt: finite(body.updatedAt) ? body.updatedAt : 0,
        unattributed: amount(body.unattributed),
        sessions,
      }
    }

    function createStore(ctx) {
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
        unattributed: 0,
        sessions: dict(),
      }
      const mounted = new Set()
      const listeners = new Set()
      let disposed = false
      let started = false
      let timer = null
      let pending = null
      let checkedLedgerId = null
      let pokeTimer = null
      let pokeFollow = null
      let visibilityListener = null

      const publish = (patch) => {
        snapshot = { ...snapshot, ...patch }
        for (const listener of [...listeners]) listener(snapshot)
      }

      const metadata = () => ({
        version: versionOf(),
        locale: localeOf(ctx),
        timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
      })

      const publishError = () => {
        if (snapshot.state === 'ready') publish({ pending: false, stale: true })
        else publish({ state: 'failed', pending: false, stale: false, updatedAt: Date.now() })
      }

      const perform = async (action) => {
        try {
          const ids = [...mounted].slice(0, MAX_SESSIONS_PER_REQUEST)
          let body = await call(ctx, action, { sessionIds: ids, meta: metadata() })
          const ledgerId = typeof body.ledgerId === 'string' && body.ledgerId !== '' ? body.ledgerId : null
          if (ledgerId !== null && checkedLedgerId !== ledgerId) {
            if (storageGet(IMPORT_MARKER) !== ledgerId) {
              const legacy = readLegacyLedger()
              const hasLegacy = Object.keys(legacy.sessions).length > 0 || legacy.unattributed > 0
              if (hasLegacy) {
                const imported = await call(ctx, 'import', {
                  ledger: legacy,
                  sessionIds: ids,
                  meta: metadata(),
                })
                if (imported !== null && typeof imported === 'object') {
                  body = imported
                  storageSet(IMPORT_MARKER, ledgerId)
                }
              }
            }
            checkedLedgerId = ledgerId
          }
          if (disposed) return
          publish(normalizeSnapshot(body))
        } catch (error) {
          if (disposed) return
          publishError()
        }
      }

      const refresh = (force = false) => {
        if (disposed) return Promise.resolve()
        if (pending !== null) {
          if (!force || pending.forced) return pending.promise
          return pending.promise.then(() => {
            if (!disposed) return refresh(true)
          })
        }
        const entry = { forced: force, promise: null }
        const request = perform(force ? 'refresh' : 'snapshot')
        entry.promise = request.finally(() => {
          if (pending === entry) pending = null
        })
        pending = entry
        return entry.promise
      }

      const nextDelay = () => {
        if (document.hidden) return HIDDEN_POLL_MS
        return snapshot.state === 'reading' ? FAST_POLL_MS : POLL_MS
      }

      const schedule = () => {
        if (disposed) return
        if (timer !== null) clearTimeout(timer)
        timer = setTimeout(async () => {
          timer = null
          if (disposed) return
          if (!document.hidden) {
            const current = snapshot
            const stale = Date.now() - current.updatedAt > STALE_MS
            if (current.state === 'reading' || current.state === 'failed' || current.running > 0 || stale) {
              await refresh(false)
            }
          }
          schedule()
        }, nextDelay())
      }

      const start = () => {
        if (started || disposed) return
        started = true
        visibilityListener = () => {
          if (document.hidden || disposed) return
          void refresh(false)
          schedule()
        }
        document.addEventListener('visibilitychange', visibilityListener)
        void refresh(false)
        schedule()
      }

      const track = (sessionId) => {
        const key = text(sessionId)
        if (!key || key === 'undefined' || key === 'null') return () => {}
        const fresh = !mounted.has(key)
        mounted.add(key)
        if (fresh && started) {
          if (pending !== null) {
            // The in-flight snapshot was built before this Session was known.
            // Fetch once more after it settles so the first paint is not stuck
            // on a zero that belongs to the previous request.
            void pending.promise.then(() => {
              if (!disposed) return refresh(false)
            }).catch(() => {})
          } else {
            void refresh(false)
          }
        }
        return () => {
          mounted.delete(key)
        }
      }

      const noteSpendSource = (sessionId, phase) => {
        const key = text(sessionId)
        if (!key || key === 'undefined' || key === 'null') return
        void call(ctx, 'spendSource', { sessionId: key, phase, meta: metadata() }).catch(() => {})
      }

      /** A run state changed; pick up the Host's new reading without waiting for the poll. */
      const poke = () => {
        if (disposed || pokeTimer !== null) return
        pokeTimer = setTimeout(() => {
          pokeTimer = null
          if (disposed) return
          void refresh(false)
          if (pokeFollow !== null) clearTimeout(pokeFollow)
          pokeFollow = setTimeout(() => {
            pokeFollow = null
            if (!disposed) void refresh(false)
          }, 3000)
        }, 800)
      }

      const usedFor = (sessionId) => {
        const entry = snapshot.sessions[text(sessionId)]
        return entry === undefined ? 0 : entry.used
      }

      const sinceFor = (sessionId) => {
        const entry = snapshot.sessions[text(sessionId)]
        return entry === undefined ? 0 : entry.since
      }

      const knownFor = (sessionId) => snapshot.sessions[text(sessionId)] !== undefined

      const dispose = () => {
        disposed = true
        if (timer !== null) clearTimeout(timer)
        timer = null
        if (pokeTimer !== null) clearTimeout(pokeTimer)
        pokeTimer = null
        if (pokeFollow !== null) clearTimeout(pokeFollow)
        pokeFollow = null
        if (visibilityListener !== null) document.removeEventListener('visibilitychange', visibilityListener)
        visibilityListener = null
        listeners.clear()
        mounted.clear()
      }

      return {
        snapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
        track,
        usedFor,
        sinceFor,
        knownFor,
        noteSpendSource,
        poke,
        start,
        refresh,
        dispose,
      }
    }

    /** The ambient dock entry: this Session's durable spend and a refresh control. */
    function QuotaMeter(props) {
      const store = props.store
      const t = props.t
      const subscribeLocale = props.subscribeLocale
      const sessionId = props.sessionId
      const [snapshot, setSnapshot] = React.useState(store.snapshot())
      const [, setLocaleRevision] = React.useState(0)
      React.useEffect(() => store.subscribe(setSnapshot), [])
      React.useEffect(() => (typeof subscribeLocale === 'function'
        ? subscribeLocale(() => setLocaleRevision((value) => value + 1))
        : undefined), [subscribeLocale])
      React.useEffect(() => store.track(sessionId), [sessionId])

      const symbol = SYMBOLS[snapshot.currency] || snapshot.currency
      const known = store.knownFor(sessionId)
      const since = known ? store.sinceFor(sessionId) : 0
      const usedChild = h(
        'span',
        {
          key: 'used',
          title: since ? t('since') + ' ' + formatTime(since) : undefined,
        },
        t('used') + ' ',
        h(
          'span',
          { key: 'value', className: 'qm-amount' },
          symbol + formatAmount(store.usedFor(sessionId)),
        ),
      )
      const refreshButton = (key) => h(
        'button',
        {
          key,
          type: 'button',
          className: 'qm-btn',
          title: t('refresh'),
          'aria-label': t('refresh'),
          onClick: (event) => {
            event.preventDefault()
            void store.refresh(true)
          },
        },
        '↻',
      )
      const staleChild = h(
        'span',
        { key: 'stale', className: 'qm-warn', title: t('stale'), role: 'img', 'aria-label': t('stale') },
        '!',
      )
      const children = [
        h('span', { key: 'dot', className: 'qm-dot', 'aria-hidden': true }),
      ]

      // Keep a known durable counter visible while the balance is being read,
      // failing, or signed out; only an unknown Session falls back to a state
      // message. A ready-but-unknown pair is the brief gap before the first
      // snapshot containing this Session arrives, so it must not show ¥0.00.
      if (known) children.push(usedChild)

      if (snapshot.state === 'ready') {
        if (!known) {
          children.push(h('span', { key: 'reading' }, t('reading')))
        } else {
          if (snapshot.stale) children.push(staleChild)
          children.push(refreshButton('refresh'))
        }
      } else if (snapshot.state === 'signedOut') {
        children.push(h('span', { key: 'signed-out' }, t('signedOut')))
        children.push(refreshButton('refresh'))
      } else if (snapshot.state === 'failed') {
        children.push(h('span', { key: 'failed', className: 'qm-warn' }, t('failed')))
        children.push(
          h(
            'button',
            {
              key: 'retry',
              type: 'button',
              className: 'qm-btn',
              title: t('retry'),
              'aria-label': t('retry'),
              onClick: (event) => {
                event.preventDefault()
                void store.refresh(true)
              },
            },
            t('retry'),
          ),
        )
      } else {
        children.push(h('span', { key: 'reading' }, t('reading')))
      }

      const updated = snapshot.updatedAt ? new Date(snapshot.updatedAt) : null
      const base =
        updated === null ? t('refresh') : t('updated') + ' ' + formatTime(updated.getTime())
      const title =
        snapshot.unattributed > 0.005
          ? base +
            ' · ' +
            t('unattributed') +
            ' ' +
            symbol +
            formatAmount(snapshot.unattributed)
          : base
      return h(
        'div',
        {
          className: 'qm',
          'data-state': snapshot.state,
          'data-running': snapshot.running > 0 ? 'true' : 'false',
          'aria-live': 'polite',
          'aria-busy': snapshot.pending ? 'true' : undefined,
          title,
        },
        children,
      )
    }

    return {
      inject: ['slots', 'locale', 'remote'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'quota-meter: dictionaries')
        ctx.effect(() => {
          if (typeof document === 'undefined' || !document.head) return undefined
          const element = document.createElement('style')
          element.setAttribute('data-dsh-quota-meter', '')
          element.textContent = CSS
          document.head.appendChild(element)
          return () => element.remove()
        }, 'quota-meter: stylesheet')
        const t = ctx.locale.bind(NS)
        const subscribeLocale = (listener) => (
          typeof ctx.locale?.subscribe === 'function' ? ctx.locale.subscribe(listener) : () => {}
        )
        const store = createStore(ctx)
        ctx.effect(() => () => store.dispose(), 'quota-meter: store lifetime')

        /** Subscribe to one forwarded Host event; an unforwarded name degrades to no follow. */
        const listen = (name, handler) => {
          try {
            const off = ctx.remote.$on(name, handler)
            return typeof off === 'function' ? off : () => {}
          } catch (error) {
            return () => {}
          }
        }
        ctx.effect(
          () => listen('api-session/status', () => store.poke()),
          'quota-meter: session status',
        )
        ctx.effect(
          () => listen('deepseek-account/session-expired', () => store.poke()),
          'quota-meter: account session',
        )
        ctx.effect(
          () => listen('credentials/record-updated', (key) => {
            if (text(key) === 'deepseek-account-platform/default') store.poke()
          }),
          'quota-meter: account credential',
        )

        /**
         * Accept a companion plugin's spend announcements and forward them to the
         * Host, which is the only ledger writer. Registration stays conditional on
         * the Host inventory confirming the companion is installed.
         */
        const onSpendSource = (event) => {
          const detail = event === null || typeof event !== 'object' ? null : event.detail
          if (detail === null || typeof detail !== 'object') return
          if (!SPEND_SOURCES.has(detail.source)) return
          if (typeof detail.sessionId !== 'string' || detail.sessionId === '') return
          store.noteSpendSource(detail.sessionId, detail.phase === 'end' ? 'end' : 'start')
        }
        ctx.effect(() => {
          let active = true
          let listening = false
          const attach = () => {
            if (!active || listening) return
            listening = true
            window.addEventListener(SPEND_EVENT, onSpendSource)
          }
          const detect = async () => {
            let inventory
            try {
              inventory = typeof ctx.get === 'function' ? ctx.get('remote.pluginInventory') : undefined
              if (inventory === undefined || inventory === null) {
                const remote = typeof ctx.get === 'function' ? ctx.get('remote') : ctx.remote
                inventory = remote === undefined || remote === null ? undefined : remote.pluginInventory
              }
            } catch (error) {
              inventory = undefined
            }
            if (inventory === undefined || inventory === null || typeof inventory.list !== 'function') {
              attach()
              return
            }
            try {
              const result = await inventory.list()
              if (!active) return
              if (result === null || result === undefined || result.ok !== true) {
                attach()
                return
              }
              const entries =
                result.value !== null && typeof result.value === 'object' && Array.isArray(result.value.entries)
                  ? result.value.entries
                  : null
              if (entries === null) {
                attach()
                return
              }
              const installed = entries.some((entry) => {
                if (entry === null || typeof entry !== 'object') return false
                if (entry.enabled === false || entry.fiberPhase === 'failed') return false
                const name = typeof entry.moduleName === 'string' ? entry.moduleName : ''
                const id = typeof entry.entryId === 'string' ? entry.entryId : ''
                return SPEND_SOURCE_MODULES.some((module) => name.includes(module) || id.includes(module))
              })
              if (installed) attach()
            } catch (error) {
              if (active) attach()
            }
          }
          void detect()
          return () => {
            active = false
            if (listening) window.removeEventListener(SPEND_EVENT, onSpendSource)
          }
        }, 'quota-meter: spend sources')

        store.start()
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.composer.dock',
              id: 'quota-meter',
              order: 2,
              inject: () => ({ store, t, subscribeLocale }),
            },
            QuotaMeter,
          ),
        )
      },
    }
  },
})

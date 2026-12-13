/**
 * Relay dispatch — browser half.
 *
 * Trigger sits in `conversation.composer.dock`. The panel has a search box, a
 * scrollable candidate list, and two role lists.
 *
 * 指挥 (leader) is LIVE: its check mark is the session's real model, read from
 * `modelDirectories.directoryFor(sessionId).store`, and clicking a row calls
 * `session.selectModel` on the open session — one source of truth, the same one
 * the built-in composer model row shows.
 *
 * 执行 (worker) is a PLAN: it only records an ordered list for workflow scripts
 * and never touches the current session.
 */
/* Guard the registration: the modules loader can execute this bundle twice
 * (initial boot + HMR re-apply) and a second __ModuleLoader__.load for the same
 * id throws "duplicate factory registration", which kills the plugin's UI. */
if (!window.__dshRelayDispatchRegistered) {
  window.__dshRelayDispatchRegistered = true
  window.__ModuleLoader__.load({
  id: 'dsh-relay-dispatch',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'relayDispatch'
    const STORE_KEY = 'relay-dispatch.config.v3'

    const zh = {
      trigger: '中转站',
      title: '中转站调度',
      hintLeader: '点一下立即把当前会话切到这个站；列表顺序是下次开新对话时的优先级。',
      hintWorker: '执行只是方案，不会改动当前会话；workflow 脚本读这份顺序。',
      search: '搜索站名、模型名…',
      leader: '指挥',
      worker: '执行',
      picked: '方案（按优先级）',
      current: '当前会话',
      noCurrent: '当前会话模型未知',
      noSessionId: '没拿到会话 ID（诊断：点行不会有反应，请把这一行报给我）',
      candidates: '可选',
      empty: '没有匹配的站',
      noCatalog: '还没有拿到模型列表',
      loading: '读取中转站…',
      failed: '读取失败：{message}',
      close: '关闭',
      copy: '复制 stations.json',
      copied: '已复制',
      start: '按方案开新对话',
      startBusy: '正在试 {name}…',
      switched: '已切到 {name}',
      switchFailed: '切换失败：{message}',
      createFailed: '开对话失败：{message}',
      noSession: '当前没有打开的会话，先在输入框里发一句话或开一个对话',
      up: '上移',
      down: '下移',
      remove: '移除',
      none: '还没排',
      needPicked: '先把站加进方案',
      fallbackNote: '方案全不可用时回退到部署默认模型',
      planOnly: '仅方案',
      switchHint: '点一下切到 {name}',
      pickedHint: '点行即切换',
    }
    const en = {
      trigger: 'Relay',
      title: 'Relay dispatch',
      hintLeader: 'Click to switch the open session to that station now; the list order is the priority for the next new conversation.',
      hintWorker: 'Worker is a plan only — it never touches the open session; workflow scripts read this order.',
      search: 'Search station or model…',
      leader: 'Leader',
      worker: 'Worker',
      picked: 'Plan (by priority)',
      current: 'Session',
      noCurrent: 'Session model unknown',
      noSessionId: 'No session id resolved (diagnostic: clicking rows will do nothing)',
      candidates: 'Candidates',
      empty: 'No matching station',
      noCatalog: 'Model list not loaded yet',
      loading: 'Loading relays…',
      failed: 'Could not load: {message}',
      close: 'Close',
      copy: 'Copy stations.json',
      copied: 'Copied',
      start: 'Start a new conversation from the plan',
      startBusy: 'Trying {name}…',
      switched: 'Switched to {name}',
      switchFailed: 'Switch failed: {message}',
      createFailed: 'Could not start: {message}',
      noSession: 'No open session — send a message or open a conversation first',
      up: 'Move up',
      down: 'Move down',
      remove: 'Remove',
      none: 'Nothing queued',
      needPicked: 'Add a station to the plan first',
      fallbackNote: 'Falls back to the deployment default when the plan has nothing left',
      planOnly: 'plan only',
      switchHint: 'Click to switch to {name}',
      pickedHint: 'click a row to switch',
    }

    function fill(text, params) {
      if (!params) return text
      return text.replace(/\{(\w+)\}/g, (whole, key) => (key in params ? String(params[key]) : whole))
    }

    /** Remote calls answer {ok, value} | {ok:false, error}. */
    function unwrap(result, what) {
      if (result && typeof result === 'object' && 'ok' in result) {
        if (result.ok === true) return result.value
        const error = result.error || {}
        throw new Error(error.message || error.code || `${what} failed`)
      }
      return result
    }

    const sameRoute = (a, b) => a && b && a.provider === b.provider && a.model === b.model
    const labelOf = (route) => (route ? route.provider + '·' + route.model : '')

    function loadConfig() {
      const toList = (value) => {
        if (Array.isArray(value)) {
          return value
            .filter((item) => item && typeof item.provider === 'string' && typeof item.model === 'string')
            .map((item) => ({ provider: item.provider, model: item.model }))
        }
        if (value && typeof value.provider === 'string' && typeof value.model === 'string') {
          return [{ provider: value.provider, model: value.model }]
        }
        return []
      }
      try {
        const raw = localStorage.getItem(STORE_KEY)
          || localStorage.getItem('relay-dispatch.config.v2')
          || localStorage.getItem('relay-dispatch.config.v1')
        if (!raw) return { leader: [], worker: [] }
        const parsed = JSON.parse(raw)
        return { leader: toList(parsed.leader), worker: toList(parsed.worker) }
      } catch {
        return { leader: [], worker: [] }
      }
    }

    function saveConfig(config) {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(config))
      } catch {
        /* storage unavailable */
      }
    }

    function rowsOf(catalog) {
      if (!catalog || !Array.isArray(catalog.groups)) return []
      const rows = []
      for (const group of catalog.groups) {
        if (!group || typeof group.id !== 'string' || !Array.isArray(group.models)) continue
        for (const model of group.models) {
          if (!model || typeof model.id !== 'string') continue
          rows.push({
            key: group.id + '/' + model.id,
            provider: group.id,
            providerName: group.name || group.id,
            model: model.id,
            modelName: model.name || model.id,
          })
        }
      }
      return rows
    }

    /** The open session's id: slot props first, then the sessions service. */
    function resolveSessionId(ctx, props) {
      // Each probe is isolated: a cordis Proxy throws when reading a property it
      // does not inject, and one throw must not hide the other sources.
      try {
        const p = props || {}
        if (p.sessionId) return p.sessionId
      } catch { /* proxy refusal */ }
      try {
        if (props && props.session && props.session.sessionId) return props.session.sessionId
      } catch { /* proxy refusal */ }
      try {
        const sessions = ctx.get ? ctx.get('sessions') : null
        const snapshot = sessions && sessions.list ? sessions.list.getSnapshot() : null
        if (snapshot && snapshot.current) return snapshot.current
      } catch { /* service unavailable */ }
      try {
        const sessions = ctx.sessions
        const snapshot = sessions && sessions.list ? sessions.list.getSnapshot() : null
        if (snapshot && snapshot.current) return snapshot.current
      } catch { /* proxy refusal */ }
      return ''
    }

    /** The model seat the host's own composer row renders — same store, same value. */
    function useSessionModel(ctx, sessionId) {
      const [model, setModel] = useState(null)
      useEffect(() => {
        setModel(null)
        if (!sessionId) return undefined
        let directories = null
        try {
          directories = ctx.get ? ctx.get('modelDirectories') : null
        } catch {
          /* not injected */
        }
        if (!directories) {
          try {
            directories = ctx.modelDirectories || null
          } catch {
            /* unavailable */
          }
        }
        if (!directories || typeof directories.directoryFor !== 'function') return undefined
        let store = null
        try {
          const directory = directories.directoryFor(sessionId)
          store = directory && directory.store
        } catch {
          return undefined
        }
        if (!store || typeof store.getSnapshot !== 'function') return undefined
        const publish = () => {
          const snapshot = store.getSnapshot()
          const current = snapshot && snapshot.current
          if (current && typeof current.provider === 'string' && typeof current.model === 'string') {
            setModel({ provider: current.provider, model: current.model })
          } else {
            setModel(null)
          }
        }
        publish()
        if (typeof store.subscribe !== 'function') return undefined
        return store.subscribe(publish)
      }, [ctx, sessionId])
      return model
    }

    function resolveWorkspaceId(ctx) {
      try {
        const snapshot = ctx.workspaces.list.getSnapshot()
        const items = snapshot && Array.isArray(snapshot.items) ? snapshot.items : []
        const first = items[0]
        return first && first.workspaceId ? first.workspaceId : undefined
      } catch {
        return undefined
      }
    }

    const CHIP = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      height: 26,
      padding: '0 10px',
      borderRadius: 999,
      border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,.28))',
      background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,.08))',
      color: 'var(--dsw-alias-text-primary, inherit)',
      font: 'inherit',
      fontSize: 12,
      lineHeight: 1,
      cursor: 'pointer',
      whiteSpace: 'nowrap',
    }
    const MUTED = { color: 'var(--dsw-alias-text-secondary, rgba(127,127,127,.9))', fontSize: 12, lineHeight: 1.5 }
    const DANGER = { ...MUTED, color: 'var(--dsw-alias-text-danger, #c0392b)' }
    const GREEN = '#2ea043'
    const PICKED_ROW = {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      padding: '5px 8px',
      borderRadius: 7,
      border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,.3))',
      background: 'rgba(127,127,127,.06)',
      fontSize: 12,
      marginBottom: 4,
    }
    const PICKED_LIVE = {
      ...PICKED_ROW,
      border: '1px solid rgba(46,160,67,.55)',
      background: 'rgba(46,160,67,.14)',
    }
    const MINI = {
      height: 20,
      minWidth: 20,
      padding: '0 5px',
      borderRadius: 5,
      border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,.3))',
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      fontSize: 11,
      lineHeight: 1,
      cursor: 'pointer',
    }

    function StationBar({ ctx, props }) {
      const t = (key, params) => fill(ctx.locale.bind(NS)(key), params)
      const [config, setConfig] = useState(loadConfig)
      const [catalog, setCatalog] = useState(null)
      const [loadError, setLoadError] = useState('')
      const [open, setOpen] = useState(false)
      const alive = useRef(true)
      const sessionId = resolveSessionId(ctx, props)
      const current = useSessionModel(ctx, sessionId)

      useEffect(() => {
        alive.current = true
        ctx.remote.session.modelCatalog().then(
          (result) => {
            try {
              const value = unwrap(result, 'modelCatalog')
              try {
                console.log('[relay-dispatch] catalog groups=' + ((value && value.groups) || []).length
                  + ' failures=' + ((value && value.failures) || []).length)
              } catch { /* no console */ }
              if (alive.current) setCatalog(value)
            } catch (reason) {
              if (alive.current) setLoadError(String((reason && reason.message) || reason || 'unknown'))
            }
          },
          (reason) => {
            if (alive.current) setLoadError(String((reason && reason.message) || reason || 'unknown'))
          },
        )
        return () => { alive.current = false }
      }, [])

      const apply = useCallback((next) => {
        setConfig(next)
        saveConfig(next)
      }, [])

      const summary = current ? labelOf(current) : labelOf(config.leader[0])

      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '6px 2px 2px' } },
          h('button', {
            type: 'button',
            onClick: () => setOpen((value) => !value),
            style: CHIP,
            title: t('title'),
          },
            h('span', { style: { fontWeight: 600 } }, t('trigger')),
            summary ? h('span', { style: { opacity: 0.75 } }, summary) : null,
            h('span', { style: { opacity: 0.6 } }, '⌄'),
          ),
        ),
        open
          ? h(Panel, {
            ctx, props, t, sessionId, current, catalog, loadError, config, apply,
            rows: rowsOf(catalog),
            onClose: () => setOpen(false),
          })
          : null,
      )
    }

    function Panel({ ctx, t, sessionId, current, catalog, loadError, config, apply, rows, onClose }) {
      const [role, setRole] = useState('leader')
      const [query, setQuery] = useState('')
      const [busy, setBusy] = useState('')
      const [message, setMessage] = useState('')
      const inputRef = useRef(null)

      useEffect(() => { inputRef.current?.focus() }, [])
      useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          }
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [onClose])

      const picked = config[role]
      const failures = useMemo(
        () => (catalog && Array.isArray(catalog.failures) ? catalog.failures : []),
        [catalog],
      )
      const filtered = useMemo(() => {
        const q = query.trim().toLowerCase()
        if (q === '') return rows
        return rows.filter((row) =>
          row.provider.toLowerCase().includes(q)
          || row.providerName.toLowerCase().includes(q)
          || row.model.toLowerCase().includes(q)
          || row.modelName.toLowerCase().includes(q))
      }, [rows, query])

      const enqueue = useCallback((row, moveFirst) => {
        const route = { provider: row.provider, model: row.model }
        const rest = picked.filter((item) => !sameRoute(item, route))
        const next = moveFirst ? [route, ...rest] : [...rest, route]
        apply({ ...config, [role]: next })
      }, [apply, config, picked, role])

      const dequeue = useCallback((index) => {
        apply({ ...config, [role]: picked.filter((_, i) => i !== index) })
      }, [apply, config, picked, role])

      const move = useCallback((index, delta) => {
        const target = index + delta
        if (target < 0 || target >= picked.length) return
        const next = picked.slice()
        const [item] = next.splice(index, 1)
        next.splice(target, 0, item)
        apply({ ...config, [role]: next })
      }, [apply, config, picked, role])

      /** 指挥：真的切当前会话，并把这个站放到方案首位。 */
      const switchNow = useCallback(async (row) => {
        const route = { provider: row.provider, model: row.model }
        enqueue(row, true)
        if (!sessionId) {
          setMessage(t('noSession'))
          return
        }
        if (sameRoute(current, route)) {
          setMessage(t('switched', { name: labelOf(route) }))
          return
        }
        setBusy(row.key)
        setMessage('')
        try {
          unwrap(
            await ctx.remote.session.selectModel({
              sessionId,
              provider: route.provider,
              model: route.model,
            }),
            'selectModel',
          )
          setMessage(t('switched', { name: labelOf(route) }))
        } catch (reason) {
          setMessage(t('switchFailed', { message: String((reason && reason.message) || reason || 'unknown') }))
        } finally {
          setBusy('')
        }
      }, [ctx, current, enqueue, sessionId, t])

      const onClickRow = useCallback((row) => {
        if (role === 'worker') {
          enqueue(row, false)
          setMessage('')
          return
        }
        void switchNow(row)
      }, [enqueue, role, switchNow])

      const openOn = useCallback(async (route) => {
        const workspaceId = resolveWorkspaceId(ctx)
        const created = unwrap(
          await ctx.remote.session.create(workspaceId === undefined ? {} : { workspaceId }),
          'create',
        )
        const id = created && created.sessionId
        if (!id) throw new Error('no session id returned')
        unwrap(
          await ctx.remote.session.selectModel({ sessionId: id, provider: route.provider, model: route.model }),
          'selectModel',
        )
        return id
      }, [ctx])

      const startSession = useCallback(async () => {
        const list = config.leader
        if (list.length === 0) {
          setMessage(t('needPicked'))
          return
        }
        setMessage('')
        let lastError = ''
        for (const route of list) {
          setBusy(t('startBusy', { name: labelOf(route) }))
          try {
            const id = await openOn(route)
            setBusy('')
            onClose()
            ctx.uiWorkspace.openSession(id)
            return
          } catch (reason) {
            lastError = String((reason && reason.message) || reason || 'unknown')
          }
        }
        const fallback = catalog && catalog.default
        if (fallback && typeof fallback.provider === 'string' && typeof fallback.model === 'string') {
          const route = { provider: fallback.provider, model: fallback.model }
          setBusy(t('startBusy', { name: labelOf(route) }))
          try {
            const id = await openOn(route)
            setBusy('')
            onClose()
            ctx.uiWorkspace.openSession(id)
            return
          } catch (reason) {
            lastError = String((reason && reason.message) || reason || 'unknown')
          }
        }
        setBusy('')
        setMessage(t('createFailed', { message: lastError }))
      }, [catalog, config.leader, ctx, onClose, openOn, t])

      const copySnippet = useCallback(async () => {
        const snippet = JSON.stringify({ leader: config.leader, worker: config.worker }, null, 2)
        try {
          await navigator.clipboard.writeText(snippet)
          setMessage(t('copied'))
        } catch {
          setMessage(snippet)
        }
      }, [config, t])

      const pickedRows = picked.length === 0
        ? [h('div', { key: 'none', style: { ...MUTED, padding: '2px 4px 6px' } }, t('none'))]
        : picked.map((route, index) => {
          const live = role === 'leader' && sameRoute(current, route)
          const clickable = role === 'leader'
          const stop = (fn) => (event) => { event.stopPropagation(); fn() }
          return h('div', {
            key: route.provider + '/' + route.model,
            role: clickable ? 'button' : undefined,
            title: clickable ? t('switchHint', { name: labelOf(route) }) : t('planOnly'),
            onClick: clickable ? () => { void switchNow({ provider: route.provider, model: route.model, key: route.provider + '/' + route.model }) } : undefined,
            style: {
              ...(live ? PICKED_LIVE : PICKED_ROW),
              cursor: clickable ? 'pointer' : 'default',
            },
          },
            h('span', { style: { width: 12, color: live ? GREEN : 'transparent', fontWeight: 700 } }, live ? '✓' : '·'),
            h('span', { style: { ...MUTED, minWidth: 16 } }, String(index + 1)),
            h('span', { style: { fontWeight: 600 } }, route.provider),
            h('span', { style: { opacity: 0.75, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' } }, route.model),
            role === 'worker' ? h('span', { style: { ...MUTED, fontSize: 10, opacity: 0.7 } }, t('planOnly')) : null,
            h('button', { type: 'button', title: t('up'), disabled: index === 0, onClick: stop(() => move(index, -1)), style: MINI }, '↑'),
            h('button', { type: 'button', title: t('down'), disabled: index === picked.length - 1, onClick: stop(() => move(index, 1)), style: MINI }, '↓'),
            h('button', { type: 'button', title: t('remove'), onClick: stop(() => dequeue(index)), style: MINI }, '✕'),
          )
        })

      const candidateRows = filtered.map((row) => {
        const live = role === 'leader' && sameRoute(current, row)
        const queued = picked.some((item) => sameRoute(item, row))
        return h('button', {
          key: row.key,
          type: 'button',
          onClick: () => onClickRow(row),
          style: {
            display: 'flex',
            width: '100%',
            alignItems: 'baseline',
            gap: 8,
            padding: '6px 8px',
            border: 'none',
            borderRadius: 7,
            background: live ? 'rgba(46,160,67,.18)' : (queued ? 'rgba(127,127,127,.10)' : 'transparent'),
            color: 'inherit',
            font: 'inherit',
            fontSize: 12,
            textAlign: 'left',
            cursor: 'pointer',
          },
        },
          h('span', { style: { width: 12, color: live ? GREEN : 'transparent' } }, live ? '✓' : '·'),
          h('span', { style: { minWidth: 118, fontWeight: 600 } }, row.providerName),
          h('span', { style: { opacity: 0.75, flex: 1 } }, row.modelName),
          queued && !live ? h('span', { style: { ...MUTED, fontSize: 10 } }, '•') : null,
          busy === row.key ? h('span', { style: { ...MUTED, fontSize: 10 } }, '…') : null,
        )
      })

      const status = []
      if (loadError !== '') status.push(h('div', { key: 'err', style: DANGER }, t('failed', { message: loadError })))
      else if (catalog === null) status.push(h('div', { key: 'load', style: MUTED }, t('loading')))
      else if (rows.length === 0) {
        const names = failures.map((f) => f.name || f.id).filter(Boolean).join('、')
        status.push(h('div', { key: 'empty', style: MUTED }, names === '' ? t('noCatalog') : t('noCatalog') + '（' + names + '）'))
      }

      const tabs = h('div', { style: { display: 'flex', gap: 6, padding: '4px 12px 0' } },
        ['leader', 'worker'].map((key) => {
          const active = role === key
          const count = config[key].length
          return h('button', {
            key,
            type: 'button',
            onClick: () => { setRole(key); setMessage('') },
            style: {
              ...CHIP,
              height: 24,
              borderColor: active ? 'rgba(46,160,67,.55)' : undefined,
              background: active ? 'rgba(46,160,67,.16)' : 'transparent',
            },
          }, t(key), count > 0 ? ' ' + count : '')
        }),
      )

      const currentText = current
        ? t('current') + '：' + labelOf(current)
        : (sessionId === '' ? t('noSessionId') : t('noCurrent'))
      const currentLine = h('div', { style: { padding: '6px 12px 0', ...MUTED, fontSize: 11 } }, currentText)

      const hintLine = h('div', { style: { padding: '2px 12px 0', ...MUTED, fontSize: 11 } },
        role === 'leader' ? t('hintLeader') : t('hintWorker'))

      const pickedSection = h('div', { style: { padding: '6px 12px 0' } },
        h('div', { style: { ...MUTED, fontSize: 11, marginBottom: 4 } },
          t('picked') + (role === 'leader' ? '  ·  ' + t('pickedHint') : '')),
        pickedRows,
      )

      const searchRow = h('div', { style: { padding: '6px 12px 4px' } },
        h('input', {
          ref: inputRef,
          value: query,
          onChange: (event) => setQuery(event.target.value),
          placeholder: t('search'),
          style: {
            width: '100%',
            height: 30,
            padding: '0 10px',
            boxSizing: 'border-box',
            borderRadius: 7,
            border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,.28))',
            background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,.08))',
            color: 'inherit',
            font: 'inherit',
            fontSize: 12,
          },
        }),
      )

      const candidateSection = h('div', {
        style: { flex: 1, minHeight: 100, maxHeight: '28vh', overflowY: 'auto', padding: '0 6px 6px' },
      }, status.length > 0
        ? status
        : (filtered.length === 0
          ? [h('div', { key: 'none', style: { ...MUTED, padding: 8 } }, t('empty'))]
          : candidateRows))

      const footerText = busy !== ''
        ? busy
        : (message !== '' ? message : (role === 'leader' ? t('fallbackNote') : t('hintWorker')))

      const footer = h('div', {
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 12px 10px',
          borderTop: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,.18))',
        },
      },
        h('div', { style: { flex: 1, ...(message !== '' && busy === '' ? DANGER : MUTED), fontSize: 11 } }, footerText),
        h('button', { type: 'button', onClick: () => { void copySnippet() }, style: CHIP }, t('copy')),
        h('button', {
          type: 'button',
          onClick: () => { void startSession() },
          disabled: busy !== '',
          style: { ...CHIP, borderColor: 'rgba(46,160,67,.55)', background: 'rgba(46,160,67,.16)' },
        }, t('start')),
      )

      const dialog = h('div', {
        role: 'dialog',
        'aria-label': t('title'),
        style: {
          width: 560,
          maxWidth: '94vw',
          maxHeight: '82vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 12,
          border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,.28))',
          background: 'var(--dsw-alias-bg-layer-2, #2a2a2a)',
          color: 'var(--dsw-alias-text-primary, inherit)',
          boxShadow: '0 16px 48px rgba(0,0,0,.35)',
          overflow: 'hidden',
        },
      },
        h('div', { style: { padding: '10px 12px 2px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
          h('div', { style: { fontWeight: 600, fontSize: 13 } }, t('title')),
          h('button', { type: 'button', onClick: onClose, style: { ...CHIP, height: 22, padding: '0 8px' } }, t('close')),
        ),
        tabs,
        currentLine,
        hintLine,
        pickedSection,
        searchRow,
        candidateSection,
        footer,
      )

      return h('div', {
        style: {
          position: 'fixed',
          inset: 0,
          zIndex: 60,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(0,0,0,.28)',
        },
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() },
      }, dialog)
    }

    return {
      inject: ['slots', 'remote', 'remote.session', 'workspaces', 'uiWorkspace', 'locale'],
      apply(ctx) {
        try { console.log('[relay-dispatch] client apply') } catch { /* no console */ }
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'relay-dispatch: dictionaries')
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'relay-dispatch',
          order: 40,
        }, (props) => h(StationBar, { ctx, props })))
      },
    }
  },
  })
}

/**
 * Relay dispatch — browser half.
 *
 * A compact trigger in `conversation.composer.dock` opens a fixed command-panel
 * overlay: search, a scrollable candidate list, and two ordered role lists
 * (指挥 / 执行). Picking a row toggles it into the active role; picked rows are
 * green with a check mark, numbered by priority, and can be reordered. The
 * order is the failover order — the first station that answers wins.
 */
window.__ModuleLoader__.load({
  id: '@local/relay-dispatch',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'relayDispatch'
    const STORE_KEY = 'relay-dispatch.config.v3'

    const zh = {
      trigger: '中转站',
      title: '中转站调度',
      hint: '点一下加入当前角色，再点取消。顺序就是优先级，第一个用不了自动试下一个。',
      search: '搜索站名、模型名…',
      leader: '指挥',
      worker: '执行',
      picked: '已选（按优先级）',
      candidates: '可选',
      empty: '没有匹配的站',
      noCatalog: '还没有拿到模型列表',
      loading: '读取中转站…',
      failed: '读取失败：{message}',
      close: '关闭',
      copy: '复制 stations.json',
      copied: '已复制',
      opening: '正在新开对话…',
      createFailed: '开对话失败：{message}',
      start: '用第一个可用站开对话',
      startBusy: '正在试 {name}…',
      up: '上移',
      down: '下移',
      remove: '移除',
      none: '还没选',
      needPicked: '先在「指挥」里选一个站',
      fallbackTrying: '你选的站都试过了，改用部署默认 {name}',
      fallbackNote: '列表全不可用时回退到部署默认模型',
    }
    const en = {
      trigger: 'Relay',
      title: 'Relay dispatch',
      hint: 'Click to add to the current role, click again to remove. Order is priority — the first station that answers wins.',
      search: 'Search station or model…',
      leader: 'Leader',
      worker: 'Worker',
      picked: 'Picked (by priority)',
      candidates: 'Candidates',
      empty: 'No matching station',
      noCatalog: 'Model list not loaded yet',
      loading: 'Loading relays…',
      failed: 'Could not load: {message}',
      close: 'Close',
      copy: 'Copy stations.json',
      copied: 'Copied',
      opening: 'Starting a conversation…',
      createFailed: 'Could not start: {message}',
      start: 'Start a conversation with the first available',
      startBusy: 'Trying {name}…',
      up: 'Move up',
      down: 'Move down',
      remove: 'Remove',
      none: 'Nothing picked yet',
      needPicked: 'Pick a station under Leader first',
      fallbackTrying: 'Your stations did not answer, trying the deployment default {name}',
      fallbackNote: 'Falls back to the deployment default when nothing in the list answers',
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

    function loadConfig() {
      const legacyKey = 'relay-dispatch.config.v2'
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
        const raw = localStorage.getItem(STORE_KEY) || localStorage.getItem(legacyKey)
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
            key: `${group.id}/${model.id}`,
            provider: group.id,
            providerName: group.name || group.id,
            model: model.id,
            modelName: model.name || model.id,
          })
        }
      }
      return rows
    }

    function labelOf(route) {
      return route ? `${route.provider}·${route.model}` : ''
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
    const MUTED = {
      color: 'var(--dsw-alias-text-secondary, rgba(127,127,127,.9))',
      fontSize: 12,
      lineHeight: 1.5,
    }
    const DANGER = { ...MUTED, color: 'var(--dsw-alias-text-danger, #c0392b)' }
    const GREEN_TEXT = { color: '#2ea043' }
    const PICKED_ROW = {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      padding: '5px 8px',
      borderRadius: 7,
      border: '1px solid rgba(46,160,67,.45)',
      background: 'rgba(46,160,67,.14)',
      fontSize: 12,
      marginBottom: 4,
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

    function StationBar({ ctx }) {
      const t = (key, params) => fill(ctx.locale.bind(NS)(key), params)
      const [config, setConfig] = useState(loadConfig)
      const [catalog, setCatalog] = useState(null)
      const [loadError, setLoadError] = useState('')
      const [open, setOpen] = useState(false)
      const alive = useRef(true)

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

      const rows = useMemo(() => rowsOf(catalog), [catalog])
      const failures = useMemo(
        () => (catalog && Array.isArray(catalog.failures) ? catalog.failures : []),
        [catalog],
      )

      const apply = useCallback((next) => {
        setConfig(next)
        saveConfig(next)
      }, [])

      const summary = [labelOf(config.leader[0]), labelOf(config.worker[0])]
        .filter(Boolean)
        .join('  →  ')

      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '6px 2px 2px' } },
          h('button', {
            type: 'button',
            onClick: () => setOpen((value) => !value),
            style: CHIP,
            title: t('title'),
          },
            h('span', { style: { fontWeight: 600 } }, t('trigger')),
            summary ? h('span', { style: { opacity: 0.7 } }, summary) : null,
            h('span', { style: { opacity: 0.6 } }, '⌄'),
          ),
        ),
        open
          ? h(Panel, { ctx, t, rows, failures, loadError, catalog, config, apply, onClose: () => setOpen(false) })
          : null,
      )
    }

    function Panel({ ctx, t, rows, failures, loadError, catalog, config, apply, onClose }) {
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
      const pickedKeys = useMemo(() => new Set(picked.map((route) => `${route.provider}/${route.model}`)), [picked])

      const filtered = useMemo(() => {
        const q = query.trim().toLowerCase()
        if (q === '') return rows
        return rows.filter((row) =>
          row.provider.toLowerCase().includes(q)
          || row.providerName.toLowerCase().includes(q)
          || row.model.toLowerCase().includes(q)
          || row.modelName.toLowerCase().includes(q))
      }, [rows, query])

      const toggle = useCallback((row) => {
        const route = { provider: row.provider, model: row.model }
        const exists = picked.some((item) => sameRoute(item, route))
        const next = exists
          ? picked.filter((item) => !sameRoute(item, route))
          : [...picked, route]
        apply({ ...config, [role]: next })
        setMessage('')
      }, [apply, config, picked, role])

      const move = useCallback((index, delta) => {
        const target = index + delta
        if (target < 0 || target >= picked.length) return
        const next = picked.slice()
        const [item] = next.splice(index, 1)
        next.splice(target, 0, item)
        apply({ ...config, [role]: next })
      }, [apply, config, picked, role])

      const remove = useCallback((index) => {
        apply({ ...config, [role]: picked.filter((_, i) => i !== index) })
      }, [apply, config, picked, role])

      /** Create a session on one route; returns the session id or throws. */
      const openOn = useCallback(async (route) => {
        const workspaceId = resolveWorkspaceId(ctx)
        const created = unwrap(
          await ctx.remote.session.create(workspaceId === undefined ? {} : { workspaceId }),
          'create',
        )
        const sessionId = created && created.sessionId
        if (!sessionId) throw new Error('no session id returned')
        unwrap(
          await ctx.remote.session.selectModel({ sessionId, provider: route.provider, model: route.model }),
          'selectModel',
        )
        return sessionId
      }, [ctx])

      const startSession = useCallback(async () => {
        const list = config.leader
        if (list.length === 0) {
          setMessage(t('needPicked'))
          return
        }
        setMessage('')
        let lastError = ''

        // 1) 用户排的优先级，按顺序试
        for (const route of list) {
          setBusy(labelOf(route))
          try {
            const sessionId = await openOn(route)
            setBusy('')
            onClose()
            ctx.uiWorkspace.openSession(sessionId)
            return
          } catch (reason) {
            lastError = String((reason && reason.message) || reason || 'unknown')
          }
        }

        // 2) 全不可用，最后回退到部署默认模型
        const fallback = catalog && catalog.default
        if (fallback && typeof fallback.provider === 'string' && typeof fallback.model === 'string') {
          const route = { provider: fallback.provider, model: fallback.model }
          setBusy(t('fallbackTrying', { name: labelOf(route) }))
          try {
            const sessionId = await openOn(route)
            setBusy('')
            onClose()
            ctx.uiWorkspace.openSession(sessionId)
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
        : picked.map((route, index) => h('div', { key: `${route.provider}/${route.model}`, style: PICKED_ROW },
          h('span', { style: { ...GREEN_TEXT, fontWeight: 700, width: 12 } }, '✓'),
          h('span', { style: { ...MUTED, minWidth: 16 } }, String(index + 1)),
          h('span', { style: { fontWeight: 600 } }, route.provider),
          h('span', { style: { opacity: 0.75, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' } }, route.model),
          h('button', {
            type: 'button', title: t('up'), disabled: index === 0,
            onClick: () => move(index, -1), style: MINI,
          }, '↑'),
          h('button', {
            type: 'button', title: t('down'), disabled: index === picked.length - 1,
            onClick: () => move(index, 1), style: MINI,
          }, '↓'),
          h('button', {
            type: 'button', title: t('remove'),
            onClick: () => remove(index), style: MINI,
          }, '✕'),
        ))

      const candidateRows = filtered.map((row) => {
        const active = pickedKeys.has(row.key)
        return h('button', {
          key: row.key,
          type: 'button',
          onClick: () => toggle(row),
          style: {
            display: 'flex',
            width: '100%',
            alignItems: 'baseline',
            gap: 8,
            padding: '6px 8px',
            border: 'none',
            borderRadius: 7,
            background: active ? 'rgba(46,160,67,.18)' : 'transparent',
            color: 'inherit',
            font: 'inherit',
            fontSize: 12,
            textAlign: 'left',
            cursor: 'pointer',
          },
        },
          h('span', { style: { width: 12, ...(active ? GREEN_TEXT : { opacity: 0.25 }) } }, active ? '✓' : '·'),
          h('span', { style: { minWidth: 118, fontWeight: 600 } }, row.providerName),
          h('span', { style: { opacity: 0.75, flex: 1 } }, row.modelName),
        )
      })

      const status = []
      if (loadError !== '') status.push(h('div', { key: 'err', style: DANGER }, t('failed', { message: loadError })))
      else if (catalog === null) status.push(h('div', { key: 'load', style: MUTED }, t('loading')))
      else if (rows.length === 0) {
        const names = failures.map((failure) => failure.name || failure.id).filter(Boolean).join('、')
        status.push(h('div', { key: 'empty', style: MUTED }, names === '' ? t('noCatalog') : `${t('noCatalog')}（${names}）`))
      }

      const roleTabs = h('div', { style: { display: 'flex', gap: 6, padding: '4px 12px 0' } },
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
          }, t(key), count > 0 ? ` ${count}` : '')
        }),
      )

      const pickedSection = h('div', { style: { padding: '6px 12px 0' } },
        h('div', { style: { ...MUTED, fontSize: 11, marginBottom: 4 } }, t('picked')),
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
        style: {
          flex: 1,
          minHeight: 100,
          maxHeight: '30vh',
          overflowY: 'auto',
          padding: '0 6px 6px',
        },
      }, status.length > 0
        ? status
        : (filtered.length === 0 ? [h('div', { key: 'none', style: { ...MUTED, padding: 8 } }, t('empty'))] : candidateRows))

      const footerLeft = message === '' ? t('hint') : message
      const footer = h('div', {
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 12px 10px',
          borderTop: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,.18))',
        },
      },
        h('div', { style: { flex: 1, ...(message === '' ? MUTED : DANGER), fontSize: 11 } },
          busy === ''
            ? (message === '' ? t('fallbackNote') : footerLeft)
            : busy),
        h('button', { type: 'button', onClick: () => { void copySnippet() }, style: CHIP }, t('copy')),
        h('button', {
          type: 'button',
          onClick: () => { void startSession() },
          disabled: busy !== '',
          style: {
            ...CHIP,
            borderColor: 'rgba(46,160,67,.55)',
            background: 'rgba(46,160,67,.16)',
          },
        }, t('start')),
      )

      const dialog = h('div', {
        role: 'dialog',
        'aria-label': t('title'),
        style: {
          width: 540,
          maxWidth: '94vw',
          maxHeight: '80vh',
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
        h('div', { style: { padding: '10px 12px 4px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
          h('div', { style: { fontWeight: 600, fontSize: 13 } }, t('title')),
          h('button', { type: 'button', onClick: onClose, style: { ...CHIP, height: 22, padding: '0 8px' } }, t('close')),
        ),
        roleTabs,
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
        }, () => h(StationBar, { ctx })))
      },
    }
  },
})

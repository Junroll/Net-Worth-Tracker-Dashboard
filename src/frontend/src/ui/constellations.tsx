import { goalText } from '../core/planningFx'
import { sequence, replaceContent, mountContent, region } from './render'
import { orderMilestones, arrangeMilestones } from '../core/constellations.ts'
import { db, TODAY, fmt } from '../core/model'
import { Goals } from './goals'
import { request, install, bumpRevision } from './api'
import { modal, dismissDialog, render, show, paused, icon, $, button, cardActions, tile } from './app'
import { notifySaved, drawer, deleteDrawer, input, field, cardFooter, pick, check } from './forms'
import { act } from './views'
import { fadeCards } from './accounts'
const Constellations = (() => {
  const paths = [],
    nodes = []
  let saving = null
  function installMap() {
    const data = structuredClone(db.constellations.graph)
    const previous = new Map(nodes.map((n) => [n.id, n.state]))
    paths.splice(0, paths.length, ...(data.paths || []))
    nodes.splice(0, nodes.length, ...(data.nodes || []))
    archivedPaths.clear()
    for (const [i, ids] of data.archived || []) archivedPaths.set(i, new Set(ids))
    for (const n of nodes) {
      n.goal = Goals.all().find((g) => g.id === n.goalId) || null
      n.state = previous.get(n.id)
    }
    next = 1 + Math.max(0, ...nodes.map((n) => n.id))
    free = data.free || {}
    mode = data.mode || (innerWidth <= 760 ? 'Vertical' : 'Horizontal')
    if (!paths[filter] || archivedPaths.has(filter)) filter = -1
  }
  function graph() {
    const ids = new Set(nodes.map((n) => n.id))
    return structuredClone({
      paths,
      mode,
      free,
      archived: [...archivedPaths].map(([k, set]): [number, number[]] => [
        k,
        [...set].filter((id) => ids.has(id)),
      ]),
      nodes: nodes.map(({ goal, state, reached, ...n }) => ({
        ...n,
        goalId: goal?.id || null,
      })),
    })
  }
  // Serialize layout changes with milestone edits. Never send balances or account objects.
  function persist(message?, created?) {
    const data = graph(),
      prior = saving
    const payload: Record<string, unknown> = {
      graph: data,
    }
    if (created) {
      const { name, kind, links, annual, target, pace, p, due } = created.goal
      payload.create = {
        action: 'save',
        name,
        kind,
        links,
        annual,
        amount: target,
        pace,
        priority: p,
        due,
      }
      payload.milestone = created.id
    }
    bumpRevision()
    if (message) modal.inert = true
    const operation = Promise.resolve(prior).then(async () => {
      const result = await request(
        {
          ...payload,
          revision: db.constellations.revision,
        },
        null,
        '/constellations',
      )
      db.constellations = {
        revision: result.revision,
        graph: data,
      }
      if (created) {
        try {
          install(await request())
        } catch {
          throw Error('Milestone and goal saved. Reload to see the new goal.')
        }
      }
      if (message) {
        dismissDialog()
        render()
        notifySaved(message)
      }
    })
    saving = operation
    operation
      .catch((error) => {
        if (saving !== operation) return
        installMap()
        modal.inert = false
        show(
          'Constellations',
          <>
            <p>{error.message}</p>
            {act(
              'Reload',
              () => {
                location.reload()
              },
              'rotate-ccw',
            )}
          </>,
        )
      })
      .finally(() => {
        if (message) modal.inert = false
        if (saving === operation) saving = null
      })
  }
  function done(message, created?) {
    evaluate()
    persist(message, created)
  }
  const make = (id, name, icon, paths, parents = [], extra = {}) => ({
    id,
    name,
    icon,
    paths,
    parents: parents.map((i) => ({
      id: Math.abs(i),
      hard: i < 0,
    })),
    kind: 'custom',
    ...extra,
  })
  let next = 1,
    filter = -1,
    mode = innerWidth <= 760 ? 'Vertical' : 'Horizontal',
    editing = false,
    free = {},
    pos = {},
    undo,
    zoom = 1,
    x = 0,
    y = 0,
    observer,
    view
  const node = (id) => nodes.find((n) => n.id === id),
    visible = () => nodes.filter((n) => !n.archived && (filter < 0 || n.paths.includes(filter)))
  const action = (t, j, i = '', c = 'sub') => act(t, j, i, c)
  const tint = (n) => (n.paths.length ? n.paths.map((i) => paths[i][1]) : ['#9895ae']),
    source = (n) => (n.kind === 'goal' ? (Goals.all().includes(n.goal) ? n.goal : null) : n)
  const order = (arr = nodes) => orderMilestones(arr)
  const metric = (g) =>
    !g || ['manual', 'custom'].includes(g.kind) ? null : g.kind + JSON.stringify([...g.links].sort())
  const pending = new Map(),
    openings = new Set()
  function evaluate(observe = false) {
    let changed = false
    const events = pending
    for (const n of order()) {
      const g = source(n),
        required = n.parents.filter((p) => p.hard).map((p) => node(p.id))
      const missing = required.filter((p) => !p.first)
      if (required.length && !missing.length && !n.unlocked) {
        n.unlocked = true
        changed = true
      }
      const blocked = !!missing.length && !n.unlocked
      const target = g?.target || 1,
        v = !g ? 0 : g.kind === 'custom' ? Number(!!n.done) : Goals.balance(g)
      const base = Math.max(
        0,
        ...n.parents
          .map((p) => source(node(p.id)))
          .filter((a) => metric(g) && metric(g) === metric(a) && a.target < target)
          .map((a) => a.target),
      )
      const progress = blocked ? 0 : Math.min(1, Math.max(0, (v - base) / (target - base)))
      n.reached = progress >= 1
      if (n.reached && !n.first) {
        if (n.state && !n.archived)
          events.set(
            n.id,
            Math.max(0, ...required.filter((a) => events.has(a.id)).map((a) => events.get(a.id) + 1)),
          )
        changed = true
        n.first = TODAY
      }
      if (n.state?.blocked && !blocked) openings.add(n.id)
      n.state = {
        v,
        target,
        base,
        progress,
        blocked,
        missing,
      }
    }
    if (changed && observe) persist()
    return events
  }
  const arrange = (vertical) => arrangeMilestones(nodes, visible(), vertical)
  function lockedLabel(n) {
    const total = n.parents.filter((p) => p.hard).length
    return total > 1 ? total - n.state.missing.length + ' of ' + total + ' met' : 'Locked'
  }
  function trace(root, id) {
    const seen = new Set()
    function visit(k) {
      if (seen.has(k)) return
      seen.add(k)
      node(k).parents.forEach((p) => visit(p.id))
    }
    if (id) visit(id)
    root.classList.toggle('tracing', !!id)
    for (const el of root.querySelectorAll('.stNode')) {
      el.classList.toggle('traced', seen.has(+el.dataset.id))
      el.classList.toggle('traceOrigin', +el.dataset.id === id)
    }
    for (const edge of root.querySelectorAll('.stEdge')) {
      edge.classList.toggle('traced', seen.has(+edge.dataset.to))
    }
  }
  function celebrate(root, events) {
    if (!events.size || paused || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const arrivals = new Map()
    for (const edge of root.querySelectorAll('.stEdge.required')) {
      const from = +edge.dataset.from,
        to = +edge.dataset.to
      if (!events.has(from)) continue
      const length = edge.getTotalLength()
      if (!length) continue
      const frames = Array.from(
        {
          length: 49,
        },
        (_, i) => {
          const p = edge.getPointAtLength((length * i) / 48)
          return {
            transform: 'translate(' + p.x + 'px,' + p.y + 'px)',
          }
        },
      )
      const light = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      light.setAttribute('r', '4')
      light.setAttribute('fill', '#fff')
      light.style.color = edge.getAttribute('stroke')
      light.setAttribute('class', 'stPulse')
      edge.parentNode.append(light)
      const delay = 220 + events.get(from) * 780
      const travel = light.animate(frames, {
        delay,
        duration: 780,
        fill: 'both',
        easing: 'ease-in-out',
      })
      travel.onfinish = travel.oncancel = () => light.remove()
      if (!node(to).state.blocked && openings.has(to)) arrivals.set(to, delay + 700)
    }
    for (const [id, delay] of arrivals) {
      const orb = root.querySelector('.stNode[data-id="' + id + '"] .stOrb')
      orb?.animate(
        [
          {
            filter: 'brightness(1)',
          },
          {
            filter: 'brightness(1.65) drop-shadow(0 0 13px var(--ink))',
            offset: 0.32,
          },
          {
            filter: 'brightness(1)',
          },
        ],
        {
          duration: 840,
          delay,
        },
      )
    }
  }
  function badge(n) {
    const [a, b] = pos[n.id],
      { progress, blocked } = n.state,
      colors = tint(n)
    const label = !source(n)
      ? 'Goal removed'
      : blocked
        ? lockedLabel(n)
        : n.reached
          ? 'Achieved'
          : n.first
            ? 'Previously achieved'
            : n.kind === 'custom'
              ? 'Unlocked'
              : Math.floor(progress * 100) + '%'
    return (
      <button
        className={`stNode ${n.reached ? 'won' : ''} ${blocked ? 'locked' : ''}`}
        data-id={n.id}
        style={{
          left: `${a}px`,
          top: `${b}px`,
          '--ink': colors[0],
          '--mix': colors.length > 1 ? 'linear-gradient(125deg,' + colors.join(',') + ')' : colors[0],
          '--arc': `${progress * 360}deg`,
        }}
        onClick={() => {
          Constellations.open(n.id)
        }}
      >
        <span className="stOrb">
          {icon(n.icon)}
          {blocked || n.reached ? <b>{icon(blocked ? 'lock-keyhole' : 'check')}</b> : ''}
        </span>
        <span className="stName">
          {n.name}
          <small>{label}</small>
        </span>
      </button>
    )
  }
  function edges() {
    return sequence(
      visible().map((n) =>
        sequence(
          n.parents.map((p) => {
            if (!visible().includes(node(p.id))) return ''
            const [a, b] = pos[p.id],
              [c, d] = pos[n.id],
              color = paths[node(p.id).paths.find((i) => n.paths.includes(i)) ?? n.paths[0]][1]
            const curve =
              mode === 'Horizontal' && c - a > 250
                ? `C${c - 85} ${b} ${c - 130} ${d} ${c} ${d}`
                : mode === 'Vertical'
                  ? `C${a} ${(b + d) / 2} ${c} ${(b + d) / 2} ${c} ${d}`
                  : `C${(a + c) / 2} ${b} ${(a + c) / 2} ${d} ${c} ${d}`
            return (
              <path
                className={`stEdge ${p.hard ? 'required' : ''} ${p.hard && node(p.id).first ? 'met' : ''}`}
                data-from={p.id}
                data-to={n.id}
                d={`M${a} ${b} ${curve}`}
                fill="none"
                stroke={color}
                style={{
                  color: color,
                }}
                strokeWidth="1.6"
                strokeDasharray={p.hard ? undefined : '5 6'}
              />
            )
          }),
        ),
      ),
    )
  }
  function emptyMap() {
    if (visible().length) return ''
    if (nodes.some((n) => !n.archived))
      return (
        <section className="stWelcome">
          <h2>No milestones in this pathway</h2>
          {action(
            'Show all pathways',
            () => {
              Constellations.filter(-1)
            },
            'waypoints',
            'primary',
          )}
        </section>
      )
    return (
      <section className="stWelcome">
        <svg viewBox="0 0 184 82" aria-hidden="true">
          <path
            d="M13 57L56 23L98 46L152 13M98 46L132 69L171 49"
            stroke="#b9a2ff"
            strokeOpacity=".6"
            fill="none"
          />
          <g fill="#c7b6ff">
            <circle cx="13" cy="57" r="3" />
            <circle cx="56" cy="23" r="4" />
            <circle cx="152" cy="13" r="3" />
            <circle cx="132" cy="69" r="3" />
            <circle cx="171" cy="49" r="2" />
            <path fill="#f1ecff" d="M98 33Q99 45 111 46Q99 47 98 59Q97 47 85 46Q97 45 98 33" />
          </g>
        </svg>
        <h2>Welcome to Constellations</h2>
        <p>Each milestone is a star. Connect them to chart a path toward your goals.</p>
        {action(
          'Explore the map guide',
          () => {
            Constellations.guide()
          },
          'book-open',
          'primary',
        )}
      </section>
    )
  }
  function presentation() {
    return {
      current: paths[filter],
      editing,
      welcome: emptyMap(),
      library: library(),
    }
  }
  function guide(step = 0) {
    const pages: [string, React.ReactNode, React.ReactNode][] = [
      [
        'Create a pathway',
        <>
          Start with a journey like <b>Buying a home</b>. Choose <b>New pathway</b>, give it a name and pick a
          color.
        </>,
        <>
          Name your first badge, then tap <b>+</b> to add the next milestone. Tap any badge to change its
          icon. Open a saved milestone and choose <b>Edit</b> to link an existing goal or create one inline.
        </>,
      ],
      [
        'Choose a connection',
        <>
          <b>Progression</b> uses a dashed line. It suggests an order, but you can reach either milestone
          first.
        </>,
        <>
          <b>Prerequisite</b> uses a solid line. Every required milestone must be achieved once. The next step
          stays unlocked even if a balance later drops.
        </>,
      ],
      [
        'Join pathways',
        <>
          Open the milestone where two paths meet. Choose <b>Edit</b> and select both pathways. Its badge
          blends their colors.
        </>,
        <>
          Under <b>Connections</b>, add a previous milestone from each branch. Choose a connection type for
          each one. Sharing a color alone adds no requirements.
        </>,
      ],
      [
        'Arrange your map',
        <>
          Use <b>Horizontal</b> or <b>Vertical</b> to line up your milestones. Choose <b>Edit map</b> and drag
          a badge to create a free layout.
        </>,
        <>
          Drag the background to pan. Pinch or scroll to zoom. <b>Fit map</b> shows everything.{' '}
          <b>Reset layout</b> clears custom positions and keeps your milestones.
        </>,
      ],
    ]
    const [title, a, b] = pages[step]
    const diagrams: [[string, number, number][], string][] = [
      [
        [
          ['wallet', 65, 65],
          ['key-round', 170, 39],
          ['house', 275, 72],
        ],
        'M65 65L170 39L275 72',
      ],
      [
        [
          ['sprout', 48, 57],
          ['tree-pine', 133, 57],
          ['key-round', 207, 57],
          ['house', 292, 57],
        ],
        'M48 57H133',
      ],
      [
        [
          ['chart-line', 70, 29],
          ['shield-check', 70, 87],
          ['sunrise', 248, 57],
        ],
        'M70 29Q175 29 248 57M70 87Q175 87 248 57',
      ],
      [
        [
          ['star', 53, 59],
          ['mountain', 156, 59],
          ['plane', 270, 59],
        ],
        'M53 59H270',
      ],
    ]
    const [points, line] = diagrams[step]
    const content = region(
      <div className="stLesson">
        <div className="stProgress" aria-label={`Step ${step + 1} of 4`}>
          {sequence(
            pages.map(([label], i) => (
              <button
                aria-label={label}
                className={i <= step ? 'lit' : ''}
                aria-current={i === step ? 'step' : undefined}
                onClick={() => {
                  Constellations.guide(i)
                }}
              >
                {icon('sparkle')}
              </button>
            )),
          )}
        </div>
        <div className="stScene" aria-hidden="true">
          <svg viewBox="0 0 340 116" preserveAspectRatio="none">
            <path
              d={line}
              fill="none"
              stroke="#ac96f1"
              strokeWidth="1.6"
              strokeDasharray={step < 2 ? '5 5' : 'none'}
            />
            {step === 1 ? <path d="M207 57H292" stroke="#68dfc0" strokeWidth="1.6" /> : ''}
          </svg>
          {sequence(
            points.map(([ic, x, y], i) => (
              <span
                className={step === 2 && i === 2 ? 'blend' : ''}
                style={{
                  left: `${x / 3.4}%`,
                  top: `${y / 1.16}%`,
                  '--ink': (step === 2 && i === 1) || (step === 1 && i > 1) ? '#68dfc0' : '#b7a4ff',
                }}
              >
                {icon(ic)}
              </span>
            )),
          )}
        </div>
        <div aria-live="polite">
          <small>MAP GUIDE &nbsp; / &nbsp; 0{step + 1} OF 04</small>
          <h3>{title}</h3>
          <p>{a}</p>
          <p>{b}</p>
        </div>
        <div className="between">
          {step
            ? action(
                'Back',
                () => {
                  Constellations.guide(step - 1)
                },
                'arrow-left',
              )
            : act('Skip guide', () => {
                dismissDialog()
              })}
          {step === 3
            ? action(
                'Start charting',
                () => {
                  Constellations.path()
                },
                'sparkles',
                'primary',
              )
            : action(
                'Next',
                () => {
                  Constellations.guide(step + 1)
                },
                'arrow-right',
                'primary',
              )}
        </div>
      </div>,
    )
    if (modal.open && modal.querySelector('.stLesson')) {
      replaceContent(modal.querySelector('.stLesson'), content)
      modal.querySelector('[aria-current=step]').focus({
        preventScroll: true,
      })
    } else show('Reading the map', content)
    modal.scrollTop = 0
  }
  function camera(fn) {
    const world = $('#stWorld'),
      start = getComputedStyle(world).transform
    stopCamera()
    fn()
    if (!paused && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      world.animate(
        [
          {
            transform: start,
          },
          {
            transform: world.style.transform,
          },
        ],
        {
          duration: 360,
          easing: 'cubic-bezier(.22,.75,.2,1)',
        },
      )
  }
  function stopCamera() {
    const world = $('#stWorld'),
      animations = world.getAnimations()
    if (!animations.length) return
    const m = new DOMMatrix(getComputedStyle(world).transform)
    animations.forEach((a) => a.cancel())
    x = m.e
    y = m.f
    zoom = m.a
    transform()
  }
  function resetLayout() {
    remember()
    free = {}
    mode = innerWidth <= 760 ? 'Vertical' : 'Horizontal'
    pos = arrange(mode === 'Vertical')
    draw()
    camera(fit)
    persist()
  }
  const archivedPaths = new Map<number, Set<number>>()
  function library() {
    const row = (name, i, color, count) => (
      <div className="stRow">
        <button
          aria-pressed={filter === i}
          onClick={() => {
            Constellations.filter(i)
          }}
        >
          {i < 0 ? (
            icon('waypoints')
          ) : (
            <i
              style={{
                background: color,
              }}
            ></i>
          )}
          <span>{name}</span>
          {filter === i ? icon('check') : ''}
          <small>{count}</small>
        </button>
        {i < 0
          ? ''
          : button(
              () => {
                Constellations.path(i)
              },
              icon('pencil'),
              'Edit ' + name,
            )}
      </div>
    )
    const active = nodes.filter((n) => !n.archived)
    return (
      <div id="stLibrary" popover="auto" aria-label="Pathways">
        {row('All pathways', -1, null, active.length)}
        {sequence(
          paths.map(([name, c], i) =>
            archivedPaths.has(i) ? '' : row(name, i, c, active.filter((n) => n.paths.includes(i)).length),
          ),
        )}
        <div className="between">
          {action(
            'New pathway',
            () => {
              Constellations.path()
            },
            'plus',
          )}
          {action(
            'Archived',
            () => {
              Constellations.archives()
            },
            'archive',
          )}
        </div>
      </div>
    )
  }
  function setupLibrary() {
    const menu = $('#stLibrary'),
      trigger = $('#stTrigger')
    function position() {
      const b = trigger.getBoundingClientRect()
      menu.style.top = b.bottom + 9 + 'px'
      menu.style.left =
        Math.max(
          10,
          Math.min(innerWidth - menu.offsetWidth - 10, b.left + (b.width - menu.offsetWidth) / 2),
        ) + 'px'
    }
    menu.onbeforetoggle = (e) => {
      if (e.newState === 'open') requestAnimationFrame(position)
    }
    menu.onclick = (e) => {
      if (e.target.closest('button')) menu.hidePopover()
    }
    new ResizeObserver(() => {
      if (menu.matches(':popover-open')) position()
    }).observe(menu)
  }
  function archivePath(i) {
    const members = nodes.filter((n) => n.paths.includes(i))
    const active = members.filter((n) => !n.archived)
    const only = active.filter((n) => n.paths.length === 1).length
    const count = (k) => k + ' milestone' + (k === 1 ? '' : 's')
    drawer(
      'Archive ' + paths[i][0] + '?',
      <>
        <p>
          {count(only)} will be archived with this pathway. {count(active.length - only)} will stay on other
          pathways.
        </p>
        <p className="stHint">
          Restore this pathway from Archived to bring back its milestones and shared connections. Linked goals
          stay unchanged.
        </p>
      </>,
      'Archive pathway',
      () => {
        archivedPaths.set(i, new Set(members.map((n) => n.id)))
        for (const n of members) {
          n.paths = n.paths.filter((k) => k !== i)
          if (!n.paths.length && !n.archived) {
            n.byPath = true
            n.archived = true
          }
        }
        if (filter === i) filter = -1
        done('Pathway archived')
      },
    )
  }
  function restorePath(i) {
    const ids = archivedPaths.get(i)
    if (!ids) return
    for (const n of nodes)
      if (ids.has(n.id)) {
        n.paths = [...n.paths, i].sort((a, b) => a - b)
        if (n.byPath) {
          n.archived = false
          delete n.byPath
        }
      }
    archivedPaths.delete(i)
    filter = -1
    done('Pathway restored')
  }
  function deletePath(i) {
    const members = nodes.filter((n) => n.paths.includes(i))
    const exclusive = members.filter(
      (n) => n.paths.length === 1 && ![...archivedPaths.values()].some((ids) => ids.has(n.id)),
    )
    const removed = new Set(exclusive.map((n) => n.id))
    const kept = members.filter((n) => !removed.has(n.id))
    const names = (list) => list.map((n) => n.name).join(' · ')
    deleteDrawer(
      'Delete ' + paths[i][0] + '?',
      <>
        <p>
          This permanently deletes the pathway and removes connections to any deleted milestones. Linked goals
          and balances stay unchanged.
        </p>
        {exclusive.length ? (
          <>
            <strong>Delete with this pathway ({exclusive.length})</strong>
            <p>{names(exclusive)}</p>
          </>
        ) : (
          <p>No milestones will be deleted.</p>
        )}
        {kept.length ? (
          <>
            <strong>Keep on other pathways, including archived ones ({kept.length})</strong>
            <p>{names(kept)}</p>
          </>
        ) : (
          ''
        )}
        <p>This cannot be undone.</p>
      </>,
      'Delete pathway',
      () => {
        const shift = (k) => (k > i ? k - 1 : k)
        for (const n of nodes) {
          n.parents = n.parents.filter((p) => !removed.has(p.id))
          n.paths = n.paths.filter((k) => k !== i).map(shift)
          if (!n.paths.length && !n.archived) {
            n.archived = true
            n.byPath = true
          }
        }
        for (const n of exclusive) {
          nodes.splice(nodes.indexOf(n), 1)
          delete free[n.id]
        }
        paths.splice(i, 1)
        const saved = [...archivedPaths]
        archivedPaths.clear()
        for (const [k, ids] of saved) archivedPaths.set(shift(k), ids)
        filter = filter === i ? -1 : shift(filter)
        undo = null
        done('Pathway deleted')
      },
    )
  }
  function archives() {
    const groups = [...archivedPaths].map(([i, ids]) => ({
      i,
      members: order().filter((n) => ids.has(n.id)),
    }))
    const rows = sequence(
      groups.map(({ i, members }) => (
        <details className="pvGroup">
          <summary>
            <i
              style={{
                background: paths[i][1],
              }}
            ></i>
            <strong>{paths[i][0]}</strong>
            <small>{members.length}</small>
            {icon('chevron-down')}
          </summary>
          {pathMap(i, members, true)}
          <div className="pvArchive">
            {action(
              'Restore pathway',
              () => {
                Constellations.restorePath(i)
              },
              'archive-restore',
            )}
          </div>
        </details>
      )),
    )
    const single = sequence(
      nodes
        .filter((n) => n.archived && !n.byPath)
        .map((n) => (
          <div className="stRow">
            <button
              onClick={() => {
                Constellations.open(n.id)
              }}
            >
              {n.name}
              {icon('chevron-right')}
            </button>
          </div>
        )),
    )
    show(
      'Archived pathways',
      <div className="stArchive">
        {rows || <p>No archived pathways.</p>}
        {single ? (
          <>
            <h3>Individually archived milestones</h3>
            {single}
          </>
        ) : (
          ''
        )}
      </div>,
    )
    modal.classList.add('drawer')
    modal.querySelectorAll('.pvMap').forEach((map, k) => connectMap(map, groups[k].members))
  }
  const iconSet = [
    'star',
    'sunrise',
    'sprout',
    'shield-check',
    'chart-line',
    'plane',
    'graduation-cap',
    'briefcase',
    'house',
    'heart',
    'car',
    'trophy',
    'umbrella',
    'mountain',
    'wallet',
    'gift',
    'shopping-bag',
    'key-round',
    'globe',
    'landmark',
    'rocket',
    'tree-pine',
    'book-open',
    'flag',
  ]
  function iconChoices(chosen, group = 'icon') {
    return (
      <div className="bkChoices">
        {sequence(
          [...new Set([chosen, ...iconSet])].map((v) => (
            <label title={v.replaceAll('-', ' ')}>
              <input
                type="radio"
                aria-label={v.replaceAll('-', ' ')}
                name={group}
                defaultValue={v}
                defaultChecked={v === chosen}
              />
              <i>{icon(v)}</i>
            </label>
          )),
        )}
      </div>
    )
  }
  function pathMap(i, members, archived = false) {
    const [, color] = paths[i]
    const index = new Map<number, number>(members.map((n, j) => [n.id, j]))
    const rows = sequence(
      members.map((n) => {
        const colors = [...new Set([i, ...n.paths])]
          .sort((a, b) => a - b)
          .map((k) => (k === i ? 'var(--pathColor)' : paths[k][1]))
        const mix = colors.length === 1 ? colors[0] : `linear-gradient(125deg,${colors.join(',')})`
        const { progress, blocked } = n.state
        const PathItem = ({ children, ...props }) =>
          archived ? (
            <div {...props}>{children}</div>
          ) : (
            <button {...props} type="button" onClick={() => Constellations.open(n.id)}>
              {children}
            </button>
          )
        const status = !source(n)
          ? 'Goal removed'
          : blocked
            ? lockedLabel(n)
            : n.reached
              ? 'Achieved'
              : n.first
                ? 'Previously achieved'
                : n.kind === 'custom'
                  ? 'Unlocked'
                  : Math.floor(progress * 100) + '%'
        const links = sequence(
          n.parents.map((p) => {
            const from = index.get(p.id),
              previous = node(p.id)
            const external = from === undefined
            const label = external
              ? previous.name +
                ' · ' +
                (previous.archived ? 'Archived' : previous.paths.map((k) => paths[k][0]).join(' / '))
              : previous.name
            return (
              <small
                className={`pvLink ${p.hard ? 'pvHard' : ''}`}
                title={p.hard ? 'Prerequisite' : 'Progression'}
              >
                <span>
                  {p.hard ? 'Requires' : 'Follows'} {label}
                </span>
              </small>
            )
          }),
        )
        return (
          <PathItem
            className={`pvItem ${n.reached ? 'won' : ''} ${blocked ? 'locked' : ''}`}
            style={{
              '--ink': colors[0],
              '--mix': mix,
              '--arc': `${progress * 360}deg`,
            }}
          >
            <span className="stOrb">
              {icon(n.icon)}
              {blocked || n.reached ? <b>{icon(blocked ? 'lock-keyhole' : 'check')}</b> : ''}
            </span>
            <span className="pvText">
              <strong>{n.name}</strong>
              <small>{status}</small>
              {links}
            </span>
            {archived ? '' : icon('chevron-right')}
          </PathItem>
        )
      }),
    )
    return (
      <div
        className="stBuild pvMap"
        style={{
          '--pathColor': color,
        }}
      >
        <svg aria-hidden="true"></svg>
        {rows ||
          (archived ? (
            <p className="stHint">No milestones.</p>
          ) : (
            <p className="stHint">No active milestones. Choose this pathway when creating a new milestone.</p>
          ))}
      </div>
    )
  }
  function pathwayView(i, members) {
    const [name, color] = paths[i]
    drawer(
      'Manage pathway',
      <>
        <div className="stPair">
          {input('Pathway name', 'name', name, 'text', {
            required: true,
            maxLength: 32,
          })}
          {input('Color', 'color', color, 'color')}
        </div>
        <div className="between pvHeading">
          <span>Milestones</span>
          <small>
            {members.filter((n) => n.reached).length} of {members.length} achieved
          </small>
        </div>
        {pathMap(i, members)}
      </>,
      'Save pathway',
      (d) => {
        const updated = String(d.name).trim()
        if (!updated || paths.some(([s], j) => i !== j && s.toLowerCase() === updated.toLowerCase()))
          throw Error('Choose a unique pathway name.')
        paths[i] = [updated, d.color]
        done('Pathway updated')
      },
    )
    modal.classList.add('stComposer', 'account-settings-drawer')
    cardActions(
      'pathway',
      () => deletePath(i),
      () => archivePath(i),
    )
    const map = modal.querySelector('.pvMap')
    field('color').oninput = (e) => map.style.setProperty('--pathColor', e.target.value)
    connectMap(map, members)
  }
  function connectMap(map, members) {
    const index = new Map<number, number>(members.map((n, j) => [n.id, j]))
    const ends = []
    const routes = members.flatMap((n, j) =>
      n.parents.flatMap((p) => {
        const k = index.get(p.id)
        if (k === undefined) return []
        let lane = -1
        if (j > k + 1) {
          lane = ends.findIndex((end) => end < k)
          if (lane < 0) lane = ends.length
          ends[lane] = j
        }
        return [
          {
            k,
            j,
            lane,
            hard: p.hard,
          },
        ]
      }),
    )
    const gap = Math.min(13, 54 / Math.max(1, ends.length - 1))
    map.style.paddingLeft = 22 + gap * Math.max(0, ends.length - 1) + 'px'
    function lines() {
      if (!map.offsetWidth) return
      const points = [...map.querySelectorAll('.stOrb')].map((el) => {
        const box = el.getBoundingClientRect(),
          root = map.getBoundingClientRect()
        return [box.left - root.left + box.width / 2 - 1, box.top - root.top + box.height / 2 - 1]
      })
      mountContent(
        map.querySelector('svg'),
        sequence(
          routes.map(({ k, j, lane, hard }) => {
            const [a, b] = points[k],
              [x, y] = points[j],
              left = 10 + lane * gap
            const d =
              lane < 0
                ? `M${a} ${b}V${y}`
                : `M${a} ${b}H${left + 12}Q${left} ${b} ${left} ${b + 12}V${y - 12}Q${left} ${y} ${left + 12} ${y}H${x}`
            return (
              <>
                <path d={d} fill="none" stroke="#151522" strokeWidth="6" />
                <path
                  d={d}
                  fill="none"
                  stroke="var(--pathColor)"
                  strokeWidth="1.5"
                  opacity=".9"
                  strokeDasharray={hard ? 'none' : '5 5'}
                />
              </>
            )
          }),
        ),
      )
    }
    lines()
    const resize = new ResizeObserver(() => {
      if (map.isConnected && modal.open) lines()
    })
    resize.observe(map)
  }
  function startPicker() {
    const active = order().filter((n) => !n.archived)
    const groups = sequence(
      paths.map(([name, color], i) => {
        const members = active.filter((n) => n.paths.includes(i))
        if (!members.length) return ''
        const rows = sequence(
          members.map((n) => {
            const others = n.paths.filter((j) => j !== i).map((j) => paths[j][0])
            const ink = others.length ? 'linear-gradient(125deg,' + tint(n).join(',') + ')' : color
            return (
              <button type="button" data-start={n.id} aria-pressed="false">
                <span
                  className="spIcon"
                  style={{
                    '--spInk': ink,
                  }}
                >
                  {icon(n.icon)}
                </span>
                <span className="spCopy">
                  {n.name}
                  {others.length ? <small>Shared with {others.join(' · ')}</small> : ''}
                </span>
                {icon('check')}
              </button>
            )
          }),
        )
        return (
          <details
            style={{
              '--pathInk': color,
            }}
          >
            <summary>
              <i></i>
              <span>{name}</span>
              <small>{members.length}</small>
              {icon('chevron-down')}
            </summary>
            <div>{rows}</div>
          </details>
        )
      }),
    )
    return (
      <div className="spPicker" role="group" aria-label="Start from">
        <input type="hidden" name="anchor" defaultValue="" />
        <div className="spHeading">Start from</div>
        <button type="button" data-start="" aria-pressed="true">
          {icon('sparkles')}
          <span className="spCopy">A new starting point</span>
          {icon('check')}
        </button>
        {groups}
      </div>
    )
  }
  function bindStartPicker(update) {
    const picker = modal.querySelector('.spPicker'),
      input = field('anchor')
    picker.onclick = (e) => {
      const choice = e.target.closest('button[data-start]')
      if (!choice || input.value === choice.dataset.start) return
      input.value = choice.dataset.start
      for (const b of picker.querySelectorAll('[data-start]'))
        b.setAttribute('aria-pressed', String(b.dataset.start === input.value))
      for (const group of picker.querySelectorAll('details'))
        group.classList.toggle('spSelected', !!group.querySelector('[aria-pressed=true]'))
      update()
    }
  }
  function path(i?) {
    if (paths[i])
      return pathwayView(
        i,
        order().filter((n) => n.paths.includes(i) && !n.archived),
      )
    const steps = []
    drawer(
      'New pathway',
      <>
        <div className="stPair">
          {input('Pathway name', 'name', '', 'text', {
            required: true,
            maxLength: 32,
            placeholder: 'Buying a home',
          })}
          {input('Color', 'color', '#b49aff', 'color')}
        </div>
        {startPicker()}
        <div className="stBuild">
          <div id="stDraft"></div>
          <button type="button" id="stAppend">
            {icon('plus')} Add milestone
          </button>
        </div>
        <p className="stHint">
          Tap a badge to pick its icon. Tap the line between steps to switch between progression and
          prerequisite.
        </p>
      </>,
      'Create pathway',
      (d) => {
        const name = String(d.name).trim()
        if (!name || paths.some(([s], j) => i !== j && s.toLowerCase() === name.toLowerCase()))
          throw Error('Choose a unique pathway name.')
        if (!steps.length) throw Error('Add a first milestone.')
        if (steps.some((s) => !s.name.trim())) throw Error('Name each milestone or remove the empty step.')
        i = paths.length
        paths[i] = [name, d.color]
        let prev = +d.anchor
        for (const step of steps) {
          const n = make(next++, step.name.trim(), step.icon, [i], prev ? [step.hard ? -prev : prev] : [])
          nodes.push(n)
          prev = n.id
        }
        filter = d.anchor && !node(+d.anchor).paths.includes(i) ? -1 : i
        done('Pathway created')
      },
    )
    modal.classList.add('stComposer')
    const area = $('#stDraft'),
      build = modal.querySelector('.stBuild')
    function drawDraft() {
      const anchor = node(+field('anchor').value)
      mountContent(
        area,
        <>
          {anchor ? (
            <div className="stDraftRow">
              <span
                className="stMini"
                style={{
                  '--ink': tint(anchor)[0],
                }}
              >
                {icon(anchor.icon)}
              </span>
              <strong>{anchor.name}</strong>
            </div>
          ) : (
            ''
          )}
          {sequence(
            steps.map((s, k) => (
              <div className="stDraftStep">
                {k || anchor ? (
                  <button
                    type="button"
                    className={`stLine ${s.hard ? 'required' : ''}`}
                    aria-pressed={s.hard}
                    data-edge={k}
                  >
                    {s.hard ? 'Prerequisite' : 'Progression'} {icon('repeat-2')}
                  </button>
                ) : (
                  ''
                )}
                <div className="stDraftRow">
                  <button
                    type="button"
                    className="stMini"
                    data-icon={k}
                    aria-label={`Choose icon for step ${k + 1}`}
                  >
                    {icon(s.icon)}
                  </button>
                  <input
                    data-step={k}
                    aria-label={`Milestone ${k + 1}`}
                    placeholder={`Milestone ${k + 1}`}
                    maxLength={45}
                    defaultValue={s.name}
                    required
                  />
                  <button type="button" data-remove={k} aria-label={`Remove step ${k + 1}`}>
                    {icon('x')}
                  </button>
                </div>
                <div className="stIcons" hidden></div>
              </div>
            )),
          )}
        </>,
      )
    }
    function append(focus = true) {
      steps.push({
        name: '',
        icon: 'star',
        hard: false,
      })
      drawDraft()
      if (focus) area.querySelector('[data-step="' + (steps.length - 1) + '"]').focus()
    }
    area.oninput = (e) => {
      if (e.target.hasAttribute('data-step')) steps[e.target.dataset.step].name = e.target.value
    }
    area.onclick = (e) => {
      const b = e.target.closest('button')
      if (!b) return
      const { edge, remove, icon: k } = b.dataset
      if (edge != null) {
        steps[edge].hard = !steps[edge].hard
        drawDraft()
      }
      if (remove != null) {
        steps.splice(+remove, 1)
        drawDraft()
      }
      if (k != null) {
        const box = b.closest('.stDraftStep').querySelector('.stIcons')
        box.hidden = !box.hidden
        if (!box.hidden) {
          mountContent(box, iconChoices(steps[k].icon, 'stepIcon' + k))
          box.onchange = (e) => {
            steps[k].icon = e.target.value
            mountContent(b, icon(e.target.value))
            box.hidden = true
            b.focus()
          }
        }
      }
    }
    field('color').oninput = () => build.style.setProperty('--ink', field('color').value)
    field('color').oninput()
    bindStartPicker(drawDraft)
    $('#stAppend').onclick = () => append()
    append(false)
  }
  function transform() {
    $('#stWorld').style.transform = `translate(${x}px,${y}px) scale(${zoom})`
  }
  function fit() {
    const points = visible().map((n) => pos[n.id])
    if (!points.length) return
    const bounds = (i) => [Math.min(...points.map((p) => p[i])), Math.max(...points.map((p) => p[i]))]
    const [a, b] = bounds(0),
      [c, d] = bounds(1)
    const small = innerWidth <= 760,
      pad = small ? 64 : 76
    zoom = Math.max(
      0.05,
      Math.min(
        1.35,
        (view.clientWidth - pad) / (b - a + 195),
        (view.clientHeight - (small ? 206 : 178)) / (d - c + 157),
      ),
    )
    x = (view.clientWidth + (small ? -pad : pad) - (a + b) * zoom) / 2
    y = (view.clientHeight + (small ? 30 : 23) - (c + d + 46) * zoom) / 2
    transform()
  }
  function scale(f, a = view.clientWidth / 2, b = view.clientHeight / 2) {
    const z = Math.max(0.05, Math.min(2.5, zoom * f))
    x = a + ((x - a) * z) / zoom
    y = b + ((y - b) * z) / zoom
    zoom = z
    transform()
  }
  function dock() {
    const bar = $('#stDock'),
      tip = $('#stDockTip')
    tip.hidden = true
    mountContent(
      bar,
      <>
        {sequence(
          ['Horizontal', 'Vertical', 'Free'].map((t, i) =>
            action(
              t,
              () => {
                Constellations.layout(t)
              },
              ['move-horizontal', 'move-vertical', 'move'][i],
              mode === t ? 'on' : '',
            ),
          ),
        )}
        {undo
          ? action(
              'Undo',
              () => {
                Constellations.back()
              },
              'undo-2',
              '',
            )
          : ''}
        {action(
          'Reset layout',
          () => {
            Constellations.resetLayout()
          },
          'rotate-ccw',
          '',
        )}
        {action(
          'Zoom out',
          () => {
            Constellations.zoomBy(0.8)
          },
          'minus',
          '',
        )}
        {action(
          'Fit map',
          () => {
            Constellations.fitView()
          },
          'maximize',
          '',
        )}
        {action(
          'Zoom in',
          () => {
            Constellations.zoomBy(1.25)
          },
          'plus',
          '',
        )}
      </>,
    )

    // Keep labels outside the scroll container, even in short landscape windows.
    const hide = () => {
      tip.hidden = true
    }
    bar.onscroll = hide
    for (const button of bar.querySelectorAll('button')) {
      const reveal = () => {
        const box = button.getBoundingClientRect(),
          bounds = bar.getBoundingClientRect(),
          sky = bar.parentElement.getBoundingClientRect()
        tip.textContent = button.getAttribute('aria-label')
        tip.style.left = bounds.left - sky.left - 10 + 'px'
        tip.style.top = box.top - sky.top + box.height / 2 + 'px'
        tip.hidden = false
      }
      button.onpointerenter = (e) => {
        if (e.pointerType !== 'touch') reveal()
      }
      button.onpointerleave = button.onblur = hide
      button.onfocus = () => {
        if (button.matches(':focus-visible')) reveal()
      }
      button.onkeydown = (e) => {
        if (e.key === 'Escape') hide()
      }
    }
  }
  function draw() {
    view.classList.remove('tracing')
    mountContent(
      $('#stWorld'),
      <>
        <svg id="stEdges">{edges()}</svg>
        {sequence(visible().map(badge))}
      </>,
    )
    dock()
    transform()
  }
  function mount() {
    observer?.disconnect()
    const events = evaluate(true)
    view = $('#stView')
    if (!view) return
    setupLibrary()
    const auto = arrange(mode === 'Vertical')
    pos =
      mode === 'Free'
        ? {
            ...auto,
            ...free,
          }
        : auto
    draw()
    observer = new ResizeObserver(fit)
    observer.observe(view)
    const root = view
    celebrate(root, events)
    pending.clear()
    openings.clear()
    const pts = new Map()
    let drag,
      dist,
      suppress = false,
      hold
    const cancelHold = () => clearTimeout(hold)
    const hover = (e) => {
      if (e.pointerType !== 'mouse' || pts.size) return
      const el = e.target.closest('.stNode')
      if (el && !el.contains(e.relatedTarget)) trace(root, +el.dataset.id)
    }
    root.onpointerover = hover
    root.onpointerout = (e) => {
      const el = e.target.closest('.stNode')
      if (e.pointerType === 'mouse' && el && !el.contains(e.relatedTarget)) trace(root, null)
    }
    root.onfocusin = (e) => {
      const el = e.target.closest('.stNode:focus-visible')
      if (el) trace(root, +el.dataset.id)
    }
    root.onfocusout = () => {
      if (!root.dataset.moved) trace(root, null)
    }
    root.oncontextmenu = (e) => {
      if (e.target.closest('.stNode')) e.preventDefault()
    }
    root.onkeydown = (e) => {
      if (e.key === 'Escape') trace(root, null)
    }
    const gap = () => {
      const [a, b] = pts.values()
      return Math.hypot(a.x - b.x, a.y - b.y)
    }
    view.onpointerdown = (e) => {
      stopCamera()
      const el = e.target.closest('.stNode')
      suppress = false
      delete view.dataset.moved
      cancelHold()
      if (!el || pts.size || e.pointerType !== 'mouse') trace(root, null)
      if (el && !pts.size && e.pointerType === 'touch' && !editing) {
        hold = setTimeout(() => {
          if (!root.isConnected || !pts.has(e.pointerId)) return
          suppress = true
          root.dataset.moved = '1'
          drag = null
          trace(root, +el.dataset.id)
        }, 480)
      }
      pts.set(e.pointerId, e)
      ;(el || view).setPointerCapture(e.pointerId)
      if (pts.size === 1)
        drag = {
          a: e.x,
          b: e.y,
          x,
          y,
          id: editing && el ? +el.dataset.id : null,
        }
      else {
        dist = gap()
        drag = null
        suppress = true
        view.dataset.moved = '1'
      }
    }
    view.onpointermove = (e) => {
      if (!pts.has(e.pointerId)) return
      pts.set(e.pointerId, e)
      if (pts.size === 2) {
        const r = view.getBoundingClientRect(),
          [a, b] = pts.values(),
          d = gap()
        if (dist) scale(d / dist, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top)
        dist = d
        return
      }
      if (!drag) return
      const dx = e.x - drag.a,
        dy = e.y - drag.b
      if (!suppress && Math.hypot(dx, dy) < 5) return
      if (!suppress) {
        cancelHold()
        trace(root, null)
      }
      suppress = true
      view.dataset.moved = '1'
      if (drag.id) {
        if (!drag.start) {
          remember()
          drag.start = pos[drag.id]
          mode = 'Free'
          free = {
            ...free,
            ...pos,
          }
          dock()
        }
        const [a, b] = drag.start
        free[drag.id] = pos[drag.id] = [a + dx / zoom, b + dy / zoom]
        const el = view.querySelector('[data-id="' + drag.id + '"]')
        el.style.left = pos[drag.id][0] + 'px'
        el.style.top = pos[drag.id][1] + 'px'
        mountContent($('#stEdges'), edges())
      } else {
        x = drag.x + dx
        y = drag.y + dy
        transform()
      }
    }
    view.onpointerup = view.onpointercancel = (e) => {
      cancelHold()
      pts.delete(e.pointerId)
      if (drag?.start) persist()
      drag = null
      if (e.type === 'pointercancel') trace(root, null)
    }
    if (!view.dataset.bound) {
      view.dataset.bound = '1'
      view.addEventListener(
        'click',
        (e) => {
          if (view.dataset.moved && e.detail) e.stopPropagation()
        },
        true,
      )
    }
    view.onwheel = (e) => {
      stopCamera()
      e.preventDefault()
      const r = view.getBoundingClientRect()
      scale(Math.exp(-e.deltaY * 0.001), e.x - r.left, e.y - r.top)
    }
  }
  function remember() {
    undo = {
      mode,
      free: {
        ...free,
      },
    }
  }
  function layout(m) {
    remember()
    if (m === 'Free')
      free = {
        ...pos,
        ...free,
      }
    mode = m
    mount()
    persist()
  }
  function open(id) {
    const n = node(id),
      g = source(n),
      { v, target, base, progress, blocked, missing } = n.state
    if (!n.paths.length)
      return show(
        n.name,
        <>
          <p>Restore a pathway containing this milestone first.</p>
          {action(
            'Archived pathways',
            () => {
              Constellations.archives()
            },
            'archive',
          )}
        </>,
      )
    const status = blocked
      ? 'Requires ' + missing.map((p) => p.name).join(' and ')
      : n.reached
        ? 'Achieved'
        : n.first
          ? 'Previously achieved'
          : 'Unlocked'
    const detail = !g ? (
      'Goal removed. Edit to reconnect.'
    ) : n.kind === 'custom' ? (
      ''
    ) : (
      <>
        <h2>
          {goalText(v, TODAY)} <small>of {goalText(target, TODAY)}</small>
        </h2>
        <p>
          {Math.floor(progress * 100)}%{' '}
          {base ? 'from ' + goalText(base, TODAY) + ' to ' + goalText(target, TODAY) : 'of target'}
        </p>
      </>
    )
    show(
      n.name,
      <>
        <div className="stDetail">
          <p>
            {sequence(
              n.paths.map((i, index) => (
                <span
                  style={{
                    color: paths[i][1],
                  }}
                >
                  {index ? ' · ' : ''}
                  {paths[i][0]}
                </span>
              )),
            )}
          </p>
          <strong>{status}</strong>
          {detail}
          <p>{n.note || ''}</p>
          {n.first ? <p>First achieved {fmt(n.first)}</p> : ''}
          {n.due || g?.due ? <p>Target {fmt(n.due || g.due)}</p> : ''}
          {n.kind === 'goal' && g
            ? action(
                'View goal',
                () => {
                  Constellations.goal(id)
                },
                'target',
              )
            : ''}
          {!blocked && n.kind === 'custom'
            ? action(
                n.done ? 'Undo achievement' : 'Mark achieved',
                () => {
                  Constellations.mark(id)
                },
                'check',
                'primary',
              )
            : ''}
          {n.parents.length ? <h3>Connections</h3> : ''}
          {sequence(
            n.parents.map((p) => (
              <button
                onClick={() => {
                  Constellations.open(p.id)
                }}
              >
                {icon(node(p.id).first ? 'check' : 'circle')}
                {node(p.id).name} · {p.hard ? 'Prerequisite' : 'Progression'}
              </button>
            )),
          )}
          {n.archived ? (
            ''
          ) : (
            <>
              <hr />
              {action(
                'Add next milestone',
                () => {
                  Constellations.edit(null, id)
                },
                'git-branch',
              )}
            </>
          )}
        </div>
        {cardFooter(
          n.archived
            ? action(
                'Restore milestone',
                () => {
                  Constellations.archive(id)
                },
                'archive-restore',
                'primary',
              )
            : action(
                'Edit milestone',
                () => {
                  Constellations.edit(id)
                },
                'pencil',
                'primary',
              ),
        )}
      </>,
    )
    modal.className = 'drawer account-settings-drawer'
    cardActions(
      'milestone',
      () => remove(id),
      n.archived
        ? null
        : () => {
            drawer(
              'Archive milestone?',
              <p>
                Hide {n.name} from the map? Its progress and connections will be preserved. You can restore it
                from Archived.
              </p>,
              'Archive milestone',
              () => Constellations.archive(id),
            )
          },
    )
  }
  function edit(id?, parent?) {
    if (paths.length === archivedPaths.size)
      return show(
        'Choose a pathway',
        <>
          <p>Create or restore a pathway before adding a milestone.</p>
          <div className="pvActions">
            {action(
              'New pathway',
              () => {
                Constellations.path()
              },
              'plus',
              'primary',
            )}
            {action(
              'Archived',
              () => {
                Constellations.archives()
              },
              'archive',
            )}
          </div>
        </>,
      )
    const n =
      node(id) ||
      make(
        next,
        '',
        'star',
        parent
          ? node(parent).paths
          : [filter >= 0 ? filter : paths.findIndex((_, i) => !archivedPaths.has(i))],
        parent ? [parent] : [],
      )
    const parents = nodes.filter((a) => a !== n && (!a.archived || n.parents.some((p) => p.id === a.id)))
    const edges = n.parents.map((p) => ({
      ...p,
    }))
    const invalid = new Set([id])
    for (const a of order()) if (a.parents.some((p) => invalid.has(p.id))) invalid.add(a.id)
    const goalCards = sequence(
      Goals.all().map((g, j) => {
        const v = Goals.balance(g),
          pct = Math.max(0, Math.floor((v / g.target) * 100))
        return (
          <label
            className="stGoalCard"
            style={{
              '--gc': Goals.tint(j),
            }}
          >
            <input type="radio" name="goal" defaultValue={j} defaultChecked={g === n.goal} />
            <span>
              <span className="gIdentity">
                {tile(g.icon, Goals.tint(j))}
                <b>{g.name}</b>
                {icon('circle-check')}
              </span>
              <span className="between">
                <strong>{goalText(v, TODAY)}</strong>
                <small>{Number.isFinite(pct) ? pct + '%' : '—'}</small>
              </span>
              <span className="gMeter">
                <i
                  style={{
                    width: `${Math.min(100, pct || 0)}%`,
                  }}
                ></i>
              </span>
              <small>
                {g.archived ? 'Archived · ' : ''}Target {goalText(g.target, TODAY)}
              </small>
            </span>
          </label>
        )
      }),
    )
    drawer(
      id ? 'Edit milestone' : 'New milestone',
      <>
        <div id="stLive"></div>
        {input('Name', 'name', n.name, 'text', {
          required: true,
          maxLength: 45,
          placeholder: 'Your milestone',
        })}
        <div className="stGroup">Icon{iconChoices(n.icon)}</div>
        <div className="stGroup">
          Pathways
          <div className="stChips">
            {sequence(
              paths.map(([name, c], i) =>
                archivedPaths.has(i) ? (
                  ''
                ) : (
                  <label
                    style={{
                      '--ink': c,
                    }}
                  >
                    <input
                      type="checkbox"
                      name="path"
                      defaultValue={i}
                      defaultChecked={n.paths.includes(i)}
                    />
                    <span>
                      {icon('check')}
                      {name}
                    </span>
                  </label>
                ),
              ),
            )}
          </div>
        </div>
        {pick(
          'Track',
          'tracking',
          Object.entries({
            custom: 'Mark manually',
            goal: 'Existing goal',
            create: 'Create constellation goal',
          }),
          n.kind,
        )}
        <div id="stGoal">
          <div className="between">
            Choose a goal
            <div>
              <button type="button" aria-label="Previous goal">
                {icon('chevron-left')}
              </button>
              <button type="button" aria-label="Next goal">
                {icon('chevron-right')}
              </button>
            </div>
          </div>
          <div className="stGoalRail">{goalCards || 'Create a goal in Goals first.'}</div>
        </div>
        <fieldset id="stCreate" hidden disabled>
          <legend>Constellation goal</legend>
          <p>
            Saving this milestone creates a goal with the same name and icon in <b>Goals → Constellations</b>.
            Manage its progress and contributions there.
          </p>
          {Goals.settings({}, true)}
        </fieldset>
        <div className="stGroup">
          <div className="between">
            Connections
            <button type="button" id="stConnect">
              {icon('plus')} Connect
            </button>
          </div>
          <div id="stIncoming"></div>
          <div id="stFind" hidden>
            <input type="search" placeholder="Find a milestone" aria-label="Find a milestone" />
            <div></div>
          </div>
        </div>
        {input('Description (optional)', 'note', n.note || '', 'text', {
          maxLength: 260,
        })}
        {Goals.dateSettings(n)}
      </>,
      'Save milestone',
      () => {
        const updated = draft(true)
        if (!updated.name || !updated.paths.length) throw Error('Enter a name and select a pathway.')
        const { kind, goal } = updated
        if (kind === 'goal' && !goal) throw Error('Choose an existing goal.')
        order([...nodes.filter((a) => a !== n), updated])
        if (edges.some((p) => p.hard && !n.parents.some((q) => q.hard && q.id === p.id)))
          updated.unlocked = false
        if (n.kind !== kind || n.goal !== goal) {
          updated.first = null
          updated.done = false
        }
        const creating = field('tracking').value === 'create'
        Object.assign(n, updated)
        if (!id) {
          nodes.push(n)
          next++
        }
        if (!n.paths.includes(filter)) filter = -1
        done(creating ? 'Milestone and goal saved' : 'Milestone saved', creating ? n : null)
      },
    )
    modal.classList.add('stComposer')
    const form = modal.querySelector('form'),
      rail = $('.stGoalRail'),
      find = $('#stFind')
    function draft(validate = false) {
      const data = new FormData(form),
        d = Object.fromEntries(data)
      const goal =
        d.tracking === 'create'
          ? {
              ...Goals.goalDraft(data, validate),
              entries: [],
              icon: d.icon,
            }
          : d.tracking === 'goal'
            ? Goals.all()[+d.goal]
            : null
      return {
        ...n,
        name: String(d.name).trim(),
        note: d.note,
        icon: d.icon,
        paths: data.getAll('path').map(Number),
        kind: d.tracking === 'custom' ? 'custom' : 'goal',
        goal,
        due: d.tracking !== 'create' && d.dated ? d.date : null,
        parents: edges,
      }
    }
    function sync() {
      const tracking = field('tracking').value,
        creating = tracking === 'create'
      $('#stGoal').hidden = tracking !== 'goal'
      $('#stCreate').hidden = $('#stCreate').disabled = !creating
      Goals.syncSettings(creating)
      form.querySelector('.end button').textContent = creating ? 'Save milestone and goal' : 'Save milestone'
      const item = draft(),
        colors = tint(item),
        kind = item.kind,
        g = creating ? item.goal : source(item)
      const blocked = edges.some(
        (p) =>
          p.hard && !node(p.id).first && (!n.unlocked || !n.parents.some((q) => q.hard && q.id === p.id)),
      )
      const target = g?.target || 1,
        v = !g ? 0 : g.kind === 'custom' ? Number(!!n.done) : Goals.balance(g)
      const base = Math.max(
        0,
        ...edges
          .map((p) => source(node(p.id)))
          .filter((a) => metric(g) && metric(g) === metric(a) && a.target < target)
          .map((a) => a.target),
      )
      const pct = blocked ? 0 : Math.min(1, Math.max(0, (v - base) / (target - base)))
      if (!n.paths.length)
        return show(
          n.name,
          <>
            <p>Restore a pathway containing this milestone first.</p>
            {action(
              'Archived pathways',
              () => {
                Constellations.archives()
              },
              'archive',
            )}
          </>,
        )
      const status = blocked
        ? 'Locked'
        : !g
          ? 'Select a goal'
          : creating && !g.target
            ? 'Set a target'
            : pct >= 1
              ? 'Achieved'
              : kind === 'custom'
                ? 'Unlocked'
                : Number.isFinite(pct) ? Math.floor(pct * 100) + '%' : '—'
      mountContent(
        $('#stLive'),
        <div
          className={pct >= 1 ? 'won' : blocked ? 'locked' : ''}
          style={{
            '--ink': colors[0] || '#aaa',
            '--mix':
              colors.length > 1 ? 'linear-gradient(125deg,' + colors.join(',') + ')' : colors[0] || '#aaa',
            '--arc': `${(pct || 0) * 360}deg`,
          }}
        >
          <span className="stOrb">
            {icon(item.icon)}
            {blocked || pct >= 1 ? <b>{icon(blocked ? 'lock-keyhole' : 'check')}</b> : ''}
          </span>
          <div>
            <strong>{item.name || 'Your milestone'}</strong>
            <small>{status}</small>
          </div>
        </div>,
      )
    }
    function connections() {
      mountContent(
        $('#stIncoming'),
        <>
          {sequence(
            edges.map((p, k) => (
              <div className="stIncoming">
                <div className="stRow">
                  <span>
                    {tile(node(p.id).icon, tint(node(p.id))[0])}
                    {node(p.id).name}
                  </span>
                  <button type="button" data-cut={k} aria-label={`Disconnect ${node(p.id).name}`}>
                    {icon('x')}
                  </button>
                </div>
                <div className="stTypes">
                  {sequence(
                    ['Progression', 'Prerequisite'].map((t, h) => (
                      <button type="button" aria-pressed={!!h === p.hard} data-type={k} data-hard={h}>
                        {t}
                      </button>
                    )),
                  )}
                </div>
              </div>
            )),
          )}
          <small>
            {edges.some((p) => p.hard)
              ? 'All prerequisites must be achieved once.'
              : edges.length
                ? 'Progression shows an order without locking the next step.'
                : 'This milestone stands alone. Connect a previous step to extend its path.'}
          </small>
        </>,
      )
      sync()
    }
    function results() {
      const search = find.querySelector('input').value.toLowerCase()
      mountContent(
        find.querySelector('div'),
        sequence(
          parents
            .filter(
              (a) =>
                !invalid.has(a.id) &&
                !edges.some((p) => p.id === a.id) &&
                a.name.toLowerCase().includes(search),
            )
            .map((a) => (
              <button type="button" data-link={a.id}>
                {tile(a.icon, tint(a)[0])}
                <span>
                  {a.name}
                  <small>{a.paths.map((i) => paths[i][0]).join(' · ')}</small>
                </span>
                {icon('plus')}
              </button>
            )),
        ) || <p>No matching steps available.</p>,
      )
    }
    $('#stConnect').onclick = () => {
      find.hidden = !find.hidden
      if (!find.hidden) {
        results()
        find.querySelector('input').focus()
      }
    }
    find.querySelector('input').oninput = results
    find.querySelector('input').onkeydown = (e) => {
      if (e.key === 'Enter') e.preventDefault()
    }
    find.onclick = (e) => {
      const b = e.target.closest('[data-link]')
      if (b) {
        edges.push({
          id: +b.dataset.link,
          hard: false,
        })
        find.hidden = true
        find.querySelector('input').value = ''
        connections()
      }
    }
    $('#stIncoming').onclick = (e) => {
      const b = e.target.closest('button')
      if (!b) return
      if (b.dataset.cut != null) edges.splice(+b.dataset.cut, 1)
      else edges[b.dataset.type].hard = !!+b.dataset.hard
      connections()
      if (!find.hidden) results()
    }
    $('#stGoal')
      .querySelectorAll('button')
      .forEach(
        (b, i) =>
          (b.onclick = () =>
            rail.scrollBy({
              left: (i ? 1 : -1) * (rail.firstElementChild.offsetWidth + 12),
              behavior: paused ? 'instant' : 'smooth',
            })),
      )
    form.addEventListener('input', (e) => {
      if (e.target.type !== 'search') sync()
    })
    form.addEventListener('change', (e) => {
      if (e.target.tagName === 'SELECT') sync()
    })
    connections()
    const updateFade = () => fadeCards(rail)
    rail.onscroll = updateFade
    const resize = new ResizeObserver(() => {
      if (!rail.isConnected || !modal.open) resize.disconnect()
      else updateFade()
    })
    resize.observe(rail)
    if (n.goal)
      requestAnimationFrame(() => {
        const selected = rail.querySelector(':checked')
        if (selected) rail.scrollLeft = selected.parentElement.offsetLeft - 4
      })
  }
  function remove(id) {
    const n = node(id),
      children = nodes.filter((a) => a.parents.some((p) => p.id === id))
    deleteDrawer(
      'Delete milestone?',
      <>
        <p>Remove {n.name} and its connections? Linked goals and account balances stay unchanged.</p>
        {children.length && n.parents.length ? check('Reconnect neighboring milestones', 'join', false) : ''}
      </>,
      'Delete milestone',
      (d) => {
        for (const c of children) {
          const edge = c.parents.find((p) => p.id === id)
          c.parents = c.parents.filter((p) => p !== edge)
          if (d.join)
            for (const p of n.parents) {
              const old = c.parents.find((q) => q.id === p.id),
                hard = edge.hard && p.hard
              if (old) old.hard ||= hard
              else
                c.parents.push({
                  id: p.id,
                  hard,
                })
            }
        }
        nodes.splice(nodes.indexOf(n), 1)
        done('Milestone deleted')
      },
    )
  }
  return {
    install: installMap,
    busy: () => !!saving,
    uses: (g) => nodes.some((n) => n.goal === g),
    resetLayout,
    zoomBy(f) {
      camera(() => scale(f))
    },
    fitView() {
      camera(fit)
    },
    guide,
    presentation,
    mount,
    open,
    edit,
    remove,
    layout,
    fit,
    scale,
    path,
    goal(id) {
      Goals.open(Goals.all().indexOf(node(id).goal))
    },
    mark(id) {
      const n = node(id)
      n.done = !n.done
      done(n.done ? 'Milestone achieved' : 'Achievement undone')
    },
    archive(id) {
      const n = node(id)
      n.archived = !n.archived
      done(n.archived ? 'Milestone archived' : 'Milestone restored')
    },
    archives,
    archivePath,
    restorePath,
    deletePath,
    back() {
      mode = undo.mode
      free = undo.free
      undo = null
      mount()
      persist()
    },
    toggle() {
      editing = !editing
      render()
    },
    filter(i) {
      filter = i
      render()
    },
  }
})()
export { Constellations }

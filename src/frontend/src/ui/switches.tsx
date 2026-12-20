// Keep the highlight moving even when a range change replaces the entire control.
document.addEventListener(
  'click',
  (e) => {
    if (!(e.target instanceof HTMLElement)) return
    const group = e.target.closest('.ranges,.marketSwitch,.gTabs,.bkSwitch,.sides,.stTypes,#stDock,.dateEnds')
    if (!group || document.body.classList.contains('paused') || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const active = 'button:is(.active,.on,.chosen,[aria-pressed=true])'
    const before = group.querySelector(active),
      clicked = e.target.closest('button')
    if (!before || !clicked || before === clicked) return
    const key = group.id ? '#' + group.id : '.' + group.classList[0],
      index = [...document.querySelectorAll(key)].indexOf(group)
    const rect = before.getBoundingClientRect(),
      root = group.getBoundingClientRect()
    requestAnimationFrame(() => {
      const now = document.querySelectorAll(key)[index],
        after = now?.querySelector<HTMLElement>(active)
      if (!after || before === after || after.textContent !== clicked.textContent) return
      after.style.transition = 'none'
      const b = after.getBoundingClientRect(),
        r = now.getBoundingClientRect()
      if (!b.width) return
      const dx = rect.left - root.left - b.left + r.left,
        dy = rect.top - root.top - b.top + r.top
      const tabs = key === '.gTabs',
        style = getComputedStyle(after)
      after.style.setProperty('--slideColor', tabs ? style.borderBottomColor : style.backgroundColor)
      after.classList.add('glide')
      const a = after.animate(
        [
          {
            transform: `translate(${dx}px,${dy}px) scaleX(${rect.width / b.width})`,
          },
          {
            transform: 'none',
          },
        ],
        {
          duration: 285,
          easing: 'cubic-bezier(.22,.75,.25,1)',
          pseudoElement: '::before',
        },
      )
      a.onfinish = a.oncancel = () => {
        after.classList.remove('glide')
        after.style.removeProperty('transition')
      }
    })
  },
  true,
)

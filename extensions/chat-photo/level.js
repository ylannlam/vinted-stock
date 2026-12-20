// Runs in the extension's isolated world, alongside chat.js.
(() => {
  const visible = el => el?.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const all = (root, selector) => [...root.querySelectorAll(selector)].filter(visible)
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const controls = 'button, [role="button"], [role="combobox"], [aria-haspopup]:not([aria-haspopup="false"]), [tabindex="0"][aria-expanded]'
  const option = '[role="menuitemradio"], [role="menuitem"], [role="option"], [role="radio"], input[type="radio"], label, button, [role="button"]'
  const popup = '[role="menu"], [role="dialog"], [role="listbox"], [role="radiogroup"], [data-radix-popper-content-wrapper], [popover]:popover-open'
  const slider = '[role="slider"], input[type="range"]'
  const editorSelector = '#prompt-textarea[contenteditable="true"], #prompt-textarea [contenteditable="true"], textarea#prompt-textarea, ' +
    'main .ProseMirror[contenteditable="true"], form .ProseMirror[contenteditable="true"], [data-type="unified-composer"] [contenteditable="true"], ' +
    'main [role="textbox"][contenteditable="true"], main form [contenteditable="true"], main form textarea'
  const submit = '[type="submit"], [formaction], [data-testid="send-button"], #composer-submit-button, [aria-label^="Envoyer" i], [aria-label^="Send" i]'
  const verified = new WeakMap()
  const normalize = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-_\s]+/g, ' ').trim()
  function level(text) {
    const names = new Set((normalize(text).match(/\b(?:(?:tres|very|extra) (?:high|elevee?|haute?)|high|elevee?|haute?|medium|moyenne?|moyen|low|faible|standard)\b/g) || []).map(s => {
      if (s.includes(' ')) return 'extra'
      if (/^(high|eleve|haut)/.test(s)) return 'high'
      if (/^(medium|moyen)/.test(s)) return 'medium'
      if (/^(low|faible)/.test(s)) return 'low'
      return 'other'
    }))
    return names.size === 1 ? [...names][0] : null
  }
  function labels(el) {
    const labelled = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.innerText)
    return [el.getAttribute('aria-valuetext'), el.getAttribute('aria-label'), ...labelled,
      el.title, ...(el.labels ? [...el.labels].map(l => l.innerText) : []),
      ...(el.innerText || '').split('\n'), el.value, el.getAttribute('data-value')].filter(Boolean)
  }
  function elementLevel(el) {
    const direct = labels(el).map(level).find(Boolean)
    if (direct) return direct
    // Some compact rows put the level in one span and the model name in an adjacent span.
    return all(el, 'span, strong, small').filter(s => !s.childElementCount).map(s => level(s.innerText)).find(Boolean)
  }
  async function until(fn, timeout) {
    const end = Date.now() + timeout
    do { const value = fn(); if (value) return value; await wait(70) } while (Date.now() < end)
    return fn()
  }
  function liveEditor(editor) {
    if (!editor || window !== window.top || location.origin !== 'https://chatgpt.com' ||
        !/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i.test(location.pathname)) return null
    const usable = el => visible(el) && !el.disabled && !el.readOnly && !el.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]')
    if (editor.matches(editorSelector) && usable(editor)) return editor
    return all(document, editorSelector).find(usable)
  }
  function opener(input) {
    const editor = liveEditor(input)
    if (!editor) return null
    const form = editor.closest('form')
    const holder = editor.closest('[data-type="unified-composer"], [data-testid="composer-container"], [data-testid="composer"]')
    const root = holder?.contains(form) ? holder : form || holder || editor.closest('#thread-bottom-container, main')
    if (!root) return null
    const buttons = region => all(region, controls).filter(el => !el.matches(submit) && !el.closest(popup) && !el.disabled && el.getAttribute('aria-disabled') !== 'true')
    const meaning = /thinking (time|level|effort)|reasoning (level|effort)|(?:niveau|temps|effort) de (?:reflexion|raisonnement)|^reflexion$|^thinking$/
    const semantic = el => labels(el).some(s => meaning.test(normalize(s))) || /(?:reasoning|thinking)[-_](?:level|effort|time)/.test(el.getAttribute('data-testid') || '')
    const shortLevel = /^(?:(?:tres|very|extra) (?:high|elevee?|haute?)|high|elevee?|haute?|medium|moyenne?|moyen|low|faible|standard)$/
    const labelledLevel = el => labels(el).some(s => shortLevel.test(normalize(s))) ||
      all(el, 'span, strong').some(s => !s.childElementCount && shortLevel.test(normalize(s.innerText)))
    const local = buttons(root)
    const inForm = local.find(semantic) || local.find(labelledLevel)
    if (inForm) return inForm
    // The effort toolbar can be a sibling of the writing form. Only consider an identified,
    // nearby effort control. Other buttons in the sidebar and page header belong to different UIs.
    const rect = root.getBoundingClientRect()
    const adjacent = el => {
      if (!semantic(el) && !(el.matches('[aria-haspopup], [aria-expanded]') && labelledLevel(el))) return false
      const box = el.getBoundingClientRect()
      return box.bottom >= rect.top - 100 && box.top <= rect.bottom + 100 && box.right >= rect.left - 100 && box.left <= rect.right + 100
    }
    for (let region = root.parentElement; region && region !== document.body; region = region.parentElement) {
      if (!region.matches('#thread-bottom-container, [data-testid="composer-container"], main')) continue
      const nearby = buttons(region).filter(adjacent)
      if (nearby.length) return nearby.length === 1 ? nearby[0] : null
    }
    return null
  }
  function confirmed(mode, editor) {
    const trigger = opener(editor)
    if (!trigger) return false
    const displayed = elementLevel(trigger)
    if (displayed) return displayed === mode
    const proof = verified.get(trigger) || verified.get(liveEditor(editor))
    return !!proof && proof.mode === mode && proof.label === labels(trigger).join('\n')
  }
  // Only an identified level control may be activated. An untyped form button
  // has submit as its native default action; suppress that action for this click.
  function activate(el) {
    if (!visible(el) || el.disabled || el.closest(submit) || el.getAttribute('aria-disabled') === 'true') return false
    const implicit = el.tagName === 'BUTTON' && el.form && !el.hasAttribute('type')
    if (el.tagName === 'BUTTON' && el.form && el.type === 'submit' && !implicit) return false
    if (implicit) el.setAttribute('type', 'button')
    try {
      const event = {bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0}
      el.dispatchEvent(new PointerEvent('pointerdown', {...event, buttons: 1}))
      el.dispatchEvent(new PointerEvent('pointerup', {...event, buttons: 0}))
      el.click()
      return true
    } finally { if (implicit && el.getAttribute('type') === 'button') el.removeAttribute('type') }
  }
  function selected(el) {
    return el.matches(':checked, [aria-checked="true"], [aria-selected="true"], [aria-pressed="true"], [data-state="checked"], [data-selected="true"]') ||
      (el.tagName === 'LABEL' && el.control?.checked)
  }
  function sliderNumber(el) {
    const value = el.matches('input') ? el.value : el.getAttribute('aria-valuenow')
    return value == null || value === '' ? NaN : Number(value)
  }
  async function setSlider(el, mode, read) {
    const native = el.matches('input[type="range"]')
    const initial = sliderNumber(el)
    if (!Number.isFinite(initial)) return false
    const min = Number(el.getAttribute(native ? 'min' : 'aria-valuemin') ?? 0)
    const max = Number(el.getAttribute(native ? 'max' : 'aria-valuemax') ?? 100)
    const step = Number(el.getAttribute('step') || 1)
    function set(value) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(value))
      el.dispatchEvent(new Event('input', {bubbles: true}))
      el.dispatchEvent(new Event('change', {bubbles: true}))
    }
    function key(k) {
      const options = {key: k, code: k, bubbles: true, cancelable: true}
      el.dispatchEvent(new KeyboardEvent('keydown', options))
      el.dispatchEvent(new KeyboardEvent('keyup', options))
    }
    el.focus({preventScroll: true})
    // Read the displayed label after every step: numeric positions alone do not identify a level.
    if (native) {
      const tick = [...(el.list?.options || [])].find(o => level(o.label) === mode)
      set(tick ? Number(tick.value) : max)
    }
    else key('End')
    for (let turn = 0; turn < 12 && visible(el); turn++) {
      await wait(100)
      if (read() === mode) return true
      const at = sliderNumber(el)
      if (!Number.isFinite(at) || at <= min) break
      if (native) set(Math.max(min, at - step))
      else { key('ArrowDown'); await wait(60) }
      if (read() === mode) return true
      if (at === sliderNumber(el) && !native) {
        key('ArrowLeft')
        await wait(60)
      }
      if (read() === mode) return true
      if (at === sliderNumber(el)) break
    }
    // Some horizontal sliders implement only Left and Right, with no Home/End
    // handling. Scan upward from the reachable position and verify each visible label.
    if (!native) {
      for (let i = 0; i < 12 && visible(el); i++) {
        if (read() === mode) return true
        const at = sliderNumber(el)
        if (!Number.isFinite(at) || at >= max) break
        key('ArrowRight')
        await wait(80)
        if (at === sliderNumber(el)) { key('ArrowUp'); await wait(60) }
        if (at === sliderNumber(el)) break
      }
      if (visible(el) && read() === mode) return true
    }
    if (visible(el)) {
      if (native) set(initial)
      else {
        for (let i = 0; i < 16 && sliderNumber(el) !== initial; i++) {
          const at = sliderNumber(el)
          key(at < initial ? 'ArrowUp' : 'ArrowDown')
          await wait(30)
          if (at === sliderNumber(el)) { key(at < initial ? 'ArrowRight' : 'ArrowLeft'); await wait(50) }
          if (at === sliderNumber(el)) break
        }
      }
    }
    return false
  }
  // ChatGPT « Work » (12/12/2026, abonnement Plus) : one button « Sélectionner le modèle ChatGPT » opens a menu
  // with the model list and a five-step « Puissance » control. Stock Vinted uses GPT-6 Luna at the step chosen on
  // the site (15/12/2026): « Moyen » (2 sur 5) or « Élevé » (3 sur 5). « Rapide » stays off (higher consumption).
  // 20/12/2026: « Chat » and « Work » are merged into one page. The list still says « GPT-6 Luna », but the closed
  // button now says « 6 Luna ». Both names are the same model; « 6 » alone (Instantané) is another one.
  const workModel = name => /^(?:gpt )?6 luna$/.test(normalize(name))
  const workTargets = {medium: {levels: ['moyen', 'medium'], step: 2, name: 'Moyen'}, high: {levels: ['eleve', 'high'], step: 3, name: 'Élevé'},
    extra: {levels: ['tres eleve', 'very high', 'extra high'], step: 4, name: 'Très élevé'}}
  const workLabel = /^(?:selectionner le modele|select (?:a |the )?model)\b/
  function workTrigger(editor) {
    const edit = liveEditor(editor)
    if (!edit) return null
    const root = edit.closest('form, [data-type="unified-composer"], [data-testid="composer-container"], [data-testid="composer"]') || edit.closest('main')
    return root && all(root, 'button[aria-haspopup="menu"]').find(b => workLabel.test(normalize(b.getAttribute('aria-label')))) || null
  }
  // The closed button shows the model, then the current step in a visually hidden span; other steps are aria-hidden.
  function workState(trigger) {
    const names = [...trigger.querySelectorAll('*')].filter(e => !e.childElementCount && e.textContent.trim() && !e.closest('[aria-hidden="true"]'))
      .map(e => e.textContent.trim())
    return {model: names[0] || '', level: normalize(names[1])}
  }
  const workConfirmed = (editor, mode) => {
    const trigger = workTrigger(editor), target = workTargets[mode]
    if (!target || !trigger || trigger.matches('[aria-expanded="true"]')) return false
    const state = workState(trigger)
    return workModel(state.model) && target.levels.includes(state.level)
  }
  function workActual(editor) {
    const trigger = workTrigger(editor)
    if (!trigger) return null
    const state = workState(trigger)
    if (!workModel(state.model)) return 'other'
    return {minimal: 'low', moyen: 'medium', medium: 'medium', eleve: 'high', high: 'high', 'tres eleve': 'extra'}[state.level] || 'other'
  }
  async function selectWork(mode, editor) {
    const target = workTargets[mode]
    const stopped = (code, control = 'none') => Object.assign(Error('GPT-6 Luna « ' + (target?.name || mode) + ' » n’est pas confirmé dans ChatGPT Work.'), {code, control})
    if (!target) throw stopped('level_unknown')
    const workLevels = target.levels, workStep = target.step
    // The closed button cannot tell « Par défaut » from GPT-6 Luna: always open the menu and pick Luna explicitly.
    const trigger = workTrigger(editor)
    if (!trigger) throw stopped('control_missing')
    const menuOf = () => all(document, '[role="menu"]').find(m => m.querySelector('[data-reasoning-slider], [data-model-picker-view-toggle], [role="menuitemradio"]'))
    const shown = el => visible(el) && !el.closest('[aria-hidden="true"]')
    const close = async () => {
      const menu = menuOf()
      if (!menu) return
      menu.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape', bubbles: true, cancelable: true}))
      if (!await until(() => !menuOf(), 800) && visible(trigger)) activate(trigger)
      await until(() => !menuOf(), 800)
    }
    try {
      if (!menuOf() && !activate(trigger)) throw stopped('menu_missing')
      let menu = await until(menuOf, 2400)
      if (!menu) throw stopped('menu_missing')
      // 1. The model: open the list in the same menu, then choose GPT-6 Luna explicitly (« Par défaut » can change model).
      const luna = () => [...(menuOf()?.querySelectorAll('[role="menuitemradio"]') || [])].find(r =>
        workModel([...r.querySelectorAll('*')].find(e => !e.childElementCount && e.textContent.trim())?.textContent))
      if (luna()?.getAttribute('aria-checked') !== 'true') {
        const picker = menu.querySelector('[role="menuitem"][data-model-picker-view-toggle]')
        if (!picker || !shown(picker) || !activate(picker)) throw stopped('choice_missing', 'choice')
        const option = await until(() => shown(luna()) && luna(), 2000)
        if (!option || !activate(option)) throw stopped('choice_missing', 'choice')
        if (!await until(() => luna()?.getAttribute('aria-checked') === 'true', 2000)) throw stopped('value_unchanged', 'choice')
      }
      menu = await until(menuOf, 1500)
      if (!menu) {
        if (!activate(trigger) || !(menu = await until(menuOf, 2400))) throw stopped('menu_missing')
      }
      // 2. « Rapide » consumes more: switch it off if it is on.
      const fast = () => menuOf()?.querySelector('[role="menuitemcheckbox"][aria-label="Rapide" i], [role="menuitemcheckbox"][aria-label="Fast" i]')
      if (fast()?.getAttribute('aria-checked') === 'true') {
        activate(fast())
        if (!await until(() => fast() && fast().getAttribute('aria-checked') === 'false', 1500)) throw stopped('value_unchanged', 'choice')
      }
      // 3. The power step: the row takes Left/Right; its status reads « Moyen, 2 sur 5. ».
      const power = await until(() => {const row = menuOf()?.querySelector('[role="menuitem"][data-reasoning-slider]'); return shown(row) && row}, 2000)
      if (!power) throw stopped('control_missing', 'slider')
      const statusText = () => normalize(menuOf()?.querySelector('[role="status"]')?.textContent)
      const status = () => statusText().split(',')[0]
      const position = () => Number(statusText().match(/(\d+) (?:sur|of|\/) \d+/)?.[1]) || 0
      power.focus({preventScroll: true})
      // Move one step at a time toward « 2 sur 5 », reading the label after each step.
      for (let i = 0; i < 10 && !workLevels.includes(status()); i++) {
        const at = position(), key = at && at < workStep ? 'ArrowRight' : 'ArrowLeft'
        power.dispatchEvent(new KeyboardEvent('keydown', {key, code: key, bubbles: true, cancelable: true}))
        await wait(150)
        // Without a readable position: go down to the first step, then up.
        if (!at && status() === 'minimal') {
          power.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true}))
          await wait(150)
        }
      }
      if (!workLevels.includes(status())) throw stopped('value_unchanged', 'slider')
    } finally { await close() }
    if (!await until(() => workConfirmed(editor, mode), 1500)) throw stopped('value_unchanged', 'slider')
    return true
  }
  async function select(mode, editor) {
    if (!['extra', 'high', 'medium'].includes(mode)) throw Error('Niveau de réflexion inconnu.')
    if (workTrigger(editor)) return selectWork(mode, editor)
    const stopped = (code, control = 'none') => Object.assign(Error('Le niveau de réflexion demandé n’est pas confirmé.'), {code, control})
    if (confirmed(mode, editor)) return true
    const trigger = opener(editor)
    if (!trigger) throw stopped('control_missing')
    const before = new Set(all(document, option + ', ' + slider + ', ' + popup))
    if (!activate(trigger)) throw stopped('menu_missing')
    function belongs(el) {
      if (trigger.contains(el) || el.closest(submit)) return false
      const owners = (trigger.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean)
      return owners.some(id => document.getElementById(id)?.contains(el)) || !before.has(el)
    }
    const choices = () => all(document, option).filter(belongs)
    const readSlider = el => {
      const menu = el.closest(popup) || el.parentElement?.parentElement
      const value = level(el.getAttribute('aria-valuetext')) || (el.list && level([...el.list.options].find(o => o.value === el.value)?.label))
      if (value) return value
      const selectedChoice = choices().find(c => selected(c) && elementLevel(c))
      if (selectedChoice) return elementLevel(selectedChoice)
      const displays = menu ? all(menu, 'output, h1, h2, h3, [role="heading"], strong, span, div, p').filter(t =>
        !t.childElementCount && !t.closest(option + ', [role="slider"]') && !trigger.contains(t)) : []
      const displayed = new Set(displays.map(t => level(t.innerText)).filter(Boolean))
      return displayed.size === 1 ? [...displayed][0] : elementLevel(trigger)
    }
    const target = await until(() => choices().find(c => elementLevel(c) === mode) || all(document, slider).find(belongs), 2400)
    const menuOpened = !!target || trigger.matches('[aria-expanded="true"], [data-state="open"]') ||
      all(document, popup).some(belongs) || choices().length > 0
    let proof = false
    if (target?.matches(slider)) proof = await setSlider(target, mode, () => readSlider(target))
    else if (target && activate(target)) {
      proof = !!await until(() => elementLevel(opener(editor) || trigger) === mode || choices().some(c => selected(c) && elementLevel(c) === mode), 1200)
    }
    if (visible(trigger) && (trigger.matches('[aria-expanded="true"], [data-state="open"]') ||
        (target && visible(target) && belongs(target)))) activate(trigger)
    const currentTrigger = opener(editor)
    if (proof && currentTrigger && !elementLevel(currentTrigger)) {
      const evidence = {mode, label: labels(currentTrigger).join('\n')}
      verified.set(currentTrigger, evidence)
      verified.set(liveEditor(editor), evidence)
    }
    if (!await until(() => confirmed(mode, editor), 1000)) {
      if (target) throw stopped('value_unchanged', target.matches(slider) ? 'slider' : 'choice')
      throw stopped(menuOpened ? 'choice_missing' : 'menu_missing')
    }
    return true
  }
  const actual = editor => {
    const work = workActual(editor)
    if (work) return work
    const trigger = opener(editor);return (trigger && elementLevel(trigger)) || 'unknown'
  }
  const anyConfirmed = (mode, editor) => workTrigger(editor) ? workConfirmed(editor, mode) : confirmed(mode, editor)
  const work = editor => !!workTrigger(editor)
  globalThis.stockVintedPhotoLevel = Object.freeze({select, confirmed: anyConfirmed, actual, work})
})()

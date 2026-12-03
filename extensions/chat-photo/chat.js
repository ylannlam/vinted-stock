// Isolated content script. A job belongs to the new tab created by the extension.
// The worker will not release a job or its images to an unrelated ChatGPT tab.
(() => {
  const editorSelector = '#prompt-textarea, main [role="textbox"][contenteditable="true"], main form textarea'
  const sendSelector = 'button[data-testid="send-button"], button[aria-label="Envoyer"], button[aria-label="Envoyer le prompt"], button[aria-label="Send prompt"], button#composer-submit-button:not([data-testid*="stop"]):not([data-testid*="speech"]):not([data-testid*="voice"])'
  const mediaTypes = {jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif'}
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const visible = el => el?.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const selectVisible = (root, selector) => [...root.querySelectorAll(selector)].filter(visible)
  const normalize = value => String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const newChat = () => location.origin === 'https://chatgpt.com' && /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i.test(location.pathname)
  const editor = () => selectVisible(document, editorSelector).find(el =>
    (el.isContentEditable || el.tagName === 'TEXTAREA') && !el.disabled && !el.readOnly && el.getAttribute('aria-disabled') !== 'true')

  async function message(action, fields = {}) {
    const response = await chrome.runtime.sendMessage({type: 'chat', action, ...fields})
    if (!response?.ok) throw Error(response?.error || 'Le transfert depuis Stock Vinted a été interrompu.')
    return response.value
  }

  function composer() {
    const edit = newChat() && editor()
    if (!edit) throw Error('Rouvre la préparation dans un nouveau chat.')
    const root = edit.closest('form, [data-type="unified-composer"]') || edit.closest('main')
    if (!root) throw Error('La zone de message ChatGPT est indisponible.')
    return {edit, root}
  }

  const textOf = el => el.value ?? el.innerText ?? ''
  function labels(el) {
    return [el.getAttribute('aria-label'), el.title, el.innerText, ...[...el.querySelectorAll('span')].filter(visible).map(s => s.innerText)]
      .filter(Boolean).map(normalize)
  }
  const controls = 'button:not([type="submit"]), [role="button"]'
  const levels = {extra: /^(?:tres elevee?|extra[ -]?high)$/, high: /^(?:elevee?|high)$/}
  const anyLevel = /^(?:tres elevee?|extra[ -]?high|high|elevee?|low|faible|medium|moyenne?|standard|light|extended|thinking|reflexion)$/
  const hasLabel = (el, pattern) => labels(el).some(s => pattern.test(s))
  const safeClick = el => {
    // Buttons default to submitting their containing form unless explicitly typed.
    if (el?.disabled || el?.getAttribute('aria-disabled') === 'true' || el?.matches(sendSelector) ||
        (el?.tagName === 'BUTTON' && el.form && el.type === 'submit')) return false
    el.click()
    return true
  }
  async function until(fn, timeout, delay = 150) {
    const end = Date.now() + timeout
    for (;;) {
      const value = fn()
      if (value) return value
      if (Date.now() >= end) return null
      await wait(delay)
    }
  }

  async function standardChat() {
    const tabs = selectVisible(document, 'button, [role="tab"]')
    const work = tabs.find(el => hasLabel(el, /^(?:work|travail)$/))
    const chat = tabs.find(el => hasLabel(el, /^chat$/))
    if (!work || !chat) return
    const selected = el => el.matches('[aria-selected="true"], [aria-pressed="true"], [data-state="active"]')
    if (selected(work) && !safeClick(chat)) throw Error('Choisis Chat en haut de cet onglet pour préparer cet article.')
    if (selected(work) && !await until(() => !selected(work), 2000)) throw Error('Choisis Chat en haut de cet onglet pour préparer cet article.')
  }

  async function sliderLevel(slider, desired, opener) {
    const min = Number(slider.getAttribute('aria-valuemin') ?? slider.min ?? 0)
    const max = Number(slider.getAttribute('aria-valuemax') ?? slider.max ?? NaN)
    const step = Number(slider.getAttribute('step') || 1)
    const steps = (max - min) / step
    if (!Number.isInteger(steps) || steps < 1 || steps > 12) return false
    const native = slider.matches('input[type="range"]')
    const initial = Number(native ? slider.value : slider.getAttribute('aria-valuenow'))
    function move(index) {
      if (native) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, String(min + index * step))
        slider.dispatchEvent(new Event('input', {bubbles: true}))
        slider.dispatchEvent(new Event('change', {bubbles: true}))
      } else {
        slider.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, cancelable: true, key: index === 0 ? 'Home' : 'ArrowRight'}))
      }
    }
    for (let i = 0; i <= steps && visible(slider); i++) {
      move(i)
      await wait(100)
      if (desired.test(normalize(slider.getAttribute('aria-valuetext'))) || hasLabel(opener, desired)) return true
    }
    // Restore the original position if ChatGPT did not expose identifiable labels.
    const restore = (initial - min) / step
    if (visible(slider) && Number.isInteger(restore) && restore >= 0 && restore <= steps) {
      if (native) move(restore)
      else for (let i = 0; i <= restore; i++) move(i)
    }
    return false
  }

  async function selectLevel(mode) {
    const desired = levels[mode]
    const buttons = () => selectVisible(composer().root, controls)
    const confirmed = () => buttons().some(el => hasLabel(el, desired))
    if (confirmed()) return true
    const opener = buttons().find(el => hasLabel(el, anyLevel) || labels(el).some(s => /thinking (time|effort)|(?:temps|niveau) de reflexion/.test(s)))
    if (!opener || !safeClick(opener)) return false
    const choice = await until(() => {
      const options = selectVisible(document, '[role="menuitemradio"], [role="menuitem"], [role="radio"], [role="option"], [role="menu"] button, [role="listbox"] button')
      return options.find(el => hasLabel(el, desired)) || selectVisible(document, '[role="slider"], input[type="range"]')[0]
    }, 1400)
    if (choice?.matches('[role="slider"], input[type="range"]')) {
      await sliderLevel(choice, desired, opener)
    } else if (choice) {
      safeClick(choice)
    }
    if (opener.matches('[aria-expanded="true"], [data-state="open"]')) safeClick(opener)
    return Boolean(await until(confirmed, 1500))
  }

  const fileLabel = /\b\d{2,3}-(?:fond|robe)\.(?:png|jpe?g|gif|webp)\b/i
  const filePreview = '[data-testid*="file-thumbnail"], [data-testid*="attachment-thumbnail"], [data-testid="composer-file-preview"], img[src^="blob:"], img[src*="/estuary/content"]'
  function attachments(root) {
    const named = new Set()
    // Walk in DOM order even when some previews expose names through text and others
    // through accessibility labels. Text from the prompt must never count as a file.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE && node.matches('textarea, input, [contenteditable="true"], [role="textbox"], script, style, [hidden]')) return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_ACCEPT
      },
    })
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement
      const label = node.nodeType === Node.TEXT_NODE ? node.nodeValue : [element.title, element.alt, element.getAttribute('aria-label')].join(' ')
      const name = label?.match(fileLabel)?.[0]
      if (name && visible(element)) named.add(name.toLowerCase())
    }
    const previews = selectVisible(root, filePreview)
    const count = previews.filter(el => !previews.some(other => other !== el && other.contains(el))).length
    const removers = selectVisible(root, 'button').filter(el => /remove (?:file|image|attachment)|(?:supprimer|retirer) (?:le fichier|l.image|la piece|la photo)/.test(normalize(
      [el.title, el.getAttribute('aria-label'), el.getAttribute('data-testid')?.replaceAll('-', ' ')].join(' '))))
    const busy = selectVisible(root, '[role="progressbar"], [aria-busy="true"], [data-testid*="uploading"]').length > 0
    return {count: Math.max(count, removers.length, named.size), names: [...named], busy}
  }
  function expectedFiles(snapshot, names) {
    // Some ChatGPT versions display unnamed thumbnails. Sequential insertions must each
    // add exactly one thumbnail; whenever names are available, verify their order too.
    let previous = -1
    for (const name of snapshot.names) {
      const index = names.indexOf(name)
      if (index <= previous) return false
      previous = index
    }
    return snapshot.count === names.length && !snapshot.busy
  }
  function emptyWithFiles(names) {
    const {edit, root} = composer()
    if (textOf(edit).trim() || !expectedFiles(attachments(root), names)) {
      throw Error('Le contenu de cet onglet a changé. Vérifie le brouillon avant de reprendre.')
    }
    return {edit, root}
  }
  function attach(edit, root, file) {
    const transfer = new DataTransfer()
    transfer.items.add(file)
    const accepts = el => !el.disabled && !el.hasAttribute('capture') && (!el.accept || /image|\.(?:jpe?g|png|gif|webp)/i.test(el.accept))
    const local = [...root.querySelectorAll('input[type="file"]')].filter(accepts)
    const outside = [...document.querySelectorAll('input[type="file"]')].filter(accepts)
    const target = local.find(el => el.multiple) || local[0] ||
      outside.find(el => /(?:file|photo)-?upload|upload-?(?:file|photo)/i.test([el.id, el.getAttribute('data-testid')].join(' '))) ||
      (outside.length === 1 && (outside[0].multiple || /image|\.(?:jpe?g|png|gif|webp)/i.test(outside[0].accept)) ? outside[0] : null)
    if (target) {
      target.files = transfer.files
      target.dispatchEvent(new Event('input', {bubbles: true}))
      target.dispatchEvent(new Event('change', {bubbles: true}))
    } else {
      for (const type of ['dragenter', 'dragover', 'drop']) {
        edit.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: transfer}))
      }
    }
  }

  function makeFile(raw, index) {
    if (!Object.hasOwn(mediaTypes, raw?.ext) || typeof raw.base64 !== 'string' || !raw.base64.length || raw.base64.length > 27962028) {
      throw Error('Format ou taille de photo incompatible.')
    }
    let bytes
    if (typeof Uint8Array.fromBase64 === 'function') bytes = Uint8Array.fromBase64(raw.base64)
    else {
      const binary = atob(raw.base64)
      bytes = new Uint8Array(binary.length)
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
    }
    if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw Error('La photo est vide ou dépasse 20 Mo.')
    return new File([bytes], String(index + 1).padStart(2, '0') + (index ? '-robe.' : '-fond.') + raw.ext, {type: mediaTypes[raw.ext]})
  }
  function writePrompt(edit, prompt) {
    if (edit.tagName === 'TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(edit, prompt)
    } else {
      edit.focus({preventScroll: true})
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', prompt)
      // Rich text editors such as ProseMirror consume paste events in their own model.
      edit.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData}))
      if (textOf(edit).trim()) return
      if (edit.contains(document.activeElement) && document.execCommand('insertText', false, prompt) && textOf(edit).trim()) return
      edit.innerText = prompt
    }
    edit.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertFromPaste', data: prompt}))
  }
  const promptText = value => value.replace(/\r\n?/g, '\n').replace(/\n(?:[ \t]*\n)+/g, '\n').trim()

  async function start() {
    if (window !== window.top || !newChat()) return
    // Only observe the ordinary composer, including when a user signs in by hand.
    // No challenge, login or CAPTCHA elements are read or operated on.
    if (!editor()) await new Promise(resolve => {
      const observer = new MutationObserver(() => {
        if (!newChat() || editor()) {observer.disconnect(); resolve()}
      })
      observer.observe(document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ['contenteditable', 'hidden', 'style', 'class', 'disabled']})
    })
    if (!newChat() || !editor()) return
    const job = await message('claim')
    if (!job) return
    let touched = false
    try {
      if (!levels[job.mode] || !Number.isInteger(job.count) || job.count < 2 || job.count > 200 || !job.prompt?.trim()) throw Error('Fiche photo incomplète.')
      emptyWithFiles([])
      await standardChat()
      emptyWithFiles([])
      const levelConfirmed = await selectLevel(job.mode)
      const names = []
      for (let index = 0; index < job.count; index++) {
        await message('progress', {state: 'running', text: 'Ajout de la photo ' + (index + 1) + ' sur ' + job.count + '.'})
        const file = makeFile(await message('photo', {index}), index)
        const {edit, root} = emptyWithFiles(names)
        touched = true
        attach(edit, root, file)
        names.push(file.name)
        const loaded = await until(() => expectedFiles(attachments(composer().root), names), 60000, 250)
        if (!loaded) throw Error('ChatGPT n’a pas confirmé le chargement de ' + file.name + '. Vérifie les pièces jointes dans cet onglet.')
      }
      const {edit} = emptyWithFiles(names)
      writePrompt(edit, job.prompt)
      const ready = await until(() => {
        const {edit, root} = composer()
        return promptText(textOf(edit)) === promptText(job.prompt) && expectedFiles(attachments(root), names) &&
          selectVisible(root, sendSelector).some(button => !button.disabled && button.getAttribute('aria-disabled') !== 'true')
      }, 15000, 250)
      if (!ready) throw Error('Vérifie le prompt, les photos et le bouton Envoyer dans cet onglet.')
      const correctMode = levelConfirmed && selectVisible(composer().root, controls).some(el => hasLabel(el, levels[job.mode]))
      const level = job.mode === 'extra' ? 'Très élevé / Extra High' : 'Élevé / High'
      const text = correctMode ? 'Brouillon prêt. Clique sur Envoyer dans ChatGPT.' : 'Photos et prompt prêts. Sélectionne « ' + level + ' », puis clique sur Envoyer dans ChatGPT.'
      await message('progress', {state: 'prepared', text})
    } catch (error) {
      await message('progress', {state: touched ? 'check' : 'error', text: String(error.message || 'Préparation interrompue.').slice(0, 500)})
    }
  }
  start().catch(() => {}) // The source tab or the extension may have been closed.
})()

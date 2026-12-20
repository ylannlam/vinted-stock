// Isolated content script. A job belongs to the new tab created by the extension.
// The worker will not release a job or its images to an unrelated ChatGPT tab.
(() => {
  const editorSelectors = [
    '#prompt-textarea[contenteditable="true"], #prompt-textarea [contenteditable="true"]',
    'main .ProseMirror[contenteditable="true"], form .ProseMirror[contenteditable="true"], [data-type="unified-composer"] [contenteditable="true"]',
    'main [role="textbox"][contenteditable="true"], main form [contenteditable="true"]',
    'textarea#prompt-textarea, main form textarea',
  ]
  const sendSelector = 'button[data-testid="send-button"], button[aria-label="Envoyer" i], button[aria-label="Envoyer le prompt" i], button[aria-label="Envoyer le message" i], button[aria-label="Envoyer la requête" i], button[aria-label="Send" i], button[aria-label="Send message" i], button[aria-label="Send prompt" i], button#composer-submit-button:not([data-testid*="stop"]):not([data-testid*="speech"]):not([data-testid*="voice"])'
  const mediaTypes = {jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif'}
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const visible = el => el?.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const selectVisible = (root, selector) => [...root.querySelectorAll(selector)].filter(visible)
  const normalize = value => String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const newChat = () => location.origin === 'https://chatgpt.com' && /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i.test(location.pathname)
  function editor() {
    for (const selector of editorSelectors) {
      const edit = selectVisible(document, selector).find(el => {
        const bounds = el.getBoundingClientRect()
        return (el.isContentEditable || el.tagName === 'TEXTAREA') && !el.disabled && !el.readOnly &&
          !el.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]') &&
          bounds.width > 2 && bounds.height > 2 && getComputedStyle(el).opacity !== '0'
      })
      if (edit) return edit
    }
  }

  async function message(action, fields = {}) {
    const response = await chrome.runtime.sendMessage({type: 'chat', action, ...fields})
    if (!response?.ok) {
      const text = response?.error || 'Le transfert depuis Stock Vinted a été interrompu.'
      // A refusal (price, size, listing already handled) is final; a slow or interrupted reading is worth another try.
      throw Object.assign(Error(text), {final: !!response?.error && !/temps|indisponible|inaccessible|interromp|fetch|réseau|network/i.test(text)})
    }
    return response.value
  }
  // Diagnostics must not delay uploads or a confirmed click. The worker accepts
  // only enumerated codes, bounded counters and booleans from the assigned tab.
  function diagnose(step, outcome, details = {}) {
    void message('diagnostic', {step, outcome, details}).catch(() => {})
  }
  const count = n => Math.min(200, Math.max(0, n))
  const levelFailures = new Set(['control_missing', 'menu_missing', 'choice_missing', 'value_unchanged', 'level_unknown'])
  async function setEffort(mode, edit) {
    const effort = globalThis.stockVintedPhotoLevel
    const read = () => {
      try { return effort?.actual?.(edit) || 'unknown' } catch { return 'unknown' }
    }
    diagnose('level', 'start', {requested: mode, actual: read()})
    try {
      if (!effort) throw Error()
      await effort.select(mode, edit)
      diagnose('level', 'ok', {requested: mode, actual: read(), match: true})
    } catch (error) {
      const control = ['slider', 'choice'].includes(error?.control) ? error.control : 'none'
      diagnose('level', 'blocked', {requested: mode, actual: read(), match: false, control, reason: levelFailures.has(error?.code) ? error.code : 'level_unknown'})
    }
  }

  function composer() {
    const edit = newChat() && editor()
    if (!edit) throw Error('Rouvre la préparation dans un nouveau chat.')
    const form = edit.closest('form')
    const holder = edit.closest('[data-type="unified-composer"], [data-testid="composer-container"], [data-testid="composer"]')
    const root = holder?.contains(form) ? holder : form || holder || edit.closest('#thread-bottom-container, main')
    if (!root) throw Error('La zone de message ChatGPT est indisponible.')
    return {edit, root}
  }

  const textOf = el => el.value ?? el.innerText ?? ''
  function labels(el) {
    return [el.getAttribute('aria-label'), el.title, el.innerText, ...[...el.querySelectorAll('span')].filter(visible).map(s => s.innerText)]
      .filter(Boolean).map(normalize)
  }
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
    // Since 12/12/2026 (ChatGPT Plus) the robes are generated in « Work », with GPT-6 Luna (see level.js).
    if (!selected(work) && !safeClick(work)) throw Error('Choisis Work en haut de cet onglet pour préparer cet article.')
    if (!await until(() => selected(work), 2000)) throw Error('Choisis Work en haut de cet onglet pour préparer cet article.')
  }

  const filePreview = '[data-testid*="file-thumbnail"], [data-testid*="attachment-thumbnail"], [data-testid="composer-file-preview"], [data-testid="composer-file-attachment"]'
  const outsideFiles = '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="menu"], [role="listbox"], [role="dialog"], [data-message-author-role], nav, aside, [hidden], [inert]'
  const composerRegion = 'form, [data-type="unified-composer"], [data-testid="composer-container"], [data-testid="composer"]'
  const plainFileName = /^[^<>:"/\\|?*\r\n]{1,180}\.(?:png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?|pdf|txt|docx?|pptx?|xlsx?|csv|zip)$/i
  // Since 20/12/2026 ChatGPT renames an upload: « 01-fond(20261220-161651).webp ».
  const stockKey = name => name.match(/^(\d{2,3}-(?:fond|robe))(?:\(\d{8}-\d{6}\))?\.(?:png|jpe?g|gif|webp|avif)$/i)?.[1]?.toLowerCase()
  function fileName(label, inTile) {
    const text = String(label || '').trim()
    // A filename in a sentence about a reference image is not an attachment.
    // Stock filenames can also appear in descriptive accessibility labels on the tile.
    const annotated = text.match(/^(?:(?:remove|delete|supprimer|retirer|aperçu|preview|téléversé|uploaded)(?:[^\n]{0,40})\s+)(\d{2,3}-(?:fond|robe)(?:\(\d{8}-\d{6}\))?\.(?:png|jpe?g|gif|webp))$/i)
    if (annotated) return annotated[1].toLowerCase()
    return plainFileName.test(text) && (inTile || !/\s/.test(text)) ? text.toLowerCase() : null
  }
  const imageURL = img => img.currentSrc || (img.getAttribute('src') ? img.src : '')
  const removesFile = el => /^(?:remove|delete|supprimer|retirer)(?:$| (?:file|image|attachment|uploaded|le fichier|ce fichier|l.image|la piece|la photo|l.annexe|cette image|cette photo|cette piece)\b)/.test(normalize(
    el.getAttribute('aria-label') || el.title || el.getAttribute('data-testid')?.replaceAll('-', ' ') || el.innerText))
  function fileScope(root) {
    if (root.matches(composerRegion)) return root
    // On layouts without a form, main may also hold starter cards or illustrations.
    // Bound unnamed thumbnails to the editor controls, not every image in main.
    for (let box = editor()?.parentElement; box && box !== root; box = box.parentElement) {
      if (box.querySelector(sendSelector + ', input[type="file"]')) return box
    }
    return null
  }
  function imageTile(img, root, baseline, scope) {
    if (img.closest(outsideFiles)) return false
    const src = imageURL(img)
    if (!src || /(?:avatar|profil(?:e)? picture|photo de profil|\blogo\b)/.test(normalize([src, img.alt, img.className].join(' ')))) return false
    if (img.closest(filePreview) || /^(?:blob:)|\/(?:estuary\/content|backend-api\/(?:files|attachments))(?:\/|\?|$)/i.test(src)) return true
    // On compact tiles the remove control may be hidden until hover. Inspect its
    // label without clicking or hovering. Stop before reaching a group containing several files.
    for (let tile = img.parentElement; tile && tile !== root && tile.querySelectorAll('img').length === 1; tile = tile.parentElement) {
      if (tile.querySelector('[contenteditable], textarea')) break
      if ([...tile.querySelectorAll('button, [role="button"]')].some(removesFile)) return true
    }
    // Some views only add an unnamed, opaque HTTPS thumbnail. Decorative images
    // already rendered before this transfer are excluded, even if React remounts them.
    const bounds = img.getBoundingClientRect()
    return scope?.contains(img) && baseline && !baseline.has(src) && /^(?:https:\/\/|data:image\/)/i.test(src) && bounds.width >= 32 && bounds.height >= 32
  }
  function attachments(root, baseline) {
    const named = new Map()
    const scope = fileScope(root)
    const previews = selectVisible(root, filePreview + ', img').filter(el => !el.closest(outsideFiles) && (el.tagName !== 'IMG' || imageTile(el, root, baseline, scope)))
    const tiles = previews.filter(el => !previews.some(other => other !== el && other.contains(el)))
    const tileKeys = tiles.map(() => new Set())
    const imageOwners = new Map()
    for (const [index, tile] of tiles.entries()) {
      let owner = tile
      if (tile.tagName === 'IMG') {
        // A compact tile may have no test id. Include its own labels and
        // remove button, stopping before any sibling image or the editor.
        for (let box = tile.parentElement; box && box !== root; box = box.parentElement) {
          if (box.querySelectorAll('img').length !== 1 || box.querySelector('[contenteditable],textarea,input[type="file"]')) break
          if ([...box.querySelectorAll('button,[role="button"]')].some(removesFile)) { owner = box; break }
        }
      }
      imageOwners.set(owner, index)
    }
    // Walk in DOM order even when some previews expose names through text and others
    // through accessibility labels. Text from the prompt must never count as a file.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE && node.matches(outsideFiles + ', textarea, input, script, style, [data-placeholder][aria-hidden="true"]')) return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_ACCEPT
      },
    })
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement
      const labels = node.nodeType === Node.TEXT_NODE ? [node.nodeValue] : [element.title, element.alt, element.getAttribute('aria-label')]
      const inTile = !!element.closest(filePreview)
      if (!inTile && !scope?.contains(element)) continue
      const names = labels.map(label => fileName(label, inTile)).filter(Boolean)
      if (!names.length || !visible(element)) continue
      let owner = element
      while (owner && owner !== root && !imageOwners.has(owner)) owner = owner.parentElement
      for (const name of names) {
        const key = stockKey(name)
        if (imageOwners.has(owner)) {
          // A thumbnail can have its own CDN filename in addition to the Stock
          // filename. One tile represents one upload, even if its format changes.
          if (key) {
            tileKeys[imageOwners.get(owner)].add(key)
            named.set(key, owner)
          }
        } else named.set(key || name, element)
      }
    }
    const removers = selectVisible(root, 'button, [role="button"]').filter(el => {
      if (el.closest(outsideFiles) || !removesFile(el) || (!scope?.contains(el) && !el.closest(filePreview))) return false
      const label = normalize(el.getAttribute('aria-label') || el.title || el.getAttribute('data-testid') || el.innerText)
      return !/^(?:remove|delete|supprimer|retirer)$/.test(label) || !!el.closest(filePreview)
    })
    const busy = (scope?.getAttribute('aria-busy') === 'true') ||
      selectVisible(root, '[role="progressbar"], [aria-busy="true"], [data-testid*="uploading"]').some(el =>
        !el.closest(outsideFiles) && (el.closest(filePreview) || (scope?.contains(el) &&
          (/upload|attachment|chargement.*(photo|fichier)/i.test([el.getAttribute('data-testid'), el.getAttribute('aria-label')].join(' ')) ||
          (el.getAttribute('role') === 'progressbar' && !el.closest('button, [role="button"], [role="toolbar"]'))))))
    const total = Math.max(tiles.length, removers.length, named.size)
    const stockNames = [...named.keys()].filter(name => /^\d{2,3}-(?:fond|robe)$/.test(name))
    // A group of named labels can accompany rather than replace compact previews.
    // Count each upload once. Generic CDN filenames are not stable identifiers.
    const duplicateKey = new Set()
    let conflictingLabels = false
    for (const keys of tileKeys) {
      if (keys.size > 1) conflictingLabels = true
      for (const key of keys) {
        if (duplicateKey.has(key)) conflictingLabels = true
        duplicateKey.add(key)
      }
    }
    return {count: total, stockNames, conflictingLabels, busy}
  }
  // The job starts with an empty gallery. We select exactly one known file at a time
  // and observe the count rise by exactly one before choosing the next one.
  // React can replace every anonymous node and its URL while keeping the files.
  function confirmedFiles(snapshot, names) {
    if (snapshot.busy || snapshot.conflictingLabels || snapshot.count !== names.length) return false
    const keys = new Set(names.map(stockKey))
    return snapshot.stockNames.every(key => keys.has(key))
  }
  // Compare only the fixed Stock Vinted envelope. Personal text outside it stays a draft.
  const depositTail=/\s+Joins chaque vue finale comme une image distincte visible dans ta réponse, dans l’ordre demandé\.(?:\s+Ajoute à ta réponse un lien de téléchargement par photo finale en pleine résolution\. Nomme les fichiers dans l’ordre [\da-f-]{36}-01\.png, puis -02\.png et ainsi de suite\. Utilise uniquement les fichiers réellement générés\.)?\s+Repère de génération\s*:\s*[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.\s+Ne pas inscrire ce repère sur les images\.\s*$/iu
  const depositHeader=/^(Génère les photos demandées ci-dessous avec les images jointes\.)\s+Repère de génération\s*:\s*[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.\s+Référence de suivi\s*:\s*[a-z0-9_-]+\.\s+/iu
  const completionInstruction=/\s+Après la dernière photo, écris sur une ligne à part « FINI [\da-f-]{36} » dans la conversation uniquement\.\s*$/iu
  // The requested count (1.5.0) is part of the envelope too: a draft restored from 1.4.8 stays recognizable.
  const countLine=/\s+Livre exactement \d{1,2} images? finales?, ni plus ni moins\.(?=\s+Référence de suivi)/u
  const articlePrompt=text=>text.normalize('NFC').replace(completionInstruction,'').replace(depositTail,'').replace(depositHeader,'$1 ').replace(countLine,'')
  const trackedSKU = text => articlePrompt(text).match(/(?:^|\s)Référence\s+de\s+suivi\s*:\s*([a-z0-9][a-z0-9_-]{0,99})\.\s+Ne\s+pas\s+inscrire\s+cette\s+référence\s+sur\s+les\s+images\.\s*$/iu)?.[1]
  const stockOpening = 'Génère les photos demandées ci-dessous avec les images jointes.'
  function isStockDraft(text) {
    if (!trackedSKU(text)) return false
    const words = text.normalize('NFC').replace(/\s+/gu, ' ').trim()
    return words.startsWith(stockOpening) || (words.includes('Le fichier dont le nom contient « -fond »') && words.includes('Consigne du compte'))
  }
  function replaceableStockDraft(text, expected) {
    if (!isStockDraft(text)) return false
    if (trackedSKU(text) !== trackedSKU(expected)) return true
    if (samePrompt(articlePrompt(text),articlePrompt(expected))) return true
    // A previous paste may have appended a second complete generated prompt.
    // Leave single same-SKU drafts with personal edits alone.
    const blocks = text.split(stockOpening).slice(1).map(block => stockOpening + block.trimEnd())
    return blocks.length > 1 && blocks.every(isStockDraft) && blocks.some(block => samePrompt(articlePrompt(block), articlePrompt(expected)))
  }
  async function preserveDraft(text) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    const key = 'photo-recovered:' + Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
    try {
      await chrome.storage.local.set({[key]: {text, at: Date.now()}})
      // A full storage would stop every robe: only the latest copies are kept.
      const copies = Object.entries(await chrome.storage.local.get(null)).filter(([name]) => name.startsWith('photo-recovered:'))
        .sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0))
      if (copies.length > 60) await chrome.storage.local.remove(copies.slice(60).map(([name]) => name))
    } catch {
      throw Error('Le navigateur ne peut pas conserver la copie du brouillon. Libère de la place dans les options de l’extension.')
    }
  }
  function inspectStartingDraft(job, saved = '') {
    const {edit, root} = composer()
    const input = promptText(textOf(edit)), expected = promptText(job.prompt)
    const sku = trackedSKU(expected), existingSKU = trackedSKU(input)
    const match = !!sku && samePrompt(input, expected)
    let draftKind = 'empty'
    if (input) draftKind = match ? 'matching' : !existingSKU ? 'custom' : sku === existingSKU ? 'same_sku' : 'other_stock'
    const snapshot = attachments(root, new Set())
    const selectedFiles = [...root.querySelectorAll('input[type="file"]')].reduce((n, el) => n + (el.files?.length || 0), 0)
    const observed = count(Math.max(snapshot.count, selectedFiles))
    const details = {draftKind, present: !!input, match, observed, busy: snapshot.busy}
    // A text left in ChatGPT's shared new-chat draft was copied to the extension's saved drafts before the
    // transfer: it may be replaced, otherwise every robe of the queue stops on it one after the other.
    const savedCopy = !!saved && !!input && input === saved
    if (savedCopy) details.draftKind = 'saved_custom'
    if ((input && !match && !savedCopy && !replaceableStockDraft(input, expected)) || observed || snapshot.busy) {
      diagnose('editor', 'blocked', {...details, reason: 'existing_draft'})
      if (observed || snapshot.busy) throw Object.assign(Error('Des pièces jointes sont déjà présentes ou en cours de chargement dans ce chat. Son contenu a été conservé.'), {final: true})
      throw Error('Ce chat contient un autre brouillon. Son texte a été conservé.')
    }
    return {edit, root, details}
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
  function writePrompt(edit, prompt, native) {
    if (edit.tagName === 'TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(edit, prompt)
      edit.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: prompt}))
      return
    }
    edit.focus({preventScroll: true})
    const selection = document.getSelection()
    const selectContents = () => {
      const range = document.createRange()
      range.selectNodeContents(edit)
      selection.removeAllRanges()
      selection.addRange(range)
    }
    selectContents()
    // Commit deletion to the editor model before inserting the new prompt. Some
    // rich editors append a paste to their saved draft despite the DOM selection.
    if (promptText(textOf(edit))) {
      document.execCommand('delete', false)
      if (!edit.isConnected || promptText(textOf(edit))) return
    }
    selectContents()
    if (!native) {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', prompt)
      const handled = !edit.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData}))
      if (handled || !edit.isConnected || promptText(textOf(edit))) return
    }
    if (document.execCommand('insertText', false, prompt) || !edit.isConnected || promptText(textOf(edit))) return
    edit.innerText = prompt
    edit.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: prompt}))
  }
  const promptText = value => value.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/[\u200b\ufeff]/g, '').replace(/\n(?:[ \t]*\n)+/g, '\n').trim()
  const samePrompt = (left, right) => left.normalize('NFC').replace(/\s+/gu, ' ').trim() === right.normalize('NFC').replace(/\s+/gu, ' ').trim()
  const recovery = 'Tu peux relancer cette robe depuis Stock Vinted.'
  // Robot tabs open in front: words the user was typing elsewhere can land in them. Such a text is copied to the
  // extension's saved drafts, then the prompt is put back once the keyboard is quiet. A click on Envoyer or a change
  // of the photos is a real decision: the transfer stops there.
  const quietTyping = 1200
  function watchDraft(prompt) {
    const expected = promptText(prompt)
    const allowed = new Set()
    let writing = false, typedAt = 0, entered = false, repairs = 0, writeReports = 0, sentByUser = false, filesByUser = false
    const savedDrafts = new Set()
    const listener = event => {
      if (!event.isTrusted || writing) return
      const el = event.target
      if (event.type === 'click') {
        const button = el?.closest?.('button,[role="button"]')
        if (el?.closest?.(sendSelector)) sentByUser = true
        else if (button && removesFile(button)) filesByUser = true
      } else if (event.type === 'keydown') {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && editor()?.contains(el)) {typedAt = Date.now(); entered = true}
      } else if (event.type === 'dragstart') {
        if (el?.closest?.(filePreview + ', img')) filesByUser = true
      } else if (event.type === 'change') {
        if (el?.matches?.('input[type="file"]')) filesByUser = true
      } else if ((event.dataTransfer || event.clipboardData)?.files?.length) filesByUser = true
      else if (editor()?.contains(el)) typedAt = Date.now()
    }
    const events = ['dragstart', 'keydown', 'beforeinput', 'input', 'click', 'drop', 'paste', 'change']
    for (const type of events) document.addEventListener(type, listener, true)
    const acted = () => sentByUser || filesByUser
    function stopIfActed() {
      if (!acted()) return
      diagnose('prompt', 'changed', {match: false, reason: 'prompt_changed'})
      throw Object.assign(Error(sentByUser ? 'Le message a été envoyé à la main dans ChatGPT. Vérifie ce chat.' : 'Les photos ont été modifiées à la main dans ChatGPT. Vérifie ce chat.'), {final: true})
    }
    async function keep(text) {
      if (savedDrafts.has(text)) return
      await preserveDraft(text)
      savedDrafts.add(text)
    }
    async function ensure() {
      let writes = 0, lastWritten = null
      for (;;) {
        stopIfActed()
        if (!newChat()) throw Object.assign(Error('Cet onglet a changé de conversation. Vérifie le brouillon de la robe.'), {final: true})
        const edit = editor() || await until(() => newChat() && editor(), 2500)
        if (!edit) {
          diagnose('editor', 'blocked', {present: false, reason: 'editor_missing'})
          throw Error('La zone de message a disparu. ' + recovery)
        }
        if (typedAt) {
          const text = promptText(textOf(edit))
          if (Date.now() - typedAt < quietTyping) {await wait(200); continue}
          // Enter sends the message: an emptied composer means that it left.
          if (entered && !text) {sentByUser = true; continue}
          entered = false
          if (!samePrompt(text, expected)) {
            if (++repairs > 6) {
              diagnose('prompt', 'blocked', {match: false, present: !!text, reason: 'prompt_changed'})
              throw Error('Du texte est tapé dans l’onglet de préparation. ' + recovery)
            }
            if (text) {
              const typed = typedAt
              await keep(textOf(edit))
              if (typedAt !== typed) continue
              allowed.add(text)
            }
            writes = 0; lastWritten = null
          }
          typedAt = 0
        }
        const actual = promptText(textOf(edit))
        if (samePrompt(actual, expected)) {
          if (writes && writeReports < 2) {
            diagnose('prompt', writeReports++ ? 'changed' : 'ok', {match: true, present: true})
          }
          return composer()
        }
        const ownedWrite = lastWritten?.edit === edit && lastWritten.text === actual
        if (actual && !ownedWrite) {
          // The page can restore its shared draft late, even after a first writing: copied, then replaced.
          const original = textOf(edit)
          await keep(original)
          // The page can hydrate a different draft while the local copy is saved.
          if (typedAt || acted() || editor() !== edit || textOf(edit) !== original) continue
          allowed.add(actual)
        }
        if (++writes > 6) {
          diagnose('prompt', 'blocked', {match: false, present: !!actual, reason: actual ? 'prompt_changed' : 'prompt_missing'})
          throw Error('ChatGPT ne conserve pas le prompt de cette robe. ' + recovery)
        }
        writing = true
        try {
          // If hydration merely restored the saved draft, a second ordinary paste
          // preserves the prompt's paragraphs. Switch to native insertion if it persists.
          const native = writes > 2 || (writes > 1 && !replaceableStockDraft(actual, expected))
          writePrompt(edit, prompt, native)
          // Retry only our own synchronous result, or a text already copied.
          lastWritten = {edit, text: promptText(textOf(edit))}
        } finally { writing = false }
        await wait(writes > 3 ? 400 : 100)
      }
    }
    return {ensure, keep, typing: () => typedAt > 0, acted, sentByUser: () => sentByUser || (entered && !newChat()), allow: text => allowed.add(text), allowed: text => allowed.has(text),
      stop: () => {for (const type of events) document.removeEventListener(type, listener, true)}}
  }

  function sendButtons(root) {
    return selectVisible(root, sendSelector).filter(button => {
      const kind = normalize([button.getAttribute('data-testid'), button.getAttribute('aria-label'), button.title].join(' '))
      if (/stop|arreter|voice|vocal|dict[ea]|speech|microphone/.test(kind)) return false
      return button.getAttribute('data-testid') === 'send-button' || /(?:^|\s)(?:send|envoyer)(?:\s|$)/.test(kind) ||
        (button.id === 'composer-submit-button' && !!button.querySelector('[data-icon="arrow-up"], [data-icon="send"]'))
    })
  }
  function unobstructed(button) {
    let rect = button.getBoundingClientRect()
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
    if (x < 0 || y < 0 || x >= document.documentElement.clientWidth || y >= document.documentElement.clientHeight) {
      button.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'})
      rect = button.getBoundingClientRect()
    }
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return !!top && button.contains(top)
  }
  const stopButton = 'button[data-testid="stop-button"], button[aria-label="Stop generating"], button[aria-label="Arrêter la génération"]'
  function sendSnapshot(draft, job, names, baseline, report = false) {
    const blocked = (step, reason, details = {}) => {
      if (report) diagnose(step, 'blocked', {reason, ...details})
      return null
    }
    if (!newChat() || draft.typing() || draft.acted()) return blocked('send', 'draft_changed')
    if (!editor()) return blocked('editor', 'editor_missing', {present: false})
    const {root, edit} = composer()
    const files = attachments(root, baseline)
    if (!samePrompt(promptText(textOf(edit)), promptText(job.prompt))) return blocked('prompt', 'prompt_changed', {match: false})
    if (!confirmedFiles(files, names)) return blocked('attachments', 'files_changed', {expected: names.length, observed: count(files.count), match: false, busy: files.busy})
    const candidates = sendButtons(root)
    const enabled = candidates.filter(b => !b.disabled && b.getAttribute('aria-disabled') !== 'true')
    if (!candidates.length || enabled.length > 1) return blocked('button', 'button_missing', {present: !!candidates.length, observed: count(candidates.length)})
    if (!enabled.length) return blocked('button', 'button_disabled', {present: true, enabled: false})
    const button = enabled[0]
    if (!unobstructed(button)) return blocked('button', 'button_covered', {present: true, enabled: true, covered: true})
    if (selectVisible(document, stopButton).length) return blocked('button', 'generation_active', {present: true})
    if (report) diagnose('button', 'ok', {present: true, enabled: true, covered: false})
    return {button, edit}
  }
  async function submitOnce(draft, job, names, baseline) {
    if (!job.autoSend) {
      diagnose('reservation', 'blocked', {reason: 'reservation_denied'})
      throw Error('Envoi automatique indisponible pour cette demande. Actualise Stock Vinted et relance la robe.')
    }
    // A photo can show as uploading again for a while: keep the draft right and wait, up to 45 seconds.
    const settled = async (read, timeout) => {
      const end = Date.now() + timeout
      for (;;) {
        await draft.ensure()
        const value = read()
        if (value) return value
        if (Date.now() >= end) return null
        await wait(200)
      }
    }
    let state = await settled(() => sendSnapshot(draft, job, names, baseline), 45000)
    if (!state) state = sendSnapshot(draft, job, names, baseline, true)
    else diagnose('button', 'ok', {present: true, enabled: true, covered: false})
    if (!state) throw Error('Envoi suspendu : ChatGPT ne confirme pas le brouillon complet ou le bouton Envoyer. ' + recovery)
    const effort = globalThis.stockVintedPhotoLevel
    if (!effort?.confirmed(job.mode, state.edit)) {
      await setEffort(job.mode, state.edit)
      await draft.ensure()
      state = sendSnapshot(draft, job, names, baseline, true)
      if (!state || !effort?.confirmed(job.mode, state.edit)) {
        const name = {extra: 'Très élevé', high: 'Élevé', medium: 'Moyen'}[job.mode]
        const level = effort?.work?.(state?.edit || editor()) ? 'GPT-6 Luna — ' + name : name
        throw Error('Niveau « ' + level + ' » non confirmé. Le brouillon a été conservé. ' + recovery)
      }
    }
    // This transaction rechecks the price on Stock Vinted and reserves a single
    // submission for this article. Never retry a reservation or a click here.
    diagnose('reservation', 'start')
    try {
      if (await message('before-send') !== true) throw Error('Autorisation d’envoi indisponible. Le brouillon a été conservé.')
    } catch (error) {
      diagnose('reservation', 'blocked', {reason: 'reservation_denied'})
      throw error
    }
    diagnose('reservation', 'ok')
    // ChatGPT can show a thumbnail as uploading again for a moment (seen on 12/12/2026 with 9 photos).
    // Wait for the same complete draft to settle; any user edit still stops here, and the click stays single.
    const ready = () => {
      const snapshot = sendSnapshot(draft, job, names, baseline)
      return snapshot && effort.confirmed(job.mode, snapshot.edit) ? snapshot : null
    }
    const final = await settled(ready, 45000)
    if (!final) sendSnapshot(draft, job, names, baseline, true)
    if (!final) {
      diagnose('send', 'changed', {reason: 'draft_changed'})
      throw Error('Le brouillon a changé pendant le dernier contrôle. Aucun envoi effectué.')
    }
    draft.clicked = true
    final.button.click()
    let tracking
    for (let attempt = 0; !tracking; attempt++) {
      try { tracking = await message('photo-clicked',{generationActive:globalThis.stockPhotoResult.generating()}) }
      catch (error) { if (attempt >= 3) throw error; await wait(500) }
    }
    globalThis.stockPhotoResult.watch(tracking, true)
  }

  async function start() {
    if (window !== window.top || !newChat()) return
    // Only observe the ordinary composer, including when a user signs in by hand. A sign-in button or the title of a
    // verification page is merely reported, so that the queue waits for the user. Nothing there is ever operated.
    const blocker = () => selectVisible(document, '[data-testid="login-button"]').length ? 'login' :
      !editor() && /^(?:just a moment|un instant)/i.test(document.title) ? 'verification' : ''
    let blockedSince = 0, told = ''
    while (newChat() && !(editor() && !blocker())) {
      const kind = blocker()
      blockedSince = kind ? blockedSince || Date.now() : 0
      if (kind && kind !== told && Date.now() - blockedSince > 3000) {
        told = kind
        // Not a tab of the queue: leave this page alone.
        if (await message('waiting', {kind}) !== true) return
      }
      await new Promise(resolve => {
        const end = () => {observer.disconnect(); clearTimeout(timer); resolve()}
        const observer = new MutationObserver(() => {if (!newChat() || (editor() && !blocker())) end()})
        const timer = setTimeout(end, 1000)
        observer.observe(document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ['contenteditable', 'hidden', 'style', 'class', 'disabled']})
      })
    }
    if (!newChat()) return
    const job = await message('claim')
    if (!job || !newChat()) return
    let draft
    try {
      if (!['extra', 'high', 'medium'].includes(job.mode) || !Number.isInteger(job.count) || job.count < 2 || job.count > 200 || !job.prompt?.trim()) throw Object.assign(Error('Fiche photo incomplète.'), {final: true})
      let restored = false
      // Observe genuine user edits from the start, before any leftover is copied.
      draft = watchDraft(job.prompt)
      // ChatGPT shares one new-chat draft between tabs: a text left there (a stray « t », a sentence, the prompt of a
      // previous robe with a few letters added) stopped every robe in turn. Whatever it is, even restored late by the
      // page, it is copied to the extension (options page, saved drafts), then replaced.
      let saved = ''
      async function adoptLeftover() {
        const raw = textOf(composer().edit)
        const text = promptText(raw)
        if (!text || draft.allowed(text) || samePrompt(text, promptText(job.prompt)) || replaceableStockDraft(text, promptText(job.prompt))) return
        await draft.keep(raw)
        saved = text
        draft.allow(text)
      }
      function admissible(initial = false) {
        const input = promptText(textOf(composer().edit))
        const checked = inspectStartingDraft(job, draft.allowed(input) ? input : saved)
        if (initial) diagnose('editor', 'ok', checked.details)
        if (checked.details.match && !restored) {
          restored = true
          diagnose('prompt', 'ok', checked.details)
        }
        return checked
      }
      await adoptLeftover()
      admissible(true)
      // User edits are observed during the price check too. No text is written
      // until the price/identity check for this job and its background image succeeds.
      // Reading image zero makes Stock Vinted confirm the price for this size.
      // Do not change the mode, add a file or write the prompt before it succeeds.
      diagnose('price', 'start')
      let raw
      try { raw = await message('photo', {index: 0}) } catch (error) {
        // The first reply covers both the site price check and the background image.
        // A transport failure here cannot distinguish those two causes.
        diagnose('price', 'blocked', {reason: 'first_resource_unavailable'})
        throw error
      }
      diagnose('price', 'ok')
      let firstFile
      try { firstFile = makeFile(raw, 0) } catch (error) {
        diagnose('attachments', 'blocked', {expected: job.count, observed: 0, reason: 'photo_unavailable'})
        throw error
      }
      raw = null
      await adoptLeftover()
      admissible()
      await standardChat()
      await adoptLeftover()
      const {edit} = admissible()
      await setEffort(job.mode, edit)
      await adoptLeftover()
      const clean = admissible()
      const baseline = new Set(selectVisible(clean.root, 'img').map(imageURL))
      await draft.ensure()
      const names = []
      diagnose('attachments', 'start', {expected: job.count, observed: 0})
      for (let index = 0; index < job.count; index++) {
        await message('progress', {state: 'running', text: 'Ajout de la photo ' + (index + 1) + ' sur ' + job.count + '.'})
        if (index && (index === job.count - 1 || index % 25 === 0)) diagnose('attachments', 'start', {expected: job.count, observed: index})
        let file
        try { file = index === 0 ? firstFile : makeFile(await message('photo', {index}), index) } catch (error) {
          diagnose('attachments', 'blocked', {expected: job.count, observed: names.length, reason: 'photo_unavailable'})
          throw error
        }
        firstFile = null
        let current = await draft.ensure()
        let before = attachments(current.root, baseline)
        // ChatGPT can show the previous photo as uploading again for a few seconds (full-size photos,
        // 14/12/2026). Wait for it while the draft holds exactly the photos already added.
        const settleBy = Date.now() + 60000
        while (!confirmedFiles(before, names) && before.busy && !before.conflictingLabels && before.count <= names.length && Date.now() < settleBy) {
          await wait(250)
          current = await draft.ensure()
          before = attachments(current.root, baseline)
        }
        if (!confirmedFiles(before, names)) {
          diagnose('attachments', 'changed', {expected: names.length, observed: count(before.count), match: false, busy: before.busy, reason: 'files_changed'})
          throw Error('Les pièces jointes de ce brouillon ont changé. Vérifie leur ordre dans ChatGPT.')
        }
        attach(current.edit, current.root, file)
        names.push(file.name)
        const deadline = Date.now() + 60000
        for (;;) {
          const current = await draft.ensure()
          const after = attachments(current.root, baseline)
          if (confirmedFiles(after, names)) break
          if (Date.now() >= deadline) {
            const unrecognized = !after.busy && after.count === names.length
            diagnose('attachments', unrecognized ? 'changed' : 'timeout', {expected: names.length, observed: count(after.count), match: false, busy: after.busy, reason: unrecognized ? 'files_changed' : 'upload_timeout'})
            if (unrecognized) throw Error('Les photos sont visibles, mais ChatGPT ne permet pas de reconnaître toutes celles de cette robe. Vérifie les pièces jointes dans cet onglet.')
            throw Error('ChatGPT n’a pas confirmé le chargement de ' + file.name + '. Vérifie les pièces jointes dans cet onglet.')
          }
          await wait(250)
        }
      }
      diagnose('attachments', 'ok', {expected: job.count, observed: count(names.length), ordered: true, busy: false})
      await submitOnce(draft, job, names, baseline)
    } catch (error) {
      // « À vérifier » only when a message may have left: the extension clicked, or the user pressed Envoyer.
      const left = !!draft?.clicked || !!draft?.sentByUser()
      await message('progress', {state: left ? 'check' : 'error', unsent: !left, retry: !left && !error.final && !draft?.acted(),
        text: String(error.message || 'Préparation interrompue.').slice(0, 500)})
    } finally { draft?.stop() }
  }
  start().catch(() => {}) // The source tab or the extension may have been closed.
})()

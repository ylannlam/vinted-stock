// Conversation routes may gain a locale or project prefix when ChatGPT assigns the URL.
globalThis.stockPhotoThread = (() => {
  const pattern = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:g\/[\w-]+\/)?c\/([\w-]+)\/?$/i
  const path = value => typeof value === 'string' && pattern.test(value) ? value.replace(/\/$/,'') : ''
  const id = value => typeof value === 'string' ? pattern.exec(value)?.[1] : undefined
  const home = value => /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i.test(value)
  return {path,id,home}
})()

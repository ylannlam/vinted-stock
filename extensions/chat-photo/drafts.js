async function render() {
  const values = await chrome.storage.local.get(null)
  const drafts = Object.entries(values).filter(([key, value]) => key.startsWith('photo-recovered:') && typeof value?.text === 'string')
    .sort((a, b) => b[1].at - a[1].at)
  const list = document.querySelector('#drafts')
  list.replaceChildren()
  if (!drafts.length) list.textContent = 'Aucun brouillon conservé.'
  for (const [key, draft] of drafts) {
    const row = document.createElement('article')
    const label = document.createElement('label')
    label.textContent = 'Copie du ' + new Date(draft.at).toLocaleString('fr-FR')
    const area = document.createElement('textarea')
    area.readOnly = true
    area.rows = 7
    area.value = draft.text
    label.append(area)
    const remove = document.createElement('button')
    remove.textContent = 'Supprimer cette copie'
    remove.onclick = async () => {
      if (!confirm('Supprimer cette copie de ce navigateur ?')) return
      await chrome.storage.local.remove(key)
      await render()
    }
    row.append(label, remove)
    list.append(row)
  }
}
render().catch(() => {document.querySelector('#drafts').textContent = 'Les copies ne peuvent pas être lues.'})

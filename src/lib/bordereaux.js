import { supabase } from './supabase'
import { bordereauPath } from './bordereauPath'

// Shipping labels live in the private "bordereaux" bucket and open through the
// signed-in session, never through a public link.
const BUCKET = 'bordereaux'

export async function uploadBordereau(file) {
  if (!file || file.type !== 'application/pdf') throw new Error('Le fichier doit être un PDF.')
  if (file.size > 20 * 1024 * 1024) throw new Error('Le PDF dépasse 20 Mo.')
  const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: 'application/pdf' })
  if (error) throw new Error('Le bordereau n’a pas pu être envoyé. Réessaie.')
  return path
}

// The file is deleted only when the database answered with an error code (the
// write was refused, not merely unanswered) and confirms no item points to it.
// A network failure leaves the outcome unknown: the file is kept, since an
// orphan file is harmless and a missing label is not.
export async function removeBordereauIfUnused(path, writeError) {
  if (!path || !writeError?.code) return
  try {
    const { data, error } = await supabase.from('items').select('id').eq('bordereau_url', path).limit(1)
    if (error || !data || data.length > 0) return
    await supabase.storage.from(BUCKET).remove([path])
  } catch { /* fichier conservé */ }
}

async function downloadBordereau(value) {
  const path = bordereauPath(value)
  if (!path) throw new Error('Aucun bordereau.')
  const { data, error } = await supabase.storage.from(BUCKET).download(path)
  if (error || !data) throw new Error('Le bordereau est introuvable ou inaccessible.')
  return new Blob([data], { type: 'application/pdf' })
}

// The tab's window is replaced when it navigates to the PDF, so a load listener
// set beforehand would be lost: wait until the PDF document is the one loaded.
function printWhenLoaded(tab, url, tries = 40) {
  setTimeout(() => {
    try {
      if (tab.closed) return
      if (tab.location.href === url && tab.document.readyState === 'complete') { tab.print(); return }
    } catch { /* onglet pas encore prêt */ }
    if (tries > 0) printWhenLoaded(tab, url, tries - 1)
  }, 250)
}

// `tab` must be opened by the click handler itself (window.open('', '_blank'))
// before any await, otherwise the browser may block it as a popup. Without a
// tab, the PDF is downloaded instead.
export async function openBordereau(value, { tab = null, print = false } = {}) {
  try {
    const blob = await downloadBordereau(value)
    const url = URL.createObjectURL(blob)
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    if (tab && !tab.closed) {
      tab.location.href = url
      if (print) printWhenLoaded(tab, url)
      return
    }
    const link = Object.assign(document.createElement('a'), { href: url, download: bordereauPath(value) || 'bordereau.pdf' })
    document.body.appendChild(link); link.click(); link.remove()
  } catch (err) {
    if (tab && !tab.closed) tab.close()
    throw err
  }
}

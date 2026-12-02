import {readFile} from 'node:fs/promises'
import path from 'node:path'

// Opera writes this file when local debugging is enabled in the browser.
// The endpoint always belongs to the local machine.
export async function openOperaTab(chromium, profileDir, requestPort) {
  const instructions = 'Dans Opera GX, ouvre opera://inspect/#remote-debugging et autorise le débogage pour cette instance.'
  const marker = await readFile(path.join(profileDir, 'DevToolsActivePort'), 'utf8').catch(() => '')
  let [port, endpoint = ''] = marker.trim().split(/\r?\n/)
  if (!port && requestPort) {
    const answer = (await requestPort(instructions + '\nUne fois le serveur démarré, copie le port affiché par Opera (ou son adresse locale) : ')).trim()
    port = answer.match(/^(?:(?:https?:\/\/|ws:\/\/)?(?:127\.0\.0\.1|localhost):)?(\d{1,5})(?:\/devtools\/browser)?\/?$/i)?.[1] || ''
  }
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535 ||
      (endpoint && !/^\/devtools\/browser(?:\/[a-f0-9-]+)?$/i.test(endpoint))) {
    throw Error('Connexion locale à Opera GX indisponible. ' + instructions)
  }
  const url = 'ws://127.0.0.1:' + port + (endpoint || '/devtools/browser')
  let browser
  try {
    browser = await chromium.connectOverCDP(url, {noDefaults: true, timeout: 60000})
    const context = browser.contexts()[0]
    if (!context) throw Error()
    const page = await context.newPage()
    return {
      page,
      async close() {
        await page.close().catch(() => {})
        // For a CDP attachment close() disconnects the client from the running browser.
        await browser.close().catch(() => {})
      }
    }
  } catch {
    await browser?.close().catch(() => {})
    throw Error('Connexion à Opera GX interrompue ou refusée. ' + instructions + ' Relance le robot et accepte sa demande dans Opera GX.')
  }
}

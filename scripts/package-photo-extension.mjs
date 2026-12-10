import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {zipFiles} from '../src/lib/zip.js'

const source=new URL('../extensions/chat-photo/',import.meta.url)
const manifest=JSON.parse(await readFile(new URL('manifest.json',source),'utf8'))
const files=new Set(['manifest.json',manifest.background.service_worker,'diagnostics.js',manifest.options_page,'drafts.js',
  ...manifest.content_scripts.flatMap(script=>script.js),'INSTALLATION.txt'])
const icons=[...new Set(Object.values(manifest.icons||{}))]
// The same archive is loaded unpacked or uploaded to the Chrome Web Store.
const entries=[...await Promise.all([...files].map(async name=>({
  name,data:(await readFile(new URL(name,source),'utf8')).replace(/\r\n/g,'\n'),
}))),...await Promise.all(icons.map(async name=>({name,data:new Uint8Array(await readFile(new URL(name,source)))})))]
const target=new URL('../dist/downloads/',import.meta.url)
await mkdir(target,{recursive:true})
await writeFile(new URL('extension-photos-chatgpt.zip',target),zipFiles(entries))

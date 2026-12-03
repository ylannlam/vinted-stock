import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {zipFiles} from '../src/lib/zip.js'

const source=new URL('../extensions/chat-photo/',import.meta.url)
const manifest=JSON.parse(await readFile(new URL('manifest.json',source),'utf8'))
const files=new Set(['manifest.json',manifest.background.service_worker,'diagnostics.js',manifest.options_page,'drafts.js',
  ...manifest.content_scripts.flatMap(script=>script.js),'INSTALLATION.txt'])
const entries=await Promise.all([...files].map(async name=>({
  name,data:(await readFile(new URL(name,source),'utf8')).replace(/\r\n/g,'\n'),
})))
const target=new URL('../dist/downloads/',import.meta.url)
await mkdir(target,{recursive:true})
await writeFile(new URL('extension-photos-chatgpt.zip',target),zipFiles(entries))

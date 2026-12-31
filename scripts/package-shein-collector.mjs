import {createHash} from 'node:crypto'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {zipFiles} from '../src/lib/zip.js'

const root=new URL('../',import.meta.url)
const files=['package.json','package-lock.json','collector.mjs','orders.mjs','returns.mjs','cart.mjs','scout.mjs','vinted.mjs','temu.mjs','temu-orders.mjs','phone.mjs','phone-reader.mjs','phone-setup.mjs','startup-check.mjs','photos-page.mjs','orders-engine.js','orders-dom.js','opera-session.mjs','diagnostics.mjs','queue-wake.mjs','variants.mjs','size-guide.mjs','launcher.cjs','extract.mjs','photos.mjs','enrich.mjs','gallery.mjs','run.bat','installer.cmd','demarrage.ps1','activer-base.cmd','activer-base.sh','LIRE-MOI.txt']
const sql={
  'shein-library.sql':'20261201182544_shein_library_work.sql',
  'shein-priority.sql':'20261201235500_shein_manual_priority.sql',
  'shein-cadence.sql':'20261203104500_shein_four_hour_prices.sql',
}
const sources=files.map(name=>[name,'tools/shein-collector/'+name]).concat(Object.entries(sql).map(([name,path])=>[name,'supabase/migrations/'+path]))
const entries=await Promise.all(sources.map(async([name,path])=>{
  const data=(await readFile(new URL(path,root),'utf8')).replace(/\r?\n/g,/\.(bat|cmd|ps1)$/i.test(name)?'\r\n':'\n')
  return {name,data}
}))
const {version}=JSON.parse(entries.find(e=>e.name==='package.json').data)
const lock=JSON.parse(entries.find(e=>e.name==='package-lock.json').data)
if(lock.version!==version||lock.packages[''].version!==version)throw Error('Versions du robot et du verrou npm différentes.')
const bytes=zipFiles(entries)
const manifest={version,sha256:createHash('sha256').update(bytes).digest('hex')}
const target=new URL('public/downloads/',root)
await mkdir(target,{recursive:true})
await writeFile(new URL('shein-collector.zip',target),bytes)
await writeFile(new URL('shein-collector-version.json',target),JSON.stringify(manifest)+'\n')
console.log('Robot Windows '+version+' · '+bytes.length+' octets · '+manifest.sha256)

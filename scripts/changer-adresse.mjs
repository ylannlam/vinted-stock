// Change l'adresse publique du site partout où elle est écrite : robot, extension photo, pages.
// Usage : node scripts/changer-adresse.mjs https://nouvelle-adresse
import {readFile,writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
export const files=['tools/shein-collector/collector.mjs','tools/shein-collector/diagnostics.mjs','tools/shein-collector/photos-page.mjs','tools/shein-collector/launcher.cjs',
  'tools/shein-collector/photos-page.test.mjs','tools/shein-collector/reopen-browser.test.mjs','tools/shein-collector/worker-replay.test.mjs',
  'extensions/chat-photo/background.js','extensions/chat-photo/manifest.json','extensions/chat-photo/stock.js','src/lib/chatPhotoExtension.js']
export function checkedAddress(value){
  let url
  try{url=new URL(String(value))}catch{throw Error('Adresse illisible.')}
  if(url.protocol!=='https:'||url.port||url.username||url.pathname!=='/'||url.search||url.hash||!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname))throw Error('Donne une adresse https simple, sans chemin.')
  return url.origin
}
export async function change(to,{root=new URL('../',import.meta.url),from='https://vinted-stock.vercel.app'}={}){
  const target=checkedAddress(to),done=[]
  const all=await Promise.all(files.map(async name=>[name,await readFile(new URL(name,root),'utf8')]))
  const missing=all.filter(([,text])=>!text.includes(from)).map(([name])=>name)
  if(missing.length)throw Error('Adresse actuelle introuvable dans : '+missing.join(', '))
  for(const [name,text] of all){await writeFile(new URL(name,root),text.replaceAll(from,target));done.push(name)}
  return done
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  change(process.argv[2],process.argv[3]?{from:checkedAddress(process.argv[3])}:{}).then(d=>console.log(d.length+' fichiers changés.'),e=>{console.error(e.message);process.exitCode=1})

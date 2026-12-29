import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {change,checkedAddress,files} from '../../scripts/changer-adresse.mjs'
test('adresse : changée partout, ou nulle part',async()=>{
  for(const bad of ['http://a.fr','https://a.fr/x','https://a.fr:8443','https://u@a.fr','a.fr','https://localhost'])assert.throws(()=>checkedAddress(bad),undefined,bad)
  const dir=await mkdtemp(path.join(tmpdir(),'adresse-')),root=pathToFileURL(dir+path.sep),here=new URL('../../',import.meta.url)
  for(const f of files){await mkdir(path.dirname(path.join(dir,f)),{recursive:true});await writeFile(path.join(dir,f),await readFile(new URL(f,here)))}
  await change('https://stock.exemple.fr',{root})
  for(const f of files){const s=await readFile(path.join(dir,f),'utf8');assert.ok(s.includes('https://stock.exemple.fr'),f);assert.ok(!/vercel\.app|workers\.dev/.test(s),f)}
  await assert.rejects(change('https://autre.fr',{root}),/introuvable/)
})
test('extension photo : le site, l’extension et le robot connaissent la même adresse',async()=>{
  const read=name=>readFile(new URL('../../'+name,import.meta.url),'utf8')
  const list=text=>[...new Set(text.match(/https:\/\/[a-z0-9.-]+\.(?:workers\.dev|vercel\.app)/g))].sort()
  const manifest=JSON.parse(await read('extensions/chat-photo/manifest.json'))
  const allowed=manifest.content_scripts.find(c=>c.js.includes('stock.js')).matches.map(m=>m.replace(/\/\*$/,'')).sort()
  for(const f of ['extensions/chat-photo/background.js','extensions/chat-photo/stock.js','src/lib/chatPhotoExtension.js'])assert.deepEqual(list(await read(f)),allowed,f)
  const robot=new Set((await Promise.all(files.map(read))).flatMap(list))
  assert.equal(robot.size,1);assert.ok(allowed.includes([...robot][0]))
})

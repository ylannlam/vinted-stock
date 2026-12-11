import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

// Le zip du robot est construit à partir d'une liste fixe : un module importé mais absent de la liste
// empêche le nouveau robot de démarrer, et le lanceur garde silencieusement l'ancienne version.
test('le zip du robot contient tous les modules que le robot importe', async()=>{
  const script=await readFile(new URL('../scripts/package-shein-collector.mjs',import.meta.url),'utf8')
  const shipped=new Set([...script.matchAll(/'([A-Za-z0-9_-]+\.(?:mjs|cjs|js))'/g)].map(m=>m[1]))
  for(const name of ['package.json','package-lock.json','launcher.cjs','collector.mjs'])
    assert.match(script,new RegExp("'"+name.replace('.','\\.')+"'"),name+' doit être dans le zip (le lanceur en a besoin pour installer)')
  const queue=[...shipped].filter(n=>/\.(mjs|cjs|js)$/.test(n)),seen=new Set()
  while(queue.length){
    const name=queue.pop()
    if(seen.has(name))continue
    seen.add(name)
    const source=await readFile(new URL('../tools/shein-collector/'+name,import.meta.url),'utf8')
    for(const [,dep] of source.matchAll(/(?:from\s+|import\s*\(?|require\()\s*['"]\.\/([A-Za-z0-9_-]+\.(?:mjs|cjs|js))['"]/g)){
      assert.ok(shipped.has(dep),name+' importe '+dep+', absent du zip (scripts/package-shein-collector.mjs)')
      queue.push(dep)
    }
  }
})
test('le script PowerShell délègue au constructeur unique du paquet', async()=>{
  const wrapper=await readFile(new URL('../tools/package-collector.ps1',import.meta.url),'utf8')
  assert.match(wrapper,/node scripts\/package-shein-collector\.mjs/)
  assert.doesNotMatch(wrapper,/Compress-Archive/)
})

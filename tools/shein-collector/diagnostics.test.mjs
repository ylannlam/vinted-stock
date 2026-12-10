import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {saveFailure,startJournal} from './diagnostics.mjs'

test('le journal date chaque ligne de la console et bascule au-delà de sa taille',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'robot-journal-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  // The test runner reads this process's stdout: the journal must not print here.
  const quiet=console.log;console.log=()=>{}
  const journal=startJournal(dir,{limit:60})
  t.after(()=>{journal.stop();console.log=quiet})
  try{
    console.log('Récupération : %s','SKU-1')
    console.log('Fiche enregistrée sur le site.')
    await journal.flush()
    console.log('Après bascule')
    await journal.flush()
  }finally{journal.stop();console.log=quiet}
  const current=await readFile(path.join(dir,'journal.log'),'utf8'),old=await readFile(path.join(dir,'journal.old.log'),'utf8')
  assert.match(old,/^\d{4}-\d\d-\d\dT[\d:.]+Z Récupération : SKU-1\n/)
  assert.match(current,/Après bascule\n$/)
})

test('chaque échec garde une capture et ses faits ; seules les plus récentes restent',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'robot-echecs-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const shots=[]
  const page={url:()=>'https://fr.shein.com/x-p-1.html',screenshot:async({path:file})=>{shots.push(file);const {writeFile}=await import('node:fs/promises');await writeFile(file,'png')}}
  for(let i=0;i<4;i++){
    await saveFailure(dir,page,{expected_sku:'sz../'+i},{code:'page_hidden',hidden:true},{keep:2})
    await new Promise(r=>setTimeout(r,5))
  }
  const files=(await readdir(path.join(dir,'echecs'))).sort()
  assert.equal(files.length,4)
  assert.ok(files.every(f=>/-sz[23]\.(png|json)$/.test(f)),'le SKU est nettoyé et les deux plus récents restent')
  const facts=JSON.parse(await readFile(path.join(dir,'echecs',files.find(f=>f.endsWith('.json'))),'utf8'))
  assert.deepEqual(facts,{url:'https://fr.shein.com/x-p-1.html',code:'page_hidden',hidden:true})
})

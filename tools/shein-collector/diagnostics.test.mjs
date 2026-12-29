import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {journalEvents,journalTail,newerVersion,releaseToInstall,releaseUrl,saveFailure,startJournal} from './diagnostics.mjs'

test('nouvelle version publiée : le robot la demande une fois, pas en boucle si elle ne s’installe pas',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'version-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const asked=[];let published='1.12.1',ok=true
  const get=async(url,o)=>{asked.push([url,o.cache,o.redirect]);return {ok,text:async()=>JSON.stringify({version:published,sha256:'a'.repeat(64)})}}
  const t0=Date.parse('2026-12-28T14:00:00Z'),ask=(version,now)=>releaseToInstall(path.join(dir,'data'),version,{get,now})
  assert.equal(await ask('1.12.1',t0),null,'déjà à jour')
  assert.equal(await ask('1.13.0',t0),null,'plus récent que la version publiée')
  assert.deepEqual(asked[0],[releaseUrl,'no-store','error'])
  published='1.12.2'
  assert.equal(await ask('1.12.1',t0),'1.12.2')
  // Le lanceur ne l'a pas installée (refusée, ou téléchargement raté) : le robot reparti en 1.12.1 ne la redemande pas tout de suite.
  assert.equal(await ask('1.12.1',t0+60000),null)
  assert.equal(await ask('1.12.1',t0+6*3600000),'1.12.2','six heures plus tard, un nouvel essai')
  published='1.12.3';assert.equal(await ask('1.12.1',t0+6*3600000+1),'1.12.3','une autre version est demandée sans attendre')
  // Site injoignable, réponse abîmée, numéro bizarre : jamais de redémarrage.
  ok=false;published='2.0.0';assert.equal(await ask('1.12.1',t0),null)
  ok=true;published='9.9.9; rm';assert.equal(await ask('1.12.1',t0),null)
  await assert.rejects(releaseToInstall(dir,'1.12.1',{get:async()=>({ok:true,text:async()=>'<html>'})}))
  await writeFile(path.join(dir,'data','update-asked.json'),'abîmé');published='1.12.4'
  await assert.rejects(ask('1.12.1',t0),'un fichier abîmé ne fait pas redémarrer')
  assert.deepEqual([['1.12.10','1.12.9'],['1.12.9','1.12.10'],['2.0.0','1.99.99'],['1.12.1','1.12.1'],['x','1.0.0'],['1.0.0',undefined]].map(([a,b])=>newerVersion(a,b)),[true,false,true,false,false,false])
})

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

test('fin du journal pour le site : dernières lignes, sans jeton ni adresse e-mail, avec la fin de l’ancien fichier après une bascule',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'journal-fin-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  assert.deepEqual(await journalTail(dir),[],'aucun journal')
  await writeFile(path.join(dir,'journal.old.log'),'vieux 1\nvieux 2\n')
  await writeFile(path.join(dir,'journal.log'),'ligne 1\n\njeton svpc_abc.DEF reçu\ncompte jean.dupont@exemple.fr\n'+'z'.repeat(900)+'\n')
  const all=await journalTail(dir)
  assert.deepEqual(all.slice(0,5),['vieux 1','vieux 2','ligne 1','jeton svpc_… reçu','compte …@…'])
  assert.equal(all[5].length,300)
  assert.deepEqual(await journalTail(dir,{lines:2}),['compte …@…','z'.repeat(300)],'les dernières lignes seulement')
  assert.deepEqual(await journalTail(dir,{bytes:320}),['compte …@…','z'.repeat(300)],'place limitée : les plus anciennes partent')
  // Journal déjà long : l'ancien fichier n'est pas relu.
  await writeFile(path.join(dir,'journal.log'),Array.from({length:10},(_,k)=>'n'+k).join('\n')+'\n')
  assert.deepEqual(await journalTail(dir,{lines:3}),['n7','n8','n9'])
})

test('faits marquants du journal : démarrages, redémarrages et vérifications des dernières 24 h, pas les lignes ordinaires',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'journal-faits-'));t.after(()=>rm(dir,{recursive:true,force:true}))
  const now=Date.parse('2026-12-28T19:00:00Z'),at=h=>new Date(now-h*3600000).toISOString()
  assert.deepEqual(await journalEvents(dir,{now}),[])
  await writeFile(path.join(dir,'journal.old.log'),[at(30)+' Robot Windows 1.12.0 prêt',at(20)+' SHEIN demande une vérification humaine.',at(20)+' Récupération : sz1'].join('\n')+'\n')
  await writeFile(path.join(dir,'journal.log'),[at(2)+' Récupération : sz2',at(2)+' Fiche enregistrée sur le site.',at(1.5)+' La page SHEIN a planté. Le robot redémarre tout seul.',
    'suite d’un message sans date : redémarre',at(1)+' Robot Windows 1.14.3 prêt, jeton svpc_abc.DEF',at(0.5)+' Concurrents : compte, 46 annonce(s) lue(s) sur 46.',at(0.2)+' Fenêtre du robot fermée. Elle se rouvrira dans 10 minutes'].join('\n')+'\n')
  assert.deepEqual((await journalEvents(dir,{now})).map(l=>l.slice(25)),['SHEIN demande une vérification humaine.','La page SHEIN a planté. Le robot redémarre tout seul.','Robot Windows 1.14.3 prêt, jeton svpc_…','Fenêtre du robot fermée. Elle se rouvrira dans 10 minutes'])
  assert.deepEqual((await journalEvents(dir,{now,lines:1})).map(l=>l.slice(25)),['Fenêtre du robot fermée. Elle se rouvrira dans 10 minutes'])
})

test('le PC du robot tient en une ligne, même si Windows ne répond pas',async()=>{
  const {pcFacts,journalEvents}=await import('./diagnostics.mjs'),{EventEmitter}=await import('node:events')
  const system={totalmem:()=>16*1024**3,freemem:()=>6.5*1024**3,cpus:()=>Array(8).fill({model:'Puce  X '})}
  const fake=text=>()=>{const c=new EventEmitter();c.stdout=new EventEmitter();c.kill=()=>{};setImmediate(()=>{c.stdout.emit('data',text);c.emit('close')});return c}
  const base='PC du robot : 16,0 Go de mémoire, 6,5 libres, Puce X (8 cœurs)'
  assert.equal(await pcFacts({system,start:fake('{"h":false,"v":true,"d":120,"w":"Microsoft Windows 11"}')}),base+', 120 Go de disque libres, virtualisation active, Microsoft Windows 11.')
  assert.equal(await pcFacts({system,start:fake('{"h":false,"v":false,"d":9,"w":"W"}')}),base+', 9 Go de disque libres, virtualisation éteinte, W.')
  assert.equal(await pcFacts({system,start:fake('panne')}),base+'.')
  assert.equal(await pcFacts({system,start:()=>{throw Error('absent')}}),base+'.')
  let killed=0
  assert.equal(await pcFacts({system,ms:20,start:()=>{const c=new EventEmitter();c.stdout=new EventEmitter();c.kill=()=>killed++;return c}}),base+'.')
  assert.equal(killed,1)
  const {mkdtemp,writeFile}=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path')
  const dir=await mkdtemp(path.join(os.tmpdir(),'pc-')),now=Date.now()
  await writeFile(path.join(dir,'journal.log'),new Date(now-60000).toISOString()+' '+base+'.\n')
  assert.match((await journalEvents(dir,{now})).join('\n'),/PC du robot : 16,0 Go/)
})

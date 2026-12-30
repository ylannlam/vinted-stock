import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {amendCheck,amendLines,calmConsole,checkBook,checkLines,ensureAutostart,singleInstance,startupCheck,startupLink} from './startup-check.mjs'

const site=status=>{const asked=[];return {asked,api:async body=>{asked.push(body.action);if(body.action==='rival_status')return status;throw Error('inattendu')}}}
const states=steps=>steps.map(s=>s.k+':'+s.s).join(' ')

test('contrôle de démarrage : tout marche, chaque point est vérifié une fois et dit en clair',async()=>{
  const s=site({enabled:true,on:true,accounts:12,due:3});let pages=0
  const steps=await startupCheck({api:s.api,version:'1.19.0',clothes:true,vinted:async()=>{pages++;return {items:Array(96).fill({})}},phone:async()=>true,autostart:async()=>'present'})
  assert.equal(states(steps),'site:ok work:ok window:ok vinted:ok phone:ok autostart:ok')
  assert.equal(pages,1,'une seule page Vinted')
  assert.deepEqual(s.asked,['rival_status'],'une seule question au site, aucun compte n’est pris pour ce contrôle')
  assert.equal(steps[1].t,'12 comptes de vêtements à suivre, dont 3 à lire maintenant.')
  assert.equal(steps[3].t,'Vinted répond : 96 annonces lues sur la page d’essai.')
  const lines=checkLines(steps)
  assert.equal(lines[0],'Contrôle de démarrage :');assert.equal(lines.at(-1),'Résultat : tout marche, le robot travaille.')
  assert.equal(lines.length,8);assert.ok(lines.slice(1,7).every(l=>l.startsWith(' OK  ')))
  // Robot des articles : ses mots à lui. Un seul compte : au singulier.
  const other=await startupCheck({api:site({enabled:true,on:true,accounts:1,due:0}).api,version:'1'})
  assert.equal(other[1].t,'1 compte d’articles à suivre, tous lus il y a peu.');assert.equal(states(other),'site:ok work:ok','rien d’autre à vérifier sans fenêtre ni téléphone')
})
test('contrôle : Vinted refuse ce PC ou demande une vérification, c’est dit comme un point à corriger',async()=>{
  for(const [problem,words] of [['refused',/Vinted refuse les pages de ce PC/],['human_check',/Vinted demande une vérification sur ce PC\. Le robot n’y touche pas/]]){
    let asked=0;const waits=[]
    const steps=await startupCheck({api:site({enabled:true,on:true,accounts:4,due:4}).api,clothes:true,vinted:async()=>{asked++;return {problem}},phone:async()=>false,wait:async ms=>{waits.push(ms)}})
    assert.equal(states(steps),'site:ok work:ok window:ok vinted:fail phone:warn');assert.match(steps[3].t,words)
    assert.match(checkLines(steps).at(-1),/^Résultat : 1 point à corriger \(lignes « !! »\)\. Le robot reste ouvert et réessaie tout seul\.$/)
    assert.deepEqual([asked,waits],[1,[]],'un refus ne se retente pas : la page suivante attend dix minutes')
  }
  // Page lue mais vide : pas une panne, un point à savoir.
  const empty=await startupCheck({api:site({enabled:true,on:true,accounts:4,due:0}).api,version:'1',vinted:async()=>({items:[]})})
  assert.equal(states(empty),'site:ok work:ok window:ok vinted:warn')
})
test('contrôle : page d’essai pas chargée (PC encore occupé au démarrage), relue deux fois avant de le dire, et jamais comme une panne',async()=>{
  const run=async answers=>{
    let asked=0;const waits=[]
    const steps=await startupCheck({api:site({enabled:true,on:true,accounts:4,due:4}).api,vinted:async()=>answers[Math.min(asked++,answers.length-1)],wait:async ms=>{waits.push(ms)}})
    return {steps,asked,waits}
  }
  const slow=await run([{problem:'page_unavailable'},{problem:'page_unavailable'},{items:[1,2,3]}])
  assert.equal(states(slow.steps),'site:ok work:ok window:ok vinted:ok');assert.deepEqual([slow.asked,slow.waits],[3,[20000,20000]])
  assert.equal(slow.steps[3].t,'Vinted répond : 3 annonces lues sur la page d’essai.')
  const never=await run([{problem:'page_unavailable'}])
  assert.equal(states(never.steps),'site:ok work:ok window:ok vinted:warn');assert.equal(never.asked,3)
  assert.equal(never.steps[3].t,'La page Vinted d’essai ne s’est pas chargée (3 essais). Le robot continue : cette ligne se corrige toute seule à sa première lecture réussie.')
  assert.match(checkLines(never.steps).at(-1),/^Résultat : le robot marche\. 1 point à savoir/)
  // Refusée au deuxième essai : c'est dit, et le troisième essai n'a pas lieu.
  const then=await run([{problem:'page_unavailable'},{problem:'refused'},{items:[1]}])
  assert.equal(states(then.steps),'site:ok work:ok window:ok vinted:fail');assert.equal(then.asked,2)
})
test('contrôle corrigé après coup : la ligne change à sa place, le résultat suit ; rien de nouveau, rien n’est renvoyé',()=>{
  const steps=[{k:'site',s:'ok',t:'Le site répond.'},{k:'vinted',s:'warn',t:'Pas chargée.'},{k:'phone',s:'ok',t:'Installé.'}]
  const read={k:'vinted',s:'ok',t:'Vinted répond : première lecture réussie à 12:41.'},fixed=amendCheck(steps,read)
  assert.deepEqual(fixed.map(s=>s.k+':'+s.s),['site:ok','vinted:ok','phone:ok']);assert.equal(fixed[1].t,read.t);assert.equal(steps[1].s,'warn','l’ancien contrôle n’est pas touché')
  assert.deepEqual(amendLines(fixed,read),['Contrôle de démarrage, mise à jour :',' OK  Vinted répond : première lecture réussie à 12:41.','Résultat : tout marche, le robot travaille.'])
  assert.equal(amendCheck(fixed,read),null)
  // Le téléphone cale : le point passe en alerte ; un point absent du contrôle (Vinted en pause au démarrage) est ajouté.
  const off={k:'phone',s:'fail',t:'Le téléphone ne démarre pas.'},broken=amendCheck(fixed,off)
  assert.equal(amendLines(broken,off).at(-1),'Résultat : 1 point à corriger (lignes « !! »). Le robot reste ouvert et réessaie tout seul.')
  assert.deepEqual(amendCheck([steps[0]],read).map(s=>s.k),['site','vinted'])
})
test('après le démarrage : la première lecture Vinted et le téléphone corrigent le contrôle, une fois, et le site est prévenu',async()=>{
  const open=async(status,vinted,phone=async()=>true,clothes=false)=>{
    const said=[],sent=[],book=checkBook({clothes,say:l=>said.push(l),changed:s=>sent.push(states(s)),hour:()=>'12:41'})
    book.vintedRead();book.phoneStarted(true)
    assert.deepEqual([said,sent,book.steps()],[[],[],null],'avant la fin du contrôle : rien à corriger')
    book.open(await startupCheck({api:site(status).api,clothes,vinted,phone,wait:async()=>{}}))
    return {book,said,sent}
  }
  const on={enabled:true,on:true,accounts:4,due:4}
  // La fausse alerte du 30/12 : page d'essai pas chargée, puis les dressings se lisent.
  const slow=await open(on,async()=>({problem:'page_unavailable'}))
  assert.equal(states(slow.book.steps()),'site:ok work:ok window:ok vinted:warn phone:ok')
  slow.book.vintedRead();slow.book.vintedRead()
  assert.deepEqual(slow.said,['Contrôle de démarrage, mise à jour :',' OK  Vinted répond : première lecture réussie à 12:41.','Résultat : tout marche, le robot travaille.'])
  assert.deepEqual(slow.sent,['site:ok work:ok window:ok vinted:ok phone:ok'])
  // Tout allait bien : la première lecture ne dit rien.
  const fine=await open(on,async()=>({items:[1,2]}));fine.book.vintedRead();assert.deepEqual([fine.said,fine.sent],[[],[]])
  // Vinted était en pause au démarrage : la ligne de pause est remplacée quand la lecture reprend.
  const paused=await open({...on,paused:420,reason:'refused'},async()=>{throw Error('jamais ouvert')})
  assert.equal(states(paused.book.steps()),'site:ok work:warn phone:ok')
  paused.book.vintedRead()
  assert.equal(paused.said[1],' OK  La pause Vinted est finie : le suivi a repris à 12:41.');assert.deepEqual(paused.sent,['site:ok work:ok phone:ok'])
  assert.equal(paused.book.steps()[1].pause,undefined)
  // Le téléphone : démarré, c'est dit une fois ; il cale ensuite, c'est une alerte ; il repart, c'est redit.
  for(const ok of [true,true,false,false,true])fine.book.phoneStarted(ok)
  assert.deepEqual(fine.sent.map(s=>s.split(' ').at(-1)),['phone:ok','phone:fail','phone:ok'])
  assert.deepEqual(fine.said.filter(l=>/téléphone/.test(l)),[' OK  Le téléphone Android a démarré à 12:41 : la recherche par photo se fait ici.',
    ' !!  Le téléphone Android est installé mais ne démarre pas sur ce PC. La recherche par photo ne se fait pas : ouvre « Téléphone du robot » sur le bureau pour voir ce qui bloque.',
    ' OK  Le téléphone Android a démarré à 12:41 : la recherche par photo se fait ici.'])
  // Robot des vêtements (VPS) : son téléphone ne démarre pas, celui de l'autre robot fait le travail. À savoir, pas une panne.
  const vps=await open(on,async()=>({items:[1]}),async()=>true,true);vps.book.phoneStarted(false);vps.book.phoneStarted(false)
  assert.deepEqual(vps.said,['Contrôle de démarrage, mise à jour :',' ??  Le téléphone Android est installé mais ne démarre pas sur ce PC. Le téléphone de l’autre robot cherche aussi les vêtements.','Résultat : le robot marche. 1 point à savoir (lignes « ?? »).'])
})
test('le robot branche bien ces corrections : lecture Vinted, téléphone, envoi au site, et les recherches après le contrôle',async()=>{
  const code=await readFile(new URL('./collector.mjs',import.meta.url),'utf8')
  for(const piece of ['const book=checkBook({clothes,changed:steps=>{checked=steps}})','onRead:()=>book.vintedRead()','onStart:ok=>book.phoneStarted(ok)','book.open(steps);checked=steps',
    'check:{steps:sent.map(({k,s,t})=>({k,s,t}))}','const work=()=>{if(stopping)return;rivals?.run(()=>stopping);if(dresses)setTimeout(()=>{if(!stopping)void dresses.run(()=>stopping)},20000).unref();temu?.run(()=>stopping);phone?.run(()=>stopping)}'])
    assert.ok(code.includes(piece),piece)
  assert.equal(code.split('phone?.run(').length,2,'le téléphone n’est lancé qu’à un endroit : après le contrôle')
  assert.equal(code.split('temu?.run(').length,2)
})
test('contrôle : la fenêtre Vinted ne s’ouvre pas (ni Edge ni Chrome)',async()=>{
  for(const vinted of [async()=>({problem:'window'}),async()=>{throw Error('la fenêtre Vinted ne s’ouvre pas.')}]){
    const steps=await startupCheck({api:site({enabled:true,on:true,accounts:4,due:4}).api,version:'1',vinted})
    assert.equal(states(steps),'site:ok work:ok window:fail');assert.match(steps[2].t,/installe Microsoft Edge ou Google Chrome/)
  }
})
test('contrôle : suivi éteint, robot en pause ou Vinted en pause, aucune page n’est demandée à Vinted',async()=>{
  const never=async()=>{throw Error('Vinted ne doit pas être ouvert')}
  const off=await startupCheck({api:site({enabled:true,on:false,accounts:4}).api,version:'1',vinted:never})
  assert.equal(states(off),'site:ok work:fail');assert.match(off[1].t,/suivi des concurrents est éteint/)
  const paused=await startupCheck({api:site({enabled:false}).api,version:'1',vinted:never,phone:async()=>true})
  assert.equal(states(paused),'site:fail phone:ok','un robot coupé sur le site : Vinted n’est pas ouvert');assert.match(paused[0].t,/en pause sur le site/)
  const wait=await startupCheck({api:site({enabled:true,on:true,accounts:4,paused:420,reason:'human_check'}).api,version:'1',vinted:never,phone:async()=>true})
  assert.equal(states(wait),'site:ok work:warn phone:ok');assert.equal(wait[1].t,'Vinted a demandé une vérification il y a peu : nouvel essai dans 7 min.')
  const rest=await startupCheck({api:site({enabled:true,on:true,accounts:4,paused:7200,reason:'rest'}).api,version:'1',clothes:true,vinted:never})
  assert.match(rest[1].t,/le robot se repose encore 120 min\. L’autre robot lit ses comptes/)
  // Un ancien site, qui ne connaît pas la question, répond autre chose : le suivi est dit éteint, Vinted n'est pas ouvert.
  assert.equal(states(await startupCheck({api:site({wait:600}).api,version:'1',vinted:never})),'site:ok work:fail')
  // Aucun compte encore : le robot cherche de nouveaux comptes, Vinted est essayé quand même.
  const none=await startupCheck({api:site({enabled:true,on:true,accounts:0,due:0}).api,version:'1',clothes:true,vinted:async()=>({items:[{}]})})
  assert.equal(states(none),'site:ok work:warn window:ok vinted:ok');assert.match(none[1].t,/Aucun compte de vêtements à suivre/);assert.match(none[3].t,/1 annonce lue /)
})
test('contrôle : le site ne répond pas ou ne reconnaît plus le robot',async()=>{
  const down=await startupCheck({api:async()=>{throw Error('fetch failed')},version:'1',vinted:async()=>({items:[{}]}),autostart:async()=>'missing'})
  assert.equal(states(down),'site:fail autostart:warn');assert.equal(down[0].t,'Le site ne répond pas (fetch failed). Le robot réessaie tout seul.')
  const gone=await startupCheck({api:async()=>{throw Object.assign(Error('Ce PC n’est plus autorisé.'),{status:401})},version:'1'})
  assert.equal(gone[0].t,'Le site ne reconnaît plus ce robot : relance « run.bat --associer ».')
  // Un refus qui n'est pas une dissociation (site d'avant cette version, panne de l'hébergeur) : le robot ne demande pas de réassocier.
  const refused=await startupCheck({api:async()=>{throw Object.assign(Error('Ce PC ne peut accéder qu’à ses récupérations Shein.'),{status:403})},version:'1',vinted:async()=>{throw Error('non')}})
  assert.equal(states(refused),'site:fail');assert.equal(refused[0].t,'Le site a refusé la demande du robot (Ce PC ne peut accéder qu’à ses récupérations Shein.). Le robot réessaie tout seul.')
})
test('contrôle : téléphone absent et démarrage automatique',async()=>{
  const ok={enabled:true,on:true,accounts:2,due:0},run=state=>startupCheck({api:site(ok).api,version:'1',clothes:true,phone:async()=>false,autostart:async()=>state})
  const made=await run('created')
  assert.equal(states(made),'site:ok work:ok phone:warn autostart:ok')
  assert.equal(made[2].t,'Pas de téléphone Android sur ce PC : la recherche par photo ne se fait pas ici. Le téléphone de l’autre robot cherche aussi les vêtements.')
  assert.match(made[3].t,/^Démarrage automatique mis en place/)
  assert.match(checkLines(made).at(-1),/^Résultat : le robot marche\. 1 point à savoir/)
  assert.equal(states(await run('missing')),'site:ok work:ok phone:warn autostart:warn')
  assert.equal(states(await run('failed')),'site:ok work:ok phone:warn autostart:warn')
  assert.equal(states(await run('unknown')),'site:ok work:ok phone:warn','hors Windows, ou dossier d’essai : rien à dire')
  assert.equal(states(await startupCheck({api:site(ok).api,version:'1',autostart:async()=>{throw Error('x')}})),'site:ok work:ok autostart:warn')
})
test('un seul robot par dossier : le second est refusé, un autre dossier ou un robot arrêté laisse la place',async()=>{
  const dir=path.join(os.tmpdir(),'essai-verrou-'+process.pid)
  const first=await singleInstance(dir)
  assert.ok(first)
  assert.equal(await singleInstance(dir),null)
  assert.equal(await singleInstance(dir.toUpperCase()),null,'le même dossier, écrit autrement')
  const other=await singleInstance(dir+'-autre');assert.ok(other);other.close()
  first.close();await new Promise(r=>setTimeout(r,200))
  const again=await singleInstance(dir);assert.ok(again);again.close()
  assert.ok(await singleInstance(dir,{platform:'linux'}),'ailleurs que sur Windows : pas de verrou')
})
test('raccourci de démarrage : présent, absent, posé par le robot des vêtements, jamais sans run.bat',async()=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'essai-demarrage-')),root=path.join(tmp,'robot'),appdata=path.join(tmp,'AppData')
  try{
    await mkdir(root);await mkdir(path.dirname(startupLink(appdata)),{recursive:true})
    const calls=[],run=async(script,env)=>{calls.push(env);await writeFile(env.STOCK_LINK,'lien');return 0}
    assert.equal(await ensureAutostart({root,create:true,platform:'win32',appdata,run}),'unknown','pas de run.bat : dossier d’essai')
    await writeFile(path.join(root,'run.bat'),'@echo off')
    assert.equal(await ensureAutostart({root,create:false,platform:'win32',appdata,run}),'missing');assert.equal(calls.length,0)
    assert.equal(await ensureAutostart({root,create:true,platform:'win32',appdata,run:async()=>1}),'failed')
    assert.equal(await ensureAutostart({root,create:true,platform:'win32',appdata,run:async()=>0}),'failed','aucun raccourci écrit')
    assert.equal(await ensureAutostart({root,create:true,platform:'win32',appdata,run}),'created')
    assert.deepEqual(calls,[{STOCK_LINK:startupLink(appdata),STOCK_BAT:path.join(root,'run.bat'),STOCK_ROOT:root}])
    assert.equal(await ensureAutostart({root,create:true,platform:'win32',appdata,run}),'present');assert.equal(calls.length,1,'jamais posé deux fois')
    assert.equal(await ensureAutostart({root,create:true,platform:'linux',appdata,run}),'unknown')
    assert.equal(path.basename(startupLink(appdata)),'Robot SHEIN - Stock Vinted.lnk','le même raccourci que demarrage.ps1')
  }finally{await rm(tmp,{recursive:true,force:true})}
})
test('fenêtre noire : le réglage ne part que sous Windows, dans une vraie fenêtre',async()=>{
  const calls=[],run=async(script,env,options)=>{calls.push([script,options]);return 0}
  assert.equal(await calmConsole({platform:'linux',tty:true,run}),false)
  assert.equal(await calmConsole({platform:'win32',tty:false,run}),false);assert.equal(calls.length,0)
  assert.equal(await calmConsole({platform:'win32',tty:true,run}),true)
  assert.match(calls[0][0],/GetStdHandle\(-10\)/);assert.match(calls[0][0],/-band 0xFFBF\) -bor 0x80/)
  assert.deepEqual(calls[0][1],{stdio:['inherit','ignore','ignore']},'la fenêtre noire est partagée, pas cachée')
  assert.equal(await calmConsole({platform:'win32',tty:true,run:async()=>2}),false)
})

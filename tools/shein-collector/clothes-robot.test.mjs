import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises'
import {randomUUID,randomBytes} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

test('robot des vêtements : son code dit son travail, SHEIN n’est jamais ouvert, ni commandes, ni retours, ni panier',async()=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'robot-vetements-')),data=path.join(tmp,'data'),token='svpc_'+randomUUID()+'.'+randomBytes(32).toString('base64url')
  await mkdir(data)
  const mock=path.join(tmp,'test-api.cjs')
  await writeFile(mock,`global.fetch=async(url,req)=>{
  const b=JSON.parse(req.body);console.log('API '+b.action+(b.action==='heartbeat'?' photos='+b.photos+(b.check?' contrôle='+b.check.steps.map(s=>s.k+':'+s.s).join(','):''):''))
  if(b.action==='heartbeat')return Response.json({enabled:true,clothes:true})
  // Vinted en pause après un refus : le contrôle de démarrage n'ouvre aucune fenêtre pendant cet essai.
  if(b.action==='rival_status')return Response.json({enabled:true,on:true,accounts:3,due:1,paused:420,reason:'refused'})
  if(b.action==='claim')return Response.json({paused:false,job:null})
  if(b.action.startsWith('rival_')||b.action.startsWith('phone_'))return Response.json({wait:600})
  return Response.json({})
}`)
  const run=()=>{
    const child=spawn(process.execPath,['--require',mock,fileURLToPath(new URL('./collector.mjs',import.meta.url))],{windowsHide:true,env:{...process.env,STOCK_SHEIN_DATA_DIR:data,STOCK_SHEIN_TWICE_MS:'300',STOCK_SHEIN_PULSE_MS:'1500'}})
    let out='';for(const s of [child.stdout,child.stderr])s.on('data',d=>{out+=d})
    return {child,out:()=>out,until:async(pattern,ms=20000)=>{const end=Date.now()+ms;while(!pattern.test(out)){if(Date.now()>end||child.exitCode!==null)throw Error('Attendu '+pattern+' :\n'+out);await new Promise(r=>setTimeout(r,100))}}}
  }
  const robots=[]
  try{
    const first=run();robots.push(first)
    await first.until(/Code d’association/);first.child.stdin.write(token+'\n')
    await first.until(/Robot des vêtements [\d.]+ prêt/);await first.until(/API rival_next/);await first.until(/API claim/)
    assert.deepEqual(JSON.parse(await readFile(path.join(data,'connection.json'),'utf8')),{token,clothes:true})
    // Contrôle de démarrage : écrit en clair, envoyé au site, et le suivi Vinted ne commence qu'après.
    await first.until(/contrôle=/)
    const seen=first.out()
    assert.match(seen,/Contrôle de démarrage :\n OK  Le site répond et reconnaît ce robot\.\n \?\?  Vinted a refusé une page il y a peu : nouvel essai dans 7 min\.\n (?:\?\?  Pas de téléphone Android sur ce PC|OK  Le téléphone Android est installé : il démarre à sa première recherche)[^\n]*\nRésultat : le robot marche\. (?:1 point|2 points) à savoir/)
    assert.match(seen,/API heartbeat photos=false contrôle=site:ok,work:warn,phone:(?:warn|ok)\n/)
    assert.equal(seen.split('contrôle=').length,2,'reçu par le site : il n’est pas renvoyé')
    assert.equal(seen.split('API rival_status').length,2,'une seule question au site pour le contrôle')
    assert.ok(seen.indexOf('API rival_status')<seen.indexOf('Résultat :')&&seen.indexOf('Résultat :')<seen.indexOf('API rival_next'),'le suivi attend la fin du contrôle')
    assert.ok(seen.indexOf('Résultat :')<seen.lastIndexOf('API journal'),'le journal part juste après le contrôle')
    // Le téléphone aussi attend la fin du contrôle : l'allumer pendant la page d'essai Vinted la faisait échouer.
    await first.until(/API phone_next/)
    assert.ok(first.out().indexOf('Résultat :')<first.out().indexOf('API phone_next'),'la recherche par photo attend la fin du contrôle')
    // Lancé une deuxième fois pendant que le premier tourne : il le dit, se referme, et ne touche à rien.
    const twice=run();robots.push(twice)
    await twice.until(/Le robot tourne déjà dans une autre fenêtre noire/)
    await new Promise(r=>setTimeout(r,1500))
    assert.equal(twice.child.exitCode,0);assert.doesNotMatch(twice.out(),/API |Code d’association/)
    assert.equal(first.child.exitCode,null,'le premier robot continue')
    first.child.kill();await new Promise(r=>setTimeout(r,500))
    // Relancé : il s'en souvient sans redemander son code.
    const again=run();robots.push(again)
    await again.until(/Robot des vêtements/);await again.until(/API claim/);await again.until(/API rival_next/)
    await new Promise(r=>setTimeout(r,3000))
    assert.equal(again.child.exitCode,null)
    assert.doesNotMatch(robots.map(r=>r.out()).join('\n'),/API (?:orders|returns|cart|scout|temu)_|Connexion interrompue|à reprendre|Code d’association :[\s\S]*Code d’association :/)
    assert.equal(existsSync(path.join(data,'navigateur')),false,'aucun navigateur SHEIN')
  }finally{
    for(const r of robots)r.child.kill()
    await new Promise(r=>setTimeout(r,800))
    await rm(tmp,{recursive:true,force:true,maxRetries:5})
  }
})

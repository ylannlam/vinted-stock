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
  const b=JSON.parse(req.body);console.log('API '+b.action+(b.action==='heartbeat'?' photos='+b.photos:''))
  if(b.action==='heartbeat')return Response.json({enabled:true,clothes:true})
  if(b.action==='claim')return Response.json({paused:false,job:null})
  if(b.action.startsWith('rival_')||b.action.startsWith('phone_'))return Response.json({wait:600})
  return Response.json({})
}`)
  const run=()=>{
    const child=spawn(process.execPath,['--require',mock,fileURLToPath(new URL('./collector.mjs',import.meta.url))],{windowsHide:true,env:{...process.env,STOCK_SHEIN_DATA_DIR:data}})
    let out='';for(const s of [child.stdout,child.stderr])s.on('data',d=>{out+=d})
    return {child,out:()=>out,until:async(pattern,ms=20000)=>{const end=Date.now()+ms;while(!pattern.test(out)){if(Date.now()>end||child.exitCode!==null)throw Error('Attendu '+pattern+' :\n'+out);await new Promise(r=>setTimeout(r,100))}}}
  }
  const robots=[]
  try{
    const first=run();robots.push(first)
    await first.until(/Code d’association/);first.child.stdin.write(token+'\n')
    await first.until(/Robot des vêtements [\d.]+ prêt/);await first.until(/API rival_next/);await first.until(/API claim/)
    assert.deepEqual(JSON.parse(await readFile(path.join(data,'connection.json'),'utf8')),{token,clothes:true})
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

import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {copyFile,mkdir,mkdtemp,readFile,readdir,rm,utimes,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {keepAwake,purgeOld} from './diagnostics.mjs'

const launcher=fileURLToPath(new URL('./launcher.cjs',import.meta.url)),{afterExit}=createRequire(import.meta.url)(launcher)
test('après un plantage : 1, 5 puis 15 minutes ; un arrêt demandé reste un arrêt',()=>{
  let state={crashes:0,quick:0};const waits=[]
  for(let k=0;k<4;k++){const next=afterExit(state,{code:1,ran:10*60000});waits.push(next.minutes);state=next.state}
  assert.deepEqual(waits,[1,5,15,15])
  assert.equal(afterExit(state,{code:1,ran:60*60000}).minutes,1,'après une heure de travail, on repart de zéro')
  assert.equal(afterExit(state,{code:75,ran:1000}).minutes,0)
  for(const code of [0,3])assert.equal(afterExit(state,{code,ran:1000}).stop,true)
  assert.equal(afterExit({crashes:1,quick:1},{code:1,ran:1000,updated:true}).refuse,true)
  assert.ok(!afterExit({crashes:1,quick:1},{code:1,ran:1000,updated:false}).refuse,'la version de base n’est jamais refusée')
  assert.ok(!afterExit({crashes:1,quick:0},{code:1,ran:1000,updated:true}).refuse)
})
// Vrai lanceur, faux robots : la version 2.0.0 plante au départ, la version 1.0.0 fonctionne.
async function start(files,{ms=20000,minute='40'}={}){
  const root=await mkdtemp(path.join(os.tmpdir(),'robot-lanceur-'))
  for(const [name,text] of Object.entries(files)){await mkdir(path.dirname(path.join(root,name)),{recursive:true});await writeFile(path.join(root,name),text)}
  await copyFile(launcher,path.join(root,'launcher.cjs'))
  for(const dir of ['.updates/2.0.0'])if(files[dir+'/package.json'])await copyFile(launcher,path.join(root,dir,'launcher.cjs'))
  await writeFile(path.join(root,'faux.cjs'),"global.fetch=async()=>Response.json({version:'2.0.0',sha256:'"+'a'.repeat(64)+"'})")
  const child=spawn(process.execPath,['--require',path.join(root,'faux.cjs'),path.join(root,'launcher.cjs')],{windowsHide:true,env:{...process.env,STOCK_SHEIN_MINUTE_MS:minute}})
  let out='';child.stdout.on('data',d=>{out+=d});child.stderr.on('data',d=>{out+=d})
  const code=await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(()=>{child.kill();r('trop long')},ms))])
  const mark=n=>readFile(path.join(root,'.updates',n),'utf8').catch(()=>null)
  const result={code,out,active:await mark('active'),refused:await mark('refused')}
  await rm(root,{recursive:true,force:true,maxRetries:5}).catch(()=>{})
  return result
}
const pkg=version=>JSON.stringify({name:'stock-vinted-shein-collector',version})
test('mise à jour qui plante au départ : retour automatique à la version précédente, sans la reprendre',async()=>{
  const r=await start({'package.json':pkg('1.0.0'),'collector.mjs':"console.log('ANCIEN');process.exit(0)",'.updates/active':'2.0.0','.updates/previous':'1.0.0','.updates/2.0.0/package.json':pkg('2.0.0'),'.updates/2.0.0/collector.mjs':"console.log('NEUF');process.exit(1)"})
  assert.equal(r.code,0,r.out);assert.equal(r.out.match(/NEUF/g).length,2);assert.match(r.out,/Retour à la version précédente[\s\S]*ANCIEN/);assert.deepEqual([r.active,r.refused],['1.0.0','2.0.0'])
})
test('le robot planté est relancé, le PC dissocié ne l’est pas',async()=>{
  const once="import fs from 'node:fs';const n=fs.existsSync('vu')?Number(fs.readFileSync('vu'))+1:1;fs.writeFileSync('vu',String(n));console.log('PASSAGE '+n);process.exit(n<3?1:3)"
  const r=await start({'package.json':pkg('2.0.0'),'collector.mjs':once});assert.equal(r.code,3,r.out);assert.match(r.out,/PASSAGE 1[\s\S]*repart dans 1 minute[\s\S]*PASSAGE 2[\s\S]*repart dans 5 minutes[\s\S]*PASSAGE 3/)
})
test('robot qui ne donne plus signe de vie : fermé puis relancé',{skip:process.platform!=='win32'},async()=>{
  const frozen="import fs from 'node:fs';if(fs.existsSync('vu'))process.exit(0);fs.writeFileSync('vu','1');process.send({type:'alive'});setInterval(()=>{},1000)"
  const r=await start({'package.json':pkg('2.0.0'),'collector.mjs':frozen},{minute:'150'});assert.equal(r.code,0,r.out);assert.match(r.out,/ne répond plus/)
})
test('captures de plus d’un mois effacées, les autres et les réglages gardés',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'robot-captures-'))
  try{
    for(const name of ['vieux.png','vieux.json','recent.png','vieux.txt'])await writeFile(path.join(dir,name),'x')
    const old=new Date(Date.now()-31*86400000);for(const name of ['vieux.png','vieux.json','vieux.txt'])await utimes(path.join(dir,name),old,old)
    assert.equal(await purgeOld(dir),2);assert.deepEqual((await readdir(dir)).sort(),['recent.png','vieux.txt']);assert.equal(await purgeOld(path.join(dir,'absent')),0)
  }finally{await rm(dir,{recursive:true,force:true})}
})
test('PC gardé éveillé seulement sous Windows, et l’aide s’arrête avec le robot',async()=>{
  assert.doesNotThrow(keepAwake(1,{platform:'linux',start:()=>{throw Error('interdit')}}))
  if(process.platform!=='win32')return
  let helper;const parent=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'])
  const stop=keepAwake(parent.pid,{start:(...a)=>helper=spawn(...a)})
  try{await new Promise(r=>setTimeout(r,3000));assert.equal(helper.exitCode,null,'l’aide tourne tant que le robot tourne')}finally{stop();parent.kill()}
  await new Promise(r=>helper.exitCode===null&&helper.signalCode===null?helper.once('exit',r):r());assert.ok(helper.killed)
})

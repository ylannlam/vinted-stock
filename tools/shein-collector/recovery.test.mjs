import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {randomUUID,randomBytes} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',skip=process.platform!=='win32'||!existsSync(edge)
// Vraie boucle du robot, faux SHEIN en panne : page qui ne répond jamais, pages refusées, site qui refuse le PC.
async function robot({page='',status=200,denied=0,env={}},check){
  const tmp=await mkdtemp(path.join(os.tmpdir(),'robot-panne-')),data=path.join(tmp,'data'),id=randomUUID()
  await mkdir(data)
  await writeFile(path.join(data,'connection.json'),JSON.stringify({token:'svpc_'+randomUUID()+'.'+randomBytes(32).toString('base64url')}))
  await writeFile(path.join(data,'browser.json'),JSON.stringify({mode:'robot'}))
  const mock=path.join(tmp,'faux.cjs'),core=fileURLToPath(new URL('./node_modules/playwright-core/index.js',import.meta.url))
  await writeFile(mock,`
let given=false,denied=${denied}
global.fetch=async(url,req)=>{
  const b=JSON.parse(req.body);console.log('API '+b.action+' '+(b.status||'')+' '+(b.code||'')+' '+(b.attention||''))
  if(['claim','heartbeat'].includes(b.action)&&denied-->0)return Response.json({error:'Ce PC n’est plus autorisé.'},{status:401})
  if(b.action==='claim'&&!given){given=true;return Response.json({paused:false,job:{id:'${id}',lease:'${id}',expected_sku:'sz1',input:'https://fr.shein.com/x-p-1.html',expected_supplier_id:'1'}})}
  return Response.json(b.action==='claim'?{paused:false,job:null}:b.action==='cart_claim'?{work:false}:b.action==='orders_context'?{enabled:false}:b.action==='returns_claim'?{lot:null}:{saved:true})
}
const {chromium}=require(${JSON.stringify(core)}),launch=chromium.launchPersistentContext.bind(chromium)
chromium.launchPersistentContext=async(dir,o)=>{
  const c=await launch(dir,{...o,headless:true})
  await c.route('**/*',r=>r.fulfill({status:${status},contentType:'text/html; charset=utf-8',body:${JSON.stringify('<html><body><h1>Robe</h1>'+page+'</body></html>')}}))
  return c
}`)
  const child=spawn(process.execPath,['--require',mock,fileURLToPath(new URL('./collector.mjs',import.meta.url))],{windowsHide:true,env:{...process.env,STOCK_SHEIN_DATA_DIR:data,STOCK_SHEIN_CONFIRM_MS:'300',...env}})
  let out='';child.stdout.on('data',d=>{out+=d});child.stderr.on('data',d=>{out+=d})
  const until=async(ok,ms=40000)=>{const end=Date.now()+ms;while(!ok()){if(Date.now()>end)throw Error('Bloqué :\n'+out);await new Promise(r=>setTimeout(r,150))}}
  try{await check({until,child,out:()=>out})}finally{
    child.kill()
    try{execFileSync('powershell',['-NoProfile','-Command',`Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${path.join(data,'navigateur').replace(/'/g,"''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`])}catch{}
    await new Promise(r=>setTimeout(r,800));await rm(tmp,{recursive:true,force:true,maxRetries:5}).catch(()=>{})
  }
}
test('pannes de SHEIN et du site : le robot s’en sort seul',{skip},async t=>{
  await Promise.all([
    t.test('une fiche figée est mise de côté et le robot repart à neuf',()=>robot({page:'<script>setTimeout(()=>{for(;;);},50)</script>',env:{STOCK_SHEIN_SHEET_MS:'4000'}},async({until,child,out})=>{
      await until(()=>child.exitCode!==null);assert.equal(child.exitCode,75,out());assert.match(out(),/API fail failed page_unavailable[\s\S]*n’a pas répondu/)
    })),
    t.test('pages refusées : une pause, la fiche est gardée, rien d’autre n’est demandé à SHEIN',()=>robot({status:429},async({until,child,out})=>{
      await until(()=>/Pause de 10 minutes/.test(out()));await until(()=>/API fail blocked page_unavailable/.test(out()));const cut=out().length
      await new Promise(r=>setTimeout(r,3000));assert.doesNotMatch(out().slice(cut),/API (?:claim|resume_blocked|returns_claim)/);assert.equal(child.exitCode,null)
      await until(()=>/API heartbeat {3}refused/.test(out()),35000)
    })),
    t.test('un refus passager du site n’arrête pas le robot ; un vrai refus, si',async()=>{
      await robot({denied:1,env:{STOCK_SHEIN_SHEET_MS:'3000'}},async({until,child,out})=>{await until(()=>/Connexion interrompue/.test(out()));assert.equal(child.exitCode,null)})
      await robot({denied:99},async({until,child,out})=>{await until(()=>child.exitCode!==null);assert.equal(child.exitCode,3,out());assert.match(out(),/run\.bat --associer/)})
    })
  ])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {randomUUID,randomBytes} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
// Vraie boucle du robot, fausses pages : SHEIN demande une vérification sur une fiche et personne ne la fait.
test('pendant une vérification SHEIN non faite, le panier et les commandes continuent',{skip:process.platform!=='win32'||!existsSync(edge)},async()=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'robot-verif-')),data=path.join(tmp,'data')
  await mkdir(data)
  await writeFile(path.join(data,'connection.json'),JSON.stringify({token:'svpc_'+randomUUID()+'.'+randomBytes(32).toString('base64url')}))
  await writeFile(path.join(data,'browser.json'),JSON.stringify({mode:'robot'}))
  const mock=path.join(tmp,'faux.cjs'),core=fileURLToPath(new URL('./node_modules/playwright-core/index.js',import.meta.url)),id=randomUUID()
  await writeFile(mock,`
let given=false
global.fetch=async(url,req)=>{
  const b=JSON.parse(req.body)
  if(b.action!=='heartbeat')console.log('API '+b.action+' '+(b.code||''))
  if(b.action==='claim'&&!given){given=true;return Response.json({paused:false,job:{id:'${id}',lease:'${id}',expected_sku:'sz1',input:'https://fr.shein.com/x-p-1.html',expected_supplier_id:'1'}})}
  return Response.json(b.action==='claim'?{paused:false,job:null}:b.action==='cart_claim'?{work:false}:b.action==='orders_context'?{enabled:true,since_date:'2026-12-01',pending_refs:[]}:b.action==='returns_claim'?{lot:null}:{saved:true})
}
const {chromium}=require(${JSON.stringify(core)}),launch=chromium.launchPersistentContext.bind(chromium)
chromium.launchPersistentContext=async(dir,o)=>{
  const c=await launch(dir,{...o,headless:true})
  await c.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:new URL(r.request().url()).pathname.includes('-p-')?'<html><body>Vérification de sécurité : je ne suis pas un robot</body></html>':'<html><body><ul><li class="list-item"><span class="order-number__x">GTESTJSON0001</span><span class="time">02/11/2026</span><span class="status-text">Livré</span></li></ul></body></html>'}))
  return c
}`)
  const child=spawn(process.execPath,['--require',mock,fileURLToPath(new URL('./collector.mjs',import.meta.url))],{windowsHide:true,env:{...process.env,STOCK_SHEIN_DATA_DIR:data,STOCK_SHEIN_HUMAN_MS:'1500',STOCK_SHEIN_ORDERS_MS:'1000'}})
  let out='';child.stdout.on('data',d=>{out+=d});child.stderr.on('data',d=>{out+=d})
  const until=async(ok,ms=30000)=>{const end=Date.now()+ms;while(!ok()){if(Date.now()>end)throw Error('Bloqué :\n'+out);await new Promise(r=>setTimeout(r,150))}}
  try{
    await until(()=>/API fail human_check/.test(out))
    const cut=out.length
    await until(()=>/API orders_finish/.test(out.slice(cut)))
    assert.equal(child.exitCode,null)
  }finally{
    child.kill()
    try{execFileSync('powershell',['-NoProfile','-Command',`Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${path.join(data,'navigateur').replace(/'/g,"''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`])}catch{}
    await new Promise(r=>setTimeout(r,1000));await rm(tmp,{recursive:true,force:true,maxRetries:5}).catch(()=>{})
  }
})

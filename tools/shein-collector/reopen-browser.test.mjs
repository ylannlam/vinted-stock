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
// Real Edge window: only on a Windows PC where Edge is installed.
test('le robot rouvre sa fenêtre Edge après sa fermeture et continue de travailler',{skip:process.platform!=='win32'||!existsSync(edge)},async()=>{
  const tmp=await mkdtemp(path.join(os.tmpdir(),'robot-reopen-')),data=path.join(tmp,'data')
  await mkdir(data)
  await writeFile(path.join(data,'connection.json'),JSON.stringify({token:'svpc_'+randomUUID()+'.'+randomBytes(32).toString('base64url')}))
  await writeFile(path.join(data,'browser.json'),JSON.stringify({mode:'robot'}))
  const mock=path.join(tmp,'test-api.cjs')
  await writeFile(mock,`global.fetch=async(url,req)=>{
  if(url!=='https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev/api/collector')throw Error('Unexpected request')
  const body=JSON.parse(req.body)
  return Response.json(body.action==='claim'?{paused:true,job:null}:{})
}`)
  const child=spawn(process.execPath,['--require',mock,fileURLToPath(new URL('./collector.mjs',import.meta.url))],{
    windowsHide:true,env:{...process.env,STOCK_SHEIN_DATA_DIR:data,STOCK_SHEIN_REOPEN_MS:'2000'}})
  let out=''
  child.stdout.on('data',d=>{out+=d})
  child.stderr.on('data',d=>{out+=d})
  const until=async(pattern,ms=45000)=>{const end=Date.now()+ms;while(!pattern.test(out)){if(Date.now()>end)throw Error('Attendu '+pattern+' :\n'+out);await new Promise(r=>setTimeout(r,200))}}
  const closeEdge=()=>execFileSync('powershell',['-NoProfile','-Command',
    `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${path.join(data,'navigateur').replace(/'/g,"''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`])
  try{
    await until(/prêt \(navigateur du robot\)/)
    assert.match(out,/il la rouvre 10 minutes plus tard/)
    closeEdge()
    await until(/Fenêtre du robot fermée\. Elle se rouvrira dans 0 minutes/)
    await until(/Fenêtre du robot rouverte\. La lecture reprend\./)
    assert.equal(child.exitCode,null,'le robot tourne toujours')
    closeEdge()
    await until(/Fenêtre du robot rouverte\.[\s\S]*Fenêtre du robot fermée[\s\S]*Fenêtre du robot rouverte/)
  }finally{
    child.kill();closeEdge()
    await new Promise(r=>setTimeout(r,1500))
    await rm(tmp,{recursive:true,force:true,maxRetries:5})
  }
})

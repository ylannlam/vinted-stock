import {appendFile,mkdir,readFile,readdir,rename,stat,unlink,writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {format} from 'node:util'

// Une nouvelle version est-elle publiée ? Le lanceur ne regarde que toutes les 30 minutes : le robot regarde lui-même toutes
// les deux minutes et redémarre, le lanceur l'installe alors au démarrage. Une même version n'est demandée qu'une fois en six
// heures : si le lanceur la refuse (elle plantait) ou n'arrive pas à la télécharger, le robot ne redémarre pas en boucle.
export const releaseUrl='https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev/downloads/shein-collector-version.json'
const numbers=v=>typeof v==='string'&&/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v)?v.split('.').map(Number):null
export function newerVersion(a,b){
  const x=numbers(a),y=numbers(b)
  if(!x||!y)return false
  for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i]
  return false
}
export async function releaseToInstall(dataDir,version,{get=fetch,now=Date.now(),again=6*3600000}={}){
  const answer=await get(releaseUrl,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)})
  if(!answer.ok)return null
  const latest=JSON.parse((await answer.text()).slice(0,2048)).version
  if(!newerVersion(latest,version))return null
  const file=path.join(dataDir,'update-asked.json'),asked=JSON.parse(await readFile(file,'utf8').catch(()=>'null'))
  if(asked?.version===latest&&now-asked.at<again)return null
  await mkdir(dataDir,{recursive:true})
  await writeFile(file,JSON.stringify({version:latest,at:now}))
  return latest
}

// Journal written next to the robot (.data/journal.log): every console line, dated, kept across restarts.
// Two files of 2 MB at most: journal.log and journal.old.log.
export function startJournal(dataDir,{limit=2*1024*1024,write=appendFile}={}){
  const file=path.join(dataDir,'journal.log')
  let chain=Promise.resolve()
  const original=console.log
  const record=line=>{
    chain=chain.then(async()=>{
      const size=await stat(file).then(s=>s.size).catch(()=>0)
      if(size>limit)await rename(file,path.join(dataDir,'journal.old.log')).catch(()=>{})
      await write(file,new Date().toISOString()+' '+line+'\n')
    }).catch(()=>{})
  }
  console.log=(...args)=>{original(...args);record(format(...args))}
  return {record,flush:()=>chain,stop(){console.log=original}}
}

// Une étape du navigateur peut ne jamais répondre (page figée, onglet qui refuse de se fermer) : rien n'est attendu sans limite.
export function within(work,ms){
  let timer
  return Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('Le navigateur ne répond plus.'),{code:'stuck'})),ms)})]).finally(()=>clearTimeout(timer))
}
// Les captures montrent l'adresse de livraison : elles sont effacées de ce PC après un mois.
export async function purgeOld(dir,days=30,now=Date.now(),kinds=/\.(png|json|pdf|html)$/i){
  let removed=0
  for(const entry of await readdir(dir,{withFileTypes:true}).catch(()=>[])){
    if(!entry.isFile()||!kinds.test(entry.name))continue
    const file=path.join(dir,entry.name)
    if(now-(await stat(file).catch(()=>({mtimeMs:now}))).mtimeMs>days*86400000)await unlink(file).then(()=>removed++,()=>{})
  }
  return removed
}
// Robot ouvert et PC branché : Windows ne se met pas en veille tout seul. Sur batterie, rien ne change.
// L'aide s'arrête d'elle-même avec le robot ; aucun réglage de Windows n'est modifié.
export function keepAwake(pid=process.pid,{platform=process.platform,start=spawn}={}){
  if(platform!=='win32')return ()=>{}
  const script="$k=Add-Type -PassThru -Namespace Stock -Name Veille -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);';"+
    "Add-Type -AssemblyName System.Windows.Forms;while(Get-Process -Id "+Number(pid)+" -ErrorAction SilentlyContinue){"+
    "if([System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus -eq 'Online'){[void]$k::SetThreadExecutionState(1)};Start-Sleep -Seconds 45}"
  try{
    const child=start('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{stdio:'ignore',windowsHide:true})
    child.once('error',()=>{});child.unref()
    return ()=>child.kill()
  }catch{return ()=>{}}
}
let leftOpen=0
export const stuckTabs=()=>leftOpen
export async function closeTab(page,ms=5000){
  if(!page||page.isClosed())return true
  try{await within(page.close(),ms);return true}
  catch{if(page.isClosed())return true;leftOpen++;console.log('Un onglet du robot ne se ferme pas. Le robot continue sans l’attendre.');return false}
}

// A tab in the background or in a minimised Opera window stops painting: clicks wait for frames that never
// come. The robot asks the browser to treat its tab as focused and active, and brings it to the front.
export async function keepActive(page){
  try{
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Emulation.setFocusEmulationEnabled',{enabled:true}).catch(()=>{})
    await cdp.send('Page.setWebLifecycleState',{state:'active'}).catch(()=>{})
  }catch{}
  await page.bringToFront().catch(()=>{})
}
export async function pageVisibility(page){
  return page.evaluate(()=>({hidden:document.visibilityState==='hidden',focused:document.hasFocus()})).catch(()=>({hidden:null,focused:null}))
}

// Les dernières lignes du journal, pour le site : jamais de jeton ni d'adresse e-mail. Juste après une bascule du journal,
// la fin de l'ancien fichier est reprise.
const journalFile=(dataDir,name)=>readFile(path.join(dataDir,name),'utf8').catch(()=>'')
const journalClean=(list,bytes)=>{
  const out=list.map(l=>l.replace(/svpc_\S+/g,'svpc_…').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g,'…@…').slice(0,300))
  while(out.length>1&&out.reduce((n,l)=>n+l.length+1,0)>bytes)out.shift()
  return out
}
export async function journalTail(dataDir,{lines=300,bytes=40000}={}){
  let text=await journalFile(dataDir,'journal.log')
  if(text.split('\n').length<=lines)text=await journalFile(dataDir,'journal.old.log')+text
  return journalClean(text.split('\n').filter(l=>l.trim()).slice(-lines),bytes)
}
// Les faits marquants des dernières 24 h : démarrages, redémarrages, vérifications, fenêtres fermées, pannes. Ils restent
// lisibles depuis le site bien après que les lignes ordinaires ont défilé.
const notable=/Robot Windows|PC du robot|redémarre|Plantage|érification|Fenêtre du robot|ne répond plus|n’avance plus|Étape abandonnée|Connexion interrompue|Nouvelle version|Version \S+ publiée|Installation de|refuse|Pause de|planté|Fiche à vérifier|à reprendre|Réouverture|ne se ferment plus|n’a pas répondu/
export async function journalEvents(dataDir,{now=Date.now(),hours=24,lines=200,bytes=30000}={}){
  const text=await journalFile(dataDir,'journal.old.log')+await journalFile(dataDir,'journal.log')
  const recent=l=>{const at=Date.parse(l.slice(0,24));return at>=now-hours*3600000&&at<=now+60000}
  return journalClean(text.split('\n').filter(l=>notable.test(l)&&recent(l)).slice(-lines),bytes)
}

// Screenshot and short facts for each failure, in .data/echecs (the 30 most recent are kept).
export async function saveFailure(dataDir,page,job,detail,{keep=30}={}){
  const dir=path.join(dataDir,'echecs')
  try{
    await mkdir(dir,{recursive:true})
    const name=new Date().toISOString().replace(/[:.]/g,'-')+'-'+String(job.expected_sku||job.expected_supplier_id||'fiche').replace(/[^A-Za-z0-9_-]/g,'').slice(0,60)
    await page.screenshot({path:path.join(dir,name+'.png'),timeout:8000}).catch(()=>{})
    await writeFile(path.join(dir,name+'.json'),JSON.stringify({url:page.url(),...detail},null,1))
    const files=(await readdir(dir)).sort()
    const stems=[...new Set(files.map(f=>f.replace(/\.(png|json)$/,'')))]
    for(const stem of stems.slice(0,Math.max(0,stems.length-keep)))for(const ext of ['.png','.json'])await unlink(path.join(dir,stem+ext)).catch(()=>{})
    return name
  }catch{return null}
}

// Le PC du robot en une ligne de journal : assez de mémoire et de quoi faire tourner un téléphone Android ? Aucun nom, aucune adresse.
const pcQuestion="$c=Get-CimInstance Win32_Processor|Select-Object -First 1;$d=Get-CimInstance Win32_LogicalDisk -Filter \"DeviceID='$env:SystemDrive'\";@{h=[bool](Get-CimInstance Win32_ComputerSystem).HypervisorPresent;v=[bool]$c.VirtualizationFirmwareEnabled;d=[math]::Round($d.FreeSpace/1GB);w=(Get-CimInstance Win32_OperatingSystem).Caption}|ConvertTo-Json -Compress"
export function pcFacts({start=spawn,system=os,ms=20000}={}){
  const go=n=>(n/1024**3).toFixed(1).replace('.',','),cpu=system.cpus()
  const base='PC du robot : '+go(system.totalmem())+' Go de mémoire, '+go(system.freemem())+' libres, '+(cpu[0]?.model||'processeur inconnu').replace(/\s+/g,' ').trim()+' ('+cpu.length+' cœurs)'
  return new Promise(resolve=>{
    let text='',child
    const end=()=>{
      clearTimeout(timer)
      let more=''
      try{const v=JSON.parse(text);more=', '+Number(v.d)+' Go de disque libres, virtualisation '+(v.h===true||v.v===true?'active':'éteinte')+', '+String(v.w||'').replace(/[^\w .]/g,'').slice(0,60)}catch{}
      resolve(base+more+'.')
    }
    const timer=setTimeout(()=>{child?.kill();end()},ms)
    try{
      child=start('powershell.exe',['-NoProfile','-NonInteractive','-Command',pcQuestion],{stdio:['ignore','pipe','ignore'],windowsHide:true})
      child.stdout.on('data',part=>{text=(text+part).slice(0,2000)})
      child.once('error',end);child.once('close',end)
    }catch{end()}
  })
}

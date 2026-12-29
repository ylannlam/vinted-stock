'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {spawn}=require('node:child_process')

const site='https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev/downloads/'
const versionPattern=/^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/
function compare(a,b){
  const left=a.split('.').map(Number),right=b.split('.').map(Number)
  return left[0]-right[0]||left[1]-right[1]||left[2]-right[2]
}
async function request(name,limit){
  const r=await fetch(site+name,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)})
  if(!r.ok||!r.body)throw Error('Téléchargement indisponible ('+r.status+').')
  const chunks=[];let size=0
  for await(const part of r.body){
    size+=part.length
    if(size>limit)throw Error('Téléchargement trop volumineux.')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
async function release(){
  const m=JSON.parse(await request('shein-collector-version.json',2048))
  if(!versionPattern.test(m.version)||!/^[a-f0-9]{64}$/.test(m.sha256))throw Error('Version de mise à jour invalide.')
  return m
}
// Que faire quand le robot s'arrête : 0 = arrêt demandé, 3 = PC dissocié, 75 = redémarrage voulu, le reste = plantage.
// Un plantage relance après 1, 5 puis 15 minutes. Une mise à jour qui plante deux fois de suite dès le départ est mise de côté.
const pauses=[1,5,15],minute=Number(process.env.STOCK_SHEIN_MINUTE_MS)||60000
function afterExit(state,{code,ran,updated}){
  if(code===75)return {state:{crashes:0,quick:0},minutes:0}
  if(code===0||code===3)return {stop:true}
  const quick=ran<3*60000?state.quick+1:0
  if(updated&&quick>=2)return {state:{crashes:0,quick:0},minutes:0,refuse:true}
  const crashes=ran>30*60000?1:state.crashes+1
  return {state:{crashes,quick},minutes:pauses[Math.min(crashes,pauses.length)-1]}
}
// Une version dont l'installation vient d'échouer (réseau coupé, archive incomplète) n'est pas retentée avant six heures :
// sans cela le robot fermait son navigateur et redémarrait toutes les trente minutes pour échouer de nouveau.
const retryAfter=6*3600000
const recentlyFailed=(failed,version,now=Date.now())=>!!failed&&failed.version===version&&now-failed.at<retryAfter
// Seules la version en service et la précédente (pour le retour en arrière) restent sur le disque : chaque version pèse ~16 Mo.
async function pruneVersions(root,keep){
  const updates=path.join(root,'.updates');let removed=0
  for(const entry of await fs.readdir(updates,{withFileTypes:true}).catch(()=>[])){
    if(!entry.isDirectory()||!versionPattern.test(entry.name)||keep.includes(entry.name))continue
    await fs.rm(path.join(updates,entry.name),{recursive:true,force:true}).then(()=>removed++,()=>{})
  }
  return removed
}
// Le robot figé garderait son navigateur ouvert : les deux sont fermés ensemble.
const killTree=child=>spawn('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true}).once('error',()=>child.kill())
function runWorker(dir,root,args,version,failed=()=>null){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(dir,'collector.mjs'),...args],{
      cwd:dir,stdio:['inherit','inherit','inherit','ipc'],
      env:{...process.env,STOCK_SHEIN_DATA_DIR:path.join(root,'.data')}
    })
    // Le robot donne signe de vie toutes les 30 secondes. Compté en passages, pas en heures : la mise en veille ne compte pas.
    let missed=0,heard=false
    child.on('message',m=>{if(m?.type==='alive'){heard=true;missed=0}})
    const watch=setInterval(()=>{if(heard&&++missed===6){console.log('Le robot ne répond plus. Il est redémarré.');killTree(child)}},minute)
    let checking=false
    const timer=setInterval(async()=>{
      if(checking)return
      checking=true
      try{
        const m=await release()
        if(compare(m.version,version)>0&&m.version!==await refused(root)&&!recentlyFailed(failed(),m.version)&&child.connected)child.send({type:'update-ready'},()=>{})
      }catch{}finally{checking=false}
    },30*60*1000)
    child.once('error',e=>{clearInterval(timer);clearInterval(watch);reject(e)})
    child.once('exit',code=>{clearInterval(timer);clearInterval(watch);resolve(code??1)})
  })
}
function run(file,args,options){
  return new Promise((resolve,reject)=>{
    const child=spawn(file,args,{stdio:'inherit',...options})
    child.once('error',reject);child.once('exit',code=>resolve(code??1))
  })
}
async function installDependencies(dir){
  const pkg=JSON.parse(await fs.readFile(path.join(dir,'package.json'),'utf8'))
  for(const name of Object.keys(pkg.dependencies||{})){
    try{
      const installed=JSON.parse(await fs.readFile(path.join(dir,'node_modules',name,'package.json'),'utf8'))
      if(installed.version===pkg.dependencies[name])continue
    }catch{}
    const npm=path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js')
    if(await run(process.execPath,[npm,'ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund'],{cwd:dir})!==0)throw Error('Installation des dépendances interrompue.')
    return
  }
}
const readMark=async(root,name)=>{const v=(await fs.readFile(path.join(root,'.updates',name),'utf8').catch(()=>'')).trim();return versionPattern.test(v)?v:null}
const refused=async root=>{const v=await readMark(root,'refused');return v==='0.0.0'?null:v}
// An interrupted write never leaves a half-written marker.
async function writeMark(root,name,value){
  const temp=path.join(root,'.updates',name+'-'+randomUUID()+'.tmp')
  await fs.mkdir(path.dirname(temp),{recursive:true})
  await fs.writeFile(temp,value)
  await fs.rename(temp,path.join(root,'.updates',name))
}
// Retour à la version qui marchait avant. La version refusée n'est plus reprise ; la suivante le sera.
async function goBack(root,version,base){
  const previous=await readMark(root,'previous')
  await writeMark(root,'refused',version)
  await writeMark(root,'active',previous&&previous!==version?previous:base)
}
async function stage(root,m,from){
  const updates=path.join(root,'.updates')
  await fs.mkdir(updates,{recursive:true})
  const temp=await fs.mkdtemp(path.join(updates,'stage-'))
  try{
    const archive=await request('shein-collector.zip?v='+m.sha256,4*1024*1024)
    if(createHash('sha256').update(archive).digest('hex')!==m.sha256)throw Error('Le téléchargement diffère de la version annoncée.')
    const zip=path.join(temp,'download.zip')
    await fs.writeFile(zip,archive)
    const extract=[
      "$ErrorActionPreference='Stop'",
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$z=[IO.Compression.ZipFile]::OpenRead($env:SHEIN_UPDATE_ZIP)',
      "try { foreach($e in $z.Entries){ $n=$e.FullName; if($n -match '^[A-Za-z0-9][A-Za-z0-9_-]*[.](?:mjs|cjs|js)$' -or $n -in @('package.json','package-lock.json')){ if($e.Length -gt 1MB){throw 'Archive invalide'}; [IO.Compression.ZipFileExtensions]::ExtractToFile($e,(Join-Path $env:SHEIN_UPDATE_STAGE $n)) } } } finally {$z.Dispose()}"
    ].join('; ')
    if(await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',extract],{env:{...process.env,SHEIN_UPDATE_ZIP:zip,SHEIN_UPDATE_STAGE:temp}})!==0)throw Error('Extraction interrompue.')
    const pkg=JSON.parse(await fs.readFile(path.join(temp,'package.json'),'utf8'))
    if(pkg.name!=='stock-vinted-shein-collector'||pkg.version!==m.version)throw Error('Le paquet ne correspond pas à la version annoncée.')
    await fs.unlink(zip)
    await installDependencies(temp)
    if(await run(process.execPath,['--input-type=module','-e',"await import('./collector.mjs')"],{cwd:temp})!==0)throw Error('Le nouveau robot ne peut pas démarrer.')
    const dest=path.join(updates,m.version)
    try{await fs.rename(temp,dest)}catch(e){if(!await fs.stat(dest).then(x=>x.isDirectory(),()=>false))throw e}
    // An interrupted download or installation never replaces the working release.
    if(from)await writeMark(root,'previous',from)
    await writeMark(root,'refused','0.0.0')
    await writeMark(root,'active',m.version)
    await syncLauncher(dest,root)
    return dest
  }finally{
    const resolved=path.resolve(temp)
    if(path.dirname(resolved)===path.resolve(updates)&&path.basename(resolved).startsWith('stage-'))await fs.rm(resolved,{recursive:true,force:true})
  }
}
// Le lanceur suit la version active. Si Windows refuse la copie, elle est retentée à chaque démarrage
// (avant : l'erreur était avalée et le lanceur restait ancien sans rien dire).
async function syncLauncher(from,root){
  const next=path.join(root,'.updates','launcher-'+randomUUID()+'.tmp')
  try{
    const [wanted,current]=await Promise.all([fs.readFile(path.join(from,'launcher.cjs')),fs.readFile(path.join(root,'launcher.cjs')).catch(()=>null)])
    if(current&&wanted.equals(current))return true
    await fs.writeFile(next,wanted)
    await fs.rename(next,path.join(root,'launcher.cjs'))
    return true
  }catch{
    await fs.rm(next,{force:true}).catch(()=>{})
    console.log('Lanceur du robot non remplacé pour l’instant. Nouvel essai au prochain démarrage.')
    return false
  }
}
async function main(){
  const root=__dirname,base=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8')).version
  const args=process.argv.slice(2)
  let restarted=false,state={crashes:0,quick:0},failed=null
  for(;;){
    let version=base,dir=root
    const active=await readMark(root,'active')
    if(active&&compare(active,base)>0){
      const cached=path.join(root,'.updates',active)
      if(await fs.stat(path.join(cached,'collector.mjs')).then(f=>f.isFile(),()=>false)){dir=cached;version=active;await syncLauncher(cached,root)}
    }
    try{
      const m=await release()
      if(compare(m.version,version)>0&&m.version!==await refused(root)&&!recentlyFailed(failed,m.version)){
        try{dir=await stage(root,m,version)}catch(e){failed={version:m.version,at:Date.now()};throw e}
        version=m.version;failed=null;console.log('Robot mis à jour en version '+m.version+'.')
      }
    }catch(e){console.log('Mise à jour différée. '+e.message)}
    await pruneVersions(root,[version,await readMark(root,'active'),await readMark(root,'previous')].filter(Boolean)).catch(()=>{})
    const started=Date.now()
    let code=1
    try{
      await installDependencies(dir)
      code=await runWorker(dir,root,restarted?args.filter(x=>x!=='--associer'):args,version,()=>failed)
    }catch(e){console.log(e.message)}
    const next=afterExit(state,{code,ran:Date.now()-started,updated:version!==base&&!await refused(root)})
    if(next.stop)return code
    state=next.state;restarted=true
    if(next.refuse){await goBack(root,version,base);console.log('La version '+version+' s’arrête dès le départ. Retour à la version précédente.')}
    if(next.minutes){console.log('Le robot s’est arrêté tout seul. Il repart dans '+next.minutes+' minute'+(next.minutes>1?'s':'')+'. Pour l’arrêter vraiment, ferme cette fenêtre.');await new Promise(done=>setTimeout(done,next.minutes*minute))}
  }
}
module.exports={afterExit,compare,goBack,pruneVersions,readMark,recentlyFailed,release,stage,writeMark}
if(require.main===module)main().then(c=>{process.exitCode=c}).catch(e=>{console.error(e.message);process.exitCode=1})

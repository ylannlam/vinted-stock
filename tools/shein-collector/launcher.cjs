'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {spawn}=require('node:child_process')

const site='https://vinted-stock.vercel.app/downloads/'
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
function runWorker(dir,root,args,version){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(dir,'collector.mjs'),...args],{
      cwd:dir,stdio:['inherit','inherit','inherit','ipc'],
      env:{...process.env,STOCK_SHEIN_DATA_DIR:path.join(root,'.data')}
    })
    let checking=false
    const timer=setInterval(async()=>{
      if(checking)return
      checking=true
      try{
        const m=await release()
        if(compare(m.version,version)>0&&child.connected)child.send({type:'update-ready'},()=>{})
      }catch{}finally{checking=false}
    },30*60*1000)
    child.once('error',e=>{clearInterval(timer);reject(e)})
    child.once('exit',code=>{clearInterval(timer);resolve(code??1)})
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
async function stage(root,m){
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
    const marker=path.join(updates,'active-'+randomUUID()+'.tmp')
    await fs.writeFile(marker,m.version)
    await fs.rename(marker,path.join(updates,'active'))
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
  let restarted=false
  for(;;){
    let version=base,dir=root
    const active=(await fs.readFile(path.join(root,'.updates','active'),'utf8').catch(()=>'' )).trim()
    if(versionPattern.test(active)&&compare(active,base)>0){
      const cached=path.join(root,'.updates',active)
      if(await fs.stat(path.join(cached,'collector.mjs')).then(f=>f.isFile(),()=>false)){dir=cached;version=active;await syncLauncher(cached,root)}
    }
    try{
      const m=await release()
      if(compare(m.version,version)>0){dir=await stage(root,m);version=m.version;console.log('Robot mis à jour en version '+m.version+'.')}
    }catch(e){console.log('Mise à jour différée. '+e.message)}
    await installDependencies(dir)
    const code=await runWorker(dir,root,restarted?args.filter(x=>x!=='--associer'):args,version)
    if(code!==75)return code
    restarted=true
  }
}
module.exports={compare,release,stage}
if(require.main===module)main().then(c=>{process.exitCode=c}).catch(e=>{console.error(e.message);process.exitCode=1})

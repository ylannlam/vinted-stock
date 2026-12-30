// Contrôle de démarrage. Avant de travailler, le robot vérifie une à une les choses dont il a besoin et le dit en clair, dans sa
// fenêtre noire et sur le site (page Concurrents) : le site lui répond et le reconnaît, le suivi des concurrents est allumé,
// sa fenêtre Vinted s'ouvre, Vinted laisse lire une page, le téléphone des recherches par photo est là, et le robot se
// relancera à l'ouverture de Windows. Une seule page Vinted est lue pour ce contrôle : une recherche publique.
// Ce fichier garde aussi trois protections du lancement : un seul robot par dossier, une fenêtre noire qui ne se fige plus
// au clic, et le raccourci de démarrage automatique.
import {spawn} from 'node:child_process'
import {access} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import net from 'node:net'
import path from 'node:path'

const minutes=s=>Math.max(1,Math.round(Number(s)/60)),short=v=>String(v||'').replace(/\s+/g,' ').trim().slice(0,90)
const exists=file=>access(file).then(()=>true,()=>false)
const several=(n,one,many)=>n+' '+(n>1?many:one)

// api : parle au site. vinted : ouvre la fenêtre Vinted et lit une page d'essai. phone : le téléphone est-il installé ici ?
// autostart : le raccourci de démarrage ('present', 'created', 'missing', 'failed' ou 'unknown').
// Rend les points vérifiés : {k, s: 'ok' | 'warn' | 'fail', t: la phrase}.
// Une page d'essai qui ne se charge pas est relue deux fois (wait, again) : au démarrage, le PC est souvent encore chargé.
export async function startupCheck({api,clothes=false,vinted,phone,autostart,wait=ms=>new Promise(r=>setTimeout(r,ms)),again=20000}){
  const steps=[],add=(k,s,t)=>{steps.push({k,s,t})},kind=clothes?'de vêtements':'d’articles'
  // Une seule question au site : elle dit s'il répond, s'il reconnaît ce robot, et ce qu'il a pour lui.
  let status=null
  try{status=await api({action:'rival_status'})}
  catch(e){
    add('site','fail',e?.status===401?'Le site ne reconnaît plus ce robot : relance « run.bat --associer ».'
      :e?.status?'Le site a refusé la demande du robot ('+short(e.message)+'). Le robot réessaie tout seul.':'Le site ne répond pas ('+short(e?.message)+'). Le robot réessaie tout seul.')
  }
  if(status){
    if(status.enabled===false){status=null;add('site','fail','Ce robot est en pause sur le site : rallume-le dans Catalogue fournisseur, « Robot Windows ».')}
    else{
      add('site','ok','Le site répond et reconnaît ce robot.')
      if(!status.on)add('work','fail','Le suivi des concurrents est éteint sur le site : rallume-le dans l’onglet Concurrents.')
      else if(status.paused)steps.push({k:'work',s:'warn',pause:true,t:status.reason==='rest'?'Vinted a refusé ce PC plusieurs fois de suite : le robot se repose encore '+minutes(status.paused)+' min. L’autre robot lit ses comptes en attendant.'
        :'Vinted a '+(status.reason==='human_check'?'demandé une vérification':'refusé une page')+' il y a peu : nouvel essai dans '+minutes(status.paused)+' min.'})
      else if(!status.accounts)add('work','warn','Aucun compte '+kind+' à suivre pour l’instant : le robot cherche de nouveaux comptes.')
      else add('work','ok',several(status.accounts,'compte','comptes')+' '+kind+' à suivre'+(status.due?', dont '+status.due+' à lire maintenant.':', tous lus il y a peu.'))
    }
  }
  // Suivi éteint, ou Vinted en pause après un refus : aucune page n'est demandée à Vinted.
  if(vinted&&status?.on&&!status.paused){
    const look=()=>vinted().catch(e=>({problem:'window',detail:e?.message}))
    let read=await look()
    // Un refus ou une vérification ne se retente pas : la page suivante attend dix minutes, comme toujours.
    for(let k=0;k<2&&read?.problem&&!['window','human_check','refused'].includes(read.problem);k++){await wait(again);read=await look()}
    if(read?.problem==='window')add('window','fail','La fenêtre Vinted ne s’ouvre pas : installe Microsoft Edge ou Google Chrome sur ce PC, puis relance le robot.')
    else{
      add('window','ok','La fenêtre Vinted est ouverte.')
      if(read?.problem==='human_check')add('vinted','fail','Vinted demande une vérification sur ce PC. Le robot n’y touche pas : il réessaie une page toutes les dix minutes.')
      else if(read?.problem==='refused')add('vinted','fail','Vinted refuse les pages de ce PC. Le robot réessaie une page toutes les dix minutes.')
      else if(read?.problem)add('vinted','warn','La page Vinted d’essai ne s’est pas chargée (3 essais). Le robot continue : cette ligne se corrige toute seule à sa première lecture réussie.')
      else if(!read?.items?.length)add('vinted','warn','Vinted a répondu, mais la page d’essai était vide.')
      else add('vinted','ok','Vinted répond : '+several(read.items.length,'annonce lue','annonces lues')+' sur la page d’essai.')
    }
  }
  if(phone){
    const here=await phone().catch(()=>false)
    add('phone',here?'ok':'warn',here?'Le téléphone Android est installé : il démarre à sa première recherche, et cette ligne dira s’il a démarré.'
      :'Pas de téléphone Android sur ce PC : la recherche par photo ne se fait pas ici.'+(clothes?' Le téléphone de l’autre robot cherche aussi les vêtements.':''))
  }
  if(autostart){
    const state=await autostart().catch(()=>'failed')
    if(state==='present')add('autostart','ok','Le robot se relance tout seul à l’ouverture de Windows.')
    else if(state==='created')add('autostart','ok','Démarrage automatique mis en place : le robot se relancera tout seul à l’ouverture de Windows.')
    else if(state==='missing')add('autostart','warn','Le robot ne se relance pas tout seul à l’ouverture de Windows : lance « demarrage.ps1 » une fois.')
    else if(state==='failed')add('autostart','warn','Démarrage automatique non mis en place : lance « demarrage.ps1 » une fois.')
  }
  return steps
}
const marks={ok:' OK  ',warn:' ??  ',fail:' !!  '}
// Un point du contrôle a changé depuis le démarrage (la première lecture Vinted a réussi, le téléphone a démarré ou non) :
// il remplace l'ancien, à la même place. Rend null si rien ne change.
export function amendCheck(steps,step){
  const at=steps.findIndex(s=>s.k===step.k)
  if(at>=0&&steps[at].s===step.s&&steps[at].t===step.t)return null
  return at>=0?steps.map((s,k)=>k===at?step:s):[...steps,step]
}
export const amendLines=(steps,step)=>['Contrôle de démarrage, mise à jour :',(marks[step.s]||' --  ')+step.t,checkLines(steps).at(-1)]
// Le contrôle après le démarrage. Il se corrige tout seul quand le robot en apprend plus : première page Vinted lue (la
// page d'essai n'avait pas chargé, ou Vinted était en pause), téléphone démarré ou non. Chaque changement est écrit (say)
// et signalé (changed) pour repartir vers le site. Rien n'est dit deux fois.
export function checkBook({clothes=false,say=console.log,changed=()=>{},hour=()=>new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}={}){
  let steps=null,read=false,phone=null
  const amend=step=>{
    const next=steps&&amendCheck(steps,step)
    if(!next)return
    steps=next
    for(const line of amendLines(next,step))say(line)
    changed(next)
  }
  return {
    // Le contrôle de démarrage vient de finir.
    open(first){steps=first},
    steps:()=>steps,
    // Un dressing ou une recherche vient d'être lu sur Vinted.
    vintedRead(){
      if(read||!steps)return
      read=true
      if(steps.find(s=>s.k==='work')?.pause)amend({k:'work',s:'ok',t:'La pause Vinted est finie : le suivi a repris à '+hour()+'.'})
      else if(steps.find(s=>s.k==='vinted')?.s!=='ok')amend({k:'vinted',s:'ok',t:'Vinted répond : première lecture réussie à '+hour()+'.'})
    },
    // Le téléphone répond à chaque recherche : la ligne ne bouge que s'il démarre ou cale.
    phoneStarted(ok){
      if(!steps||ok===phone)return
      phone=ok
      amend({k:'phone',s:ok?'ok':clothes?'warn':'fail',t:ok?'Le téléphone Android a démarré à '+hour()+' : la recherche par photo se fait ici.'
        :'Le téléphone Android est installé mais ne démarre pas sur ce PC.'+(clothes?' Le téléphone de l’autre robot cherche aussi les vêtements.':' La recherche par photo ne se fait pas : ouvre « Téléphone du robot » sur le bureau pour voir ce qui bloque.')})
    }}
}
// Le contrôle, tel qu'il s'écrit dans la fenêtre noire et dans le journal.
export function checkLines(steps){
  const fails=steps.filter(s=>s.s==='fail').length,notes=steps.filter(s=>s.s==='warn').length
  return ['Contrôle de démarrage :',...steps.map(s=>(marks[s.s]||' --  ')+s.t),
    fails?'Résultat : '+several(fails,'point','points')+' à corriger (lignes « !! »). Le robot reste ouvert et réessaie tout seul.'
      :notes?'Résultat : le robot marche. '+several(notes,'point','points')+' à savoir (lignes « ?? »).':'Résultat : tout marche, le robot travaille.']
}

// Un seul robot par dossier. Lancé deux fois (le démarrage automatique, puis un double-clic), le second fermait la fenêtre
// Vinted du premier. Le verrou est un canal nommé de Windows : il disparaît avec le programme, même tué. Rend null si un autre
// robot tourne déjà.
export function singleInstance(dataDir,{platform=process.platform}={}){
  if(platform!=='win32')return Promise.resolve({close(){}})
  return new Promise(resolve=>{
    const server=net.createServer(socket=>socket.destroy())
    server.once('error',e=>resolve(e.code==='EADDRINUSE'?null:{close(){}}))
    server.listen('\\\\.\\pipe\\stock-vinted-robot-'+createHash('sha256').update(path.resolve(dataDir).toLowerCase()).digest('hex').slice(0,20),()=>{
      server.unref();resolve({close:()=>server.close()})
    })
  })
}

const powershell=(script,env,options)=>new Promise(resolve=>{
  try{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{env:{...process.env,...env},...options})
    const timer=setTimeout(()=>child.kill(),45000)
    child.once('error',()=>{clearTimeout(timer);resolve(1)});child.once('exit',code=>{clearTimeout(timer);resolve(code??1)})
  }catch{resolve(1)}
})
// Un clic dans la fenêtre noire met Windows en « sélection » : tout programme qui y écrit se fige jusqu'à la touche Entrée,
// robot et lanceur compris. Ce mode est coupé pour cette fenêtre-ci (on peut encore copier par le menu de la fenêtre).
export function calmConsole({platform=process.platform,tty=process.stdout.isTTY,run=powershell}={}){
  if(platform!=='win32'||!tty)return Promise.resolve(false)
  const script="$k=Add-Type -PassThru -Namespace Stock -Name Fenetre -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern IntPtr GetStdHandle(int n);"
    +"[DllImport(\"kernel32.dll\")] public static extern bool GetConsoleMode(IntPtr h,out uint m);[DllImport(\"kernel32.dll\")] public static extern bool SetConsoleMode(IntPtr h,uint m);';"
    +"$h=$k::GetStdHandle(-10);$m=[uint32]0;if(-not $k::GetConsoleMode($h,[ref]$m)){exit 2};if(-not $k::SetConsoleMode($h,[uint32]((($m -band 0xFFBF) -bor 0x80)))){exit 3}"
  // Sans « windowsHide » : le programme lancé doit partager cette fenêtre noire pour pouvoir la régler.
  return run(script,{},{stdio:['inherit','ignore','ignore']}).then(code=>code===0)
}
export const startupLink=(appdata=process.env.APPDATA)=>path.join(appdata||'','Microsoft','Windows','Start Menu','Programs','Startup','Robot SHEIN - Stock Vinted.lnk')
// Le raccourci de démarrage (le même que « demarrage.ps1 »). create : le poser s'il manque. root : le dossier de run.bat.
export async function ensureAutostart({root,create=false,platform=process.platform,appdata=process.env.APPDATA,run=powershell}){
  if(platform!=='win32'||!appdata||!root)return 'unknown'
  const link=startupLink(appdata),bat=path.join(root,'run.bat')
  if(await exists(link))return 'present'
  if(!await exists(bat))return 'unknown'
  if(!create)return 'missing'
  const script="$ErrorActionPreference='Stop';$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:STOCK_LINK);$s.TargetPath=$env:STOCK_BAT;$s.WorkingDirectory=$env:STOCK_ROOT;$s.WindowStyle=7;$s.Save()"
  const code=await run(script,{STOCK_LINK:link,STOCK_BAT:bat,STOCK_ROOT:root},{stdio:'ignore',windowsHide:true})
  return code===0&&await exists(link)?'created':'failed'
}

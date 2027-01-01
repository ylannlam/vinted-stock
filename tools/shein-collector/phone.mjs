// Recherche par photo dans les applis Temu et SHEIN, sur un téléphone Android installé dans ce PC (l'émulateur officiel de
// Google). Pour un article vendu par un concurrent : la photo est mise dans le téléphone, l'appli la cherche, le robot lit les
// premiers produits (photo, titre, prix), le site dit lequel est le même, et le robot copie le lien de celui-là.
// Il n'appuie jamais sur un bouton de panier ou d'achat, ne se connecte pas et ne touche à aucune vérification.
// Des pages SHEIN affichent l'adresse de livraison : seuls la photo, le titre, le prix et le lien du produit sont lus.
import {execFile,spawn} from 'node:child_process'
import {deflateSync} from 'node:zlib'
import {stat,access,mkdir,writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {phoneReader} from './phone-reader.mjs'

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
export const phoneFolder=path.join(process.env.USERPROFILE||os.homedir(),'android-emulateur')
// Le lecteur d'écran (source : phone-reader.java). L'outil d'Android attend que la page ne bouge plus : sur Temu, jamais.
const readerThere='/data/local/tmp/stockvinted.dex'
const serial='emulator-5580',apps={temu:'com.einnovation.temu',shein:'com.zzkko'}
export const mostCards=8,deepCards=16
// Le site refuse un envoi de plus de 4,5 Mo. Les photos des produits sont découpées plus petites quand il y en a 16, et si
// l'envoi reste trop lourd (écran inhabituel), les derniers produits lus sont laissés.
export function fitCards(cards,max=3600000){
  const kept=[];let weight=0
  for(const card of cards){weight+=card.image.length+400;if(weight>max)break;kept.push(card)}
  return kept
}

// ——— Lecture de l'écran. ———
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}
const decode=v=>v.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi,(all,d,x,n)=>d?String.fromCodePoint(+d):x?String.fromCodePoint(parseInt(x,16)):entities[n]??all)
const clean=v=>decode(v||'').replace(/[\u200B-\u200F\u2060\uFFFC]/g,'').replace(/\s+/g,' ').trim()
export function readNodes(xml){
  const nodes=[]
  for(const [,inside] of String(xml||'').matchAll(/<node\s([^>]*?)\/?>/g)){
    const read=name=>(' '+inside).match(new RegExp(' '+name+'="([^"]*)"'))?.[1]||''
    const box=(read('bounds').match(/-?\d+/g)||[]).map(Number)
    if(box.length===4&&box[2]>box[0]&&box[3]>box[1])nodes.push({kind:read('class').split('.').pop(),id:read('resource-id').split('/').pop(),text:clean(read('text')),desc:clean(read('content-desc')),box})
  }
  return nodes
}
const inside=(a,b)=>a[0]>=b[0]-2&&a[1]>=b[1]-2&&a[2]<=b[2]+2&&a[3]<=b[3]+2
const priceOf=v=>{const m=v.match(/^(\d[\d .]{0,8}),(\d\d) ?€/);return m?Number(m[1].replace(/[ .]/g,'')+'.'+m[2]):null}
// Les produits visibles : la zone de leur photo, leur titre complet, leur prix (« Dès 15,90 € » : from).
export function readCards(shop,nodes){
  const cards=[]
  for(const node of nodes){
    const wide=node.box[2]-node.box[0]
    let frame,photo
    if(shop==='temu'){
      if(node.id!=='goods_item_container'||!node.desc)continue
      frame=node.box;photo=nodes.find(n=>n.id==='goods_iv'&&inside(n.box,frame))?.box
    }else{
      if(node.kind!=='View'||node.desc.length<8||wide<360||wide>600)continue
      photo=node.box;frame=nodes.find(n=>n.kind==='RelativeLayout'&&n.box[0]===photo[0]&&n.box[1]===photo[1]&&inside(photo,n.box))?.box||photo
    }
    // Une photo presque toute cachée ne se compare pas : elle sera lue un peu plus bas.
    if(!photo||photo[3]-photo[1]<(photo[2]-photo[0])*.6)continue
    const words=nodes.filter(n=>n.text&&inside(n.box,frame)),at=words.findIndex(n=>priceOf(n.text)!==null)
    cards.push({title:node.desc.slice(0,200).trim(),price:at<0?null:priceOf(words[at].text),from:at>0&&/^(?:dès|à partir de|from)$/i.test(words[at-1].text),photo})
  }
  return cards
}
// Ce que l'appli demande à l'utilisateur. « check » : une vérification. « login » : une connexion. Les titres des produits ne
// comptent pas (un puzzle ou un « vérificateur » est un article comme un autre).
export function readDemand(activity,nodes){
  const texts=nodes.filter(n=>n.id!=='goods_item_container'&&n.id!=='tv_title').flatMap(n=>[n.text,n.desc]).filter(t=>t&&t.length<90)
  if(/captcha|riskverify|risk_verify/i.test(activity)||texts.some(t=>/vérification de (?:la )?sécurité|security verification|je suis humain|verify (?:that )?you|faites glisser|glissez (?:pour|le|la)|slide to (?:verify|complete)/i.test(t)))return 'check'
  if(/login|signin|sign_in/i.test(activity)||nodes.some(n=>n.kind==='EditText')&&texts.some(t=>/^(?:se connecter|connexion|sign in|log in)$/i.test(t)))return 'login'
  return null
}
// Bouton de panier ou d'achat sous le doigt, ou juste à côté : le robot n'appuie pas.
const forbidden=/ajouter au panier|add to cart|^(?:mon )?panier$|^cart$|^(?:acheter|buy)\b|passer (?:la )?commande|^commander|checkout|paiement/i
export const refused=(x,y,nodes)=>nodes.some(n=>[n.text,n.desc].some(t=>t&&forbidden.test(t))&&x>n.box[0]-25&&x<n.box[2]+25&&y>n.box[1]-25&&y<n.box[3]+25)

// ——— Photos lues à l'écran. ———
const table=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xEDB88320^n>>>1:n>>>1;return n>>>0})
const crc=data=>{let c=0xFFFFFFFF;for(const b of data)c=table[(c^b)&255]^c>>>8;return (c^0xFFFFFFFF)>>>0}
function chunk(name,data){
  const body=Buffer.concat([Buffer.from(name,'latin1'),data]),out=Buffer.alloc(body.length+8)
  out.writeUInt32BE(data.length);body.copy(out,4);out.writeUInt32BE(crc(body),body.length+4)
  return out
}
// Un morceau de l'écran (image brute d'Android : largeur, hauteur, format, puis les points), réduit et rendu en PNG.
export function cutScreen(raw,box,width=260){
  const w=raw.readUInt32LE(0),h=raw.readUInt32LE(4),head=raw.length-w*h*4
  if(w<200||h<200||w>4000||h>8000||head<12||head>64)throw Error('écran illisible')
  const [x0,y0,x1,y1]=[Math.max(0,box[0]),Math.max(0,box[1]),Math.min(w,box[2]),Math.min(h,box[3])],step=Math.max(1,Math.round((x1-x0)/width))
  const cols=Math.floor((x1-x0)/step),rows=Math.floor((y1-y0)/step)
  if(cols<1||rows<1)throw Error('écran illisible')
  const lines=Buffer.alloc(rows*(1+cols*3))
  for(let r=0,o=0;r<rows;r++){
    o++
    for(let c=0;c<cols;c++)for(let k=0;k<3;k++){
      let sum=0
      for(let i=0;i<step;i++)for(let j=0;j<step;j++)sum+=raw[head+((y0+r*step+i)*w+x0+c*step+j)*4+k]
      lines[o++]=Math.round(sum/(step*step))
    }
  }
  const size=Buffer.alloc(13);size.writeUInt32BE(cols);size.writeUInt32BE(rows,4);size[8]=8;size[9]=2
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',size),chunk('IDAT',deflateSync(lines,{level:9})),chunk('IEND',Buffer.alloc(0))])
}

// Le lien copié s'affiche dans la bulle d'Android : c'est là qu'il est lu. Seulement un lien de partage de l'appli.
export const readLink=(shop,xml)=>decode(String(xml||'')).match(shop==='temu'?/https:\/\/share\.temu\.com\/[A-Za-z0-9_-]{4,40}/:/https:\/\/onelink\.shein\.com\/[A-Za-z0-9_-]{1,12}\/[A-Za-z0-9_-]{4,40}(?:\?shc=[A-Za-z0-9_-]{1,60})?/)?.[0]||''
const vintedImage=v=>{try{const u=new URL(v);return u.protocol==='https:'&&!u.port&&!u.username&&/(^|\.)vinted\.net$/i.test(u.hostname)}catch{return false}}

const labels={temu:{album:/dans l['’]album|from album/i},shein:{album:/^(?:sélectionner une photo|select (?:a )?photo)$/i}}
const shareLabel=/^(?:partager|share)$/i,copyLabel=/^(?:copier le lien|copy link)$/i
// -crash-report-mode : sans lui, un plantage affiche une fenêtre « envoyer un rapport ? » qui bloque aussi le démarrage suivant.
const start=['-avd','robot-temu','-no-audio','-no-boot-anim','-no-metrics','-gpu','host','-port','5580','-no-snapshot','-qt-hide-window','-crash-report-mode','disabled']
const stop=(name,problem)=>Object.assign(Error(name),{problem})
// Le début d'un titre, sans pastille (« Top sélection »), majuscule, accent ni ponctuation : la fiche ne l'écrit pas toujours comme la liste.
const plainTitle=v=>String(v||'').normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g,'')
const badge=/^(?:(?:top sélection|sélection|entrepôt local|meilleure vente|pub|offre éclair|nouveau)\s+)+/i
export const titleStart=title=>plainTitle(String(title||'').replace(badge,'')).slice(0,20)

// run : lance adb et rend sa sortie. launch : démarre le téléphone. Remplacés dans les tests.
// onStart(true | false) : le téléphone vient de démarrer, ou n'a pas réussi à démarrer.
export function createPhone({folder=phoneFolder,dataDir,log=console.log,now=()=>Date.now(),wait=pause,get=fetch,run,launch,installed,onStart}={}){
  const adb=path.join(folder,'sdk','platform-tools','adb.exe')
  run||=(args,ms)=>new Promise((resolve,reject)=>{
    const child=spawn(adb,args,{stdio:['ignore','pipe','pipe'],windowsHide:true}),out=[];let error=''
    const timer=setTimeout(()=>child.kill(),ms)
    child.stdout.on('data',d=>out.push(d));child.stderr.on('data',d=>{error=(error+d).slice(-500)})
    child.once('error',e=>{clearTimeout(timer);reject(e)})
    child.once('close',code=>{clearTimeout(timer);code===0?resolve(Buffer.concat(out)):reject(Error(error.trim()||'adb '+code))})
  })
  // Rend de quoi arrêter de force ce démarrage-là, et lui seul, s'il reste bloqué.
  // Sans « detached » : avec lui, deux fenêtres noires s'ouvrent à chaque démarrage. Le téléphone survit quand même à l'arrêt du robot.
  launch||=()=>{
    const settings=path.join(folder,'reglages')
    const child=spawn(path.join(folder,'sdk','emulator','emulator.exe'),start,{stdio:'ignore',windowsHide:true,
      env:{...process.env,ANDROID_SDK_ROOT:path.join(folder,'sdk'),ANDROID_HOME:path.join(folder,'sdk'),ANDROID_AVD_HOME:path.join(folder,'avd'),ANDROID_USER_HOME:settings,ANDROID_EMULATOR_HOME:settings}})
    child.once('error',()=>{});child.unref()
    const gone=()=>!child.pid||child.exitCode!==null||!!child.signalCode
    return Object.assign(()=>new Promise(resolve=>{
      if(gone())return resolve()
      execFile('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:10000},()=>resolve())
    }),{gone})
  }
  installed||=()=>Promise.all([adb,path.join(folder,'sdk','emulator','emulator.exe'),path.join(folder,'avd','robot-temu.ini')].map(f=>access(f))).then(()=>true,()=>false)
  // Le téléphone est ouvert par l'icône du bureau (telephone.ps1), pour s'y connecter à la main : le robot n'y touche pas. Oublié plus de 3 heures, le signal ne compte plus.
  const busy=()=>stat(path.join(folder,'occupe')).then(s=>Date.now()-s.mtimeMs<10800000,()=>false)
  let offUntil=0,mine=false,lastUse=0,lastLink='',lastTitle='',shown=null,ended=false,failed=0,force=null,bootedAt=-1e9,offs=0,setFor=null,scrolls=0,restarting=null
  // La liaison avec le téléphone saute parfois une seconde : la commande est refaite.
  // Un appui (touch) n'est refait que si le téléphone était introuvable, donc sûrement pas appuyé : deux appuis de suite
  // pourraient tomber sur un bouton de la page suivante.
  async function device(args,ms=20000,touch=false){
    const cut=touch?/offline|device .*not found|no devices/i:/offline|not found|closed|protocol|reset|^adb (?:\d+|null)$/i
    for(let k=0;;k++)try{return await run(['-s',serial,...args],ms)}catch(error){if(ended||k>=4||!cut.test(error.message))throw error;await wait(1500)}
  }
  // « true » : un « grep » sans résultat ou un écran illisible n'est pas une panne. Une liaison coupée en reste une.
  const shell=async(command,ms,touch)=>(await device(['shell',command+'; true'],ms,touch)).toString('utf8')
  const alive=async()=>(await run(['-s',serial,'shell','getprop sys.boot_completed'],8000).catch(()=>'')).toString().trim()==='1'
  async function wake(){
    if(await alive()){offs=0;onStart?.(true);return}
    log('Téléphone Android : démarrage.')
    force=launch();mine=true
    // Relancé juste après un plantage, l'émulateur se croit encore ouvert et se referme aussitôt : il est relancé, trois fois au plus.
    let again=0
    for(const end=now()+240000;now()<end&&!ended;){
      await wait(3000)
      if(await alive()){await wait(20000);bootedAt=now();offs=0;onStart?.(true);return}
      if(force?.gone?.()){if(++again>3)break;await wait(8000);if(!ended)force=launch()}
    }
    if(!ended&&!await busy())await off()
    if(!ended)onStart?.(false)
    throw stop('le téléphone ne démarre pas','phone_off')
  }
  const activity=async()=>(await shell('dumpsys activity activities | grep -m1 topResumedActivity')).match(/ u\d+ (\S+\/\S+)/)?.[1]||''
  async function screen(windows){
    for(let k=0;k<4&&!ended;k++){
      const xml=await shell('CLASSPATH=/system/framework/uiautomator.jar:'+readerThere+' app_process /system/bin Lecteur '+(windows?'windows ':'')+'2>/dev/null')
      if(xml.includes('<node'))return windows?xml:readNodes(xml)
      await wait(900)
    }
    throw Error('écran illisible')
  }
  // L'image brute de l'écran. Coupée en route, elle arrive incomplète sans erreur : elle est reprise.
  async function capture(){
    for(let k=0;k<4&&!ended;k++){
      const raw=await device(['exec-out','screencap'],20000)
      if(raw.length>16){const rest=raw.length-raw.readUInt32LE(0)*raw.readUInt32LE(4)*4;if(rest>=12&&rest<=64)return raw}
      await wait(900)
    }
    throw Error('image de l’écran incomplète')
  }
  async function press(x,y,nodes){
    if(refused(x,y,nodes))throw Error('bouton interdit sous le doigt')
    await shell('input tap '+Math.round(x)+' '+Math.round(y),20000,true)
  }
  const middle=box=>[(box[0]+box[2])/2,(box[1]+box[3])/2]
  // Attend que l'écran montre ce qui est cherché. Une connexion ou une vérification arrête tout.
  // Juste après l'allumage, ou sur un PC plus lent, les applis mettent plus de temps à répondre.
  async function until(find,ms,name){
    for(const end=now()+ms*(now()-bootedAt<300000?3:2);;){
      const top=await activity(),nodes=readDemand(top,[])?[]:await screen(),demand=readDemand(top,nodes)
      if(demand)throw stop('l’appli demande '+(demand==='login'?'une connexion':'une vérification'),demand==='login'?'login':'human_check')
      const value=find(nodes,top)
      if(value)return {value,nodes}
      if(ended||now()>=end)throw Error(name+' introuvable')
      await wait(700)
    }
  }
  // L'icône photo de la barre de recherche : c'est par elle que l'accueil est reconnu.
  const camera=(shop,nodes)=>shop==='shein'?nodes.find(n=>/^(?:recherche visuelle|visual search)$/i.test(n.desc)&&n.box[3]<260)
    :(()=>{const go=nodes.find(n=>/bouton de soumission|submit/i.test(n.desc)&&n.box[3]<260);return go&&nodes.find(n=>n.kind==='ImageView'&&!n.text&&!n.desc&&n.box[2]<=go.box[0]+4&&n.box[2]>go.box[0]-60&&n.box[3]<260&&n.box[2]-n.box[0]>50)})()
  async function home(shop){
    const name=apps[shop]
    if(!(await shell('pm path '+name+' 2>/dev/null')).includes('package:'))throw stop('appli absente','app_missing')
    // Toujours le même départ : les applis sont fermées, puis celle-ci est rouverte sur son accueil, en français.
    await shell(Object.values(apps).map(a=>'am force-stop '+a).join('; '))
    // L'album d'une recherche interrompue survit à la fermeture de l'appli et se rouvrirait à sa place : il est retiré.
    const left=[...(await shell('dumpsys activity activities | grep -E "PhotoPickerActivity|clipboardoverlay"')).matchAll(/ t(\d+)[ }]/g)].map(m=>m[1])
    if(left.length)await shell([...new Set(left)].map(id=>'am stack remove '+id).join('; '))
    await shell('cmd locale set-app-locales '+name+' --locales fr-FR >/dev/null 2>&1; monkey -p '+name+' -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1')
    await wait(4000)
    for(let k=0;k<5;k++){
      try{return await until((nodes,top)=>top.startsWith(name+'/')&&camera(shop,nodes),k?4000:14000,'accueil')}
      catch(error){
        if(error.problem||k===4||ended)throw error
        // Une publicité couvre l'accueil : « retour » la ferme. Si l'appli s'est fermée, elle est rouverte.
        const top=await activity()
        if(top.startsWith(name+'/'))await shell('input keyevent 4')
        else await shell('monkey -p '+name+' -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1')
        await wait(1500)
      }
    }
  }
  async function send(photo){
    if(!vintedImage(photo))throw stop('photo refusée','no_photo')
    const answer=await get(photo,{redirect:'error',signal:AbortSignal.timeout(20000)}).catch(()=>null)
    // Internet coupé, ou Vinted en panne un instant : la photo n'y est pour rien, l'article sera repris.
    if(!answer||answer.status>=500||answer.status===429)throw Object.assign(Error('photo de l’annonce non téléchargée'),{calm:true})
    const type=(answer?.headers.get('content-type')||'').split(';')[0].toLowerCase()
    if(!answer.ok||!/^image\/(?:jpeg|png|webp)$/.test(type))throw stop('photo de l’annonce indisponible','no_photo')
    const data=Buffer.from(await answer.arrayBuffer())
    if(!data.length||data.length>8*1024*1024)throw stop('photo de l’annonce indisponible','no_photo')
    const name='stockvinted-'+now()+'.'+(type==='image/jpeg'?'jpg':type.slice(6)),dir=path.join(dataDir,'telephone'),file=path.join(dir,'article')
    await mkdir(dir,{recursive:true});await writeFile(file,data)
    // Seulement les photos déposées par le robot : celles de l'utilisateur ne sont jamais touchées.
    await shell('mkdir -p /sdcard/Pictures; rm -f /sdcard/Pictures/stockvinted-*')
    await device(['push',file,'/sdcard/Pictures/'+name],40000)
    await shell('touch /sdcard/Pictures/'+name+'; content call --uri content://media --method scan_volume --arg external_primary >/dev/null 2>&1; am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/'+name+' >/dev/null 2>&1',40000)
    if(!(await shell('content query --uri content://media/external/images/media --projection _display_name')).includes(name))throw Error('photo non déposée')
  }
  const results=(shop,nodes)=>readCards(shop,nodes).length>0
  const swipe=up=>shell('input swipe 540 '+(up?700:1900)+' 540 '+(up?1900:800)+' 900')
  async function off(){
    mine=false;shown=null
    await run(['-s',serial,'emu','kill'],20000).catch(()=>{})
    for(let k=0;k<20&&await alive();k++)await wait(1500)
    await wait(ended?0:5000)
    await force?.();force=null
    // Le temps que Windows ferme vraiment le programme : relancé trop tôt, il refuse de démarrer.
    await wait(ended?0:3000)
  }
  const guarded=async work=>{
    lastUse=now()
    try{const done=await work();failed=0;return done}
    catch(error){
      // Il ne démarre pas : nouvel essai un quart d'heure plus tard, puis de plus en plus rarement (6 heures au plus). Sur un
      // PC où il ne démarre jamais (un VPS sans virtualisation), le robot n'insiste pas.
      const rest=error.problem==='phone_off'?Math.min(21600000,900000*2**offs++):0
      if(rest)offUntil=now()+rest
      if(!ended)log('Recherche par photo : '+error.message+(rest>900000?', nouvel essai dans '+(rest<3600000?Math.round(rest/60000)+' min':Math.round(rest/3600000)+' h'):'')+'.')
      // Deux échecs de suite sans rien de demandé : le téléphone est peut-être bloqué, il est éteint et rallumé au prochain.
      if(!error.problem&&!error.calm&&++failed>=2&&mine&&!ended&&!await busy()){failed=0;log('Téléphone Android : redémarrage.');await off()}
      return {problem:error.problem||'page_unavailable',...(error.step&&{step:error.step})}
    }finally{lastUse=now()}
  }
  // Cherche la photo dans une appli. Rend les premiers produits : {title, price, from, image}.
  // cards : combien en lire (8 d'habitude ; 16 quand le site redemande un article resté introuvable).
  const search=({shop,image,cards:wanted})=>guarded(async()=>{
    if(!apps[shop])throw Error('appli inconnue')
    const most=Math.min(deepCards,Math.max(mostCards,Math.floor(Number(wanted))||mostCards)),deep=most>mostCards
    shown=null
    await wake()
    // Sans animations, un bouton lu est déjà à sa place quand le doigt s'y pose. Le lecteur d'écran et ces réglages restent
    // dans le téléphone : ils sont posés une fois par démarrage, plus à chaque recherche.
    if(setFor!==bootedAt||!(await shell('ls '+readerThere+' 2>/dev/null')).includes(readerThere)){
      const reader=path.join(dataDir,'telephone','lecteur.dex')
      await mkdir(path.dirname(reader),{recursive:true});await writeFile(reader,Buffer.from(phoneReader,'base64'))
      await device(['push',reader,readerThere],20000)
      await shell(['window_animation_scale','transition_animation_scale','animator_duration_scale'].map(n=>'settings put global '+n+' 0').join('; ')+'; settings put global hide_error_dialogs 1')
      setFor=bootedAt
    }
    await send(image)
    const first=await home(shop)
    await press(...middle(first.value.box),first.nodes)
    let album
    if(shop==='shein'){
      // SHEIN ouvre son appareil photo et demande l'accès à la caméra : refusé, il n'en a pas besoin.
      album=await until((nodes,top)=>/permission/i.test(top)?nodes.find(n=>/^(?:ne pas autoriser|don['’]t allow)$/i.test(n.text)):nodes.find(n=>labels.shein.album.test(n.text)),12000,'choix de la photo')
      if(!labels.shein.album.test(album.value.text)){
        await press(...middle(album.value.box),album.nodes)
        album=await until(nodes=>nodes.find(n=>labels.shein.album.test(n.text)),12000,'choix de la photo')
      }
    }else album=await until(nodes=>nodes.find(n=>labels.temu.album.test(n.text)),12000,'choix de la photo')
    await press(...middle(album.value.box),album.nodes)
    // La photo la plus récente est la première : celle qui vient d'être déposée.
    // L'album s'agrandit en s'ouvrant : le doigt ne se pose que si la photo n'a pas bougé entre deux lectures, et le geste
    // est refait si l'album est toujours là.
    const newest=(nodes,top)=>/photopicker/i.test(top)&&nodes.find(n=>/^photo (?:taken|prise)/i.test(n.desc))
    for(let k=0,still='';k<8;k++){
      const picked=await until((nodes,top)=>newest(nodes,top)||top.startsWith(apps[shop]+'/')&&still&&'gone',12000,'album')
      if(picked.value==='gone')break
      const at=picked.value.box.join()
      if(at!==still){still=at;await wait(400);continue}
      await press(...middle(picked.value.box),picked.nodes)
      await wait(2500)
    }
    await until((nodes,top)=>top.startsWith(apps[shop]+'/')&&results(shop,nodes),25000,'résultats')
    await wait(2500)
    const cards=[]
    // Un produit coupé par le bas de l'écran n'a pas encore son prix : un défilement de plus le montre.
    // Lecture longue : jusqu'à sept défilements, arrêtée dès que deux défilements de suite n'apportent rien (fin des résultats).
    scrolls=0
    for(let k=0,dry=0;k<(deep?8:4)&&dry<2&&(cards.length<most||cards.some(c=>c.price===null));k++){
      if(k){await swipe(false);await wait(2000);scrolls=k}
      const nodes=await screen(),raw=await capture(),before=cards.length
      for(const card of readCards(shop,nodes)){
        // Le même titre à un autre prix : une autre boutique. Les deux sont gardés, le site prendra le moins cher.
        const old=cards.find(c=>c.title===card.title&&(c.price===null||card.price===null||c.price===card.price)),tall=card.photo[3]-card.photo[1]
        if(!old&&cards.length>=most)continue
        const image=old&&old.tall>=tall?old.image:'data:image/png;base64,'+cutScreen(raw,card.photo,deep?170:260).toString('base64')
        const read={title:card.title,price:card.price??old?.price??null,from:card.price!==null?card.from:old?.from||false,image,tall:Math.max(tall,old?.tall||0)}
        if(old)Object.assign(old,read);else cards.push(read)
      }
      dry=deep&&k&&cards.length===before?dry+1:0
    }
    shown=shop
    return {cards:fitCards(cards.map(({tall,...card})=>card))}
  })
  const at=(step,message)=>Object.assign(Error(message),{step})
  // Attend comme « until », et dit à quelle étape le lien a manqué : produit, fiche, partage ou bulle.
  const during=(step,work)=>work.catch(error=>{if(!error.problem&&!error.step)error.step=step;throw error})
  // Le produit choisi peut être plus haut que l'écran : la liste est remontée d'autant de fois qu'elle a été descendue
  // (et un peu plus), puis redescendue.
  // price : donné par le site quand deux boutiques écrivent le même titre ; seul le produit à ce prix est alors ouvert.
  async function open(shop,title,price){
    let spot=null
    const wanted=String(title||'').trim(),chosen=c=>c.title===wanted&&(price==null||c.price===price)
    const up=Math.max(4,scrolls+2)
    for(let k=0;k<2*up+1&&!spot;k++){
      const nodes=await screen(),card=readCards(shop,nodes).find(chosen)
      if(card){
        // Le doigt vise la gauche de la photo, loin du panier qui flotte à droite.
        const top=Math.max(card.photo[1],560),low=Math.min(card.photo[3],1950),x=card.photo[0]+(card.photo[2]-card.photo[0])*.3
        for(const part of [.5,.3,.7])if(!spot&&low-top>120&&!refused(x,top+(low-top)*part,nodes))spot={x,y:top+(low-top)*part,nodes}
      }
      if(!spot){await swipe(k<up);await wait(1500)}
    }
    if(!spot)throw at('produit','produit introuvable')
    await press(spot.x,spot.y,spot.nodes)
  }
  // La fiche ouverte est bien celle du produit choisi : son titre s'y lit. Sous une grande photo, il est plus bas que l'écran : la
  // page est descendue un peu, le temps de le lire, puis remontée. Rend l'icône de partage.
  async function sheetOf(shop,title){
    const start=titleStart(title),share=nodes=>!results(shop,nodes)&&nodes.find(n=>shareLabel.test(n.desc)&&n.box[3]<260)
    const named=nodes=>!!start&&nodes.some(n=>plainTitle(n.desc).includes(start)||plainTitle(n.text).includes(start))
    let blank=0
    const seen=await until(nodes=>{const icon=share(nodes);return icon&&(named(nodes)||++blank>=5)&&{icon,known:named(nodes)}},15000,'fiche')
    if(seen.value.known)return {value:seen.value.icon,nodes:seen.nodes}
    let down=0,known=false
    while(down<3&&!known){await shell('input swipe 540 1700 540 1000 700');down++;await wait(1200);known=named(await screen())}
    if(!known)throw Error('titre du produit introuvable sur sa fiche')
    for(;down>0;down--){await shell('input swipe 540 1000 540 1700 700');await wait(600)}
    return until(share,6000,'fiche')
  }
  async function copy(shop,title,price){
    const name=String(title||'').trim()+'|'+(price??'')
    await open(shop,title,price)
    const label=nodes=>nodes.filter(n=>copyLabel.test(n.text)||copyLabel.test(n.desc)).sort((a,b)=>a.box[1]-b.box[1])[0]
    const first=await during('fiche',sheetOf(shop,title)),icon=nodes=>!results(shop,nodes)&&nodes.find(n=>shareLabel.test(n.desc)&&n.box[3]<260)
    for(let k=0,sheet=first;k<3;k++){
      // Après une copie sans effet, le menu de partage est parfois resté ouvert : il n'est pas rouvert par-dessus.
      if(k)sheet=await during('fiche',until(nodes=>label(nodes)||icon(nodes),15000,'fiche'))
      let choice=sheet
      if(!label([sheet.value])){
        await press(...middle(sheet.value.box),sheet.nodes)
        choice=await during('partage',until(label,9000,'partage'))
      }
      const [x,y]=middle(choice.value.box)
      // Un simple texte : l'icône est juste au-dessus.
      await press(x,choice.value.kind==='TextView'?choice.value.box[1]-40:y,choice.nodes)
      // La bulle met une seconde à s'afficher, plus si le PC est chargé, et reste quelques secondes : elle est lue plusieurs fois.
      // Une lecture ratée n'arrête rien. Le même lien que la fois d'avant ne vaut que pour le même produit.
      for(let t=0;t<5;t++){
        await wait(700)
        const found=readLink(shop,await screen(true).catch(()=>''))
        if(found&&(found!==lastLink||name===lastTitle)){lastLink=found;lastTitle=name;return found}
      }
      await wait(2000)
    }
    throw at('bulle','lien non copié')
  }
  // Retour à la liste des résultats, par la touche « retour » : au plus quatre fois, et jamais hors de l'appli.
  async function backToList(shop){
    for(let k=0;k<5&&!ended;k++){
      const listed=await until((nodes,top)=>!top.startsWith(apps[shop]+'/')?'dehors':results(shop,nodes)&&'liste',1000,'liste').catch(error=>{if(error.problem)throw error;return null})
      if(listed)return listed.value==='liste'
      if(k<4){await shell('input keyevent 4');await wait(1500)}
    }
    return false
  }
  // Ouvre le produit choisi par le site et copie son lien. À appeler juste après « search ». Un raté en route (appui sans effet,
  // publicité, menu qui ne s'ouvre pas) : retour à la liste et un second essai, sans refaire la recherche.
  const link=({shop,title,price})=>guarded(async()=>{
    if(shown!==shop)throw Error('résultats fermés')
    try{return {link:await copy(shop,title,price)}}
    catch(error){
      if(error.problem||ended||error.step==='produit'||!await backToList(shop))throw error
      log('Recherche par photo : '+error.message+', second essai.')
      return {link:await copy(shop,title,price)}
    }
  })
  return {
    search,link,installed,
    // Le téléphone est-il utilisable sur ce PC ? Rien n'est démarré ici.
    ready:async()=>{
      await restarting
      if(await busy()){mine=false;return false}
      return !ended&&now()>=offUntil&&await installed()
    },
    // Plus rien à chercher depuis un quart d'heure : le téléphone s'éteint et rend sa mémoire au PC. Jamais celui que
    // l'utilisateur a démarré lui-même.
    rest:async()=>{if(mine&&lastUse&&now()-lastUse>900000&&!await busy()){log('Téléphone Android : éteint, plus rien à chercher.');await off()}},
    close:async()=>{ended=true;if(mine&&!await busy()){mine=false;await run(['-s',serial,'emu','kill'],8000).catch(()=>{})}},
    // « Relancer » depuis le site : les attentes après un démarrage raté sont levées, et le téléphone démarré par le robot est
    // éteint pour repartir de zéro à la recherche suivante. Jamais celui que l'utilisateur a ouvert lui-même.
    restart:()=>restarting||=(async()=>{
      offUntil=0;offs=0;failed=0
      if(mine&&!ended&&!await busy()){log('Téléphone Android : relance demandée depuis le site, il redémarre.');await off()}
    })().catch(()=>{}).finally(()=>{restarting=null})
  }
}

// La recherche des articles vendus, à côté du reste du robot : le site dit quelle photo chercher et dans quelle appli, choisit
// le bon produit, et le robot rend son lien. Sans téléphone sur ce PC, elle ne fait rien : la recherche par mots continue seule.
export function createPhoneSearch({phone,api,log=console.log,now=()=>Date.now(),wait=pause,gap=15000}){
  const names={temu:'Temu',shein:'SHEIN'}
  let next=0,asked=0,ended=false,life=0
  async function turn(){
    if(now()<next)return false
    const mine=life,off=()=>ended||mine!==life
    if(!await phone.ready()){if(!off())next=now()+60000;return false}
    asked=now()
    const plan=await api({action:'phone_next'}),job=plan?.job
    if(!job?.id||!apps[job.shop]){
      next=now()+Math.min(3600000,Math.max(60000,(Number(plan?.wait)||300)*1000))
      await phone.rest()
      return false
    }
    const report=more=>api({action:'phone_report',id:job.id,shop:job.shop,...more})
    const found=await phone.search(job)
    if(off())return false
    const answer=await report(found)
    if(found.problem){
      if(['login','human_check'].includes(found.problem))log(names[job.shop]+' : l’appli '+(found.problem==='login'?'demande une connexion':'demande une vérification')+'. Le robot n’y touche pas : cette appli se met en pause.')
      return true
    }
    if(answer?.open){
      const share=await phone.link({shop:job.shop,title:answer.open,...(answer.price!=null&&{price:answer.price})})
      if(off())return false
      await report(share)
      log('Recherche par photo sur '+names[job.shop]+' : '+(share.link?'produit trouvé.':'produit trouvé, lien non copié.'))
    }else log('Recherche par photo sur '+names[job.shop]+' : '+found.cards.length+' produit(s) lu(s), pas le bon.')
    await wait(gap+Math.random()*10000)
    return true
  }
  async function run(stopped){
    while(!stopped()){
      let more=false
      const mine=life
      try{more=await turn()}
      catch(e){if(mine===life){next=now()+300000;if(!stopped())log('Recherche par photo à reprendre dans 5 minutes : '+e.message)}}
      if(!more&&!stopped())await wait(5000)
    }
    await end()
  }
  const end=async()=>{ended=true;await phone.close()}
  // « Relancer » depuis le site (onglet Outils) : la recherche repart tout de suite, téléphone redémarré.
  const restart=async()=>{if(ended)return;life++;next=0;await phone.restart?.()}
  return {turn,run,close:end,soon:()=>{next=Math.min(next,Math.max(now(),asked+60000))},restart}
}

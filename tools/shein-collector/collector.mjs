import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises'
import {createInterface} from 'node:readline/promises'
import {stdin,stdout} from 'node:process'
import {fileURLToPath} from 'node:url'
import {spawn} from 'node:child_process'
import path from 'node:path'
import {queueWake} from './queue-wake.mjs'
import {clearSelectedSize,collectVariants} from './variants.mjs'
import {expandProductSection} from './enrich.mjs'
import {readSheinPage,readSheinSearch} from './extract.mjs'
import {mergeGalleryPhotos} from './photos.mjs'
import {collectGallery} from './gallery.mjs'
import {openOperaTab} from './opera-session.mjs'
import {createOrdersReader,ordersInterval} from './orders.mjs'
import {createReturnsRobot} from './returns.mjs'
import {createCartRobot} from './cart.mjs'
import {createScoutRobot} from './scout.mjs'
import {createVintedWatch} from './vinted.mjs'
import {createTemuSearch} from './temu.mjs'
import {createPhone,createPhoneSearch} from './phone.mjs'
import {preparePhone} from './phone-setup.mjs'
import {findPhotoBrowser,openInBrowser} from './photos-page.mjs'
import {journalEvents,journalTail,keepActive,keepAwake,pageVisibility,pcFacts,purgeOld,releaseToInstall,saveFailure,startJournal,stuckTabs,within} from './diagnostics.mjs'
import {calmConsole,checkBook,checkLines,ensureAutostart,singleInstance,startupCheck} from './startup-check.mjs'

const root=path.dirname(fileURLToPath(import.meta.url)),dataDir=process.env.STOCK_SHEIN_DATA_DIR||path.join(root,'.data')
const apiUrl='https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev/api/collector'
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const reopenDelay=Number(process.env.STOCK_SHEIN_REOPEN_MS)||10*60*1000
const tokenPattern=/^svpc_[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/
const robotVersion=async()=>JSON.parse(await readFile(path.join(root,'package.json'),'utf8').catch(()=>'{}')).version||'?'
export function allowedPage(value) {
  try {const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['fr.shein.com','www.shein.com'].includes(u.hostname)}catch{return false}
}
// Fenêtres en plus d'un même profil, ouvertes une par une. Demandées ensemble, elles recevaient toutes la première ouverte :
// les autres restaient à l'écran sans que rien ne les ferme (29/12/2026 : plus de dix fenêtres Vinted), et plusieurs
// lectures se disputaient la même fenêtre.
// tidy() ferme toute fenêtre que le robot n'a pas ouverte lui-même. Après un arrêt brutal (fenêtre noire fermée), Edge rouvre
// au démarrage suivant toutes les fenêtres d'avant : elles chargeaient Vinted toutes ensemble et s'ajoutaient à chaque relance.
export function windowOpener(context,tab,prepare=async()=>{}){
  const mine=new Set([tab])
  let line=Promise.resolve()
  const tidy=()=>Promise.all(context.pages().filter(page=>!mine.has(page)).map(page=>page.close().catch(()=>{})))
  const open=async()=>{
    await tidy()
    const opened=context.waitForEvent('page',{timeout:15000})
    // Si la fenêtre ne s'ouvre pas, l'attente échoue plus tard : cette erreur ne doit jamais arrêter le robot.
    opened.catch(()=>{})
    const cdp=await context.newCDPSession(tab)
    try{await cdp.send('Target.createTarget',{url:'about:blank',newWindow:true})}
    finally{await cdp.detach().catch(()=>{})}
    const more=await opened
    mine.add(more)
    more.once('close',()=>mine.delete(more))
    await prepare(more)
    return more
  }
  return Object.assign(()=>{const next=line.then(open);line=next.catch(()=>{});return next},{tidy})
}
export async function apiCall(token,body,fetcher=fetch) {
  const response=await fetcher(apiUrl,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(body.action==='phone_report'?60000:20000)})
  const result=await response.json().catch(()=>null)
  if(!response.ok){
    const e=new Error(result?.error||`Serveur indisponible (${response.status}).`)
    // Un refus sans explication ne vient pas du site mais du réseau ou de l'hébergeur : c'est une panne passagère, pas une dissociation.
    e.status=[401,403].includes(response.status)&&typeof result?.error!=='string'?502:response.status
    throw e
  }
  if(!result||typeof result!=='object')throw Error('Réponse du site illisible. Nouvelle tentative nécessaire.')
  if(body.action==='complete'&&(result.saved!==true||!(result.product_id===null||typeof result.product_id==='string'&&result.product_id.length>0))){
    throw Error('Enregistrement non confirmé par le site. Le résultat reste en attente.')
  }
  return result
}
async function saveJSON(name,value) {
  const target=path.join(dataDir,name)
  await writeFile(`${target}.tmp`,JSON.stringify(value),{mode:0o600})
  await rename(`${target}.tmp`,target)
}
async function loadJSON(name) {try{return JSON.parse(await readFile(path.join(dataDir,name),'utf8'))}catch{return null}}
async function navigate(page,url) {
  try {
    const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000})
    if(response&&[403,429].includes(response.status())){
      const state=await page.evaluate(readSheinPage)
      return state.error==='human_check'?state:{error:'page_unavailable',refused:true}
    }
  }
  catch(error) {
    // A challenge may already be visible even when navigation never completes.
    const visible=await page.evaluate(readSheinPage).catch(()=>null)
    if(visible?.error==='human_check')return visible
    // Navigation trop longue alors que la bonne fiche est déjà affichée : elle est lue (contrôles de SKU plus bas)
    // au lieu d'être déclarée inaccessible.
    const shown=u=>{try{return new URL(u).pathname.match(/-p-(\d+)\.html$/i)?.[1]}catch{return null}}
    if(!(error.name==='TimeoutError'&&shown(url)&&shown(url)===shown(page.url())))throw error
  }
  if(!allowedPage(page.url()))return {error:'page_unavailable'}
  const product=/-p-\d+\.html$/i.test(new URL(url).pathname)
  await page.waitForFunction(expectProduct=>{
    const text=document.body?.innerText||''
    if(/captcha|vérification de sécurité|je suis humain|verify.{0,30}human|security verification/i.test(text+' '+location.pathname))return true
    if(expectProduct||/-p-\d+\.html$/i.test(location.pathname))return document.querySelector('h1')&&document.getElementById('productMainPriceId')&&(/\bSKU\s*[:：]/i.test(text)||document.querySelector('button[aria-label*="SKU" i],[itemprop="sku"],[data-testid="product-sku"]'))
    return [...document.querySelectorAll('a[href]')].some(a=>/-p-\d+\.html/.test(a.href))
  },product,{timeout:20000}).catch(()=>{})
  return null
}
async function openProduct(page,url,job,timings) {
  if(!allowedPage(url))throw Object.assign(Error('Lien Shein invalide.'),{code:'page_unavailable'})
  const interrupted=await navigate(page,url)
  const first=interrupted||await page.evaluate(readSheinPage)
  if(first.error)return first
  const actualId=new URL(first.supplier_url).pathname.match(/-p-(\d+)\.html$/i)?.[1]
  if(job.expected_supplier_id&&actualId!==job.expected_supplier_id||job.expected_sku&&first.supplier_sku.toLowerCase()!==job.expected_sku.toLowerCase())return {error:'sku_mismatch'}
  const result=await readProductDetails(page,first,timings)
  return result.error?{...result,supplier_sku:first.supplier_sku}:result
}
async function readProductDetails(page,first,timings){
  if(first.error||!first.supplier_sku)return first
  const id=new URL(first.supplier_url).pathname.match(/-p-(\d+)\.html$/i)?.[1]
  const outcome=await page.evaluate(expandProductSection,{section:'description',expectedId:id,expectedSku:first.supplier_sku})
  if(outcome?.error)return outcome
  const deadline=Date.now()+3200
  let last
  for(;;){
    last=await page.evaluate(readSheinPage)
    if(last.error)return last
    if(last.supplier_url!==first.supplier_url||last.supplier_sku!==first.supplier_sku||first.color&&last.color&&last.color!==first.color)return {error:'sku_mismatch'}
    if(last.color||Date.now()>=deadline)break
    await wait(180)
  }
  if(last.selected_size){
    last=await clearSelectedSize(page,last)
    if(last.error)return last
  }
  const result=await collectVariants(page,last,timings)
  if(result.error)return result
  if(!result.color)result.color_status='unavailable'
  const gallery=await collectGallery(page,{...last,color:result.color},mergeGalleryPhotos(first.photos,last.photos))
  if(gallery.error)return gallery
  result.photos=gallery.photos
  return result
}
export async function collect(page,job,timings={}) {
  if(job.expected_supplier_id)return openProduct(page,job.input,job,timings)
  const sku=job.expected_sku
  if(!/^[A-Za-z0-9_-]{1,200}$/.test(sku||''))return {error:'sku_not_found'}
  const interrupted=await navigate(page,`https://fr.shein.com/pdsearch/${encodeURIComponent(sku)}/`)
  if(interrupted)return interrupted
  const gate=await page.evaluate(readSheinPage)
  if(gate.error==='human_check')return gate
  if(/-p-\d+\.html$/i.test(new URL(page.url()).pathname)){
    if(gate.error)return gate
    if(gate.supplier_sku?.toLowerCase()!==sku.toLowerCase())return {error:'sku_mismatch'}
    return readProductDetails(page,gate,timings)
  }
  const search=await page.evaluate(readSheinSearch)
  if(search.error)return search
  for(const [index,url] of search.urls.entries()) {
    const result=await openProduct(page,url,job,timings)
    if(result.error==='human_check'||result.refused)return result
    if(result.supplier_sku?.toLowerCase()===sku.toLowerCase())return result
    if(index+1<search.urls.length)await wait(2000)
  }
  return {error:'sku_not_found'}
}

export async function readOpenProduct(page,job) {
  if(!allowedPage(page.url()))return {error:'page_unavailable'}
  const value=await page.evaluate(readSheinPage).catch(()=>({error:'page_unavailable'}))
  if(value.error)return value
  if(value.selected_size)return {error:'variant_selected'}
  const id=new URL(value.supplier_url).pathname.match(/-p-(\d+)\.html$/i)?.[1]
  if(job.expected_supplier_id&&id!==job.expected_supplier_id || job.expected_sku&&value.supplier_sku?.toLowerCase()!==job.expected_sku.toLowerCase())return {error:'sku_mismatch'}
  return value
}

export async function waitForHuman(page,stopped,pause=wait) {
  // Observe only the page the user is verifying. No click, navigation or reload.
  let previousUrl=null
  while(!stopped()){
    await pause(1200)
    if(stopped())return false
    const url=page.url()
    const ready=allowedPage(url)&&await page.evaluate(()=>document.readyState==='complete'&&Boolean(document.body?.innerText?.trim())).catch(()=>false)
    const snapshot=ready?await page.evaluate(readSheinPage).catch(()=>null):null
    if(snapshot&&snapshot.error!=='human_check'&&url===page.url()){
      if(previousUrl===url)return true
      previousUrl=url
    }else previousUrl=null
  }
  return false
}

async function main() {
  const {chromium}=await import('playwright-core')
  await mkdir(dataDir,{recursive:true})
  const journal=startJournal(dataDir)
  const startedAt=Date.now()
  // Un seul robot par dossier : lancé une deuxième fois, il le dit et se referme sans toucher au premier.
  if(!process.argv.includes('--once')&&!await singleInstance(dataDir)){
    console.log('Le robot tourne déjà dans une autre fenêtre noire sur ce PC : celle-ci se ferme toute seule, il n’y a rien à faire.')
    await journal.flush();await wait(Number(process.env.STOCK_SHEIN_TWICE_MS)||15000)
    return
  }
  let unhandled=0
  process.on('unhandledRejection',e=>{console.log('Étape abandonnée : '+(e?.message||e));if(++unhandled>=25)process.exit(75)})
  // Un plantage après dix minutes de travail redémarre le robot ; au départ, le lanceur attend avant de réessayer.
  process.on('uncaughtException',e=>{console.log('Plantage : '+(e?.stack||e));journal.flush().finally(()=>process.exit(Date.now()-startedAt>600000?75:1))})
  // Captures et plans de page (ils montrent l'adresse de livraison) : effacés après un mois, au démarrage puis chaque jour.
  const purge=()=>{for(const dir of ['echecs','retours'])purgeOld(path.join(dataDir,dir),30,Date.now(),/\.(png|json|pdf|html|txt)$/i).catch(()=>{})}
  purge();setInterval(purge,24*3600000).unref()
  const version=await robotVersion()
  // Mémoire et processeur de ce PC, une fois par démarrage : le site sait ainsi ce que le robot peut faire tourner.
  pcFacts().then(line=>console.log(line)).catch(()=>{})
  const terminal=createInterface({input:stdin,output:stdout})
  let connection=process.argv.includes('--associer')?null:await loadJSON('connection.json')
  if(!tokenPattern.test(connection?.token||'')) {
    console.log('Stock Vinted — récupération Shein\nSur le site : Catalogue fournisseur > Robot Windows > Associer le robot.\nCopie le code d’association (ce n’est pas ta clé Dotb).')
    const token=(await terminal.question('Code d’association : ')).trim()
    if(!tokenPattern.test(token))throw Error('Code invalide. Relance le programme puis copie le code complet.')
    const beat=await apiCall(token,{action:'heartbeat'})
    connection={token,...(beat.clothes===true&&{clothes:true})};await saveJSON('connection.json',connection)
    console.log('PC associé. Garde ce dossier pour les prochains lancements.')
  }
  // Le code est collé : la fenêtre noire ne se fige plus au clic (réglage fait après, il gêne le collage par clic droit).
  void calmConsole().catch(()=>{})
  // Robot des vêtements (son code le dit) : Vinted et le téléphone seulement. SHEIN n'est jamais ouvert, sa fenêtre est remplacée
  // par une page vide qui n'existe pas à l'écran.
  const clothes=connection.clothes===true,alone=clothes||process.argv.includes('--once')
  const nothing={once(){},isClosed:()=>false,context:()=>({once(){},pages:()=>[]})}
  const explicitBrowser=process.argv.includes('--opera')?'opera':process.argv.includes('--navigateur-robot')?'robot':null
  const browserMode=clothes?'robot':explicitBrowser||(await loadJSON('browser.json'))?.mode||'robot'
  // Une fenêtre du robot restée ouverte après un arrêt brutal garde son profil : elle seule est fermée.
  const closeLeftovers=(profile='navigateur')=>new Promise(done=>{
    if(process.platform!=='win32')return done()
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',"Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' or Name='chrome.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:STOCK_PROFILE) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"],
      {stdio:'ignore',windowsHide:true,env:{...process.env,STOCK_PROFILE:path.join(dataDir,profile)}})
    child.once('error',done);child.once('exit',()=>setTimeout(done,1500))
  })
  const openRobotBrowser=async again=>{
    let context
    for(const channel of ['msedge','chrome']) {
      try {context=await chromium.launchPersistentContext(path.join(dataDir,'navigateur'),{channel,headless:false,locale:'fr-FR',viewport:{width:1280,height:900},acceptDownloads:true});break}catch{}
    }
    if(!context&&!again){await closeLeftovers();return openRobotBrowser(true)}
    if(!context)throw Error('Installe Microsoft Edge ou Google Chrome, ou utilise run.bat --opera avec Opera GX.')
    return {page:context.pages()[0]||await context.newPage(),close:()=>context.close()}
  }
  let session
  try {
    if(clothes)session={page:nothing,close:async()=>{}}
    else if(browserMode==='opera'){
      console.log('Connexion à ton Opera GX. Si Opera affiche une demande du robot, accepte-la pour ouvrir son onglet.')
      const profile=path.join(process.env.APPDATA,'Opera Software','Opera GX Stable')
      session=await openOperaTab(chromium,profile,stdin.isTTY?question=>terminal.question(question):undefined)
    }else session=await openRobotBrowser()
    if(explicitBrowser)await saveJSON('browser.json',{mode:explicitBrowser})
  }catch(error){terminal.close();await session?.close().catch(()=>{});throw error}
  let page=session.page
  if(!clothes)await keepActive(page)
  let readingStarted=0,readingFinished=0,timings={}
  let nextPreparationCheck=0,preparationPending=false,nextScheduledClaim=0
  let stopping=false,currentJob=null,heartbeatBusy=false
  // Passages de 30 s sans avancer : au-delà de 20 minutes, le robot est figé et redémarre.
  let silent=0
  const alive=()=>{silent=0}
  // SHEIN refuse les pages (trop de demandes) : tout s'arrête 10, 20, 40 puis 60 minutes, au lieu d'insister.
  let restUntil=0,refusals=0
  let sheetCheck=false,busySince=0
  const blocked=()=>Date.now()<restUntil?'refused':sheetCheck?'human_check':returns?.needs()||cart?.needs()||orders?.needs()||null
  // La vérification de la recherche de robes se voit sur le site comme les autres, mais elle ne retient qu'elle-même.
  const attention=()=>blocked()||scout?.needs()||null
  // Orders and returns: read in their own tab, between two sheets. --once only handles one sheet.
  const orders=alone?null:createOrdersReader({context:()=>page.context(),allowed:allowedPage,load:loadJSON,save:saveJSON,
    api:body=>apiCall(connection.token,body),interval:Number(process.env.STOCK_SHEIN_ORDERS_MS)||ordersInterval})
  // Returns: only the lots launched by the user on the site. They come before any reading.
  const returns=alone?null:createReturnsRobot({context:()=>page.context(),allowed:allowedPage,dir:dataDir,
    // Retour accepté par SHEIN : la commande est relue tout de suite, le site affiche le bon état sans attendre l'heure suivante.
    api:async body=>{const answer=await apiCall(connection.token,body);if(body.event==='submitted')await orders?.soon().catch(()=>{});return answer}})
  // Panier SHEIN : les robes vendues y sont ajoutées avec leur taille. Le robot ne passe jamais au paiement.
  const cart=alone?null:createCartRobot({context:()=>page.context(),allowed:allowedPage,orders,api:body=>apiCall(connection.token,body),
    // Une capture de la fiche reste sur ce PC (dossier .data/echecs) quand un ajout au panier échoue.
    failed:(tab,item,code,detail)=>saveFailure(dataDir,tab,{expected_sku:item.sku},{code,detail,size:item.size}).catch(()=>null)})
  // Recherche de nouvelles robes : seulement quand il n'y a aucune fiche à lire, une page toutes les cinq minutes au plus.
  const scout=alone?null:createScoutRobot({context:()=>page.context(),allowed:allowedPage,api:body=>apiCall(connection.token,body)})
  // Concurrents : une fenêtre à part, avec son propre profil, ouverte tant que le robot tourne. L'onglet SHEIN reste au premier
  // plan dans la sienne : caché derrière un autre onglet, SHEIN ne réagit plus aux clics.
  const openSide=(profile,name,channels=['msedge','chrome'])=>async function again(retry){
    for(const channel of channels) {
      try {
        const context=await chromium.launchPersistentContext(path.join(dataDir,profile),{channel,headless:false,locale:'fr-FR',viewport:{width:1100,height:800}})
        const tab=context.pages()[0]||await context.newPage()
        await keepActive(tab)
        // Les fenêtres rouvertes par Edge après un arrêt brutal se referment tout de suite, puis celles arrivées en retard.
        const windows=windowOpener(context,tab,keepActive)
        await windows.tidy()
        setTimeout(()=>windows.tidy().catch(()=>{}),3000).unref()
        return {page:tab,close:()=>within(context.close(),10000)}
      }catch{}
    }
    if(!retry){await closeLeftovers(profile);return again(true)}
    throw Error('la fenêtre '+name+' ne s’ouvre pas.')
  }
  // Le contrôle de démarrage, corrigé ensuite tout seul (première page Vinted lue, téléphone démarré ou non). « checked »
  // est ce qui reste à dire au site : il part avec le battement suivant.
  let checked=null
  const book=checkBook({clothes,changed:steps=>{checked=steps}})
  const rivals=process.argv.includes('--once')?null:createVintedWatch({open:openSide('vinted','Vinted'),api:body=>apiCall(connection.token,body),onRead:()=>book.vintedRead()})
  // Une seconde fenêtre Vinted, dans Chrome, qui ne fait que les vêtements pendant que la première fait les articles. Deux en
  // tout, jamais plus : à quatre, Vinted refusait vite les pages. Le dossier de son profil ne commence pas comme celui de la
  // première : fermer les restes de l'une ne ferme jamais l'autre.
  const dresses=alone||!rivals?null:createVintedWatch({open:openSide('habits-vinted','Vinted des vêtements',['chrome','msedge']),lane:'clothes',api:body=>apiCall(connection.token,body)})
  // Recherche Temu des articles vendus par les concurrents : encore une fenêtre à part, avec son profil (la connexion à Temu,
  // faite une fois par l'utilisateur, y reste). Une page toutes les 35 secondes au plus.
  const temu=alone?null:createTemuSearch({open:openSide('temu','Temu'),api:body=>apiCall(connection.token,body)})
  // La même recherche par photo, dans les applis Temu et SHEIN d'un téléphone Android installé sur ce PC. Pas de téléphone : rien.
  // L'installateur du téléphone et son icône : seulement pour le vrai robot (dossier « .data »), pas pendant les essais.
  if(path.basename(dataDir)==='.data')void preparePhone({dataDir}).catch(e=>console.log('Icône du téléphone non posée : '+e.message))
  const phoneBox=process.argv.includes('--once')?null:createPhone({dataDir,onStart:ok=>book.phoneStarted(ok)})
  const phone=phoneBox&&createPhoneSearch({phone:phoneBox,api:body=>apiCall(connection.token,body)})
  const wake=queueWake(()=>{returns?.soon();cart?.soon();rivals?.soon();dresses?.soon();temu?.soon();phone?.soon()},()=>{void runCommands()})
  let updateRequested=false
  const onMessage=message=>{if(message?.type==='update-ready'){updateRequested=true;wake.notify()}}
  if(process.send)process.on('message',onMessage)
  // Lancé par son lanceur : le robot regarde lui-même toutes les deux minutes si une version est publiée.
  const releaseWatch=process.send?setInterval(()=>{releaseToInstall(dataDir,version).then(v=>{
    if(v&&!updateRequested){console.log('Version '+v+' publiée : le robot redémarre pour l’installer dès que la file est enregistrée.');updateRequested=true;wake.notify()}
  }).catch(()=>{})},Number(process.env.STOCK_SHEIN_RELEASE_MS)||120000):null
  const stop=()=>{stopping=true;wake.notify()}
  // With its own Edge, a closed window is reopened after reopenDelay: the robot keeps its place in the queue.
  // Closing the robot's black window (or Ctrl+C) still stops it. With Opera GX, closing the tab stops the robot.
  let browserClosed=false,blockedOnClose=null,reopenNow=false
  const onBrowserClosed=()=>{if(stopping)return;if(browserMode==='opera')return stop();browserClosed=true;wake.notify()}
  const watchBrowser=()=>{page.once('crash',()=>{if(!stopping&&browserMode!=='opera')restart('La page SHEIN a planté.')});page.once('close',onBrowserClosed);page.context().once('close',onBrowserClosed)}
  watchBrowser()
  // Robot figé : le lanceur le redémarre avec un navigateur neuf (code 75). La file et la progression sont gardées.
  const restart=reason=>{console.log(reason+' Le robot redémarre tout seul.');process.exitCode=75;stop()}
  // « Relancer » depuis le site (onglet Outils) : le site prévient par le signal de réveil (ou au battement suivant), le robot
  // demande alors lui-même, avec son jeton, quoi relancer. tools : ce que chaque nom relance sur ce PC.
  const tools={
    // SHEIN : fin du repos après un refus, commandes, panier et retours relus tout de suite, fenêtre fermée rouverte sans attendre.
    shein:clothes?null:async()=>{
      restUntil=0;refusals=0;if(browserClosed)reopenNow=true
      await orders?.soon().catch(()=>{});cart?.soon();returns?.soon()
      console.log('Relance demandée depuis le site : SHEIN reprend tout de suite (fiches, commandes, panier, retours).')
    },
    vinted:rivals&&(()=>rivals.restart()),clothes:dresses&&(()=>dresses.restart()),temu:temu&&(()=>temu.restart()),phone:phone&&(()=>phone.restart())}
  const relaunch=async name=>{
    if(name==='all'){
      // Avec son lanceur, le robot repart en entier avec des fenêtres neuves ; sans lui, chaque partie est relancée sur place.
      if(process.send)return restart('Relance demandée depuis le site.')
      for(const part of Object.keys(tools).filter(k=>tools[k]))await relaunch(part)
      return
    }
    if(!tools[name])return console.log('Relance demandée depuis le site : rien de ce nom sur ce PC ('+String(name).slice(0,20)+').')
    await tools[name]()
  }
  let commandsBusy=false
  const runCommands=async()=>{
    if(commandsBusy||stopping)return
    commandsBusy=true
    try{
      const answer=await apiCall(connection.token,{action:'commands'})
      const list=(Array.isArray(answer?.restart)?answer.restart:[]).filter(n=>typeof n==='string').slice(0,8)
      for(const name of list.includes('all')?['all']:list)await relaunch(name).catch(e=>console.log('Relance impossible ('+name+') : '+e.message))
      if(list.length){wake.notify();void sendJournal().catch(()=>{})}
    }catch{}finally{commandsBusy=false}
  }
  // Un refus est confirmé avant d'arrêter le robot : une panne d'un instant ne le dissocie pas.
  let confirming=null
  const dissociated=()=>confirming||=(async()=>{
    await wait(Number(process.env.STOCK_SHEIN_CONFIRM_MS)||8000)
    try{await apiCall(connection.token,{action:'heartbeat',version});return false}
    catch(e){
      if(![401,403].includes(e.status)||stopping)return stopping
      console.log(e.message+' Pour l’associer à nouveau : run.bat --associer');process.exitCode=3;stop();return true
    }
  })().finally(()=>{confirming=null})
  const turnOf=async(robot,label,ms,...args)=>{
    if(!robot||browserClosed||currentJob||stopping)return false
    alive()
    try{return await within(robot.turn(...args),ms)}
    catch(e){
      if(e.code==='stuck')restart(label+' : le navigateur ne répond plus.')
      else if(!stopping&&!browserClosed)console.log(label+' à reprendre : '+e.message)
      return false
    }
  }
  // Retours, puis panier, puis commandes. A failure here never stops the sheets: each one resumes at the next turn.
  const sideWork=async()=>{
    if(await turnOf(returns,'Retour SHEIN',12*60000))return 'again'
    if(await turnOf(cart,'Panier SHEIN',10*60000))return 'again'
    const orderTurn=await turnOf(orders,'Commandes SHEIN',10*60000,120000)
    if(stuckTabs()>=5&&!stopping)restart('Plusieurs onglets ne se ferment plus.')
    return orderTurn
  }
  const searchDresses=async()=>!refusals&&!blocked()&&turnOf(scout,'Recherche de robes',3*60000)
  // L'utilisateur est en train de se connecter ou de vérifier dans un onglet du robot : la fiche attend, son écran n'est pas repris.
  const userBusy=async()=>{
    if(!(orders?.needs()||returns?.needs()||cart?.needs()||scout?.needs())){busySince=0;return false}
    const tabs=page.context().pages().filter(p=>p!==page)
    const typing=(await Promise.all(tabs.map(p=>within(p.evaluate(()=>document.hasFocus()),2000).catch(()=>false)))).some(Boolean)
    if(!typing){busySince=0;return false}
    busySince||=Date.now()
    return Date.now()-busySince<10*60000
  }
  // The persisted queue also works while Realtime is offline or the server is updating.
  // Sans réveil instantané, le robot ne regarde sa file que de temps en temps : la connexion est retentée.
  let wakeReady=false,nextWake=0
  const connectWake=()=>{
    if(wakeReady||Date.now()<nextWake)return
    nextWake=Date.now()+300000
    apiCall(connection.token,{action:'wake_config'}).then(settings=>wake.connect(settings.wake)).then(()=>{wakeReady=true}).catch(()=>{})
  }
  connectWake()
  const sleepAgain=process.argv.includes('--once')?()=>{}:keepAwake()
  apiCall(connection.token,{action:'retry_missing_colors'}).then(({queued})=>{
    if(queued){console.log('Fiches remises en file après un échec de lecture de couleur : '+queued+'.');wake.notify()}
  }).catch(()=>console.log('Reprise des anciennes fiches indisponible. Tu peux recoller leurs SKU dans le catalogue.'))
  process.once('SIGINT',()=>{stop();session.close().catch(()=>{})})
  // Le journal part vers le site au démarrage (la fin du passage précédent s'y lit), toutes les dix minutes s'il a changé,
  // et à l'arrêt : une panne se comprend depuis le site, sans aller sur ce PC.
  let journalSent=''
  const sendJournal=async()=>{
    await journal.flush()
    const lines=await journalTail(dataDir),mark=lines.length+'|'+lines.at(-1)
    if(!lines.length||mark===journalSent)return
    await apiCall(connection.token,{action:'journal',version,lines,events:await journalEvents(dataDir).catch(()=>[])})
    journalSent=mark
  }
  sendJournal().catch(()=>{})
  // Les premières minutes partent vite : un robot qui s'arrêtait avant dix minutes ne laissait aucune trace sur le site.
  if(!process.argv.includes('--once'))for(const ms of [60000,180000])setTimeout(()=>sendJournal().catch(()=>{}),ms).unref()
  // Fenêtre noire fermée : Windows laisse quelques secondes. Le robot le dit au site, qui affiche « fenêtre fermée » au lieu
  // d'un silence sans raison.
  process.once('SIGHUP',()=>{
    console.log('Fenêtre noire fermée : le robot s’arrête.')
    void Promise.all([within(apiCall(connection.token,{action:'heartbeat',version,photos:!!photoBrowser,attention:attention(),bye:'closed'}),4000),within(sendJournal(),4000)]).catch(()=>{})
    stop()
  })
  const journalWatch=process.argv.includes('--once')?null:setInterval(()=>sendJournal().catch(()=>{}),Number(process.env.STOCK_SHEIN_JOURNAL_MS)||600000)
  let lastBeat=0,told=null
  // Photo generation asked from a phone: this PC opens the page in the browser that holds the photo extension.
  let photoBrowser=null,photoLookup=0
  const lookForPhotos=async()=>{
    if(clothes||Date.now()-photoLookup<600000)return
    photoLookup=Date.now()
    photoBrowser=await findPhotoBrowser().catch(()=>null)
  }
  const pulse=setInterval(async()=>{
    if(++silent>=40){
      console.log('Le robot n’avance plus depuis 20 minutes. Il redémarre tout seul.')
      await within(journal.flush(),2000).catch(()=>{})
      process.exit(75)
    }
    if(process.connected)process.send({type:'alive'},()=>{})
    if(heartbeatBusy||stopping)return
    const now=attention()
    // Idle: one beat a minute is enough to stay « joignable » (2 min). A reading keeps its lease every 30 s.
    // Le contrôle de démarrage part avec le battement suivant, et repart tant que le site ne l'a pas reçu.
    if(!checked&&!currentJob&&now===told&&Date.now()-lastBeat<55000)return
    lastBeat=Date.now()
    heartbeatBusy=true
    try{
      await lookForPhotos()
      const sent=checked
      const beat=await apiCall(connection.token,{action:'heartbeat',version,photos:!!photoBrowser,attention:now,...(sent&&{check:{steps:sent.map(({k,s,t})=>({k,s,t}))}}),...(currentJob?{job_id:currentJob.id,lease:currentJob.lease}:{})})
      if(sent&&checked===sent)checked=null
      told=now;if(beat?.commands)void runCommands()
      if(beat?.open_photos&&photoBrowser)await openInBrowser(photoBrowser)
        .then(()=>console.log('Génération des photos demandée à distance : page ouverte dans '+photoBrowser.name+'.'))
        .catch(e=>{photoLookup=0;console.log('Page de génération non ouverte : '+e.message)})
    }
    catch(e){if([401,403].includes(e.status))await dissociated()}
    finally{heartbeatBusy=false}
  },Number(process.env.STOCK_SHEIN_PULSE_MS)||30000)
  if(clothes)console.log('Robot des vêtements '+version+' prêt. Il suit les comptes Vinted qui vendent des vêtements et cherche leurs articles avec le téléphone. Il n’ouvre pas SHEIN.\nGarde ce programme ouvert et le PC éveillé. Pour l’arrêter, ferme cette fenêtre-ci.')
  else console.log('Robot Windows '+version+' prêt ('+(browserMode==='opera'?'Opera GX':'navigateur du robot')+'). Colle des SKU ou liens sur ton site.\nLe catalogue fournisseur est revérifié toutes les 4 h. Les échéances passées sont rattrapées au démarrage.\nGarde ce programme ouvert et le PC éveillé. '+(browserMode==='opera'?'Ferme l’onglet du robot pour arrêter.':'Si tu fermes sa fenêtre Edge, il la rouvre 10 minutes plus tard. Pour l’arrêter, ferme cette fenêtre-ci.'))
  // Contrôle de démarrage : chaque point vérifié s'écrit ici et part vers le site. Le suivi Vinted ne commence qu'après, pour
  // que la fenêtre Vinted ne s'ouvre qu'une fois.
  const robotRoot=path.basename(dataDir)==='.data'?path.dirname(dataDir):null
  const checkUp=async()=>{
    const steps=await startupCheck({api:body=>apiCall(connection.token,body),clothes,
      vinted:rivals&&(()=>rivals.probe(clothes?'robe':'vase')),phone:phoneBox&&(()=>phoneBox.installed()),
      // Le robot des vêtements pose lui-même son raccourci de démarrage ; l'autre dit seulement s'il manque.
      autostart:robotRoot&&(()=>ensureAutostart({root:robotRoot,create:clothes}))})
    for(const line of checkLines(steps))console.log(line)
    book.open(steps);checked=steps
    await sendJournal().catch(()=>{})
  }
  // Les recherches (Temu, téléphone) ne démarrent qu'après le contrôle : un PC occupé à allumer le téléphone faussait la
  // page d'essai Vinted.
  // La fenêtre des vêtements part vingt secondes après l'autre : les deux ne demandent pas leur première page ensemble.
  const work=()=>{if(stopping)return;rivals?.run(()=>stopping);if(dresses)setTimeout(()=>{if(!stopping)void dresses.run(()=>stopping)},20000).unref();temu?.run(()=>stopping);phone?.run(()=>stopping)}
  if(rivals)within(checkUp(),Number(process.env.STOCK_SHEIN_CHECK_MS)||5*60000).catch(e=>console.log('Contrôle de démarrage interrompu : '+(e?.message||e))).finally(work)
  else work()
  try {
    while(!stopping) {
      alive();connectWake()
      if(Date.now()<restUntil){await wait(Math.min(5000,restUntil-Date.now()));continue}
      if(browserClosed){
        console.log('Fenêtre du robot fermée. Elle se rouvrira dans '+Math.round(reopenDelay/60000)+' minutes (ferme cette fenêtre-ci pour arrêter le robot).')
        const until=Date.now()+reopenDelay
        while(!stopping&&!reopenNow&&Date.now()<until){alive();await wait(Math.min(5000,until-Date.now()))}
        reopenNow=false
        if(stopping)break
        try{session=await openRobotBrowser();page=session.page;await keepActive(page);watchBrowser();browserClosed=false;console.log('Fenêtre du robot rouverte. La lecture reprend.')}
        catch(e){console.log('Réouverture impossible : '+e.message);continue}
        wake.notify()
        continue
      }
      if(blockedOnClose){
        // The verification was left in the closed window: put the sheet back in the queue. A network failure keeps
        // the reference for the next turn; only a refusal from the site (sheet already handled) drops it.
        try{await apiCall(connection.token,{action:'resume_blocked',job_id:blockedOnClose.id,lease:blockedOnClose.lease});blockedOnClose=null}
        catch(e){
          if(e.status>=400&&e.status<500&&e.status!==429)blockedOnClose=null
          else{console.log('Remise en file de la fiche à vérifier impossible pour l’instant. Nouvel essai dans 30 secondes.');await wait(30000);continue}
        }
      }
      try {
        const pending=await loadJSON('pending.json')
        if(pending) {
          try {
            const receipt=await apiCall(connection.token,pending)
            await unlink(path.join(dataDir,'pending.json'))
            const timing=readingFinished?' Lecture SHEIN '+((readingFinished-readingStarted)/1000).toFixed(1)+' s, total '+((performance.now()-readingStarted)/1000).toFixed(1)+' s.':''
            const seconds=ms=>(ms/1000).toFixed(1)
            const detail=timings.sizesMs===undefined?'':' Ouverture et description '+seconds(readingFinished-readingStarted-timings.guideMs-timings.sizesMs)+' s, guide '+seconds(timings.guideMs)+' s, tailles '+seconds(timings.sizesMs)+' s. Prix '+timings.prices+'/'+timings.priceTotal+', mesures '+timings.measures+'/'+timings.measureTotal+'.'
            const colorNote=pending.result?.color_status==='unavailable'?' Couleur non renseignée par le robot.':''
            const count=pending.result?.photos?.length||0
            const photoNote=count?' Photos lues : '+count+'.':' Aucune photo SHEIN lue sur ce passage.'
            const sizes=pending.result?.sizes||[]
            const incomplete=sizes.some(s=>s.availability!=='unavailable'&&(!s.quote||!s.measures?.length))
            if(receipt.product_id)console.log((incomplete?'Fiche enregistrée avec des données de taille manquantes.':'Fiche enregistrée sur le site.')+photoNote+colorNote+timing+detail)
            else console.log('Fiche retirée du suivi avant son enregistrement.')
          }
          catch(e){
            if([401,403].includes(e.status))throw e
            if([400,409].includes(e.status)) {
              console.log(`Résultat non enregistré : ${e.message}`)
              await apiCall(connection.token,{action:'fail',job_id:pending.job_id,lease:pending.lease,status:'failed',code:'result_rejected'}).catch(err=>{if(err.status!==409)throw err})
              await unlink(path.join(dataDir,'pending.json'))
            }else throw e
          }
          currentJob=null;if(process.argv.includes('--once'))break
          continue
        }
        if(updateRequested&&!currentJob){console.log('La file est enregistrée. Installation de la nouvelle version…');process.exitCode=75;break}
        if(!preparationPending&&Date.now()>=nextPreparationCheck){
          nextPreparationCheck=Date.now()+180000
          preparationPending=true
          apiCall(connection.token,{action:'preparation_tick'}).catch(e=>{
            if([401,403].includes(e.status))dissociated()
            else console.log('Répartition à reprendre lors du prochain passage.')
          }).finally(()=>{preparationPending=false})
        }
        const ordersTurn=await sideWork()
        if(ordersTurn==='again')continue
        if(stopping)break
        if(browserClosed)continue
        // L'utilisateur est peut-être en train de valider la vérification de la recherche : elle repart dès que c'est fait.
        if(await userBusy()){if(scout?.needs())await searchDresses();await wait(5000);continue}
        const checkSchedule=Date.now()>=nextScheduledClaim
        const {job,paused}=await apiCall(connection.token,{action:'claim',queued_only:!checkSchedule&&!currentJob})
        if(checkSchedule)nextScheduledClaim=Date.now()+60000
        if(!job){
          currentJob=null
          if(paused){await wait(30000);continue}
          // File vide : le robot en profite pour chercher des robes à proposer. Jamais après un refus récent de SHEIN,
          // ni tant que SHEIN attend quelque chose de l'utilisateur (vérification, connexion).
          await searchDresses()
          // SHEIN attend l'utilisateur sur la page de recherche : elle est regardée souvent, pour repartir dès que c'est validé.
          if(scout?.needs())await wait(15000)
          else if(ordersTurn!=='busy')await wake.wait()
          continue
        }
        currentJob=job
        readingStarted=performance.now();readingFinished=0;timings={}
        console.log(`Récupération : ${job.expected_sku||job.expected_supplier_id}`)
        await within(page.bringToFront(),10000).catch(()=>{})
        // A visible human verification always takes precedence over opening the next link.
        const existing=allowedPage(page.url())?await within(page.evaluate(readSheinPage),15000).catch(()=>null):null
        // Une fiche ne prend jamais plus de six minutes : au-delà, elle est mise de côté et le robot repart avec un navigateur neuf.
        let stuck=false
        const bounded=work=>within(work(),Number(process.env.STOCK_SHEIN_SHEET_MS)||6*60000).catch(e=>{if(e.code==='stuck')stuck=true;return {error:!e.code||e.code==='stuck'?'page_unavailable':e.code}})
        const readJob=()=>{alive();return bounded(()=>collect(page,job,timings))}
        let result=existing?.error==='human_check'?existing:await readJob()
        while(result.error==='human_check'&&!stopping){
          await apiCall(connection.token,{action:'fail',job_id:job.id,lease:currentJob.lease,status:'blocked',code:'human_check'})
          const blockedJob=currentJob
          currentJob=null
          console.log('SHEIN demande une vérification humaine. Valide-la dans la fenêtre SHEIN ouverte par le robot. La lecture reprendra automatiquement.')
          // La vérification peut durer des heures : pendant ce temps, commandes, retours et panier continuent dans leurs onglets.
          let verified=false;sheetCheck=true
          // Une mise à jour attend la fin de la vérification : la fenêtre SHEIN ne se ferme pas pendant que l'utilisateur la valide.
          // Sans personne au bout de ce délai, la fiche retourne dans la file, puis le robot installe la nouvelle version.
          const updateAfter=Date.now()+(Number(process.env.STOCK_SHEIN_UPDATE_WAIT_MS)||30*60000);let updateTold=false
          const gone=()=>stopping||browserClosed||page.isClosed()
          while(!verified&&!gone()){
            const slice=Date.now()+(Number(process.env.STOCK_SHEIN_HUMAN_MS)||180000)
            verified=await waitForHuman(page,()=>gone()||Date.now()>slice)
            if(verified||gone())break
            if(updateRequested&&Date.now()>=updateAfter){
              await within(apiCall(connection.token,{action:'resume_blocked',job_id:job.id,lease:blockedJob.lease}),10000).catch(()=>{})
              restart('Nouvelle version disponible.');break
            }
            if(updateRequested&&!updateTold){updateTold=true;console.log('Nouvelle version prête : elle s’installera après la vérification SHEIN.')}
            await sideWork()
          }
          sheetCheck=false
          if(!verified){if(browserMode!=='opera'&&!stopping){browserClosed=true;blockedOnClose=blockedJob}else stop();break}
          const resumed=await apiCall(connection.token,{action:'resume_blocked',job_id:job.id,lease:blockedJob.lease,keep_page:true})
          currentJob=resumed.job
          const open=await readOpenProduct(page,job)
          if(open.error==='human_check')result=open
          else if(!open.error)result=await bounded(()=>readProductDetails(page,open,timings))
          else result=await readJob()
        }
        if(stopping)break
        // Window closed during the reading: nothing is reported. The heartbeat keeps the sheet reserved and the
        // robot claims the same sheet again once its window is back.
        if(browserClosed||page.isClosed()){if(browserMode==='opera')stop();else browserClosed=true;continue}
        if(result.refused){
          const minutes=Math.min(60,10*2**refusals++)
          restUntil=Date.now()+minutes*60000
          console.log('SHEIN refuse les pages pour l’instant. Pause de '+minutes+' minutes, puis reprise de la même fiche.')
          await apiCall(connection.token,{action:'fail',job_id:job.id,lease:currentJob.lease,status:'blocked',code:'page_unavailable'})
          blockedOnClose=currentJob;currentJob=null
          if(process.argv.includes('--once'))break
          continue
        }
        if(!result.error)refusals=0
        // Nothing read on any size: often a tab the browser stopped painting. Wake it and read once more.
        let firstAttempt=null
        if(result.error==='size_readings_missing'&&!stopping){
          firstAttempt=await pageVisibility(page)
          console.log('Aucune taille lue'+(firstAttempt.hidden?' (onglet du robot caché)':'')+'. Nouvel essai au premier plan.')
          await keepActive(page)
          timings={}
          result=await readJob()
        }
        // Measures read but no price on any available size (« Prix 0/N »): one reading in the foreground.
        // The first reading is kept when the second one brings no price either.
        if(!result.error&&!firstAttempt&&timings.priceTotal>0&&!timings.prices&&!stopping&&!browserClosed&&!page.isClosed()){
          const kept=result,keptTimings=timings
          console.log('Aucun prix lu sur les tailles. Nouvel essai au premier plan.')
          await keepActive(page)
          timings={}
          const again=await readJob()
          if(again.error||!timings.prices){result=kept;timings=keptTimings}
          else result=again
          if(browserClosed||page.isClosed()){if(browserMode==='opera')stop();else browserClosed=true;continue}
        }
        if(!result.error&&job.expected_sku&&result.supplier_sku?.toLowerCase()!==job.expected_sku.toLowerCase())result={error:'sku_mismatch'}
        if(!result.error&&result.selected_size)result={error:'selected_size'}
        if(result.error){
          const seen=stuck?{hidden:null,focused:null}:await within(pageVisibility(page),5000).catch(()=>({hidden:null,focused:null}))
          if(result.error==='size_readings_missing'&&(seen.hidden||firstAttempt?.hidden))result={error:'page_hidden'}
          const diagnostic={code:result.error,version,hidden:seen.hidden,focused:seen.focused,first_attempt_hidden:firstAttempt?.hidden??null,retried:!!firstAttempt}
          const capture=stuck?null:await within(saveFailure(dataDir,page,job,{...diagnostic,sku:job.expected_sku||null,timings}),20000).catch(()=>null)
          if(capture)console.log('Capture de l’échec : .data/echecs/'+capture+'.png')
          await apiCall(connection.token,{action:'fail',job_id:job.id,lease:currentJob.lease,status:'failed',code:result.error,diagnostic})
          const reason=result.error==='size_readings_missing'?'aucun prix par taille et aucune mesure lus':result.error==='page_hidden'?'onglet du robot caché : garde sa fenêtre ouverte, non réduite':result.error
          console.log(`Fiche à vérifier (${reason}). Le robot passe à la suivante.`)
          currentJob=null
          if(stuck){restart('Une fiche SHEIN n’a pas répondu.');break}
          if(process.argv.includes('--once'))break
        }else{
          readingFinished=performance.now()
          await saveJSON('pending.json',{action:'complete',job_id:job.id,lease:currentJob.lease,result})
        }
      } catch(error) {
        nextScheduledClaim=0
        if([401,403].includes(error.status)&&await dissociated())break
        if(!stopping){console.log(`Connexion interrompue : ${error.message}. Nouvelle tentative dans 30 secondes.`);await wait(30000)}
      }
    }
  } finally {sleepAgain();clearInterval(journalWatch);await within(sendJournal(),5000).catch(()=>{});await journal.flush();clearInterval(pulse);clearInterval(releaseWatch);process.off('message',onMessage);wake.close();terminal.close();if(rivals)await within(rivals.close(),10000).catch(()=>{});if(dresses)await within(dresses.close(),10000).catch(()=>{});if(temu)await within(temu.close(),10000).catch(()=>{});if(phone)await within(phone.close(),10000).catch(()=>{});await within(session.close(),10000).catch(()=>{});if(process.connected)process.disconnect()
    // Un navigateur figé garderait ce programme ouvert : le lanceur attend sa fin pour redémarrer.
    if(process.exitCode===75)setTimeout(()=>process.exit(75),3000).unref()}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1})

// Photos de robes par Muse Image (Meta), via la passerelle IA de Vercel : une image par demande, 0,01 $ l'image.
// La page demande la face puis le dos, reçoit chaque image et la dépose par le même chemin que l'extension ChatGPT.
// Rien n'est demandé à Muse tant que la robe, le compte, le plafond du jour et les photos jointes ne sont pas bons.
import {AppError,isId} from './dotb.js'
import {readPhotos} from './account-photos.js'
import {readDressViews} from './dress-views.js'
import {activePreparationRows} from './preparation-eligibility.js'
import {musePrompt,MUSE_SIZE,MUSE_VIEWS} from '../src/lib/musePrompt.js'
import {originalPhoto,MIN_SOURCE_SIDE} from '../src/lib/photoRobot.js'

const gateway='https://ai-gateway.vercel.sh/v1',model='meta/muse-image-2.0'
export const MUSE_PRICE=0.01,MUSE_DAILY_CAP=3
const settingsKey='muse-settings',dayKey=day=>'muse-day:'+day
const check=r=>{if(r.error)throw r.error;return r.data}
const cents=n=>Math.round(n*1000)/1000
// Jour de Paris, pour que le plafond reparte à minuit ici et non à l'heure du serveur.
export const parisDay=now=>new Intl.DateTimeFormat('fr-CA',{timeZone:'Europe/Paris'}).format(new Date(now))
// Clé posée dans Vercel, sinon le jeton que Vercel fournit à chaque appel de la fonction. Jamais renvoyé ni journalisé.
export const museToken=req=>process.env.AI_GATEWAY_API_KEY||req?.headers?.['x-vercel-oidc-token']||process.env.VERCEL_OIDC_TOKEN||''

export function imageKind(data){
  if(data.length>12&&data[0]===0xff&&data[1]===0xd8)return 'jpeg'
  if(data.length>24&&data.readUInt32BE(0)===0x89504e47)return 'png'
  if(data.length>30&&data.toString('latin1',0,4)==='RIFF'&&data.toString('latin1',8,12)==='WEBP')return 'webp'
  return null
}
// Grand côté en pixels, lu dans l'en-tête. 0 quand il est illisible : la photo n'est alors pas écartée.
export function imageSide(data){
  try{
    const kind=imageKind(data)
    if(kind==='png')return Math.max(data.readUInt32BE(16),data.readUInt32BE(20))
    if(kind==='webp'){
      const part=data.toString('latin1',12,16)
      if(part==='VP8 ')return Math.max(data.readUInt16LE(26)&0x3fff,data.readUInt16LE(28)&0x3fff)
      if(part==='VP8L'){const bits=data.readUInt32LE(21);return Math.max((bits&0x3fff)+1,((bits>>>14)&0x3fff)+1)}
      if(part==='VP8X')return Math.max(data.readUIntLE(24,3)+1,data.readUIntLE(27,3)+1)
    }
    if(kind==='jpeg'){
      for(let i=2;i+9<data.length;){
        if(data[i]!==0xff)return 0
        const marker=data[i+1]
        if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return Math.max(data.readUInt16BE(i+5),data.readUInt16BE(i+7))
        i+=2+data.readUInt16BE(i+2)
      }
    }
  }catch{}
  return 0
}
export async function download(url,request,{max,redirect='error'}){
  // Seulement des adresses https : jamais un fichier local ni une adresse interne.
  if(!/^https:\/\//i.test(String(url||'')))return null
  try{
    const response=await request(url,{redirect,signal:AbortSignal.timeout(15000)})
    if(!response.ok)return null
    if(Number(response.headers.get('content-length'))>max)return null
    const data=Buffer.from(await response.arrayBuffer())
    return data.length&&data.length<=max&&imageKind(data)?data:null
  }catch{return null}
}
const dataUrl=data=>'data:image/'+imageKind(data)+';base64,'+data.toString('base64')
// Photo d'origine de SHEIN d'abord (environ 1340 × 1785) : une miniature donnait des robes mal copiées.
async function dressPhoto(url,request){
  const original=originalPhoto(url)
  const data=(original!==url&&(await download(original,request,{max:6*1024*1024})||await download(original,request,{max:6*1024*1024})))||await download(url,request,{max:6*1024*1024})
  if(!data)throw new AppError('SHEIN ne fournit pas la photo de cette robe pour le moment. Réessaie plus tard.',502)
  const side=imageSide(data)
  if(side>0&&side<MIN_SOURCE_SIDE)throw new AppError('La photo de cette robe n’est disponible qu’en miniature : Muse la copierait mal. Réessaie plus tard, ou remplace la photo dans le catalogue.',409)
  return data
}

async function credits(token,request){
  let response
  try{response=await request(gateway+'/credits',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)})}
  catch{throw new AppError('Le solde Muse est illisible pour le moment. Rien n’a été lancé ; réessaie.',502)}
  if(!response.ok)throw new AppError([401,403].includes(response.status)?'Muse refuse la clé du site. Vérifie la clé enregistrée dans Vercel.':'Le solde Muse est illisible pour le moment. Rien n’a été lancé ; réessaie.',502)
  const body=await response.json().catch(()=>null),balance=Number(body?.balance),used=Number(body?.total_used)
  if(!Number.isFinite(balance)||!Number.isFinite(used))throw new AppError('Le solde Muse est illisible pour le moment. Rien n’a été lancé ; réessaie.',502)
  return {balance,used}
}
// Dépense du jour = dépense réelle relevée chez Vercel, moins celle relevée à la première demande du jour.
async function budget(db,token,{request,now}){
  const money=await credits(token,request),day=dayKey(parisDay(now))
  const rows=check(await db.from('scalency_settings').select('id,value').in('id',[settingsKey,day]))
  let start=Number(rows.find(r=>r.id===day)?.value?.start)
  if(!Number.isFinite(start)){
    // Deux demandes au même instant : la première ligne écrite garde le relevé du jour.
    check(await db.from('scalency_settings').upsert({id:day,value:{start:money.used}},{onConflict:'id',ignoreDuplicates:true}))
    start=Number(check(await db.from('scalency_settings').select('value').eq('id',day).single())?.value?.start)
    if(!Number.isFinite(start))start=money.used
  }
  const cap=Number(rows.find(r=>r.id===settingsKey)?.value?.dailyCap)
  return {balance:cents(money.balance),spent:Math.max(0,cents(money.used-start)),cap:cap>0?cap:MUSE_DAILY_CAP}
}
export async function museStatus(db,req,{request=fetch,now=Date.now()}={}){
  const token=museToken(req)
  if(!token)return {ready:false,reason:'key',price:MUSE_PRICE}
  try{return {ready:true,price:MUSE_PRICE,...await budget(db,token,{request,now})}}
  catch(error){
    if(!(error instanceof AppError))throw error
    return {ready:false,reason:'gateway',error:error.message,price:MUSE_PRICE}
  }
}

async function generate(token,payload,request){
  for(let attempt=1;;attempt++){
    let response,text
    try{
      response=await request(gateway+'/images/edits',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:payload,signal:AbortSignal.timeout(75000)})
      text=await response.text()
    }catch{throw new AppError('Muse n’a pas répondu à temps. Réessaie cette robe.',504)}
    if(response.ok){
      let image
      try{image=JSON.parse(text)?.data?.[0]?.b64_json}catch{}
      if(typeof image==='string'&&image.length>1000)return {image,attempt}
      throw new AppError('Muse n’a renvoyé aucune image. Réessaie cette robe.',502)
    }
    // Une image refusée par le filtre de Muse n'est pas facturée et passe souvent au deuxième essai.
    const filtered=response.status===400&&/content management policy|filtered/i.test(text)
    if(filtered&&attempt<2)continue
    console.error('muse_failed',{status:response.status,filtered})
    if(filtered)throw new AppError('Muse a refusé cette image deux fois (filtre de contenu). Rien n’a été facturé pour elle.',422)
    if(response.status===402||(response.status===403&&/credit|free tier/i.test(text)))throw new AppError('Le crédit Muse est épuisé. Recharge-le dans Vercel, puis relance.',402)
    if([401,403].includes(response.status))throw new AppError('Muse refuse la clé du site. Vérifie la clé enregistrée dans Vercel.',503)
    if(response.status===429)throw new AppError('Muse reçoit trop de demandes. Attends une minute, puis relance.',429)
    throw new AppError('Muse n’a pas pu générer cette image. Réessaie cette robe.',502)
  }
}

// Une image demandée à Muse pour autre chose qu'une robe : même clé, même solde, même plafond du jour.
// load : lit les photos jointes, seulement une fois le budget vérifié.
export async function museImage(db,req,{prompt,load,request=fetch,now=Date.now()}){
  const token=museToken(req)
  if(!token)throw new AppError('Muse n’est pas encore branché : la clé manque sur le serveur.',503)
  const money=await budget(db,token,{request,now})
  if(money.balance<MUSE_PRICE)throw new AppError('Le crédit Muse est épuisé. Recharge-le dans Vercel, puis relance.',402)
  if(money.spent+MUSE_PRICE>money.cap+1e-9)throw new AppError('Plafond du jour atteint ('+money.cap.toLocaleString('fr-FR')+' $). La génération Muse reprend demain.',429)
  const images=await load()
  const {image}=await generate(token,JSON.stringify({model,size:MUSE_SIZE,n:1,prompt,images:images.map(data=>({image_url:dataUrl(data)}))}),request)
  const kind=imageKind(Buffer.from(image.slice(0,64),'base64'))
  if(!kind)throw new AppError('Muse a renvoyé une image illisible. Réessaie cette robe.',502)
  return {mime:'image/'+kind,base64:image}
}

export async function musePhoto(db,req,body,{request=fetch,now=Date.now(),views=readDressViews,resources=readPhotos,active=activePreparationRows}={}){
  const {id,view,expected}=body||{}
  if(!MUSE_VIEWS.includes(view))throw new AppError('Vue inconnue.')
  if(!isId(id))throw new AppError('Tâche invalide.')
  const task=check(await db.from('shein_preparations').select('*').eq('id',id).maybeSingle())
  if(!task)throw new AppError('Cette robe n’est plus dans la file.',404)
  if(!expected||task.sku!==expected.sku||task.size_label!==expected.size||task.account!==expected.account||task.product_id!==expected.productId)throw new AppError('Cette préparation ne correspond plus à la robe lancée. Actualise la file.',409)
  if(task.submitted_at)throw new AppError('Les photos de cette robe sont déjà enregistrées.',409)
  const [current,staged]=await Promise.all([active(db,[task]),db.from('scalency_settings').select('id').eq('id','preparation-photos:'+id).maybeSingle().then(check)])
  if(!current.length)throw new AppError('Une autre robe a été attribuée à cette place. Actualise la file.',409)
  if(staged)throw new AppError('Des photos sont déjà déposées sur cette robe. Regarde dans « À corriger ».',409)
  const token=museToken(req)
  if(!token)throw new AppError('Muse n’est pas encore branché : la clé manque sur le serveur.',503)
  const [photo,found,money]=await Promise.all([resources(db,task.account),views(db,id),budget(db,token,{request,now})])
  if(money.balance<MUSE_PRICE)throw new AppError('Le crédit Muse est épuisé. Recharge-le dans Vercel, puis relance.',402)
  if(money.spent+MUSE_PRICE>money.cap+1e-9)throw new AppError('Plafond du jour atteint ('+money.cap.toLocaleString('fr-FR')+' $). La génération Muse reprend demain.',429)
  const account=photo?.account||{}
  const prompt=musePrompt(account,view,{checked:found?.by!=='usual',back:!!found?.back})
  if(!prompt)throw new AppError('Renseigne le prompt de ce compte.',409)
  if(!account.original)throw new AppError('Renseigne le fond de ce compte.',409)
  if(!found?.front)throw new AppError('Aucune photo SHEIN n’est disponible pour cette robe.',409)
  // Beaucoup de fiches SHEIN n'ont pas de photo de dos : comme avec ChatGPT, seule la face est jointe et le dos en est déduit.
  const [background,front,back]=await Promise.all([
    download(account.original,request,{max:8*1024*1024,redirect:'follow'}),dressPhoto(found.front,request),found.back?dressPhoto(found.back,request):null])
  if(!background)throw new AppError('Le fond du compte est inaccessible. Vérifie le fond enregistré puis réessaie.',409)
  const started=Date.now()
  const {image,attempt}=await generate(token,JSON.stringify({model,size:MUSE_SIZE,n:1,prompt,images:[background,front,back].filter(Boolean).map(data=>({image_url:dataUrl(data)}))}),request)
  const kind=imageKind(Buffer.from(image.slice(0,64),'base64'))
  if(!kind)throw new AppError('Muse a renvoyé une image illisible. Réessaie cette robe.',502)
  return {mime:'image/'+kind,base64:image,attempt,guessed:!found.back,seconds:Math.round((Date.now()-started)/100)/10,spent:cents(money.spent+MUSE_PRICE),cap:money.cap}
}

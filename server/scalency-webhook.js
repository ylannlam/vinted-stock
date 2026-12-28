import {createHmac,timingSafeEqual,randomUUID} from 'node:crypto'
import {remote,remoteId,ScalencyError} from './scalency-api.js'
import {notifyCollector} from './collector-wake.js'

const url=(process.env.STOCK_VINTED_SITE||'https://vinted-stock.vercel.app')+'/api/dotb-webhook?provider=scalency'
// `job.published` double `job.done` : chaque publication arrivait deux fois. `job.cancelled` libère une place du jour.
export const webhookEvents=['sale.created','job.done','job.failed','job.skipped','job.cancelled','message.new']
const checked=r=>{if(r.error)throw r.error;return r.data}
const readSetting=async db=>checked(await db.from('scalency_settings').select('value').eq('id','webhook').maybeSingle())?.value
const create=async(nonce,request)=>{
  const response=await request('webhooks',{method:'POST',timeoutMs:100000,body:{url:url+'&slot='+nonce,events:webhookEvents}})
  const hook=response.webhook||response
  if(!hook.secret)throw new Error('missing_signature')
  return hook
}

// Scalency coupe une adresse après 20 échecs de suite. Le secret enregistré ici ne prouve donc rien : l'état se lit chez Scalency.
export async function webhookState(db,request=remote){
  const value=await readSetting(db)
  if(!value?.id)return {webhook:false}
  try{
    const hook=(await request('webhooks')).data?.find(h=>String(h.id)===String(value.id))
    // Le site a changé d'adresse : les notifications partent encore vers l'ancienne, à renouveler comme une adresse coupée.
    if(process.env.STOCK_VINTED_SITE&&hook?.url&&!hook.url.startsWith(url))return {webhook:false,cut:true,since:null,reason:'adresse'}
    if(hook&&hook.active!==false)return {webhook:true}
    return {webhook:false,cut:true,since:hook?.disabled_at||null,reason:hook?.disabled_reason||null}
  }catch{return {webhook:true,unchecked:true}}
}

async function renewWebhook(db,previous,request){
  const hook=await create(randomUUID(),request)
  // Un autre poste a pu réactiver entre-temps : une seule adresse reste enregistrée.
  const kept=checked(await db.from('scalency_settings').update({value:{secret:hook.secret,id:hook.id}}).eq('id','webhook')
    .eq('value->>id',String(previous)).select('id').maybeSingle())
  // L'ancienne adresse est déjà coupée : son retrait peut échouer sans conséquence.
  await request('webhooks/'+remoteId(kept?previous:hook.id),{method:'DELETE'}).catch(()=>{})
  return {active:true,renewed:true}
}

export async function enableWebhook(db,request=remote){
  const nonce=randomUUID(),pending={pending:true,nonce,started:Date.now()}
  const result=await db.from('scalency_settings').insert({id:'webhook',value:pending})
  let previousUrl
  if(result.error?.code==='23505'){
    const value=await readSetting(db)
    if(value?.secret){
      const state=await webhookState(db,request)
      if(state.unchecked)throw new ScalencyError('Scalency ne répond pas : l’état des notifications reste à vérifier. Réessaie dans une minute.',503)
      return state.webhook?{active:true}:renewWebhook(db,value.id,request)
    }
    if(value?.started>Date.now()-180000)throw new ScalencyError('Connexion des notifications en cours.',409)
    const changed=checked(await db.from('scalency_settings').update({value:pending}).eq('id','webhook').eq('value',JSON.stringify(value)).select('id').maybeSingle())
    if(!changed)throw new ScalencyError('Connexion des notifications en cours.',409)
    previousUrl=value?.nonce?url+'&slot='+value.nonce:url
  }else checked(result)
  try{
    const hook=await create(nonce,request)
    checked(await db.from('scalency_settings').update({value:{secret:hook.secret,id:hook.id}}).eq('id','webhook'))
    if(previousUrl){
      const hooks=await request('webhooks')
      const orphan=hooks.data?.find(h=>h.url===previousUrl&&String(h.id)!==String(hook.id))
      if(orphan)await request('webhooks/'+remoteId(orphan.id),{method:'DELETE'})
    }
    return {active:true}
  }catch(e){
    if(e.status&&e.status<500)checked(await db.from('scalency_settings').delete().eq('id','webhook').eq('value->>nonce',nonce))
    throw e
  }
}

// Scalency attend une réponse en moins de 10 s.
const quick={timeoutMs:4000,retries:0}
async function applyEvent(db,event,request){
  const {saveRecords,syncPage}=await import('./scalency-workspace.js')
  const data=event.data||{},type=String(event.type||'')
  // Deux secondes de marge sur les horloges : en dessous, la liste est relue.
  const created=Date.parse(event.created_at),since=Number.isFinite(created)?created+2000:0
  const fresh={force:true,since,request,options:{timeoutMs:6000,retries:0}}
  if(type==='sale.created'&&data.sale?.order_id){
    const started=new Date().toISOString()
    const order=await request('orders/'+remoteId(data.sale.order_id),quick)
    await saveRecords(db,'orders',[order],started)
    // La vente est enregistrée : une annonce illisible ne doit pas la faire refuser.
    const ids=[...new Set((order.items||[]).map(i=>i.vinted_id).filter(Boolean))]
    const items=await Promise.allSettled(ids.map(id=>request('items/'+remoteId(id),{...quick,query:{account_id:data.sale.account_id}})))
    const found=items.filter(r=>r.status==='fulfilled').map(r=>r.value)
    if(found.length)await saveRecords(db,'items',found)
    // Le robot SHEIN est réveillé : la robe vendue part dans le panier sans attendre son prochain passage.
    await notifyCollector(db).catch(()=>{})
  }else if(type.startsWith('job.')){
    // La nouvelle annonce n'est pas encore dans le dressing de Scalency à cet instant (réponse 404) :
    // le numéro porté par la demande suffit, la lecture du dressing apporte le reste.
    const id=data.job?.id||data.job_id||data.id
    if(id){
      const job=await request('jobs/'+remoteId(id),quick)
      await saveRecords(db,'jobs',[job])
      // L'annonce d'un compte en isolement est en ligne : son étape se coche sans attendre l'ouverture de la page.
      if(job.type==='publish'&&job.status==='done'&&job.account_id){
        const {followSteps}=await import('./account-steps.js')
        await followSteps(db,{account:job.account_id}).catch(e=>console.warn('account_steps_deferred',{code:e.code||null}))
      }
    }
    else await syncPage(db,'jobs',fresh)
  }else if(type==='message.new')await syncPage(db,'conversations',fresh)
}

export async function receiveScalency(req,db,request=remote){
  const chunks=[];let size=0
  for await(const chunk of req){size+=Buffer.byteLength(chunk);if(size>262144)throw new ScalencyError('Événement trop grand.',413);chunks.push(Buffer.from(chunk))}
  const body=Buffer.concat(chunks)
  let value
  // Base éteinte : l'événement est lâché sans erreur, les lectures régulières le rattrapent. Vingt refus de suite
  // couperaient les notifications pour de bon, comme le 1er décembre 2026.
  try{value=await readSetting(db)}
  catch(error){console.warn('scalency_event_deferred',{step:'base',code:error.code||'unknown'});return {received:false,deferred:true}}
  const signature=req.headers['x-scalency-signature']||'', stamp=Number(req.headers['x-scalency-timestamp'])
  if(!value?.secret||!/^sha256=[a-f0-9]{64}$/.test(signature)||!stamp||Math.abs(Date.now()/1000-stamp)>300)throw new ScalencyError('Signature invalide.',401)
  const expected=createHmac('sha256',value.secret).update(body).digest()
  if(!timingSafeEqual(expected,Buffer.from(signature.slice(7),'hex')))throw new ScalencyError('Signature invalide.',401)
  const event=JSON.parse(body)
  if(Number(event.timestamp)!==stamp)throw new ScalencyError('Date invalide.',401)
  try{await applyEvent(db,event,request)}
  catch(error){
    console.warn('scalency_event_deferred',{type:event.type,status:error.status||null,code:error.code||null,message:String(error.message||'').slice(0,160)})
    return {received:true,deferred:true}
  }
  return {received:true}
}

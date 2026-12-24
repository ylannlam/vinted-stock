import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {accountRefusal,consumeLotTicket,lotEntryActions,needsCorrection,publicationLots,resumeFailedEntry,reviewDuplicates,settleLotEntry} from './scalency-lots.js'
import {checkBatchSubmission} from './scalency-batch.js'
import {ScalencyError} from './scalency-api.js'

// Base en mémoire : assez de PostgREST pour les lots (filtres, chemins JSON, mise à jour, insertion avec clé unique).
function database(tables,rpc=()=>assert.fail('rpc inattendue')){
  const get=(row,key)=>key.split(/->>|->|\./).reduce((v,k)=>v?.[k],row)
  const same=(a,b)=>a===b||(a!=null&&b!=null&&String(a)===String(b))
  return {rpc,storage:{from:()=>({createSignedUrls:async paths=>({data:paths.map(path=>({path,signedUrl:'signed:'+path}))})})},
    from(name){
      const table=tables[name];assert.ok(table,name)
      const filters=[],aliases=[];let patch=null,added=null
      const run=()=>{
        if(added){
          if(table.some(r=>r.id===added.id))return {data:null,error:{code:'23505'}}
          table.push({state:'draft',version:1,...structuredClone(added)});return {data:null}
        }
        const rows=table.filter(r=>filters.every(f=>f(r)))
        if(patch)rows.forEach(r=>Object.assign(r,structuredClone(patch)))
        return {data:structuredClone(rows).map(r=>({...r,...Object.fromEntries(aliases.map(([name,path])=>[name,get(r,path)??null]))})),count:rows.length}
      }
      // Colonnes renommées sur un chemin JSON, comme « job:payload->>resumed_job ».
      const q={select(cols=''){for(const m of String(cols).matchAll(/(?:^|,)(\w+):([\w>-]+->>?\w+)/g))aliases.push([m[1],m[2]]);return q},order(){return q},range(){return q},
        eq(k,v){filters.push(r=>same(get(r,k),v));return q},in(k,vs){filters.push(r=>vs.some(v=>same(get(r,k),v)));return q},
        is(k,v){filters.push(r=>(get(r,k)??null)===v);return q},gt(k,v){filters.push(r=>get(r,k)>v);return q},lt(k,v){filters.push(r=>get(r,k)<v);return q},
        update(v){patch=v;return q},insert(v){added=v;return q},
        async maybeSingle(){const r=run();return {...r,data:r.data?.[0]||null}},single(){return q.maybeSingle()},
        then(resolve,reject){return Promise.resolve(run()).then(resolve,reject)}}
      return q
    }}
}
// Même effet que scalency_finish_lot_entry : un refus rend la fiche au brouillon, version + 1, lot toujours « prêt ».
const finishEntry=tables=>async(name,p)=>{
  assert.equal(name,'scalency_finish_lot_entry')
  const entry=tables.scalency_lot_entries.find(e=>e.id===p.p_id&&e.token===p.p_token&&['working','sending'].includes(e.status))
  if(!entry)return {data:false}
  Object.assign(entry,{status:p.p_status,message:p.p_message,job_id:p.p_job,token:null,lease_until:null})
  if(p.p_status==='pending')return {data:true}
  const draft=tables.listing_drafts.find(d=>d.id===entry.draft_id&&d.state==='preparing'&&d.version===entry.reviewed_version+1)
  if(!draft)return {error:{message:'lot_changed'}}
  Object.assign(draft,{state:p.p_status==='queued'?'scheduled':p.p_status==='failed'?'draft':'attention',version:draft.version+1,message:p.p_message})
  return {data:true}
}
function ticketFixture(){
  const owner=randomUUID(),account='compte-a',lot='b'.repeat(64),id=randomUUID(),draft=randomUUID(),ticket=randomUUID()
  const tables={scalency_publication_lots:[{id:lot,owner_id:owner,account}],profiles:[{id:owner,role:'admin'}],
    scalency_lot_entries:[{id,lot_id:lot,draft_id:draft,reviewed_version:2,attempts:0,scheduled_for:null,window_end:null,status:'dispatched',
      job_id:null,token:ticket,lease_until:new Date(Date.now()+150000).toISOString()}],
    listing_drafts:[{id:draft,owner_id:owner,version:3,state:'preparing',message:'Lot enregistré sur Stock Vinted',fields:{account_id:account,sku:'SZ42',size_text:'M'},
      photos:[{path:owner+'/photo.png'}],payload:{scalency_source:'stock-vinted',batch:{status:'ready',missing:[],category:'Robes',writing:{model:'x'}}}}]}
  return {tables,db:database(tables,finishEntry(tables)),id,ticket,account,draft:tables.listing_drafts[0],entry:tables.scalency_lot_entries[0]}
}

test('une fiche refusée pour un motif à corriger passe « À compléter » et ne repart pas avec les prêtes',async()=>{
  const motif='La taille Vinted choisie ne correspond pas à la taille M de l’article.'
  const f=ticketFixture()
  await consumeLotTicket(f.db,{id:f.id,ticket:f.ticket},async()=>{throw new ScalencyError(motif,409)},assert.fail)
  assert.equal(f.entry.status,'failed')
  assert.equal(f.draft.state,'draft')
  assert.equal(f.draft.message,motif)
  // Le lot de la fiche porte le motif : l'atelier l'affiche, les lectures « prêtes » et l'envoi automatique l'écartent.
  assert.deepEqual(f.draft.payload.batch,{status:'review',missing:[motif],category:'Robes',writing:{model:'x'}})
  assert.equal(f.draft.payload.scalency_source,'stock-vinted')
  assert.throws(()=>checkBatchSubmission(f.draft,f.account),/Vérifie cette fiche/)
  // Le suivi du lot ne propose plus de relancer la fiche telle quelle : seulement de la corriger.
  assert.equal(f.draft.version,5)
  assert.deepEqual(lotEntryActions(f.entry,f.draft,2),{editable:true,retryable:false,reschedulable:false})
})

test('un refus de Scalency à l’envoi (422) demande aussi une correction, sans second envoi',async t=>{
  const f=ticketFixture(),previous=process.env.SCALENCY_API_KEY
  process.env.SCALENCY_API_KEY='test-only'
  t.after(()=>{if(previous===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=previous})
  let posts=0
  t.mock.method(globalThis,'fetch',async(url,request)=>{
    assert.equal(request.method,'POST');posts++
    return new Response(JSON.stringify({error:{message:'Description refusée : mot interdit.'}}),{status:422,headers:{'Content-Type':'application/json'}})
  })
  await consumeLotTicket(f.db,{id:f.id,ticket:f.ticket},async()=>({payload:{title:'Robe'}}),assert.fail)
  assert.equal(posts,1)
  assert.equal(f.draft.state,'draft')
  assert.equal(f.draft.payload.batch.status,'review')
  assert.deepEqual(f.draft.payload.batch.missing,['Description refusée : mot interdit.'])
})

test('un compte bloqué ou un créneau dépassé ne bloque pas la fiche : elle reste prête et relançable',async()=>{
  const blocked=ticketFixture()
  await consumeLotTicket(blocked.db,{id:blocked.id,ticket:blocked.ticket},async()=>{throw new ScalencyError('Alice · Compte restreint. Préparation et mise en file bloquées.',423)},assert.fail)
  assert.equal(blocked.draft.state,'draft')
  assert.equal(blocked.draft.payload.batch.status,'ready')
  assert.equal(blocked.draft.version,4)
  assert.equal(lotEntryActions(blocked.entry,blocked.draft,2).retryable,true)
  const late=ticketFixture()
  late.entry.window_end='2000-01-01T20:00:00Z';late.entry.scheduled_for='2000-01-01T19:00:00Z'
  await consumeLotTicket(late.db,{id:late.id,ticket:late.ticket},assert.fail,assert.fail)
  assert.match(late.entry.message,/Créneau terminé/)
  assert.equal(late.draft.payload.batch.status,'ready')
  assert.equal(lotEntryActions(late.entry,late.draft,2).reschedulable,true)
  // Panne, accès, cadence, relevé SHEIN attendu : rien à corriger sur la fiche.
  assert.equal(needsCorrection(new ScalencyError('taille',409)),true)
  assert.equal(needsCorrection(new ScalencyError('photo')),true)
  for(const status of [401,403,408,423,429,500,503])assert.equal(needsCorrection(new ScalencyError('x',status)),false)
  assert.equal(needsCorrection(Object.assign(new ScalencyError('Envoi en pause',409),{priceCheck:true})),false)
  assert.equal(needsCorrection(new Error('réseau')),false)
  // Compte introuvable chez Scalency : incident de compte, la fiche reste prête.
  assert.equal(needsCorrection(Object.assign(new ScalencyError('Compte introuvable dans Scalency. Préparation suspendue.',409),{keepReady:true})),false)
})

// Lot dont Scalency a accepté l'annonce (reçu 77) puis déclaré la publication en échec.
function failedJobFixture(job={id:'77',account_id:'compte-a',type:'publish',status:'failed',reason:'Photo refusée par Vinted'}){
  const owner=randomUUID(),account='compte-a',lot='c'.repeat(64),entry=randomUUID(),draft=randomUUID()
  const fields={account_id:account,sku:'SZ42',size_text:'M',title:'Robe noire M',price:'25'}
  const tables={scalency_commands:[],scalency_inventory:[],
    scalency_lot_entries:[{id:entry,lot_id:lot,position:1,draft_id:draft,reviewed_version:2,sku:'SZ42',title:'Robe noire M',size_text:'M',cover_path:null,
      status:'queued',job_id:'77',message:null,next_attempt:null,scheduled_for:null,window_end:null,lot:{owner_id:owner,account}}],
    scalency_records:[{kind:'jobs',account,remote_id:'77',seen_at:new Date().toISOString(),payload:job},
      {kind:'accounts',account:'',remote_id:account,payload:{login:'Alice'}}],
    listing_drafts:[{id:draft,owner_id:owner,version:4,state:'attention',message:'Photo refusée par Vinted',fields,photos:[{path:owner+'/a.png'},{path:owner+'/b.png'}],
      stock_item_id:'piece-1',catalog_product_id:'produit-1',vinted_id:null,
      payload:{scalency_source:'stock-vinted',scalency_job_id:'77',cadence_reserved:true,batch:{status:'ready',missing:[],category:'Robes'}}}]}
  tables.scalency_publication_lots=[{id:lot,owner_id:owner,account,created_at:new Date().toISOString(),get entries(){return tables.scalency_lot_entries}}]
  return {tables,db:database(tables),user:{id:owner},entry,draft,account,fields}
}

test('une publication acceptée puis en échec chez Scalency se reprend en brouillon, sans rien renvoyer',async t=>{
  t.mock.method(globalThis,'fetch',async()=>assert.fail('la reprise ne doit contacter ni Scalency ni Vinted'))
  const f=failedJobFixture(),original=structuredClone(f.tables.listing_drafts[0])
  const none=async()=>assert.fail('aucun reçu à enregistrer')
  assert.equal((await publicationLots(f.db,f.user,{},none)).lots[0].entries[0].resumable,true)
  const made=await resumeFailedEntry(f.db,f.user,{id:f.entry})
  assert.equal(made.state,'draft')
  assert.notEqual(made.id,f.draft)
  assert.equal(f.tables.listing_drafts.length,2)
  const copy=f.tables.listing_drafts[1]
  // Nouvelle fiche préremplie : mêmes champs, mêmes photos, mêmes liens au stock ; à relire avant tout envoi.
  assert.deepEqual(copy.fields,f.fields)
  assert.deepEqual(copy.photos,original.photos)
  assert.equal(copy.stock_item_id,'piece-1');assert.equal(copy.catalog_product_id,'produit-1')
  assert.equal(copy.state,'draft');assert.equal(copy.owner_id,f.user.id)
  assert.equal(copy.payload.scalency_job_id,undefined)
  assert.equal(copy.payload.cadence_reserved,undefined)
  assert.equal(copy.payload.batch.status,'review')
  assert.deepEqual(copy.payload.batch.missing,['Échec chez Scalency · Photo refusée par Vinted'])
  assert.throws(()=>checkBatchSubmission(copy,f.account),/Vérifie cette fiche/)
  // Le reçu reste sur l'ancienne fiche, inchangée.
  assert.deepEqual(f.tables.listing_drafts[0],original)
  // Un second clic retrouve le même brouillon ; le suivi propose alors de l'ouvrir.
  assert.deepEqual(await resumeFailedEntry(f.db,f.user,{id:f.entry}),{id:made.id,state:'draft'})
  assert.equal(f.tables.listing_drafts.length,2)
  const shown=(await publicationLots(f.db,f.user,{},none)).lots[0].entries[0]
  assert.equal(shown.resumable,undefined)
  assert.deepEqual(shown.resumed,{id:made.id,draft:true})
  // L'ancienne fiche en échec ne fait pas passer sa reprise pour un doublon.
  assert.deepEqual(await reviewDuplicates(f.db,f.user,{account:f.account,ids:[made.id]}),{})
})

test('la reprise est refusée tant que l’échec n’est pas confirmé, ou pour une annonce en ligne',async t=>{
  t.mock.method(globalThis,'fetch',async()=>assert.fail('aucun appel réseau'))
  for(const job of [{id:'77',account_id:'compte-a',type:'publish',status:'queued'},
    {id:'77',account_id:'compte-a',type:'publish',status:'failed',new_item_id:'4521'},
    {id:'77',account_id:'autre-compte',type:'publish',status:'failed'}]){
    const f=failedJobFixture(job)
    await assert.rejects(resumeFailedEntry(f.db,f.user,{id:f.entry}),{status:409})
    assert.equal(f.tables.listing_drafts.length,1)
  }
  const other=failedJobFixture()
  await assert.rejects(resumeFailedEntry(other.db,{id:randomUUID()},{id:other.entry}),{status:409})
  await assert.rejects(resumeFailedEntry(other.db,other.user,{id:'pas-un-identifiant'}),/inconnue/)
  assert.equal(other.tables.listing_drafts.length,1)
  // Un envoi encore en file reste, lui, signalé comme doublon possible.
  const queued=failedJobFixture({id:'77',account_id:'compte-a',type:'publish',status:'queued'}),twin=randomUUID()
  queued.tables.listing_drafts.push({id:twin,owner_id:queued.user.id,version:1,state:'draft',fields:queued.fields,photos:[],payload:{batch:{status:'ready'}}})
  queued.tables.scalency_settings=[]
  const found=await reviewDuplicates(queued.db,queued.user,{account:queued.account,ids:[twin]})
  assert.match(found[twin][0].label,/Autre envoi enregistré/)
  // Choisie à la main pour ce compte : elle repart sans cet avertissement.
  queued.tables.scalency_settings=[{id:'hand-picked:'+twin,value:true}]
  assert.deepEqual(await reviewDuplicates(queued.db,queued.user,{account:queued.account,ids:[twin]}),{})
})

test('un brouillon de reprise supprimé peut être recréé sous un nouvel identifiant',async()=>{
  const f=failedJobFixture()
  const first=await resumeFailedEntry(f.db,f.user,{id:f.entry})
  // Suppression depuis l'atelier : la fiche disparaît, son reçu de suppression reste.
  f.tables.listing_drafts.pop();f.tables.scalency_commands.push({request_id:'discard-draft-'+first.id})
  const second=await resumeFailedEntry(f.db,f.user,{id:f.entry})
  assert.notEqual(second.id,first.id)
  assert.match(second.id,/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  assert.equal(f.tables.listing_drafts.length,2)
})

test('« Actualiser les lots » signale une lecture Scalency en échec avec l’heure du dernier statut connu',async t=>{
  const previous=process.env.SCALENCY_API_KEY
  process.env.SCALENCY_API_KEY='test-only'
  t.after(()=>{if(previous===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=previous})
  const seen=new Date(Date.now()-600000).toISOString()
  const f=failedJobFixture({id:'77',account_id:'compte-a',type:'publish',status:'queued'})
  f.tables.scalency_records[0].seen_at=seen
  const saved=[]
  const save=async(_db,kind,jobs)=>saved.push([kind,jobs.map(j=>j.status)])
  let online=false,reads=0
  t.mock.method(globalThis,'fetch',async url=>{
    reads++
    assert.equal(url.pathname,'/api/pub/public_api/v1/jobs')
    if(!online)throw new TypeError('fetch failed')
    return Response.json({data:[{id:'77',account_id:'compte-a',type:'publish',status:'done',new_item_id:'4521'}]})
  })
  const down=await publicationLots(f.db,f.user,{},save)
  // Une coupure réseau est redemandée une seule fois.
  assert.equal(reads,2)
  assert.equal(down.syncDelayed,true)
  assert.equal(down.syncedAt,seen)
  // Le dernier état connu reste affiché, mais il est daté.
  assert.equal(down.lots[0].entries[0].job.status,'queued')
  assert.deepEqual(saved,[])
  online=true
  const up=await publicationLots(f.db,f.user,{},save)
  assert.equal(up.syncDelayed,false)
  assert.equal('syncedAt' in up,false)
  assert.equal(up.lots[0].entries[0].job.status,'done')
  assert.deepEqual(saved,[['jobs',['done']]])
})

// Réponse de Scalency perdue pendant l'envoi : l'annonce restait « À vérifier » sans aucun bouton pour en sortir.
function lostAnswer(jobs,{at=Date.now()-3600000}={}){
  const f=failedJobFixture(),entry=f.tables.scalency_lot_entries[0],draft=f.tables.listing_drafts[0]
  Object.assign(entry,{status:'uncertain',job_id:null,next_attempt:new Date(at).toISOString()})
  delete draft.payload.scalency_job_id
  const calls=[],request=async(path,{query})=>{calls.push(query);return {data:jobs.filter(j=>(j.status==='done')===(query.scope==='closed')),has_more:false}}
  return {...f,entry,draft,calls,request,id:entry.id}
}
const job=(extra={})=>({id:'91',account_id:'compte-a',type:'publish',status:'queued',title:'Robe noire M',refs:{sku:'sz42'},created_at:new Date(Date.now()-3700000).toISOString(),...extra})

test('envoi non confirmé, retrouvé chez Scalency : le suivi reprend avec son vrai numéro, sans nouvel envoi',async()=>{
  const f=lostAnswer([job()]),saved=[]
  assert.equal((await publicationLots(f.db,f.user,{},async()=>{})).lots[0].entries[0].checkable,true)
  assert.deepEqual(await settleLotEntry(f.db,f.user,{id:f.id},async(db,kind,rows)=>saved.push([kind,rows.map(r=>r.id)]),f.request),{found:true,job:'91'})
  assert.deepEqual([f.entry.status,f.entry.job_id,f.draft.state,f.draft.payload.scalency_job_id],['queued','91','scheduled','91'])
  assert.deepEqual(saved,[['jobs',['91']]])
  await assert.rejects(settleLotEntry(f.db,f.user,{id:f.id},assert.fail,f.request),/plus à vérifier/)
})
test('envoi non confirmé, jamais reçu par Scalency : la fiche redevient prête et relançable',async()=>{
  // Une autre taille du même SKU, déjà suivie ailleurs, et un ancien envoi ne sont pas pris pour elle.
  const f=lostAnswer([job({id:'90'}),job({id:'12',status:'done',created_at:'2026-01-02T10:00:00Z'}),job({id:'13',refs:{sku:'AUTRE'}})])
  f.tables.listing_drafts.push({id:randomUUID(),owner_id:f.user.id,version:3,state:'scheduled',fields:f.fields,payload:{scalency_job_id:'90'}})
  assert.deepEqual(await settleLotEntry(f.db,f.user,{id:f.id},assert.fail,f.request),{found:false})
  assert.deepEqual([f.entry.status,f.draft.state,f.draft.payload.batch.status],['failed','draft','ready'])
  assert.equal(lotEntryActions(f.entry,f.draft,2).retryable,true)
})
test('on ne conclut jamais trop tôt ni sur une liste incomplète',async()=>{
  const early=lostAnswer([],{at:Date.now()-60000})
  await assert.rejects(settleLotEntry(early.db,early.user,{id:early.id},assert.fail,early.request),/trop récent/)
  const partial=lostAnswer([])
  await assert.rejects(settleLotEntry(partial.db,partial.user,{id:partial.id},assert.fail,async()=>({data:[],has_more:true})),/incomplète/)
  assert.deepEqual([partial.entry.status,partial.draft.state],['uncertain','attention'])
})
test('une demande annulée ou ignorée par Scalency se reprend aussi en brouillon',async()=>{
  for(const [status,label] of [['cancelled','Annulée dans Scalency'],['skipped','Ignorée par Scalency']]){
    const f=failedJobFixture({id:'77',account_id:'compte-a',type:'publish',status})
    const made=await resumeFailedEntry(f.db,f.user,{id:f.entry})
    assert.equal(made.state,'draft');assert.match(f.tables.listing_drafts[1].message,new RegExp('^'+label))
  }
})
test('robe vendue ou annonce retirée : elle peut repartir sur le même compte ; encore en ligne, elle reste signalée',async()=>{
  for(const [payload,blocked] of [[{sold:true,status:'active'},false],[{sold:false,status:'deleted'},false],[{sold:false,status:'active'},true]]){
    const f=failedJobFixture(),again=randomUUID()
    Object.assign(f.tables.listing_drafts[0],{state:'published',vinted_id:'555'})
    f.tables.listing_drafts.push({id:again,owner_id:f.user.id,version:1,state:'draft',fields:f.fields,photos:[],payload:{batch:{status:'ready'}}})
    f.tables.scalency_inventory.push({account:f.account,remote_id:'555',size:'M',payload})
    f.tables.scalency_settings=[]
    const found=await reviewDuplicates(f.db,f.user,{account:f.account,ids:[again]})
    assert.equal(!!found[again],blocked,JSON.stringify(payload))
  }
})
test('un refus de Scalency qui parle du compte laisse la fiche prête',async t=>{
  const previous=process.env.SCALENCY_API_KEY
  process.env.SCALENCY_API_KEY='test-only'
  t.after(()=>{if(previous===undefined)delete process.env.SCALENCY_API_KEY;else process.env.SCALENCY_API_KEY=previous})
  t.mock.method(globalThis,'fetch',async()=>Response.json({error:{message:'Ce compte est en pause dans Scalency Agent.'}},{status:422}))
  const f=ticketFixture()
  await consumeLotTicket(f.db,{id:f.id,ticket:f.ticket},async()=>({payload:{title:'Robe'}}),assert.fail)
  assert.equal(f.entry.status,'failed');assert.equal(f.draft.payload.batch.status,'ready')
  assert.equal(accountRefusal(new Error('Description refusée : mot interdit.')),false)
})

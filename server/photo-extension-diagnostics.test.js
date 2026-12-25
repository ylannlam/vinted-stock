import test from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {addGenerationStatus,confirmGeneratedPhotos,markRedo,readPhotoDiagnostics,redoKey,savePhotoDiagnostics,sanitizeAttempt} from './photo-extension-diagnostics.js'

const id=n=>'11111111-2222-4333-8444-'+String(n).padStart(12,'0')
const stock={role:'stock',user:{id:id(1)}},other={role:'stock',user:{id:id(2)}},admin={role:'admin',user:{id:id(3)}}
const taskId=id(20),now=Date.now(),prefix='photo-extension-diagnostic:'
const event=(seq,step='run',outcome='start',details={})=>({seq,at:now+seq,step,outcome,details})
function sample(n=30){return {attemptId:id(n),taskId,version:'1.2.0',startedAt:now,updatedAt:now+1,state:'running',expected:3,mode:'extra',events:[event(1)]}}

test('les contrôles identiques conservent le début de l’attente et le dernier passage, même en cas de synchronisation tardive',async()=>{
  const {db,save}=fixture(),base={...sample(),state:'sent'}
  const details={reason:'result_files_pending',observed:0,expected:3,match:true,userSeen:true,busy:false,foreground:false,replyCount:1,candidates:0}
  const first=event(2,'generation','start',details)
  const repeat={...event(3,'generation','start',details),at:first.at+30000,firstCheckAt:first.at}
  const last={...repeat,seq:4,at:repeat.at+30000}
  for(const sample of [first,last,repeat]){
    await save(stock,{...base,updatedAt:sample.at,events:[...base.events,sample]})
  }
  const [record]=(await readPhotoDiagnostics(db,stock)).attempts
  assert.deepEqual(record.events.map(e=>e.seq),[1,4])
  assert.deepEqual(record.events.at(-1),last)
})
function fixture(){
  const records=new Map(),tasks=new Map([[taskId,{id:taskId,sku:'SZ123'}]]),logs=[]
  const writes=[]
  const db=createClient('https://example.test','anon',{global:{fetch:async(url,init)=>{
    const u=new URL(url),q=u.searchParams,path=u.pathname.split('/').pop()
    const input=init.body?JSON.parse(init.body):null
    const inside=v=>v.slice(4,-1).split(',')
    if(path==='shein_preparations'){
      const filter=q.get('id')
      if(filter.startsWith('eq.'))return Response.json(tasks.has(filter.slice(3))?[tasks.get(filter.slice(3))]:[])
      return Response.json([...tasks.values()].filter(r=>inside(filter).includes(r.id)))
    }
    assert.equal(path,'scalency_settings')
    if(init.method==='POST'){
      const prefer=new Headers(init.headers).get('prefer')||''
      // Écriture « remplace si existe » (repère « à refaire »), une ou plusieurs lignes.
      if(prefer.includes('resolution=merge-duplicates')){for(const one of [].concat(input)){records.set(one.id,one);writes.push(one.id)}return new Response(null,{status:201})}
      if(records.has(input.id)&&prefer.includes('resolution=ignore-duplicates'))return new Response(null,{status:201})
      if(records.has(input.id))return Response.json({code:'23505'},{status:409})
      records.set(input.id,input);writes.push(input.id)
      return new Response(null,{status:201})
    }
    const selected=[...records.values()].filter(r=>{
      for(const [column,exp] of q){
        if(!['id','value->>actor','value->>receivedAt','value->>revision','value->attempt->>taskId'].includes(column))continue
        const field=column==='id'?r.id:column.includes('->attempt->')?r.value.attempt.taskId:r.value[column.slice(8)]
        if(exp.startsWith('eq.')&&String(field)!==exp.slice(3))return false
        if(exp.startsWith('like.')&&!field.startsWith(exp.slice(5,-1)))return false
        if(exp.startsWith('in.')&&!inside(exp).includes(field))return false
        if(exp.startsWith('lt.')&&!(field<exp.slice(3)))return false
        if(exp.startsWith('gte.')&&!(field>=exp.slice(4)))return false
        if(exp.startsWith('lte.')&&!(field<=exp.slice(4)))return false
      }
      return true
    }).sort((a,b)=>String(b.value.receivedAt).localeCompare(String(a.value.receivedAt))||a.id.localeCompare(b.id))
    if(init.method==='PATCH'){
      for(const r of selected){records.set(r.id,{...r,...input});writes.push(r.id)}
      return Response.json(selected.map(r=>({id:r.id})))
    }
    if(init.method==='DELETE'){
      for(const r of selected){records.delete(r.id);writes.push(r.id)}
      return new Response(null,{status:204})
    }
    let rows=selected.map(r=>({...r,received:r.value.receivedAt}))
    if(q.has('offset')||q.has('limit')){const offset=Number(q.get('offset'))||0;rows=rows.slice(offset,offset+Number(q.get('limit')))}
    if(q.get('id')?.startsWith('eq.')&&q.get('select')==='value'&&!q.has('limit'))return Response.json(rows[0]??null)
    return Response.json(rows)
  }}})
  const save=(actor,...attempts)=>savePhotoDiagnostics(db,actor,{attempts},{now:now+5000,logger:d=>logs.push(d)})
  return {db,save,records,tasks,logs,writes}
}

test('le journal authentifié conserve seulement des champs autorisés, même pendant une tentative bloquée',async()=>{
  const {db,save,records,logs,writes}=fixture()
  await assert.rejects(save({role:'employe',user:{id:id(8)}},sample()),e=>e.status===403)
  await assert.rejects(readPhotoDiagnostics(db,{},{}),e=>e.status===403)
  const start={...sample(),sku:'secret',token:'secret'}
  start.events[0].details={token:'secret',actual:'my-secret',enabled:true,control:'slider',draftKind:'my-secret'}
  assert.equal((await save(stock,start)).saved,1)
  assert.equal(logs.length,1);assert.equal(logs[0].step,'run')
  const failed={...start,state:'error',updatedAt:now+3,events:[...start.events,event(2,'button','timeout',{reason:'button_disabled',prompt:'secret'}),event(3,'finish','error')]}
  assert.equal((await save(stock,failed)).saved,1)
  assert.equal(logs.length,2);assert.equal(logs[1].details.reason,'button_disabled');assert.equal(logs[1].sku,'SZ123')
  const before=writes.length
  assert.equal((await save(stock,start)).saved,0)
  assert.equal((await save(stock,failed)).saved,0)
  assert.deepEqual((await readPhotoDiagnostics(db,other)).attempts,[])
  const {attempts}=await readPhotoDiagnostics(db,admin,{taskId,attemptId:start.attemptId})
  assert.equal(attempts[0].state,'error');assert.equal(attempts[0].events.length,3);assert.equal(attempts[0].actor,undefined)
  assert.equal(writes.length,before)
  assert.doesNotMatch(JSON.stringify([...records.values(),...logs]),/secret/)
  assert.equal(sanitizeAttempt(start).events[0].details.control,'slider')
  assert.equal(sanitizeAttempt(start).events[0].details.draftKind,undefined)
  start.events[0].details.draftKind='matching'
  assert.equal(sanitizeAttempt(start).events[0].details.draftKind,'matching')
})

test('chaque tentative est liée à sa tâche et à son auteur ; une référence supprimée ne bloque pas les autres',async()=>{
  const {db,save,tasks}=fixture()
  const original=sample(),alien={...sample(31),taskId:id(404)}
  await save(stock,original)
  const next=sample(32),bad={...sample(33),events:[event(1,'send','non_authorisé')]}
  const result=await save(other,original,alien,next,bad)
  assert.equal(result.saved,1);assert.deepEqual(new Set(result.discarded),new Set([original.attemptId,alien.attemptId,bad.attemptId]))
  assert.deepEqual((await readPhotoDiagnostics(db,other)).attempts.map(a=>a.attemptId),[next.attemptId])
  tasks.delete(taskId)
  const done={...original,updatedAt:now+3,state:'sent',events:[event(1),event(2,'send','clicked'),event(3,'ack','ok')]}
  assert.equal((await save(stock,done)).saved,1)
  assert.equal((await readPhotoDiagnostics(db,stock)).attempts[0].sku,'SZ123')
})

test('les envois concurrents conservent les étapes reçues et un état final, y compris les trous du tampon local',async()=>{
  const {db,save}=fixture(),base=sample()
  const low={...base,updatedAt:now+3,events:[event(1),event(2),event(3)]}
  const high={...base,state:'blocked',updatedAt:now+4,events:[event(1),event(4,'price','blocked',{reason:'price_unavailable'})]}
  await Promise.all([save(stock,low),save(stock,high)])
  const trace=(await readPhotoDiagnostics(db,admin)).attempts[0]
  assert.deepEqual(trace.events.map(e=>e.seq),[1,2,3,4]);assert.equal(trace.state,'blocked')
  await save(stock,low)
  assert.equal((await readPhotoDiagnostics(db,admin)).attempts[0].state,'blocked')
})

test('rétention bornée par tentative et par opérateur, sans modifier les autres réglages',async()=>{
  const {db,save,records}=fixture(),s=sample()
  records.set('unrelated',{id:'unrelated',value:{receivedAt:'2000-01-01'}})
  const old=sample(299)
  records.set(prefix+old.attemptId,{id:prefix+old.attemptId,value:{actor:stock.user.id,receivedAt:'2000-01-01',attempt:old}})
  const sequence=(a,b)=>Array.from({length:b-a+1},(_,i)=>event(a+i))
  await save(stock,{...s,events:sequence(1,70),updatedAt:now+70})
  await save(stock,{...s,events:sequence(61,130),updatedAt:now+130})
  const [trimmed]=(await readPhotoDiagnostics(db,stock)).attempts
  assert.equal(trimmed.events.length,80);assert.deepEqual(trimmed.events.slice(0,4).map(e=>e.seq),[1,2,3,4]);assert.equal(trimmed.events.at(-1).seq,130)
  for(let i=0;i<5;i++)await save(stock,...Array.from({length:10},(_,j)=>sample(100+i*10+j)))
  assert.equal([...records.keys()].filter(k=>k.startsWith(prefix)).length,48)
  assert.ok(records.has('unrelated'));assert.ok(!records.has(prefix+old.attemptId))
  assert.equal((await readPhotoDiagnostics(db,admin)).attempts.length,20)
})

test('les images générées sont partagées par tâche et SKU après détection ou confirmation manuelle',async()=>{
  const {db,save}=fixture(),row={id:taskId,sku:'SZ123'},alternate={...row,sku:'OTHER'}
  const status=async()=>(await addGenerationStatus(db,[row,alternate])).map(r=>r.images_generated)
  assert.deepEqual(await status(),[false,false])
  const base=sample()
  await save(stock,{...base,state:'submitted',events:[event(1,'send','clicked')]})
  await save(stock,{...base,state:'sent',updatedAt:now+2,events:[event(1,'send','clicked'),event(2,'ack','ok')]})
  assert.deepEqual(await status(),[false,false])
  const generated={...base,state:'generated',updatedAt:now+3,events:[event(1,'send','clicked'),event(2,'ack','ok'),event(3,'generation','ok')]}
  await save(stock,generated)
  assert.deepEqual(await status(),[true,false])
  await save(stock,generated)
  assert.equal((await readPhotoDiagnostics(db,stock)).attempts[0].state,'generated')
  assert.deepEqual(await confirmGeneratedPhotos(db,admin,row),{generated:true})
  await assert.rejects(confirmGeneratedPhotos(db,admin,alternate),e=>e.status===409)
  await assert.rejects(confirmGeneratedPhotos(db,{role:'employe'},row),e=>e.status===403)
})

test('« refaire les photos » : l’ancienne série ne re-marque pas la robe, la nouvelle si, et le repère s’efface',async()=>{
  const {db,save,records}=fixture(),row={id:taskId,sku:'SZ123'}
  const status=async()=>(await addGenerationStatus(db,[row]))[0]
  const base=sample()
  const old={...base,state:'generated',updatedAt:now+3,events:[event(1,'send','clicked'),event(2,'ack','ok'),event(3,'generation','ok')]}
  await save(stock,old)
  assert.deepEqual(await status(),{...row,images_generated:true},'pas de repère : rien de plus sur la ligne')
  // Demande « refaire » (téléphone) : le serveur efface la marque et note la demande, après l’ancienne génération.
  const asked=new Date(now+100).toISOString()
  records.delete('photo-generated:'+taskId+':SZ123')
  await markRedo(db,[taskId],asked)
  assert.deepEqual(await status(),{...row,images_generated:false,redo_at:asked})
  // Marque et repère présents ensemble (demande pendant une génération) : la ligne ne dit pas « à refaire ».
  records.set('photo-generated:'+taskId+':SZ123',{id:'photo-generated:'+taskId+':SZ123',value:{generated:true}})
  assert.deepEqual(await status(),{...row,images_generated:true})
  records.delete('photo-generated:'+taskId+':SZ123')
  // Le PC qui avait généré renvoie son ancien journal (même tentative, puis un dépôt arrivé après la demande).
  await save(stock,old)
  await save(stock,{...old,updatedAt:now+150,events:[...old.events,{...event(4,'deposit','ok'),at:now+150}]})
  assert.equal((await status()).images_generated,false,'une série d’avant la demande ne compte plus')
  assert.equal((await status()).redo_at,asked)
  // Nouvelle génération, après la demande : la robe est marquée et le repère disparaît.
  const fresh={...sample(31),state:'generated',updatedAt:now+300,events:[event(1,'send','clicked'),{...event(2,'generation','ok'),at:now+300}]}
  await save(stock,fresh)
  assert.deepEqual(await status(),{...row,images_generated:true})
  assert.equal(records.has(redoKey(taskId)),false)
  // Une deuxième demande, puis une confirmation à la main (« j’ai vérifié le chat ») : marquée, repère effacé.
  records.delete('photo-generated:'+taskId+':SZ123')
  await markRedo(db,[taskId],new Date(now+400).toISOString())
  await markRedo(db,[taskId],new Date(now+500).toISOString())
  assert.equal((await status()).redo_at,new Date(now+500).toISOString(),'la dernière demande remplace la précédente')
  await save(stock,fresh)
  assert.equal((await status()).images_generated,false)
  assert.deepEqual(await confirmGeneratedPhotos(db,admin,row),{generated:true})
  assert.deepEqual(await status(),{...row,images_generated:true})
  assert.equal(records.has(redoKey(taskId)),false)
  await markRedo(db,[])
})

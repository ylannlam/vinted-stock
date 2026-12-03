// Close unfilled requests from the retired allocator. Assigned rows and their uploads are separate.
const marker='catalog-direct-reset-20261203'
const checked=r=>{if(r.error)throw r.error;return r.data}

export async function resetPendingAllocations(db){
  const settings=()=>db.from('scalency_settings')
  const done=checked(await settings().select('value').eq('id',marker).maybeSingle())
  if(done)return done.value
  let legacyPlaces=0
  for(;;){
    const pending=checked(await settings().select('id,value').like('id','shein-allocation:%')
      .eq('value->>status','pending').is('value->>mode',null).order('id').limit(100))
    if(!pending.length)break
    for(const {id,value} of pending){
      const cancelled={...value,status:'cancelled',cancelled_by:marker}
      let update=settings().update({value:cancelled}).eq('id',id).eq('value->>status','pending').is('value->>mode',null)
      update=value.attempt?update.eq('value->>attempt',value.attempt):update.is('value->>attempt',null)
      checked(await update)
    }
  }
  for(;;){
    const goals=checked(await db.from('shein_preparation_goals').select('account,outstanding').gt('outstanding',0).limit(100))
    if(!goals.length)break
    for(const goal of goals){
      const changed=checked(await db.from('shein_preparation_goals').update({outstanding:0}).eq('account',goal.account).eq('outstanding',goal.outstanding).select('account'))
      if(changed.length)legacyPlaces+=goal.outstanding
    }
  }
  // Aggregate cancelled lots from their durable receipts, including earlier partial runs.
  let lots=0,places=0
  for(let offset=0;;offset+=100){
    const response=await settings().select('id,value').eq('value->>cancelled_by',marker).order('id').range(offset,offset+99)
    if(offset&&response.error?.code==='PGRST103')break
    const entries=checked(response)
    lots+=entries.length
    places+=entries.reduce((n,{value})=>n+(value.result?.missing??value.quantity??0),0)
    if(entries.length<100)break
  }
  const value={lots,places,legacyPlaces}
  checked(await settings().upsert({id:marker,value},{onConflict:'id',ignoreDuplicates:true}))
  return checked(await settings().select('value').eq('id',marker).single()).value
}

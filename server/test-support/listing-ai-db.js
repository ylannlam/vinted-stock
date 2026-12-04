// In-memory fixture for the same conditional insert/update contract used by PostgREST.
export function listingAiDb({rates=[],settings=[]}={}){
  const values=new Map(settings),events=[]
  return {values,events,from(name){
    if(name==='ai_prices')return {select:async()=>({data:rates})}
    if(name==='ai_usage')return {insert:async row=>{events.push(row);return {data:null}}}
    if(name!=='scalency_settings')throw Error('Table inattendue : '+name)
    let id,revision,insert,patch
    return {select(){return this},eq(field,v){if(field==='id')id=v;else if(field==='value->>revision')revision=v;return this},
      insert(row){insert=row;return this},update(data){patch=data;return this},
      async upsert(row){values.set(row.id,structuredClone(row.value));return {data:null}},
      async maybeSingle(){
        if(insert){
          if(values.has(insert.id))return {error:{code:'23505'}}
          values.set(insert.id,structuredClone(insert.value));return {data:{id:insert.id}}
        }
        const value=values.get(id)
        if(patch){
          if(!value||value.revision!==revision)return {data:null}
          values.set(id,structuredClone(patch.value));return {data:{id}}
        }
        return {data:value?{value:structuredClone(value)}:null}
      }}
  }}
}

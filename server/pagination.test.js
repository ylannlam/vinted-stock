import test from 'node:test'
import assert from 'node:assert/strict'
import { readPage } from './pagination.js'
function query(count) {
  return head => head ? Promise.resolve({count}) : {range: async (from,to) => {
    if(from>=count&&from>0)return {error:{code:'PGRST103'}}
    return {count,data: Array.from({length:Math.max(0,Math.min(to+1,count)-from)},(_,i)=>({id:from+i}))}
  }}
}
test('empty catalog alongside 2221 sales can be read across all pages', async()=>{
  let total=0
  for(let offset=0;offset<2221;offset+=250) {
    const sales=await readPage(query(2221),offset)
    const catalog=await readPage(query(0),offset)
    total+=sales.data.length
    assert.deepEqual(catalog,{data:[],count:0})
  }
  assert.equal(total,2221)
})
test('catalog can have more pages than sales',async()=>{
  assert.deepEqual(await readPage(query(1),250),{data:[],count:1})
  assert.equal((await readPage(query(400),250)).data.length,150)
})
test('database errors are not hidden as an empty page',async()=>{
  await assert.rejects(readPage(()=>({range:async()=>({error:new Error('denied')})}),0),/denied/)
})

test('a regular page needs one database request, including its count',async()=>{
  let calls=0
  const result=await readPage(head=>{calls++;assert.equal(head,false);return query(300)(head)},0)
  assert.equal(calls,1);assert.equal(result.count,300);assert.equal(result.data.length,250)
})

// Listes du miroir Scalency (annonces, ventes, messages) : la page demandée peut ne plus exister.
function mirror(total,{fail}={}){
  const asked=[]
  const db={from(table){
    const q={select:()=>q,eq:()=>q,gte:()=>q,is:()=>q,in:()=>q,or:()=>q,ilike:()=>q,order:()=>q,
      range:async(from,to)=>{asked.push([table,from,to])
        if(fail)return {data:null,count:null,error:fail}
        if(from>=total&&from>0)return {data:null,count:null,error:{code:'PGRST103',message:'Requested range not satisfiable'}}
        return {data:Array.from({length:Math.max(0,Math.min(to+1,total)-from)},(_,i)=>({remote_id:String(from+i)})),count:total,error:null}}}
    return q
  }}
  return {db,asked}
}
test('liste Scalency : une page qui n’existe plus revient vide au lieu d’une panne',async()=>{
  const {collectionPage}=await import('./scalency-workspace.js')
  const {db,asked}=mirror(30)
  const first=await collectionPage(db,'items',{page:'0'},24)
  assert.equal(first.rows.length,24);assert.equal(first.total,30)
  const last=await collectionPage(db,'items',{page:'1'},24)
  assert.equal(last.rows.length,6);assert.equal(last.total,30)
  // La liste a raccourci pendant que l’écran était sur la page 3.
  const gone=await collectionPage(db,'items',{page:'2',filter:'withdraw'},24)
  assert.deepEqual(gone,{rows:[],total:0,page:2,pageSize:24})
  assert.deepEqual(asked.at(-1),['scalency_catalog_inventory',48,71])
  for(const kind of ['orders','conversations','jobs'])assert.deepEqual((await collectionPage(db,kind,{page:'5'},24)).rows,[])
})
test('liste Scalency : une vraie panne de base n’est pas déguisée en page vide',async()=>{
  const {collectionPage}=await import('./scalency-workspace.js')
  await assert.rejects(collectionPage(mirror(30,{fail:{code:'57014',message:'canceling statement due to statement timeout'}}).db,'items',{page:'0'},24),e=>e.code==='57014')
  await assert.rejects(collectionPage(mirror(30,{fail:{code:'57014',message:'canceling statement due to statement timeout'}}).db,'orders',{page:'3'},24),e=>e.code==='57014')
})

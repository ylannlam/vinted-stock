import {catalogRequest,uploadListingPhoto} from './api'

// Each grant has its own key: two Stock Vinted tabs launching at once never overwrite each other.
// It survives a closed tab, so any tab of this browser profile can resume the deposit.
const legacyKey='stock-vinted:generated-photo-transfers'
const prefix='stock-vinted:photo-grant:'
const lifetime=7*86400000
const fresh=target=>!!target&&Date.now()-target.created<lifetime
const parse=raw=>{try{return JSON.parse(raw||'null')}catch{return null}}
function grants(){
  // Grants created by an earlier site version stay in the tab that launched them.
  const found={...(parse(sessionStorage.getItem(legacyKey))||{})}
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i)
    if(key?.startsWith(prefix))found[key.slice(prefix.length)]=parse(localStorage.getItem(key))
  }
  return found
}
export function authorizePhotoDeposit(token,target){
  for(const [key,value] of Object.entries(grants()))if(!fresh(value))localStorage.removeItem(prefix+key)
  localStorage.setItem(prefix+token,JSON.stringify({...target,created:Date.now()}))
}
// Dépôt terminé ou abandonné : son autorisation ne reste pas dans le navigateur.
export const forgetPhotoDeposit=token=>{try{localStorage.removeItem(prefix+token)}catch{}}
// Most recent first. A second launch of the same robe can leave an older grant that the extension still follows.
export function findPhotoDeposits(row){
  return Object.entries(grants()).filter(([,target])=>target?.id===row.id && target.sku===row.sku &&
    target.account===row.account && target.size===row.size_label && fresh(target))
    .sort((a,b)=>b[1].created-a[1].created).map(([token,target])=>({...target,token}))
}
export const findPhotoDeposit=row=>findPhotoDeposits(row)[0]||null
// A series that differs from the requested count is kept aside on the listing for the operator to sort.
export function depositMismatch(count,minimum){
  return Number.isInteger(minimum)&&minimum>0&&count!==minimum
}
export async function receivePhotoDeposit(data){
  const target=grants()[data.token]
  if(!target||target.id!==data.id||target.reference!==data.reference)throw Error('Le dépôt ne correspond plus à la préparation lancée depuis Stock Vinted.')
  if(!fresh(target))throw Error('L’autorisation de dépôt a expiré. Relance cette robe depuis Stock Vinted.')
  const {sku,account,size,id,productId}=target
  const expected={sku,account,size,productId}
  const post=(action,body)=>catalogRequest('POST',{action,id,expected,...body})
  if(data.operation==='upload'){
    if(typeof data.base64!=='string'||data.base64.length>4*Math.ceil(8000000/3)||!['image/png','image/jpeg','image/webp'].includes(data.mime))throw Error('Format de la photo incorrect.')
    const bytes=Uint8Array.from(atob(data.base64),c=>c.charCodeAt(0))
    return uploadListingPhoto(new Blob([bytes],{type:data.mime}),body=>post('task-upload',{type:body.type,size:body.size}))
  }
  if(data.operation!=='submit'||!Array.isArray(data.photos)||!data.photos.length||data.photos.length>20)throw Error('Dépôt incomplet.')
  const task=await catalogRequest('GET',undefined,'?'+new URLSearchParams({view:'task',id,resources:'lazy'}))
  if(task.sku!==sku||task.size!==size||task.account!==account||task.product?.id!==productId)throw Error('Le compte, le SKU ou la taille de cette préparation a changé.')
  const mismatch=depositMismatch(data.photos.length,target.minimum)
  const options={id,sku,account,size,price:task.price,hold:mismatch}
  window.dispatchEvent(new CustomEvent('stock-vinted:deposit-options',{detail:options}))
  const stage=!task.draft&&(options.hold||mismatch||!!task.rule_reason||!(Number(options.price)>0))
  if(task.draft&&mismatch)throw Error('ChatGPT a livré '+data.photos.length+' images pour '+target.minimum+' demandées et cette annonce est déjà enregistrée. Vérifie-la dans Stock Vinted.')
  const result=await post(stage?'task-stage-photos':'task-submit',{photos:data.photos,price:options.price})
  if(!result?.saved||result.status==='absent')throw Error('Stock Vinted n’a pas confirmé le dépôt.')
  window.dispatchEvent(new CustomEvent('stock-vinted:photos-deposited',{detail:{id,sku,account,count:data.photos.length,
    ...(mismatch?{expected:target.minimum,mismatch:true}:{}),staged:result.status==='staged'}}))
  return {deposited:true,count:data.photos.length}
}

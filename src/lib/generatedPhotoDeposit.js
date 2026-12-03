import {catalogRequest,uploadListingPhoto} from './api'

const storageKey='stock-vinted:generated-photo-transfers'
function grants(){return JSON.parse(sessionStorage.getItem(storageKey)||'{}')}
export function authorizePhotoDeposit(token,target){
  const current=grants(),now=Date.now()
  for(const [key,value] of Object.entries(current))if(now-value.created>7*86400000)delete current[key]
  current[token]={...target,created:now}
  sessionStorage.setItem(storageKey,JSON.stringify(current))
}
export function findPhotoDeposit(row){
  const found=Object.entries(grants()).filter(([,target])=>target.id===row.id && target.sku===row.sku &&
    target.account===row.account && target.size===row.size_label && Date.now()-target.created<7*86400000)
    .sort((a,b)=>b[1].created-a[1].created)[0]
  return found?{...found[1],token:found[0]}:null
}
export async function receivePhotoDeposit(data){
  const target=grants()[data.token]
  if(!target||target.id!==data.id||target.reference!==data.reference)throw Error('Le dépôt ne correspond plus à la préparation lancée dans cet onglet Stock Vinted.')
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
  const options={id,sku,account,size,price:task.price,hold:false}
  window.dispatchEvent(new CustomEvent('stock-vinted:deposit-options',{detail:options}))
  const stage=!task.draft&&(options.hold||!!task.rule_reason||!(Number(options.price)>0))
  const result=await post(stage?'task-stage-photos':'task-submit',{photos:data.photos,price:options.price})
  if(!result?.saved||result.status==='absent')throw Error('Stock Vinted n’a pas confirmé le dépôt.')
  window.dispatchEvent(new CustomEvent('stock-vinted:photos-deposited',{detail:{id,sku,account,count:data.photos.length,staged:result.status==='staged'}}))
  return {deposited:true,count:data.photos.length}
}

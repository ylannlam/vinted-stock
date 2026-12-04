import {catalogRequest,uploadListingPhoto} from './api'
import {resolveTransfer} from './dropFiles'
import {validateListingPhoto} from './listingStudio'

export async function sendPreparation(entry,checkpoint){
  const {task,sku,size,price}=entry.fields
  const post=(action,body)=>catalogRequest('POST',{action,id:task,...body})
  const current=await catalogRequest('GET',undefined,'?'+new URLSearchParams({view:'task',id:task,resources:'lazy'}))
  if(current.sku!==sku || current.size!==size)throw Error('Cette attribution a changé. Vérifie la fiche.')
  if(current.draft)return current.draft
  if(current.rule_reason || current.rule_warning)throw Error(current.rule_warning || current.rule_reason)
  if(entry.urls?.length){
    const files=await resolveTransfer({files:[],urls:entry.urls})
    files.forEach(validateListingPhoto)
    entry.photos.push(...files.map(file=>({file})))
    entry.urls=[]
    await checkpoint()
  }
  let cursor=0
  async function upload(){
    while(cursor<entry.photos.length){
      const photo=entry.photos[cursor++]
      if(!photo.uploaded)photo.uploaded=await uploadListingPhoto(photo.file,body=>post('task-upload',{type:body.type,size:body.size}))
    }
  }
  const results=await Promise.allSettled(Array.from({length:Math.min(3,entry.photos.length)},upload))
  const failure=results.find(result=>result.status==='rejected')
  if(failure)throw failure.reason
  entry.stage='generating'
  await checkpoint()
  return post('task-submit',{price,ai_photo_count:entry.fields.ai_photo_count,photos:entry.photos.map(photo=>photo.uploaded)})
}

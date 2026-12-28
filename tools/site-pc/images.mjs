// Miniatures des photos Vinted : même adresse, mêmes tailles et mêmes limites que chez l'hébergeur (vercel.json).
import {makeThumbnail} from '../../server/resource-thumbnails.js'
const sizes=[96,256,512],LIMIT=12*1024*1024,KEEP=60*1024*1024
export function photoAddress(value){
  let url
  try{url=new URL(String(value))}catch{return null}
  return url.protocol==='https:'&&url.hostname==='images1.vinted.net'&&!url.port&&!url.username&&/^\/(t|tc)\/./.test(url.pathname)?url.href:null
}
export function createReducer({get=fetch,make=makeThumbnail,now=Date.now}={}){
  const kept=new Map(),running=new Map();let weight=0
  async function build(address,width){
    const answer=await get(address,{redirect:'error',signal:AbortSignal.timeout(15000)})
    if(!answer.ok||!/^image\/(jpeg|png|webp)/.test(answer.headers.get('content-type')||'')||Number(answer.headers.get('content-length'))>LIMIT)throw Error('photo')
    const bytes=Buffer.from(await answer.arrayBuffer())
    if(bytes.length>LIMIT)throw Error('photo')
    return Buffer.from(await make(bytes,width))
  }
  return async function reduce(req,res,params){
    const address=photoAddress(params.get('url')),width=Number(params.get('w'))
    if(req.method!=='GET'||!address||!sizes.includes(width)||params.get('q')!=='75')return res.status(400).json({error:'Image refusée.'})
    const key=width+' '+address
    let entry=kept.get(key)
    if(entry&&now()-entry.at>7*86400000){kept.delete(key);weight-=entry.bytes.length;entry=null}
    if(!entry){
      if(!running.has(key))running.set(key,build(address,width).finally(()=>running.delete(key)))
      let bytes
      try{bytes=await running.get(key)}catch{return res.status(502).json({error:'Photo indisponible.'})}
      entry=kept.get(key)
      if(!entry){
        entry={bytes,at:now()};kept.set(key,entry);weight+=bytes.length
        for(const [old,value] of kept){if(weight<=KEEP)break;kept.delete(old);weight-=value.bytes.length}
      }
    }
    res.setHeader('Content-Type','image/webp');res.setHeader('Cache-Control','public, max-age=86400')
    return res.send(entry.bytes)
  }
}

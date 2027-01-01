// File des publications quand le site tourne sur le PC. Gardée dans un fichier : un arrêt du PC n'en perd aucune.
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import path from 'node:path'

const KEEP=7*86400000
export function createQueue({file=path.join(process.env.STOCK_VINTED_DATA||path.join(homedir(),'.stock-vinted-site'),'publications.json'),now=Date.now}={}){
  let rows=null,saving=Promise.resolve()
  const load=async()=>{
    if(rows)return rows
    const text=await readFile(file,'utf8').catch(error=>{if(error.code==='ENOENT')return '[]';throw error})
    let read
    // Abîmé par une coupure de courant : mis de côté, sinon chaque nouveau lot serait refusé. Les lots déjà acceptés repartent
    // quand même : la base garde leurs annonces en attente et les redemande.
    try{read=JSON.parse(text)}catch{await rename(file,file+'.abime-'+now()).catch(()=>{});read=[]}
    return rows??=Array.isArray(read)?read:[]
  }
  const save=()=>saving=saving.catch(()=>{}).then(async()=>{
    await mkdir(path.dirname(file),{recursive:true})
    await writeFile(file+'.tmp',JSON.stringify(rows))
    await rename(file+'.tmp',file)
  })
  return {
    async send(message){await load();rows.push({message,at:now(),next:now()});await save()},
    async size(){return (await load()).length},
    // Un tour : les envois dont l'heure est venue, l'un après l'autre. Un échec revient plus tard, sept jours au plus.
    async tick(deliver){
      await load()
      for(const row of rows.filter(r=>r.next<=now())){
        let done=true
        if(now()-row.at<KEEP)try{await deliver(row.message)}catch(error){done=false;row.next=now()+Math.min(3600,Math.max(1,Number(error.afterSeconds)||20))*1000}
        if(done)rows.splice(rows.indexOf(row),1)
        await save()
      }
    },
  }
}
let shared
export const localQueue=()=>shared??=createQueue()
export function startTransfers(deliver,{queue=localQueue(),every=2000}={}){
  let busy=false
  const timer=setInterval(async()=>{
    if(busy)return
    busy=true
    try{await queue.tick(deliver)}catch(error){console.error('file_publications',{code:error.code||error.name})}finally{busy=false}
  },every)
  return {stop:()=>clearInterval(timer)}
}

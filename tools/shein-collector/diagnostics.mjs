import {appendFile,mkdir,readdir,rename,stat,unlink,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {format} from 'node:util'

// Journal written next to the robot (.data/journal.log): every console line, dated, kept across restarts.
// Two files of 2 MB at most: journal.log and journal.old.log.
export function startJournal(dataDir,{limit=2*1024*1024,write=appendFile}={}){
  const file=path.join(dataDir,'journal.log')
  let chain=Promise.resolve()
  const original=console.log
  const record=line=>{
    chain=chain.then(async()=>{
      const size=await stat(file).then(s=>s.size).catch(()=>0)
      if(size>limit)await rename(file,path.join(dataDir,'journal.old.log')).catch(()=>{})
      await write(file,new Date().toISOString()+' '+line+'\n')
    }).catch(()=>{})
  }
  console.log=(...args)=>{original(...args);record(format(...args))}
  return {record,flush:()=>chain,stop(){console.log=original}}
}

// Une étape du navigateur peut ne jamais répondre (page figée, onglet qui refuse de se fermer) : rien n'est attendu sans limite.
export function within(work,ms){
  let timer
  return Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('Le navigateur ne répond plus.'),{code:'stuck'})),ms)})]).finally(()=>clearTimeout(timer))
}
let leftOpen=0
export const stuckTabs=()=>leftOpen
export async function closeTab(page,ms=5000){
  if(!page||page.isClosed())return true
  try{await within(page.close(),ms);return true}
  catch{if(page.isClosed())return true;leftOpen++;console.log('Un onglet du robot ne se ferme pas. Le robot continue sans l’attendre.');return false}
}

// A tab in the background or in a minimised Opera window stops painting: clicks wait for frames that never
// come. The robot asks the browser to treat its tab as focused and active, and brings it to the front.
export async function keepActive(page){
  try{
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Emulation.setFocusEmulationEnabled',{enabled:true}).catch(()=>{})
    await cdp.send('Page.setWebLifecycleState',{state:'active'}).catch(()=>{})
  }catch{}
  await page.bringToFront().catch(()=>{})
}
export async function pageVisibility(page){
  return page.evaluate(()=>({hidden:document.visibilityState==='hidden',focused:document.hasFocus()})).catch(()=>({hidden:null,focused:null}))
}

// Screenshot and short facts for each failure, in .data/echecs (the 30 most recent are kept).
export async function saveFailure(dataDir,page,job,detail,{keep=30}={}){
  const dir=path.join(dataDir,'echecs')
  try{
    await mkdir(dir,{recursive:true})
    const name=new Date().toISOString().replace(/[:.]/g,'-')+'-'+String(job.expected_sku||job.expected_supplier_id||'fiche').replace(/[^A-Za-z0-9_-]/g,'').slice(0,60)
    await page.screenshot({path:path.join(dir,name+'.png'),timeout:8000}).catch(()=>{})
    await writeFile(path.join(dir,name+'.json'),JSON.stringify({url:page.url(),...detail},null,1))
    const files=(await readdir(dir)).sort()
    const stems=[...new Set(files.map(f=>f.replace(/\.(png|json)$/,'')))]
    for(const stem of stems.slice(0,Math.max(0,stems.length-keep)))for(const ext of ['.png','.json'])await unlink(path.join(dir,stem+ext)).catch(()=>{})
    return name
  }catch{return null}
}

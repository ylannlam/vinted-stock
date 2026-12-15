import {mkdir,readFile,writeFile,unlink} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {pathToFileURL} from 'node:url'
import {prepareAndSend} from './chat.mjs'

export const stockOrigin='https://vinted-stock.vercel.app'
const isId=value=>typeof value==='string' && /^[a-z0-9][a-z0-9_-]{0,99}$/i.test(value)
function authorized({page,frame}) {
  return frame===page.mainFrame() && new URL(frame.url()).origin===stockOrigin
}

export function createController(context,dir,{openChat=()=>context.newPage()}={}) {
  const running=new Map(), latest=new Map()
  const file=id=>path.join(dir,'article-'+id+'.json')
  async function review(id) {
    try {
      const journal=JSON.parse(await readFile(file(id),'utf8'))
      return journal.state==='sent'?{state:'sent',text:'Envoyé à ChatGPT'}:{state:'check',text:'Envoi à vérifier dans ChatGPT'}
    } catch(e) {
      if(e.code==='ENOENT') return latest.get(id)||{state:'ready',text:''}
      return {state:'check',text:'Envoi à vérifier dans ChatGPT'}
    }
  }
  return async function handle(source,req) {
    if(!authorized(source)) throw Error('Ouvre le robot depuis Stock Vinted.')
    if(req?.action==='status' && Array.isArray(req.ids) && req.ids.length<=100) {
      return Object.fromEntries(await Promise.all(req.ids.filter(isId).map(async id=>[id,running.get(id)||await review(id)])))
    }
    const id=req?.id
    if(!isId(id)) throw Error('Identifiant d’article incorrect.')
    if(running.has(id)) throw Error('Cet article est en cours de préparation.')
    if(req.action==='reset') {
      await unlink(file(id)).catch(e=>{if(e.code!=='ENOENT') throw e})
      latest.delete(id)
      return
    }
    if(req.action!=='run' || !isId(req.token) || !['high','extra','medium'].includes(req.mode) ||
       !Number.isSafeInteger(req.count) || req.count<2 || req.count>200 ||
       typeof req.prompt!=='string' || !req.prompt.trim() || req.prompt.length>100000) throw Error('Données de génération incomplètes.')
    if(running.size>=4) throw Error('Quatre articles sont déjà en préparation.')
    const onStage=text=>running.set(id,{state:'running',text})
    onStage('Ouverture du chat…')
    let reserved=false,tab
    try {
      const existing=await review(id)
      if(['sent','check'].includes(existing.state)) return existing
      tab=await openChat()
      await tab.goto('https://chatgpt.com/',{waitUntil:'domcontentloaded',timeout:45000})
      const readPhoto=async index=>{
        if(!authorized(source)) throw Error('La page de préparation a été fermée.')
        return source.frame.evaluate(({token,index,origin})=>{
          if(location.origin!==origin) throw Error('Page de préparation incorrecte.')
          return window.stockVintedReadRobotPhoto(token,index)
        },{token:req.token,index,origin:stockOrigin})
      }
      await prepareAndSend({page:tab,mode:req.mode,prompt:req.prompt,count:req.count,readFile:readPhoto,onStage,
        beforeSend:async()=>{
          await writeFile(file(id),JSON.stringify({state:'pending'}),{flag:'wx'})
          reserved=true
          onStage('Envoi à ChatGPT…')
        }})
      await writeFile(file(id),JSON.stringify({state:'sent'}))
      return {state:'sent',text:'Envoyé à ChatGPT'}
    } catch(e) {
      const state=reserved||e.code==='EEXIST'?'check':'error'
      const text=state==='check'?'Envoi à vérifier dans ChatGPT.':e.message?.split('\n')[0]||'Préparation interrompue.'
      latest.set(id,{state,text})
      return {state,text}
    } finally { running.delete(id) }
  }
}

async function main() {
  const {chromium}=await import('playwright-core')
  const root=path.join(process.env.LOCALAPPDATA || os.homedir(),'StockVinted','RobotPhotos')
  const dir=path.join(root,'envois')
  await mkdir(dir,{recursive:true})
  let context
  for(const channel of ['chrome','msedge']) {
    try {
      context=await chromium.launchPersistentContext(path.join(root,'Profil-'+channel),{channel,headless:false,viewport:null})
      break
    } catch(e) {
      if(!/not found|doesn.t exist|distribution .*not found/i.test(e.message)) throw Error('Ferme la fenêtre précédente du robot puis relance-le. '+e.message.split('\n')[0])
    }
  }
  if(!context) throw Error('Installe Chrome ou Microsoft Edge sur ce PC puis relance le robot.')
  const stock=context.pages()[0]||await context.newPage()
  const login=await context.newPage()
  let welcome=login
  const openChat=async()=>{
    const candidate=welcome
    welcome=null
    if(candidate && !candidate.isClosed() && candidate.url()==='https://chatgpt.com/') {
      const empty=await candidate.evaluate(()=>{
        const editor=document.querySelector('#prompt-textarea')
        const area=editor?.closest('form')
        return !!area && !(editor.value??editor.innerText).trim() && !area.querySelector('img,[role="progressbar"],[data-testid*="attachment"],[data-testid*="thumbnail"]')
      }).catch(()=>false)
      if(empty) return candidate
    }
    return context.newPage()
  }
  await context.exposeBinding('stockVintedPhotoRobot',createController(context,dir,{openChat}))
  await Promise.all([stock.goto(stockOrigin+'/#alicia/preparations',{waitUntil:'domcontentloaded'}),login.goto('https://chatgpt.com/',{waitUntil:'domcontentloaded'})])
  await stock.bringToFront()
  console.log('Connecte-toi à Stock Vinted et à ChatGPT dans cette fenêtre. Dans Articles à préparer, sélectionne les robes et lance le lot.')
  await new Promise(resolve=>context.once('close',resolve))
}

if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(e=>{console.error(e.message);process.exitCode=1})
}

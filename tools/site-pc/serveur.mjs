// Stock Vinted servi par le PC : les mêmes pages (dist) et les mêmes fonctions (api) que chez l'hébergeur, dans un seul
// programme Node. Il n'écoute que ce PC (127.0.0.1) : l'adresse publique passe par un tunnel.
import http from 'node:http'
import {readFile,stat} from 'node:fs/promises'
import {existsSync,readdirSync} from 'node:fs'
import path from 'node:path'
import {promisify} from 'node:util'
import {gzip} from 'node:zlib'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createReducer} from './images.mjs'

const zip=promisify(gzip)
const MAX_BODY=4.5*1024*1024
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp',
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.ico':'image/x-icon','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8','.zip':'application/zip'}
const text=type=>/^(text\/|application\/(json|manifest)|image\/svg)/.test(type)

function queryOf(url){
  const query={}
  for(const [key,value] of url.searchParams){
    if(Object.hasOwn(query,key))query[key]=[].concat(query[key],value)
    else Object.defineProperty(query,key,{value,enumerable:true,configurable:true,writable:true})
  }
  return query
}
class BodyError extends Error{constructor(message,status){super(message);this.status=status}}
async function bodyOf(req){
  if(Number(req.headers['content-length'])>MAX_BODY)throw new BodyError('Envoi trop volumineux.',413)
  const chunks=[];let size=0
  for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)throw new BodyError('Envoi trop volumineux.',413);chunks.push(chunk)}
  if(!size)return undefined
  const raw=Buffer.concat(chunks),type=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase()
  if(type==='application/json'){try{return JSON.parse(raw.toString('utf8'))}catch{throw new BodyError('Demande illisible.',400)}}
  if(type==='application/x-www-form-urlencoded')return Object.fromEntries(new URLSearchParams(raw.toString('utf8')))
  return type.startsWith('text/')?raw.toString('utf8'):raw
}
// Les réponses écrites comme chez l'hébergeur : res.status(…).json(…), res.send(…).
function dress(req,res){
  res.status=code=>{res.statusCode=code;return res}
  const finish=async(value,type)=>{
    let bytes=Buffer.isBuffer(value)?value:value instanceof Uint8Array?Buffer.from(value):Buffer.from(String(value))
    if(!res.hasHeader('Content-Type'))res.setHeader('Content-Type',type)
    if(bytes.length>1400&&text(String(res.getHeader('Content-Type')))&&/\bgzip\b/.test(req.headers['accept-encoding']||'')&&!res.hasHeader('Content-Encoding')){
      bytes=await zip(bytes);res.setHeader('Content-Encoding','gzip');res.appendHeader('Vary','Accept-Encoding')
    }
    if(res.headersSent||res.destroyed)return
    res.setHeader('Content-Length',bytes.length)
    res.end(req.method==='HEAD'?undefined:bytes)
  }
  res.json=value=>{finish(JSON.stringify(value)??'null','application/json; charset=utf-8').catch(()=>res.destroy());return res}
  res.send=value=>{
    if(value&&typeof value==='object'&&!(value instanceof Uint8Array))return res.json(value)
    finish(value??'',value instanceof Uint8Array?'application/octet-stream':'text/html; charset=utf-8').catch(()=>res.destroy());return res
  }
}

export async function loadFunctions(folder){
  const functions=new Map()
  for(const file of readdirSync(folder).filter(f=>f.endsWith('.js')&&!f.includes('.test.'))){
    const loaded=await import(pathToFileURL(path.join(folder,file)).href)
    functions.set('/api/'+file.slice(0,-3),{run:loaded.default,raw:loaded.config?.api?.bodyParser===false})
  }
  return functions
}

export function createSite({root,functions,reduce=createReducer(),blocked=['/api/scalency-delivery']}){
  const dist=path.join(root,'dist'),kept=new Map()
  async function page(req,res,pathname){
    if(req.method!=='GET'&&req.method!=='HEAD')return res.status(405).send('')
    let name
    try{name=decodeURIComponent(pathname)}catch{return res.status(400).send('')}
    if(name.includes('\0')||name.includes('\\'))return res.status(400).send('')
    if(name==='/ylavint'||name.startsWith('/ylavint/'))name='/ylavint.html'
    let file=path.join(dist,name)
    if(file!==dist&&!file.startsWith(dist+path.sep))return res.status(400).send('')
    let info=await stat(file).catch(()=>null)
    // Un ancien morceau du site demandé après une mise à jour : 404, et non la page d'accueil prise pour du code.
    if(!info?.isFile()&&name.startsWith('/assets/'))return res.status(404).send('')
    if(!info?.isFile()){file=path.join(dist,'index.html');info=await stat(file).catch(()=>null)}
    if(!info)return res.status(503).send('Le site n’est pas encore construit.')
    const tag='W/"'+info.size.toString(36)+'-'+Math.round(info.mtimeMs).toString(36)+'"',type=types[path.extname(file).toLowerCase()]||'application/octet-stream'
    res.setHeader('ETag',tag);res.setHeader('Content-Type',type)
    res.setHeader('Cache-Control',/^\/assets\/[\w.-]+-[\w-]{8}\.(js|css)$/.test(name)?'public, max-age=31536000, immutable':'public, max-age=0, must-revalidate')
    if(req.headers['if-none-match']===tag){res.statusCode=304;return res.end()}
    let entry=kept.get(file)
    if(entry?.tag!==tag){
      const bytes=await readFile(file)
      entry={tag,bytes,small:text(type)&&bytes.length>1400?await zip(bytes):null}
      if(info.size<3e6)kept.set(file,entry)
    }
    const packed=entry.small&&/\bgzip\b/.test(req.headers['accept-encoding']||'')
    if(entry.small)res.setHeader('Vary','Accept-Encoding')
    if(packed)res.setHeader('Content-Encoding','gzip')
    const bytes=packed?entry.small:entry.bytes
    res.setHeader('Content-Length',bytes.length)
    res.end(req.method==='HEAD'?undefined:bytes)
  }
  return async function handle(req,res){
    dress(req,res)
    res.setHeader('X-Content-Type-Options','nosniff')
    try{
      const url=new URL(req.url,'http://site.local')
      let route=url.pathname.replace(/\/+$/,'')||'/'
      if(route==='/_vercel/image')return await reduce(req,res,url.searchParams)
      if(route==='/sante')return res.json({ok:true})
      if(!route.startsWith('/api/')&&route!=='/api')return await page(req,res,url.pathname)
      req.query=queryOf(url)
      if(route==='/api/create-user'){route='/api/workspace';req.query.operation='create-user'}
      if(route==='/api/morning'){route='/api/sales';req.query.scope='morning'}
      const target=blocked.includes(route)?null:functions.get(route)
      if(!target)return res.status(404).json({error:'Adresse inconnue.'})
      if(!target.raw)req.body=await bodyOf(req)
      await target.run(req,res)
    }catch(error){
      if(!(error instanceof BodyError))console.error('site_erreur',{code:error.code||error.name,route:String(req.url).split('?')[0].slice(0,60)})
      if(res.headersSent)return res.destroy()
      res.status(error instanceof BodyError?error.status:500).json({error:error instanceof BodyError?error.message:'Le site a rencontré une erreur. Réessaie.'})
    }
  }
}

// La base tourne sur ce même PC : les lectures du serveur y vont directement, sans détour par le relais Cloudflare (limité
// par jour). Les adresses signées données au navigateur gardent, elles, l'adresse publique.
export function directBase(original,shown,local){
  const from=String(shown||'').replace(/\/+$/,''),to=String(local||'').replace(/\/+$/,'')
  if(!from||!to)return original
  return (input,...rest)=>{
    const address=typeof input==='string'?input:input instanceof URL?input.href:null
    if(address!==null&&(address===from||address.startsWith(from+'/')))return original(to+address.slice(from.length),...rest)
    if(address===null&&input?.url?.startsWith(from+'/'))return original(new Request(to+input.url.slice(from.length),input),...rest)
    return original(input,...rest)
  }
}

// Résumé du matin : une fois par jour à partir de 6 h (temps universel), rattrapé jusqu'à 9 h si le PC s'allume plus tard.
export function morningDue(now,last){
  const date=new Date(now),day=date.toISOString().slice(0,10),hour=date.getUTCHours()
  return hour>=6&&hour<9&&last!==day?day:null
}

async function start(){
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..')
  process.chdir(root)
  const missing=['VITE_SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','SCALENCY_API_KEY'].filter(name=>!process.env[name])
  if(missing.length){console.error('Clés manquantes : '+missing.join(', '));process.exit(2)}
  if(!existsSync(path.join(root,'dist','index.html'))){console.error('Le site n’est pas construit (npm run build).');process.exit(2)}
  process.env.STOCK_VINTED_PC='1'
  globalThis.fetch=directBase(globalThis.fetch,process.env.VITE_SUPABASE_URL,process.env.STOCK_VINTED_BASE)
  const port=Number(process.env.STOCK_VINTED_PORT)||8090
  const server=http.createServer(createSite({root,functions:await loadFunctions(path.join(root,'api'))}))
  server.requestTimeout=200000;server.keepAliveTimeout=75000;server.headersTimeout=80000
  server.on('error',error=>{console.error('Démarrage impossible : '+(error.code==='EADDRINUSE'?'le port '+port+' est déjà pris.':error.code));process.exit(1)})
  server.listen(port,'127.0.0.1',()=>console.log('Stock Vinted prêt sur http://127.0.0.1:'+port))
  const {startTransfers}=await import('../../server/local-queue.js')
  const {deliverLotTransfer}=await import('../../server/scalency-delivery.js')
  const transfers=startTransfers(deliverLotTransfer)
  // La base réveille encore l'ancienne adresse : le PC prend les tickets restés sans réponse.
  const {startTickets,takeTickets}=await import('../../server/local-lots.js')
  const {consumeLotTicket}=await import('../../server/scalency-lots.js')
  const {prepareScalencyPublication,saveRecords}=await import('../../server/scalency-workspace.js')
  const {createClient}=await import('@supabase/supabase-js')
  const db=createClient(process.env.VITE_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
  const tickets=startTickets(()=>takeTickets(db,ticket=>consumeLotTicket(db,ticket,prepareScalencyPublication,saveRecords)))
  let morning=null,watched=0
  const {watchRobots}=await import('../../server/robot-watch.js')
  // Tant que l'ancien site sert encore, c'est lui qui envoie le résumé : l'adresse publique n'est posée qu'à la bascule.
  const clock=setInterval(async()=>{
    // Toutes les 5 minutes : un robot des Concurrents muet depuis une demi-heure est signalé sur le téléphone.
    if(Date.now()-watched>=5*60000){watched=Date.now();watchRobots(db).catch(error=>console.error('robot-watch',{code:error.code||error.name}))}
    if(!process.env.STOCK_VINTED_SITE)return
    const day=morningDue(Date.now(),morning)
    if(!day)return
    morning=day
    await fetch('http://127.0.0.1:'+port+'/api/morning',{headers:process.env.CRON_SECRET?{authorization:'Bearer '+process.env.CRON_SECRET}:{'user-agent':'vercel-cron/1.0'}}).then(r=>r.arrayBuffer()).catch(()=>{morning=null})
  },60000)
  const stop=()=>{clearInterval(clock);transfers.stop();tickets.stop();server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),8000).unref()}
  process.on('SIGINT',stop);process.on('SIGTERM',stop)
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await start()

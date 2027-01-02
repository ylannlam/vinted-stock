// Photos d'une annonce des Concurrents créées par Muse : une image par demande, de une à trois par annonce (autant que l'annonce
// vendue avait de photos). La première invente le
// décor ; les deux suivantes la reçoivent en modèle, pour montrer le même produit au même endroit.
import {AppError,isId} from './dotb.js'
import {museImage} from './muse-photos.js'
import {rivalImage} from './rival-post.js'
import {ownedAsset,ASSET_BUCKET} from './resources.js'
import {dropSource} from '../src/lib/realArticles.js'
import {rivalFilesIssue,rivalMuseFiles,rivalMusePrompt,rivalPhotoCount,shotsOf} from '../src/lib/rivalPost.js'

const check=r=>{if(r.error)throw r.error;return r.data}
export async function rivalMuse(db,user,req,body,{request=fetch,now=Date.now()}={}){
  const {id,view,scene}=body||{}
  if(!isId(id))throw new AppError('Article invalide.')
  if(!Number.isInteger(view)||view<1||view>rivalPhotoCount)throw new AppError('Vue inconnue.')
  if(view>1&&!ownedAsset(scene,user.id))throw new AppError('La première photo de cette annonce manque. Relance ses photos.')
  const row=check(await db.from('listing_drafts').select('id,state,fields').eq('id',id).eq('owner_id',user.id).maybeSingle())
  if(!row?.fields?.drop)throw new AppError('Cette annonce préparée n’existe plus.',404)
  if(row.state!=='draft')throw new AppError('Cette annonce est déjà partie : ses photos ne changent plus.',409)
  const source=dropSource(row.fields.drop.source),issue=rivalFilesIssue(source)
  if(issue)throw new AppError(issue,409)
  // Pas une image de plus que ce que l'annonce demande : elle serait payée pour rien.
  if(view>shotsOf(source))throw new AppError('Cette annonce ne demande pas autant de photos.',409)
  // Rien n'est demandé à Muse tant que toutes les photos jointes ne sont pas lues.
  const load=()=>Promise.all([...rivalMuseFiles(source,view).map(async url=>(await rivalImage(url,{request})).data),
    ...(view>1?[db.storage.from(ASSET_BUCKET).download(scene).then(check).then(async file=>Buffer.from(await file.arrayBuffer()))]:[])])
  return museImage(db,req,{prompt:rivalMusePrompt({source,title:row.fields.title,view}),load,request,now})
}

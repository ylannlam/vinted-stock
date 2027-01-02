import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {catalogRequest} from '../lib/api'
import {rankSort,toggleSort} from '../lib/shopView'
import {groupSales} from '../lib/rivalGroups'
import {proofOf} from '../lib/rivalBanger'
import {groupType,rivalType,savedTypes,typeCounts} from '../lib/rivalCategory'
import {temuLine,temuMargin,temuNote,whyNoLink} from '../lib/rivalTemu'
import {ratioOf,ratioSteps,shownRatio} from '../lib/rivalSpread'
import {act,query} from '../lib/scalency'
import {watchRivalPhotos} from '../lib/rivalPhotos'
import {goAll,plannedReady} from '../lib/rivalGo'
import {claudeLine} from '../lib/claudeCost'
import {board} from '../lib/rivalBoard'
import RivalSpread,{Accounts} from './RivalSpread'
import RivalSort from './RivalSort'
import RivalTrain,{trainLine} from './RivalTrain'
import {PostPanel,Prepared} from './RivalPost'
import {PageBar} from './ShopControls'
import MoreMenu from './MoreMenu'
import SmallPhoto from './SmallPhoto'
import './ShopBoard.css'
import '../clean.css'
import './Rivals.css'

// Concurrents Vinted : le robot lit leurs dressings, cette page montre ce qu'ils ont vendu, vente par vente ou article par article.
// Il cherche aussi de lui-même de nouveaux comptes drop : ceux qu'il ajoute sont marqués, avec un bouton « Pas du drop ».
const euros=value=>Number(value).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €'
const plural=(n,one,many)=>n+' '+(n>1?many:one)
const hour=value=>new Date(value).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})
const dayHour=value=>new Date(value).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
const sameDay=(a,b)=>new Date(a).toDateString()===new Date(b).toDateString()
const moment=value=>dayHour(value).replace(/,? (?=\d\d:\d\d$)/,' à ')
const periods={today:'Aujourd’hui',yesterday:'Hier',week:'7 jours',month:'30 jours'}
const sorts={recent:'Vendus récemment',fast:'Vendus le plus vite',price:'Prix',likes:'Likes',margin:'Marge'}
const size=60,top=10
// Les quatre parties de l'onglet : une seule à l'écran. La répartition s'ouvre par le bouton du haut (partie « spread »).
const parts={sales:'Leurs ventes',post:'À poster',mine:'Mes annonces',setup:'Comptes'}
const savedPart=()=>{try{const p=localStorage.getItem('stock-vinted:rival-part');return parts[p]?p:'post'}catch{return 'post'}}
// Les types choisis (Bijoux, Meubles…), un choix par côté, gardé d'une visite à l'autre.
const typesKey='stock-vinted:rival-types'
const keptTypes=()=>{try{return savedTypes(localStorage.getItem(typesKey))}catch{return savedTypes('')}}
// Le robot passe une fois par heure : la vente a eu lieu entre deux lectures.
export const soldBetween=(item,now=Date.now())=>!item.since?'Vendu avant '+(sameDay(item.at,now)?hour(item.at):dayHour(item.at))
  :sameDay(item.since,item.at)?'Vendu '+(sameDay(item.at,now)?'':'le '+new Date(item.at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})+' ')+'entre '+hour(item.since)+' et '+hour(item.at)
  :'Vendu entre le '+dayHour(item.since)+' et le '+dayHour(item.at)
// Le robot passe chaque heure : la durée est connue à une heure près.
export const soldIn=hours=>!hours?'':hours<48?'Vendu en '+hours+' h environ':'Vendu en '+Math.round(hours/24)+' jours environ'
const values={recent:i=>Date.parse(i.at)||0,fast:i=>i.hours?-i.hours:-Infinity,price:i=>i.price||0,likes:i=>i.likes||0,margin:i=>temuMargin(i)??-Infinity}
const problems={account_missing:'Compte introuvable sur Vinted (fermé ou bloqué).',empty:'Dressing vide à la dernière lecture (vacances ou compte bloqué).',page_unavailable:'Page illisible à la dernière lecture. Nouvel essai dans l’heure.'}
export function accountLine(a,now=Date.now()){
  if(a.problem)return problems[a.problem]||problems.page_unavailable
  if(!a.read_at)return 'Pas encore lu : le robot y passe dès que possible, s’il est allumé.'
  // Un compte sans vente récente est relu moins souvent : il n'est en retard qu'au-delà de deux de ses passages.
  const every=a.every||1,late=now-Date.parse(a.read_at)>(2*every+1)*3600000
  return (late?'Pas relu depuis le '+dayHour(a.read_at)+' : vérifie que le robot est allumé.':'Lu '+(sameDay(a.read_at,now)?'à '+hour(a.read_at):'le '+dayHour(a.read_at))+'.')
    +(every>1?' Sans vente récente : relu toutes les '+every+' h.':'')
    +(a.complete?'':' Dressing pas lu en entier : ses ventes ne sont pas toutes vues.')
}
export function statusLine(data){
  if(!data.on)return 'Suivi éteint : le robot ne lit plus les dressings.'
  if(data.paused_until)return (data.reason==='human_check'?'Vinted demande une vérification au robot':'Vinted a refusé une page au robot')+' : il réessaie tout seul à '+hour(data.paused_until)+', puis toutes les 10 minutes. SHEIN continue.'
    +(data.reason==='human_check'?' Tu peux faire la vérification dans la fenêtre Vinted du robot, puis reprendre ici.':'')
  if(!data.accounts.length)return 'Aucun compte suivi pour l’instant. Colle un lien de profil ci-dessous.'
  return plural(data.accounts.length,'compte suivi','comptes suivis')+'. Quand il est allumé, le robot lit chaque heure ceux qui vendent, et les autres moins souvent.'
    +(data.late>=3?' Le robot a du retard sur '+data.late+' comptes : il lit d’abord ceux qui vendent.':'')
}
// Un robot par côté : en marche ou muet, et ce qu'il lui reste à chercher sur Temu et SHEIN.
export function robotLine(r,queues,now=Date.now()){
  const left=queues?.[r.role]||0,word=r.role==='clothes'?['vêtement à chercher','vêtements à chercher']:['article à chercher','articles à chercher']
  const when=sameDay(r.seen_at,now)?hour(r.seen_at):'le '+moment(r.seen_at)
  const tail=' · '+(left?plural(left,...word):'rien en attente')+'.'
  // Les vêtements lus par la seconde fenêtre du robot du portable : rien à relancer ailleurs.
  if(r.window)return r.name+' : '+(r.online?'en marche dans Chrome, sur le PC portable':'à l’arrêt depuis '+when)+tail+(r.online?'':' La fenêtre des articles lit ses comptes en attendant.')
  return r.name+' : '+(r.online?'en marche':r.closed?'arrêté, sa fenêtre noire a été fermée '+(sameDay(r.seen_at,now)?'à '+when:when):'muet depuis '+when)+tail
    +(r.online?'':r.closed?' Sur son PC, relance « run.bat ».':' Sur son PC, vérifie que sa fenêtre noire est ouverte.')
}
// Le contrôle que le robot fait à chaque démarrage : ce qui ne marche pas, sinon ce qu'il faut savoir.
export function robotCheckLine(r,now=Date.now()){
  const c=r.check
  if(!c)return ''
  const at=sameDay(c.at,now)?'de '+hour(c.at):'du '+moment(c.at)
  if(c.fails?.length)return 'Contrôle de démarrage '+at+' : à corriger. '+c.fails.join(' ')
  return 'Contrôle de démarrage '+at+' : tout marche.'+(c.notes?.length?' À savoir : '+c.notes.join(' '):'')
}
const total=items=>items.reduce((sum,i)=>sum+(i.price||0),0)
// Recherche automatique : ce que le robot a examiné aujourd'hui, et pourquoi un vendeur a été gardé ou écarté.
const verdicts={followed:'Ajouté au suivi',ask:'En attente de ton avis',later:'À revoir plus tard : photos pas encore contrôlées',photos:'Écarté : ses photos montrent de vraies marques, de l’ancien ou de l’occasion',cheap:'Écarté : trop d’articles sous 25 €',mixed:'Écarté : compte mélangé (vraies marques ou objets anciens)',
  dead:'Écarté : il ne vend pas et ses annonces ne plaisent pas',clothes:'Écarté : surtout des vêtements',objects:'Écarté : surtout des objets',mix:'Écarté : il mélange vêtements et autres articles',small:'Écarté : trop peu d’annonces',doubt:'Écarté : pas assez de signes de drop',no:'Écarté : pas du drop'}
const numbers=v=>[plural(v.sales||0,'vente','ventes')+' en 30 jours',String(v.likes||0).replace('.',',')+' ♥ par annonce'].join(' · ')
export function scoutLine(scout,on=true){
  if(!scout)return ''
  if(!scout.on||!on)return 'Recherche automatique éteinte : le robot ne cherche pas de nouveaux comptes.'
  return 'Recherche automatique : le robot cherche de nouveaux comptes drop entre deux lectures. Aujourd’hui : '
    +(scout.sellers?plural(scout.sellers,'vendeur examiné','vendeurs examinés')+', '+(scout.added?plural(scout.added,'compte ajouté','comptes ajoutés'):'aucun compte ajouté')
      +(scout.retired?', '+plural(scout.retired,'compte sans vente retiré','comptes sans vente retirés')+' pour faire de la place':'')+'.':'aucun vendeur examiné pour l’instant.')
}
export const foundLine=found=>!found?'':'Trouvé par le robot le '+new Date(found.at).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})+' : '+numbers(found)
  +(found.objects>=0?' · '+Math.round(found.objects*100)+' % d’objets':'')+'.'

const when=value=>sameDay(value,Date.now())?hour(value):moment(value)
// À poster : le robot est sûr du produit et la marge atteint ×1,8. À vérifier : il hésite, ou le prix du produit manque.
export function laneOf(item){
  const state=item?.temu?.state,ratio=ratioOf(item)
  if(state!=='found'&&state!=='maybe'||ratio!==null&&ratio<ratioSteps[0]-1e-9)return ''
  return state==='found'&&item.temu.sure===true&&ratio!==null?'good':'check'
}
const names=list=>list.slice(0,3).join(', ')+(list.length>3?' et '+plural(list.length-3,'autre','autres'):'')
// Les likes d'une carte : ceux de l'annonce vendue, ou de la plus aimée du groupe. Vinted ne montre pas les vues des autres vendeurs.
const likesOf=x=>Math.max(0,...(x.items||[x]).map(i=>i.likes||0))
// Une vente, ou plusieurs ventes du même article (group) : grande photo, prix, produit trouvé, marge, et un seul bouton.
function SaleCard({item,group,made,onPost}){
  const t=item.temu,known=t?.state==='found'||t?.state==='maybe',sure=t?.state==='found'&&t.sure===true,note=known?temuNote(item):null
  const margin=temuMargin(item),ratio=ratioOf(item),low=ratio!==null&&ratio<ratioSteps[0]-1e-9,sellers=group?.accounts||[item.login]
  // Vêtements : les ventes du même produit SHEIN sur trente jours comptent, et un banger est dit.
  const proof=group?.proof,count=Math.max(group?.items.length||1,proof?.times||1),hot=proof?.level==='banger'
  const hours=group?.fastest||item.hours,likes=item.clothes?likesOf(group||item):0,label=made?'Poster encore':sure?'Poster':known?'Comparer':'Donner le lien',title=item.title||'cet article'
  return <article className="shop-card rc-card">
    <div className="shop-photo">
      <a href={item.url} target="_blank" rel="noreferrer" aria-label={(count>1?'Ouvrir la dernière annonce vendue : ':'Ouvrir l’annonce : ')+title}>
        {item.image||group?.image?<SmallPhoto src={item.image||group.image} alt="" referrerPolicy="no-referrer"/>:<span className="shop-placeholder">Sans photo</span>}</a>
      {(count>1||hot)&&<span className={'rc-tag'+(hot?' rc-hot':'')}>{hot?'Banger'+(count>1?' · '+count+' fois':''):'Vendu '+count+' fois'}</span>}
      {likes>0&&<span className="rc-likes" aria-label={plural(likes,'like','likes')}>♥ {likes}</span>}
      <span className="rc-who" title={sellers.join(', ')}>{names(sellers)}</span>
      {t?.image&&known&&<a className="rc-inset" href={note.href} target="_blank" rel="noreferrer" tabIndex={-1} aria-hidden="true"><img src={t.image} alt="" loading="lazy" referrerPolicy="no-referrer"/><em>{t.shop==='shein'?'SHEIN':'TEMU'}</em></a>}
    </div>
    <div className="shop-card-body">
      <p className="shop-card-title">{item.title||'Annonce sans titre'}</p>
      <div className="shop-card-price"><strong>{group&&group.max?group.min===group.max?euros(group.max):euros(group.min)+' à '+euros(group.max):item.price?euros(item.price):'Prix non lu'}</strong>
        {known&&<a href={note.href} target="_blank" rel="noreferrer" title={note.title}>{t.shop==='shein'?'SHEIN':'Temu'} {t.price?(t.from?'dès ':'')+euros(t.price):'prix non lu'} ↗</a>}</div>
      <p className={'rc-margin'+(low?' low':'')}>{margin!==null?<><b>{margin<0?'Perte ':'Marge '}{euros(Math.abs(margin))}</b> <i>{shownRatio(ratio)}</i></>
        :known?'Marge inconnue':t?.state==='waiting'?'Recherche sur Temu en attente':t?.state==='none'?whyNoLink(item):'Pas encore cherché sur Temu'}</p>
      <p className="rc-when" title={soldBetween(item)}>{made?<b className="ok">Annonce déjà préparée</b>:known&&!sure?<b className="warn">Même produit ? Pas sûr</b>:t?.nolink&&sure?<b className="warn">Lien direct pas encore copié</b>
        :[item.clothes&&item.size,when(item.at),hours&&(count>1?'au plus vite ':'vendu ')+'en '+soldIn(hours).replace(/^Vendu en | environ$/g,'')].filter(Boolean).join(' · ')}</p>
      <button type="button" className={'rp-post '+(!made&&sure&&!low?'shop-primary':'shop-button'+(!made&&known&&!sure?' rc-amber':''))} aria-label={label+' : '+title} onClick={()=>onPost(item)}>{label}</button>
    </div>
  </article>
}
// Le filtre par type : une ligne de boutons, « Tout » d'abord. Plusieurs types à la fois ; retirer le dernier revient à « Tout ».
function TypeBar({list,chosen,total,onPick}){
  const bar=useRef(null)
  // Sur téléphone la ligne défile : le type gardé de la dernière fois est amené à l'écran.
  useEffect(()=>{
    const b=bar.current,on=b?.querySelector('[aria-pressed=true]')
    if(!on)return
    const left=on.offsetLeft-b.offsetLeft
    if(left+on.offsetWidth>b.clientWidth)b.scrollLeft=left-60
  },[])
  return <div className="rc-types" role="group" aria-label="Types d’articles" ref={bar}>
    <button type="button" aria-pressed={!chosen.length} onClick={()=>onPick([])}>Tout <b>{total}</b></button>
    {list.map(t=><button type="button" key={t.key} aria-pressed={chosen.includes(t.key)} onClick={()=>onPick(chosen.includes(t.key)?chosen.filter(k=>k!==t.key):[...chosen,t.key])}>{t.name} <b>{t.n}</b></button>)}</div>
}
// Une ligne de réglage : ce que fait la recherche, et son interrupteur.
function Switch({label,on,disabled,onChange,children}){
  return <div className="rc-row"><label><span>{label}</span><input type="checkbox" checked={on} disabled={disabled} onChange={e=>onChange(e.target.checked)}/></label>{children}</div>
}

export default function Rivals(){
  const [data,setData]=useState(null),[period,setPeriod]=useState('today'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[working,setWorking]=useState(''),[notice,setNotice]=useState('')
  const [lucky,setLucky]=useState(false),[links,setLinks]=useState(''),[only,setOnly]=useState(''),[sortBy,setSortBy]=useState({articles:['recent'],clothes:['likes']}),[page,setPage]=useState(0),[view,setView]=useState('sales'),[all,setAll]=useState(false),[selfies,setSelfies]=useState(false),[seen,setSeen]=useState(false),[kind,setKind]=useState('articles'),[adding,setAdding]=useState(false),[ownOpen,setOwnOpen]=useState(false),[judged,setJudged]=useState(false),[jump,setJump]=useState(''),[go,setGo]=useState(0),[training,setTraining]=useState(false),[part,setPart]=useState(savedPart),[stage,setStage]=useState(''),[types,setTypes]=useState(keptTypes)
  const asked=useRef(0),closePost=useCallback(()=>setPosting(null),[])
  // « Poster » : la vente en cours de préparation, les annonces déjà préparées, et où en sont leurs photos dans ChatGPT.
  const [posting,setPosting]=useState(null),[prepared,setPrepared]=useState(null),[photos,setPhotos]=useState({extension:null,usable:false,jobs:{},states:{}}),arrived=useRef(-1)
  const loadPrepared=useCallback(()=>query('drop-articles').then(r=>{setPrepared(r);return r}).catch(()=>null),[])
  useEffect(()=>{loadPrepared()},[loadPrepared])
  useEffect(()=>watchRivalPhotos(next=>{
    setPhotos(next)
    // Des photos viennent d'arriver sur une annonce (ici ou dans un autre onglet) : la liste se recharge.
    const done=Object.values(next.jobs).filter(j=>j.deposited).length
    if(arrived.current>=0&&done>arrived.current)loadPrepared()
    arrived.current=done
  }),[loadPrepared])
  // Une annonce répartie dont les photos sont arrivées part sur son compte ; une panne passagère est retentée chaque minute.
  useEffect(()=>{
    const again=()=>{loadPrepared()}
    window.addEventListener('stock-vinted:rival-sent',again)
    return ()=>window.removeEventListener('stock-vinted:rival-sent',again)
  },[loadPrepared])
  useEffect(()=>{
    if(!plannedReady(prepared?.articles).length)return
    let live=true
    goAll(prepared.articles,act).then(changed=>{if(live&&changed)loadPrepared()})
    const timer=setTimeout(()=>{if(live)loadPrepared()},60000)
    return ()=>{live=false;clearTimeout(timer)}
  },[prepared,loadPrepared])
  const made=item=>(prepared?.articles||[]).filter(a=>a.fields?.drop?.sale===String(item.id)).length
  const load=useCallback(async()=>{
    // Changer vite de période : seule la dernière réponse demandée s'affiche.
    const mine=++asked.current
    setBusy(true);setError('')
    try{const next=await catalogRequest('GET',undefined,'?view=rivals&period='+period);if(mine===asked.current)setData(next)}
    catch(e){if(mine===asked.current)setError(e.message)}finally{if(mine===asked.current)setBusy(false)}
  },[period])
  useEffect(()=>{load()},[load])
  async function send(body,label,done){
    if(working)return
    setWorking(label);setError('');setNotice('')
    try{const result=await catalogRequest('POST',body);done?.(result);await load()}catch(e){setError(e.message)}finally{setWorking('')}
  }
  const add=e=>{e.preventDefault();if(links.trim())send({action:'rival-add',links},'add',r=>{setLinks('');setNotice(plural(r.added,'compte ajouté','comptes ajoutés')+'. La première lecture sert de repère : les ventes sont comptées à partir de la suivante.')})}
  // Les comptes qui vendent le plus sur la période d'abord : avec des centaines de comptes, ce sont eux qu'on veut voir.
  const accounts=[...data?.accounts||[]].sort((a,b)=>b.sold.length-a.sold.length),chosen=accounts.some(a=>a.id===only)?only:''
  // Comptes « femme selfie » : l'habit est porté sur leurs photos (vu par l'IA). Un bouton ne montre qu'eux.
  const selfie=accounts.filter(a=>a.selfie),rowsOf=selfies&&selfie.length?selfie:accounts
  // Le choix du vendeur compte les ventes du côté et des types affichés : les nombres sont ceux de la page.
  // Chaque côté garde son tri : les vêtements s'ouvrent sur les plus aimés, les articles sur les plus récents.
  const sort=sortBy[kind],setSort=next=>setSortBy(all=>({...all,[kind]:next}))
  const clothes=kind==='clothes',wanted=types[kind],fits=x=>!wanted.length||wanted.includes(x.type)
  const pickTypes=next=>{const all={...types,[kind]:next};setTypes(all);setPage(0);try{localStorage.setItem(typesKey,JSON.stringify(all))}catch{}}
  // Deux côtés : les articles et les vêtements. Ils ne vont pas sur les mêmes comptes.
  const newest=(a,b)=>a.at<b.at?1:a.at>b.at?-1:0
  const every=useMemo(()=>(data?.accounts||[]).flatMap(a=>a.sold.filter(i=>!!i.clothes===clothes).map(i=>({...i,login:a.login,seller:a.id,type:rivalType(i,kind)}))),[data,clothes,kind])
  const ofType=every.filter(fits),soldBy=new Map()
  for(const i of ofType)soldBy.set(i.seller,(soldBy.get(i.seller)||0)+1)
  const sellers=accounts.map(a=>({id:a.id,login:a.login,n:soldBy.get(a.id)||0})).filter(a=>a.n||a.id===chosen)
  // « À poster » : les produits trouvés, une carte par article, les plus récents en haut. Ceux qui ont déjà leur annonce n'y sont plus.
  // Vêtements (consigne du 02/01/2027, « je veux vraiment des bangers ») : seulement les ventes prouvées (rivalBanger.js), les plus
  // fortes preuves en haut, puis les plus aimées. weak : les ventes isolées laissées de côté, montrées sur demande (lucky).
  const found=useMemo(()=>{
    const taken=new Set((prepared?.articles||[]).map(a=>String(a.fields?.drop?.sale||''))),out={good:[],check:[]};let weak=0
    for(const g of groupSales(every.filter(i=>laneOf(i)),{clothes})){
      if(g.items.some(i=>taken.has(String(i.id))))continue
      const item=g.items.find(i=>laneOf(i)==='good')||g.items[0],proof=clothes?proofOf(g.items):null
      if(proof?.level==='luck'){weak++;if(!lucky)continue}
      out[laneOf(item)].push({...g,item,type:groupType(g.items,item),...(proof&&{proof})})
    }
    const last=(a,b)=>(clothes?b.proof.points-a.proof.points||likesOf(b)-likesOf(a):0)||newest(a.items[0],b.items[0])
    return {weak,good:out.good.sort(last),check:out.check.sort(last),low:every.filter(i=>{const r=ratioOf(i);return r!==null&&r<ratioSteps[0]-1e-9})}
  },[every,prepared,clothes,lucky])
  const lanes={good:found.good.filter(fits),check:found.check.filter(fits),low:found.low.filter(fits).length}
  const ofSeller=every.filter(i=>!chosen||i.seller===chosen),sales=ofSeller.filter(fits),lane=part==='sales'?'sales':'post'
  // Le nombre de chaque type est celui de la liste affichée, avant le filtre.
  const before=lane==='post'?[...found.good,...found.check]:ofSeller,typeList=typeCounts(before.map(x=>x.type),kind,wanted)
  const typeText=wanted.length>2?wanted.length+' types':typeList.filter(t=>wanted.includes(t.key)).map(t=>t.name).join(', ')
  const showAll=<button type="button" className="shop-link" onClick={()=>pickTypes([])}>Tout afficher</button>
  const listed=lane==='post'?[...lanes.good,...lanes.check]:view==='articles'?groupSales(sales,{clothes}).map(g=>({...g,item:g.items.find(i=>laneOf(i)==='good')||g.items.find(i=>laneOf(i))||g.items[0]})):rankSort(sales,sort,values,newest,'recent')
  const shown=Math.min(page,Math.max(0,Math.ceil(listed.length/size)-1)),screen=listed.slice(shown*size,(shown+1)*size)
  const alert=!!data&&(!data.on||!!data.paused_until),temuAlert=!!data?.temu&&(!data.temu.on||!!data.temu.waiting||!!data.temu.paused_until||data.temu.phone?.paused.length>0)
  const silent=(data?.robots||[]).filter(r=>!r.online||r.check?.ok===false)
  const pick=(next,to='')=>{setPart(next);setJump(to);setPage(0);if(parts[next])try{localStorage.setItem('stock-vinted:rival-part',next)}catch{}}
  useEffect(()=>{if(jump){document.getElementById(jump)?.scrollIntoView?.({block:'start',behavior:'smooth'});setJump('')}},[jump])
  // Mes annonces : toutes les étapes à la suite, ou une seule.
  const mine=board(prepared?.articles,photos,kind).counts,own=(prepared?.accounts||[]).filter(a=>a.kind===kind),places=own.reduce((n,a)=>n+(a.free||0),0)
  const span={today:'aujourd’hui',yesterday:'hier',week:'sur 7 jours',month:'sur 30 jours'}[period]
  const toSort=clothes?data?.train?.left||0:data?.unsorted||0
  const tiles=data?{sales:[ofType.length,(typeText?typeText+' · ':'')+span+(typeText?'':' · '+plural(accounts.length,'compte suivi','comptes suivis'))],
    post:[lanes.good.length,(typeText?typeText+' · ':'produit trouvé'+(lanes.check.length?' · ':', '))+(lanes.check.length?plural(lanes.check.length,'autre à vérifier','autres à vérifier'):'marge ×1,8 ou plus')],
    mine:[mine.todo,['à faire',mine.making&&mine.making+' en préparation',plural(mine.queued,'programmée','programmées'),mine.online+' en ligne',plural(mine.sold,'vendue','vendues')].filter(Boolean).join(' · ')],
    setup:toSort?[toSort,clothes?'à juger, pour entraîner le robot':'à trier, trouvés par le robot']:[accounts.length,'suivis · rien à trier']}:{}
  const scout=clothes?data?.scout_clothes||data?.scout:data?.scout
  const card=x=>x.items?<SaleCard key={x.key} item={x.item} group={x} made={x.items.reduce((n,i)=>n+made(i),0)} onPost={setPosting}/>:<SaleCard key={x.login+x.id+x.at} item={x} made={made(x)} onPost={setPosting}/>
  const periodBar=<div className="shop-view-switch" role="group" aria-label="Période">
    {Object.entries(periods).map(([key,label])=><button type="button" key={key} aria-pressed={period===key} onClick={()=>{setPeriod(key);setPage(0)}}>{label}</button>)}</div>
  return <main className="shop-work rv cl-wide">
    <header className="shop-header rc-head"><h1>Concurrents</h1>
      <div className="shop-view-switch" role="group" aria-label="Genre">
        {Object.entries({articles:'Articles',clothes:'Vêtements'}).map(([key,label])=><button type="button" key={key} aria-pressed={kind===key} onClick={()=>{setKind(key);setPage(0);setStage('')}}>{label}</button>)}</div>
      <div className="rc-main"><button type="button" className="shop-primary" disabled={!prepared} onClick={()=>{pick('spread');setGo(n=>n+1)}}>Répartir sur mes comptes{places>0&&' · '+plural(places,'place','places')}</button>
        <MoreMenu label="Autres actions de la page"><button type="button" disabled={busy} onClick={()=>{load();loadPrepared()}}>{busy?'Actualisation…':'Actualiser'}</button>
          <button type="button" onClick={()=>{setAdding(true);pick('setup','comptes-suivis')}}>Suivre un nouveau compte</button>
          <button type="button" onClick={()=>{setOwnOpen(true);pick('setup','mes-comptes')}}>Mes comptes Articles</button>
          <button type="button" onClick={()=>pick('setup','robots')}>Réglages des robots</button></MoreMenu></div></header>
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    {!data&&!error&&<p role="status" className="shop-empty">Chargement des concurrents…</p>}
    {data&&<>
      {/* En haut : seulement ce qui ne marche pas. Le détail des robots est dans « Comptes ». */}
      {alert&&<p className="shop-hidden-intro" role="status">{statusLine(data)}
        {data.on&&data.paused_until&&<> <button className="shop-link" disabled={!!working} onClick={()=>send({action:'rival-config',resume:true},'resume')}>Reprendre maintenant</button></>}</p>}
      {temuAlert&&<p className="shop-hidden-intro" role="status">{temuLine(data.temu,dayHour)}
        {data.temu.on&&(data.temu.paused_until||data.temu.phone?.paused.length>0)&&<> <button className="shop-link" disabled={!!working} onClick={()=>send({action:'rival-config',temu_resume:true},'temu-resume')}>Réessayer maintenant</button></>}</p>}
      {silent.length>0&&part!=='setup'&&<p className="rv-silent" role="status">{silent.map(r=>r.name).join(' et ')} : {silent.length>1?'à relancer':silent[0].online?'contrôle de démarrage à corriger':silent[0].closed?'arrêté':'muet'}. <button type="button" className="shop-link" onClick={()=>pick('setup','robots')}>Voir quoi faire</button></p>}
      <div className="rv-parts cl-tiles" role="group" aria-label="Parties de l’onglet Concurrents">{Object.entries(parts).map(([key,label])=><button type="button" key={key} aria-pressed={part===key} onClick={()=>{setStage('');pick(key)}}><span>{label}</span><b>{tiles[key][0]}</b><small>{tiles[key][1]}</small></button>)}</div>
      {notice&&<p className="shop-sku-notice rv-notice" role="status"><span>{notice}</span> <button type="button" className="shop-link" onClick={()=>setNotice('')}>Fermer</button></p>}

      <div hidden={part!=='spread'} data-part="spread">
        <RivalSpread key={kind} kind={kind} go={go} prepared={prepared} photos={photos} reload={loadPrepared} say={setNotice} onAccounts={()=>{setOwnOpen(true);pick('setup','mes-comptes')}} onLaunched={()=>{pick('mine');setStage('making')}}/>
        {prepared?.claude&&<p className="ra-note">{claudeLine(prepared.claude)}</p>}
      </div>

      <div hidden={part!=='mine'} data-part="mine">
        <Prepared data={prepared} photos={photos} reload={loadPrepared} say={setNotice} kind={kind} stage={stage} onStage={setStage}/>
      </div>

      <div hidden={part!=='setup'} data-part="setup">
        {clothes&&data.train&&(training?<RivalTrain train={data.train} onClose={()=>{setTraining(false);load()}}/>
          :(data.train.left>0||!data.train.ready)&&<div className="rt-call"><p><strong>Entraînement du robot.</strong> {trainLine(data.train)}</p>
            <button type="button" className="shop-primary" onClick={()=>setTraining(true)}>{data.train.left?'Juger '+plural(data.train.left,'compte','comptes'):'Montrer un bon compte'}</button></div>)}
        {/* Le tri compte seul ses décisions : chaque clic reste immédiat, même avec des centaines de comptes. */}
        {!clothes&&part==='setup'&&(data.unsorted>0||judged)&&<RivalSort total={data.unsorted||0} onChange={(kept,account,left)=>{setJudged(true);setData(d=>({...d,unsorted:left,accounts:kept?d.accounts:d.accounts.filter(a=>a.id!==account.id)}))}}/>}

        <section id="comptes-suivis" aria-label="Comptes suivis"><div className="rc-bar"><h2>Comptes suivis · {accounts.length}</h2><p>Ceux qui vendent le plus en haut.</p>
          <div className="rc-tools">{selfie.length>0&&<button type="button" className="shop-button" aria-pressed={selfies} onClick={()=>setSelfies(!selfies)}>Comptes selfie · {selfie.length}</button>}
            <button type="button" className="shop-button" aria-expanded={adding} onClick={()=>setAdding(!adding)}>{adding?'Fermer l’ajout':'Suivre un compte'}</button></div></div>
          {(adding||!accounts.length)&&<form className="shop-filterbar rc-add" onSubmit={add}>
            <label className="shop-search"><span>Compte à suivre (lien du profil Vinted, un ou plusieurs)</span>
              <input value={links} onChange={e=>setLinks(e.target.value)} placeholder="https://www.vinted.fr/member/…"/></label>
            <button className="shop-primary" disabled={!links.trim()||!!working}>{working==='add'?'Ajout…':'Suivre'}</button>
          </form>}
          {accounts.length>0&&<>
            <div className="rc-table"><table className="shop-rank">
              <thead><tr><th scope="col">Compte</th><th scope="col">Ventes {span}</th><th scope="col">Total vendu</th><th scope="col">En ligne</th><th scope="col" aria-label="Actions"/></tr></thead>
              <tbody>{rowsOf.slice(0,all?rowsOf.length:top).map(a=><tr key={a.id}>
                <th scope="row"><a href={a.url} target="_blank" rel="noreferrer">{a.login} ↗</a><small>{accountLine(a)}</small>{a.found&&<small>{foundLine(a.found)}</small>}{a.selfie&&<small>Selfie : l’habit est porté sur ses photos.</small>}</th>
                <td><strong>{a.sold.length}</strong></td><td>{a.sold.length?euros(total(a.sold)):'–'}</td><td>{a.online??'–'}</td>
                <td><MoreMenu label={'Autres actions pour '+a.login}>
                  {a.sold.length>0&&<a href="#ventes" onClick={e=>{e.preventDefault();setOnly(a.id);pick('sales')}}>Voir ses ventes</a>}
                  {a.found
                  ?<button type="button" className="danger" disabled={!!working} aria-label={a.login+' n’est pas un compte drop : le retirer'} onClick={()=>send({action:'rival-reject',id:a.id},'reject',()=>setNotice(a.login+' est retiré. La recherche automatique ne le reprendra plus.'))}>Pas du drop</button>
                  :<button type="button" className="danger" disabled={!!working} aria-label={'Ne plus suivre '+a.login} onClick={()=>send({action:'rival-remove',id:a.id},'remove',()=>setNotice(a.login+' n’est plus suivi. Ses ventes déjà vues sont gardées : remets son lien pour les retrouver.'))}>Ne plus suivre</button>}</MoreMenu></td>
              </tr>)}</tbody></table></div>
            {rowsOf.length>top&&<p className="rc-more"><button type="button" className="shop-button" aria-expanded={all} onClick={()=>setAll(!all)}>{all?'Voir seulement les '+top+' premiers':'Voir les '+rowsOf.length+' comptes'}</button></p>}
          </>}
        </section>

        <section id="robots" aria-label="Robots et recherches"><div className="rc-bar"><h2>Robots</h2><p>Ce qui tourne pour toi, et leurs interrupteurs.</p></div>
          <div className="rc-box">
          {data.robots?.length>0?<ul className="rv-robots" aria-label="Robots">{data.robots.map(r=><li key={r.role} className={r.online&&r.check?.ok!==false?'':'off'}><span>{robotLine(r,data.temu?.queues)}{r.check&&<small className={r.check.ok?'':'bad'}>{robotCheckLine(r)}</small>}</span></li>)}</ul>
            :<p className="rc-row">Aucun robot n’a encore donné de nouvelles.</p>}
          <Switch label="Suivi des comptes" on={data.on} disabled={!!working} onChange={on=>send({action:'rival-config',on},'on')}>{!alert&&<p className="shop-hidden-intro" role="status">{statusLine(data)}</p>}</Switch>
          {data.scout&&<Switch label="Recherche de nouveaux comptes" on={data.scout.on} disabled={!!working||!data.on} onChange={on=>send({action:'rival-config',scout:on},'scout')}>
            <p className="shop-hidden-intro" role="status">{scoutLine(scout,data.on)}
            {scout.recent.length>0&&<> <button type="button" className="shop-link" aria-expanded={seen} onClick={()=>setSeen(!seen)}>{seen?'Masquer les vendeurs examinés':'Voir les '+plural(scout.recent.length,'dernier vendeur examiné','derniers vendeurs examinés')}</button></>}</p>
            {seen&&<ul className="rc-seen" aria-label="Derniers vendeurs examinés">
              {scout.recent.map(v=><li key={v.id}><a className="shop-link" href={'https://www.vinted.fr/member/'+v.id} target="_blank" rel="noreferrer">{v.login||v.id} ↗</a> — <strong>{verdicts[v.verdict]||verdicts.no}</strong> · {numbers(v)}</li>)}</ul>}</Switch>}
          {data.temu&&<Switch label="Recherche des produits (Temu et SHEIN)" on={data.temu.on} disabled={!!working} onChange={on=>send({action:'rival-config',temu:on},'temu')}>{!temuAlert&&<p className="shop-hidden-intro" role="status">{temuLine(data.temu,dayHour)}</p>}</Switch>}
          </div>
        </section>

        {prepared&&<section id="mes-comptes" aria-label="Comptes Articles"><details className="rc-own" open={ownOpen} onToggle={e=>setOwnOpen(e.currentTarget.open)}>
          <summary><h2>Mes comptes Articles · {(prepared.accounts||[]).filter(a=>a.kind==='articles').length}</h2><span>Ceux qui reçoivent des articles, et combien par jour.</span></summary>
          <div className="sc-work ra rp rs"><Accounts accounts={prepared.accounts||[]} reload={loadPrepared}/></div></details></section>}
      </div>

      <div hidden={part!=='sales'&&part!=='post'} data-part={lane}>
        {!accounts.length&&<p className="shop-empty">Aucun compte suivi pour l’instant. <button type="button" className="shop-link" onClick={()=>pick('setup','comptes-suivis')}>Suivre un compte</button></p>}
        {(typeList.length>1||wanted.length>0)&&<TypeBar key={kind+lane} list={typeList} chosen={wanted} total={before.length} onPick={pickTypes}/>}
        {accounts.length>0&&lane==='post'&&<>
          <div className="rc-bar"><h2>À poster · {lanes.good.length}</h2><p>{clothes?'Trouvés sur SHEIN, marge d’au moins ×1,8. Les ventes les mieux prouvées en haut.':'Trouvés sur Temu ou SHEIN, marge d’au moins ×1,8. Les plus récents en haut.'}</p><div className="rc-tools">{periodBar}</div></div>
          {screen.some(g=>laneOf(g.item)==='good')&&<div className="shop-grid rc-grid">{screen.filter(g=>laneOf(g.item)==='good').map(card)}</div>}
          {!lanes.good.length&&found.good.length>0?<p className="shop-empty">Rien à poster dans « {typeText} » {span}. {showAll}</p>:!lanes.good.length&&<p className="shop-empty">{clothes?'Aucun vêtement':'Aucun article'} prêt à poster {span}. {(period==='today'||period==='yesterday')&&<button type="button" className="shop-link" onClick={()=>{setPeriod('week');setPage(0)}}>Voir les 7 derniers jours</button>}</p>}
          {screen.some(g=>laneOf(g.item)==='check')&&<><div className="rc-bar"><h2>À vérifier · {lanes.check.length}</h2><p>Le robot n’est pas sûr que ce soit le même produit. Compare les deux photos.</p></div>
            <div className="shop-grid rc-grid">{screen.filter(g=>laneOf(g.item)==='check').map(card)}</div></>}
          {clothes&&found.weak>0&&<p className="ra-note rc-low">{lucky?plural(found.weak,'vente isolée est montrée','ventes isolées sont montrées')+' aussi : vendues une fois, peu aimées.':plural(found.weak,'vente isolée laissée','ventes isolées laissées')+' de côté : vendues une fois, peu aimées.'} <button type="button" className="shop-link" aria-pressed={lucky} onClick={()=>{setLucky(!lucky);setPage(0)}}>{lucky?'Les masquer':'Les voir'}</button></p>}
          {lanes.low>0&&<p className="ra-note rc-low">{plural(lanes.low,'autre vente trouvée rapporte','autres ventes trouvées rapportent')} moins de ×1,8 : {lanes.low>1?'elles sont':'elle est'} seulement dans « Leurs ventes ».</p>}
        </>}
        {accounts.length>0&&lane==='sales'&&<>
          <div className="rc-bar"><h2>Leurs ventes · {sales.length}</h2><p>{view==='articles'?'Le même article vendu plusieurs fois est regroupé. Les plus vendus en haut.':sort.join()==='recent'?'Les plus récentes en haut.':sort.join()==='likes'?'Les plus likées en haut.':'Triées par : '+sort.map(k=>sorts[k].toLowerCase()).join(', ')+'.'}</p>
            <div className="rc-tools">{(sellers.length>1||chosen)&&<label className="rv-seller"><select aria-label="Vendeur" value={chosen} onChange={e=>{setOnly(e.target.value);setPage(0)}}>
              <option value="">Tous les vendeurs ({sellers.reduce((n,a)=>n+a.n,0)})</option>{sellers.map(a=><option key={a.id} value={a.id}>{a.login} ({a.n})</option>)}</select></label>}
            {periodBar}
            <MoreMenu label="Affichage et tri"><p>Affichage</p>{Object.entries({sales:'Vente par vente',articles:'Par article'}).map(([key,label])=><button type="button" key={key} aria-pressed={view===key} onClick={()=>{setView(key);setPage(0)}}>{label}</button>)}
              {view==='sales'&&<><hr/><p>Trier par (plusieurs choix possibles)</p>{Object.entries(sorts).map(([key,label])=><button type="button" key={key} aria-pressed={sort.includes(key)} onClick={()=>{setSort(toggleSort(sort,key));setPage(0)}}>{label}</button>)}</>}</MoreMenu></div></div>
          {view==='sales'&&sort.includes('margin')&&sales.some(i=>temuMargin(i)===null)&&<p className="shop-sort-note" role="status">La marge est connue quand l’article a été trouvé sur Temu ou SHEIN avec son prix. Les autres passent à la fin. Attention aux lots : le titre du produit dit combien de pièces sont vendues.</p>}
          {view==='sales'&&sort.includes('fast')&&sales.some(i=>!i.hours)&&<p className="shop-sort-note" role="status">La durée est connue pour les articles mis en ligne après le début du suivi. Les autres passent à la fin.</p>}
          {sales.length?<div className="shop-grid rc-grid">{screen.map(card)}</div>:ofSeller.length?<p className="shop-empty">Rien dans « {typeText} » {span}. {showAll}</p>:<p className="shop-empty">{clothes?'Aucun vêtement vendu':'Aucun article vendu'} {span}.</p>}
        </>}
        {listed.length>0&&<PageBar page={shown} setPage={setPage} total={listed.length} size={size}/>}
      </div>
      {posting&&<PostPanel key={posting.login+posting.id} item={posting} login={posting.login} photos={photos} kind={kind} accounts={prepared?.accounts||[]} articles={prepared?.articles||[]} onClose={closePost}
        onDone={text=>{setPosting(null);setNotice(text);loadPrepared()}}/>}
    </>}
  </main>
}

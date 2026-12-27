import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {act,query} from '../lib/scalency'
import {calendar,price,textMatch} from '../lib/shopView'
import {crowdedAccounts,hiddenLabels,hiddenRows,sortHidden} from '../lib/hiddenListings'
import {FilterTabs,PageBar,SelectionBar,ShopCover,ShopFilters,useShopSelection} from './ShopControls'

const plural=(n,one,many)=>n+' '+(n>1?many:one)
function HiddenCard({row,busy,locked,selected,toggle,onUnmask}){
  const name=row.title||'Annonce '+row.id
  return <article className={'shop-card'+(selected?' selected':'')}>
    <div className="shop-photo"><ShopCover src={row.photo} thumbnail={row.thumbnail} title={name} card/>
      {row.canUnmask&&<label className="shop-check"><input type="checkbox" checked={selected} disabled={locked} onChange={toggle} aria-label={'Sélectionner '+name}/></label>}
      <span className={'shop-badge '+(row.good?'live':row.state==='done'?'sold':'hidden')}>{row.good?'Bonnes stats':row.state==='open'?'Masquée':hiddenLabels[row.state]?.replace(/s$/,'')}</span></div>
    <div className="shop-card-body"><p className="shop-card-title">{name}</p>
      <p className="shop-card-price"><strong>{price(row.price)}</strong><span>{row.account}</span></p>
      <p className="shop-metrics"><span>♡ {row.favourites??'—'} favoris</span><span>{row.views??'—'} vues</span></p>
      <p className="shop-card-date">{row.published?'Publiée le '+calendar(row.published)+' · ':''}{row.hiddenAt?(row.published?'masquée le ':'Masquée le ')+calendar(row.hiddenAt):'date de masquage inconnue'}{row.reason?' · '+row.reason:''}</p>
      {row.gone&&<p className="shop-card-date">{row.gone}</p>}
      {row.state!=="open"&&row.note&&<p className="shop-card-date shop-card-note" title={row.note}>{row.note}</p>}
      {row.canUnmask&&<button type="button" className="shop-primary shop-unmask" disabled={busy||locked} onClick={()=>onUnmask(row)}>{busy?'Envoi à Scalency…':'Démasquer'}</button>}
      <a className="shop-vinted" href={'https://www.vinted.fr/items/'+encodeURIComponent(row.id)} target="_blank" rel="noreferrer">Voir sur Vinted ↗</a>
    </div>
  </article>
}
// Annonces masquées par Vinted : les mieux regardées d'abord, avec le bouton « Démasquer » de Scalency.
export default function HiddenListings({board}){
  const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)
  const [account,setAccount]=useState(''),[search,setSearch]=useState(''),[sort,setSort]=useState(['best']),[state,setState]=useState('open'),[only,setOnly]=useState('all'),[page,setPage]=useState(0)
  const [sending,setSending]=useState(null),[notice,setNotice]=useState(''),[failure,setFailure]=useState('')
  // Plusieurs annonces cochées, démasquées d'un clic : « batch » suit l'envoi en cours, « stop » demande son arrêt.
  const selection=useShopSelection(),[batch,setBatch]=useState(null),stop=useRef(false)
  const alive=useRef(true)
  const load=useCallback(async()=>{
    setLoading(true);setError('')
    try{const result=await query('hidden-listings');if(alive.current)setData(result)}
    catch(err){if(alive.current)setError(err.message)}
    finally{if(alive.current)setLoading(false)}
  },[])
  useEffect(()=>{alive.current=true;load();return ()=>{alive.current=false}},[load])
  const all=useMemo(()=>data?hiddenRows(data.cases,board):[],[data,board])
  const crowded=useMemo(()=>crowdedAccounts(all),[all])
  async function unmask(row){
    if(sending||batch)return
    setSending(row.case);setNotice('');setFailure('')
    try{
      const result=await act('listing-unmask',{id:row.case})
      if(!alive.current)return
      // Le cas passe « en file » ici tout de suite : la liste de Scalency ne change qu'à son prochain passage.
      setData(before=>before&&{...before,cases:before.cases.map(c=>c.id===row.case?{...c,status:'queued',note:result.message||c.note}:c)})
      setNotice('Demande envoyée à Scalency pour « '+(row.title||'annonce '+row.id)+' » ('+row.account+'). Son agent refait les photos quand le compte est disponible, puis Vinted revérifie l’annonce.')
    }catch(err){if(alive.current)setFailure('Scalency a refusé : '+err.message)}
    finally{if(alive.current)setSending(null)}
  }
  // Les annonces cochées partent une par une, dans l'ordre affiché (les mieux placées d'abord) : Scalency ne prend qu'une
  // demande à la fois. Une demande n'est jamais renvoyée. Trois refus de suite : on arrête, pour ne pas insister.
  async function unmaskMany(list){
    if(sending||batch||!list.length)return
    stop.current=false;setNotice('');setFailure('')
    const sent=new Map(),refused=[];let streak=0,left=0,why=''
    for(let i=0;i<list.length;i++){
      if(!alive.current)return
      if(stop.current||streak>=3){left=list.length-i;why=stop.current?'tu as arrêté l’envoi':'trois refus de suite';break}
      setBatch({done:i,total:list.length})
      try{const result=await act('listing-unmask',{id:list[i].case});sent.set(list[i].case,result?.message);streak=0}
      catch(err){refused.push('« '+(list[i].title||'annonce '+list[i].id)+' » ('+list[i].account+') : '+String(err.message||'refus sans explication').replace(/[.\s]+$/,''));streak++}
    }
    if(!alive.current)return
    setBatch(null)
    setData(before=>before&&{...before,cases:before.cases.map(c=>sent.has(c.id)?{...c,status:'queued',note:sent.get(c.id)||c.note}:c)})
    selection.remove([...sent.keys()])
    if(sent.size)setNotice(sent.size>1?sent.size+' demandes envoyées à Scalency. Son agent refait les photos quand chaque compte est disponible, puis Vinted revérifie les annonces.'
      :'1 demande envoyée à Scalency. Son agent refait les photos quand le compte est disponible, puis Vinted revérifie l’annonce.')
    const parts=[]
    if(refused.length)parts.push('Scalency a refusé '+plural(refused.length,'annonce','annonces')+' : '+refused.slice(0,3).join(' ; ')+(refused.length>3?' ; et '+(refused.length-3)+' de plus':'')+'.')
    if(left)parts.push(plural(left,'annonce cochée n’a pas été envoyée','annonces cochées n’ont pas été envoyées')+' ('+why+').')
    if(parts.length)setFailure(parts.join(' ')+(refused.length+left>1?' Elles restent cochées.':' Elle reste cochée.'))
  }
  if(!data)return error?<p className="shop-alert" role="alert">{error} <button type="button" className="shop-link" onClick={load}>Réessayer</button></p>:<p role="status" className="shop-empty">Lecture des annonces masquées chez Scalency…</p>
  const update=setter=>value=>{setter(value);setPage(0);selection.clear()}
  const match=all.filter(r=>(!account||r.account===account)&&textMatch(r,search)&&(only==='all'||r.good))
  const counts={};for(const r of match)counts[r.state]=(counts[r.state]||0)+1
  const rows=sortHidden(match.filter(r=>r.state===state),sort),size=36,here=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1))
  const displayed=rows.slice(here*size,(here+1)*size),picked=rows.filter(r=>r.canUnmask&&selection.keys.has(r.case)),locked=!!batch||sending!=null
  const accounts=[...new Set(all.map(r=>r.account).filter(Boolean))].sort()
  const open=all.filter(r=>r.state==='open'),good=open.filter(r=>r.good).length,{day,account:perAccount}=data.limits||{}
  return <>
    <p className="shop-hidden-intro">{open.length?<><strong>{plural(open.length,'annonce masquée attend','annonces masquées attendent')} ta décision</strong>{good?<>, dont {good} avec de bonnes stats</>:null}. </>:'Aucune annonce masquée à décider. '}
      Les mieux regardées sont en premier ; coche plusieurs tris pour les croiser (par exemple publiées récemment + favoris + vues). Coche des annonces puis « Démasquer la sélection » pour les envoyer d’un coup. « Démasquer » demande à Scalency de refaire les photos sur la même annonce, puis Vinted la revérifie.
      {day!=null&&perAccount!=null&&<> Limite réglée chez Scalency : {day} par jour, {perAccount} par compte et par jour.</>}
      {' '}<button type="button" className="shop-link" disabled={loading} onClick={load}>{loading?'Lecture…':'Relire chez Scalency'}</button></p>
    {crowded.length>0&&<p className="shop-alert" role="note">{crowded.length>1?'Ces comptes ont':'Ce compte a'} beaucoup d’annonces masquées : {crowded.map(c=>c.account+' ('+c.count+')').join(', ')}. Vérifie d’abord sur Vinted que {crowded.length>1?'ces comptes ne sont pas restreints':'ce compte n’est pas restreint'} : démasquer une par une n’y changerait rien.</p>}
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    <ShopFilters search={search} setSearch={update(setSearch)} hint="Titre, compte, SKU ou n° d’annonce" account={account} setAccount={update(setAccount)} accounts={accounts}
      sort={sort} setSort={value=>{setSort(value);setPage(0)}} options={[['best','Meilleures stats'],['likes','Plus de favoris'],['views','Plus de vues'],['published','Publiées récemment'],['recent','Masquées récemment']]}>
      <label><span>Afficher</span><select value={only} onChange={e=>update(setOnly)(e.target.value)}><option value="all">Toutes</option><option value="good">Bonnes stats seulement</option></select></label></ShopFilters>
    <FilterTabs options={hiddenLabels} counts={counts} value={state} onChange={update(setState)} label="Où en est l’annonce masquée"/>
    {notice&&<p className="shop-sku-notice" role="status">{notice}</p>}
    {failure&&<p className="shop-alert" role="alert">{failure}</p>}
    {rows.some(r=>r.canUnmask)&&<SelectionBar count={picked.length} totalVisible={rows.length} noun={rows.length>1?'annonces':'annonce'} selection={selection} pageKeys={displayed.filter(r=>r.canUnmask).map(r=>r.case)}
      countLabel={plural(picked.length,'annonce cochée','annonces cochées')}>
      {batch?<><span role="status">Envoi à Scalency : {batch.done+1} sur {batch.total}…</span><button type="button" className="shop-button" onClick={()=>{stop.current=true}}>Arrêter</button></>
        :<button type="button" className="shop-primary" disabled={!picked.length||locked} onClick={()=>unmaskMany(picked)}>{picked.length?'Démasquer la sélection ('+picked.length+')':'Démasquer la sélection'}</button>}
    </SelectionBar>}
    {rows.length?<div className="shop-grid">{displayed.map(r=><HiddenCard key={r.case} row={r} busy={sending===r.case} locked={locked} selected={selection.keys.has(r.case)} toggle={()=>selection.toggle(r.case)} onUnmask={unmask}/>)}</div>:
      <p className="shop-empty">Aucune annonce masquée avec ces filtres.</p>}
    <PageBar page={here} setPage={setPage} total={rows.length} size={size}/>
  </>
}

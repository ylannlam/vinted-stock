import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {act,query} from '../lib/scalency'
import {calendar,price,textMatch} from '../lib/shopView'
import {crowdedAccounts,hiddenLabels,hiddenRows,sortHidden} from '../lib/hiddenListings'
import {FilterTabs,PageBar,ShopCover,ShopFilters} from './ShopControls'

const plural=(n,one,many)=>n+' '+(n>1?many:one)
function HiddenCard({row,busy,onUnmask}){
  const name=row.title||'Annonce '+row.id
  return <article className="shop-card">
    <div className="shop-photo"><ShopCover src={row.photo} thumbnail={row.thumbnail} title={name} card/>
      <span className={'shop-badge '+(row.good?'live':row.state==='done'?'sold':'hidden')}>{row.good?'Bonnes stats':row.state==='open'?'Masquée':hiddenLabels[row.state]?.replace(/s$/,'')}</span></div>
    <div className="shop-card-body"><p className="shop-card-title">{name}</p>
      <p className="shop-card-price"><strong>{price(row.price)}</strong><span>{row.account}</span></p>
      <p className="shop-metrics"><span>♡ {row.favourites??'—'} favoris</span><span>{row.views??'—'} vues</span></p>
      <p className="shop-card-date">{row.published?'Publiée le '+calendar(row.published)+' · ':''}{row.hiddenAt?(row.published?'masquée le ':'Masquée le ')+calendar(row.hiddenAt):'date de masquage inconnue'}{row.reason?' · '+row.reason:''}</p>
      {row.gone&&<p className="shop-card-date">{row.gone}</p>}
      {row.state!=="open"&&row.note&&<p className="shop-card-date shop-card-note" title={row.note}>{row.note}</p>}
      {row.canUnmask&&<button type="button" className="shop-primary shop-unmask" disabled={busy} onClick={()=>onUnmask(row)}>{busy?'Envoi à Scalency…':'Démasquer'}</button>}
      <a className="shop-vinted" href={'https://www.vinted.fr/items/'+encodeURIComponent(row.id)} target="_blank" rel="noreferrer">Voir sur Vinted ↗</a>
    </div>
  </article>
}
// Annonces masquées par Vinted : les mieux regardées d'abord, avec le bouton « Démasquer » de Scalency.
export default function HiddenListings({board}){
  const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)
  const [account,setAccount]=useState(''),[search,setSearch]=useState(''),[sort,setSort]=useState(['best']),[state,setState]=useState('open'),[only,setOnly]=useState('all'),[page,setPage]=useState(0)
  const [sending,setSending]=useState(null),[notice,setNotice]=useState(''),[failure,setFailure]=useState('')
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
    if(sending)return
    setSending(row.case);setNotice('');setFailure('')
    try{
      const result=await act('listing-unmask',{id:row.case})
      if(!alive.current)return
      // Le cas passe « en file » ici tout de suite : la liste de Scalency ne change qu'à son prochain passage.
      setData(before=>before&&{...before,cases:before.cases.map(c=>c.id===row.case?{...c,status:'queued',note:result.message||c.note}:c)})
      setNotice('Demande envoyée à Scalency pour « '+(row.title||'annonce '+row.id)+' » ('+row.account+'). Son agent refait les photos quand le compte est disponible, puis Vinted revérifie l’annonce.')
    }catch(err){if(alive.current)setFailure(err.message)}
    finally{if(alive.current)setSending(null)}
  }
  if(!data)return error?<p className="shop-alert" role="alert">{error} <button type="button" className="shop-link" onClick={load}>Réessayer</button></p>:<p role="status" className="shop-empty">Lecture des annonces masquées chez Scalency…</p>
  const update=setter=>value=>{setter(value);setPage(0)}
  const match=all.filter(r=>(!account||r.account===account)&&textMatch(r,search)&&(only==='all'||r.good))
  const counts={};for(const r of match)counts[r.state]=(counts[r.state]||0)+1
  const rows=sortHidden(match.filter(r=>r.state===state),sort),size=36,here=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1))
  const accounts=[...new Set(all.map(r=>r.account).filter(Boolean))].sort()
  const open=all.filter(r=>r.state==='open'),good=open.filter(r=>r.good).length,{day,account:perAccount}=data.limits||{}
  return <>
    <p className="shop-hidden-intro">{open.length?<><strong>{plural(open.length,'annonce masquée attend','annonces masquées attendent')} ta décision</strong>{good?<>, dont {good} avec de bonnes stats</>:null}. </>:'Aucune annonce masquée à décider. '}
      Les mieux regardées sont en premier ; coche plusieurs tris pour les croiser (par exemple publiées récemment + favoris + vues). « Démasquer » demande à Scalency de refaire les photos sur la même annonce, puis Vinted la revérifie.
      {day!=null&&perAccount!=null&&<> Limite réglée chez Scalency : {day} par jour, {perAccount} par compte et par jour.</>}
      {' '}<button type="button" className="shop-link" disabled={loading} onClick={load}>{loading?'Lecture…':'Relire chez Scalency'}</button></p>
    {crowded.length>0&&<p className="shop-alert" role="note">{crowded.length>1?'Ces comptes ont':'Ce compte a'} beaucoup d’annonces masquées : {crowded.map(c=>c.account+' ('+c.count+')').join(', ')}. Vérifie d’abord sur Vinted que {crowded.length>1?'ces comptes ne sont pas restreints':'ce compte n’est pas restreint'} : démasquer une par une n’y changerait rien.</p>}
    {error&&<p className="shop-alert" role="alert">{error}</p>}
    <ShopFilters search={search} setSearch={update(setSearch)} hint="Titre, compte, SKU ou n° d’annonce" account={account} setAccount={update(setAccount)} accounts={accounts}
      sort={sort} setSort={update(setSort)} options={[['best','Meilleures stats'],['likes','Plus de favoris'],['views','Plus de vues'],['published','Publiées récemment'],['recent','Masquées récemment']]}>
      <label><span>Afficher</span><select value={only} onChange={e=>update(setOnly)(e.target.value)}><option value="all">Toutes</option><option value="good">Bonnes stats seulement</option></select></label></ShopFilters>
    <FilterTabs options={hiddenLabels} counts={counts} value={state} onChange={update(setState)} label="Où en est l’annonce masquée"/>
    {notice&&<p className="shop-sku-notice" role="status">{notice}</p>}
    {failure&&<p className="shop-alert" role="alert">Scalency a refusé : {failure}</p>}
    {rows.length?<div className="shop-grid">{rows.slice(here*size,(here+1)*size).map(r=><HiddenCard key={r.case} row={r} busy={sending===r.case} onUnmask={unmask}/>)}</div>:
      <p className="shop-empty">Aucune annonce masquée avec ces filtres.</p>}
    <PageBar page={here} setPage={setPage} total={rows.length} size={size}/>
  </>
}

import {useState} from 'react'
import {formatMoney} from '../lib/scalency'
import {supplierPhoto} from '../lib/realArticles'
import {marginOf,ratioOf,shownPrice,shownRatio,sourceOf,under,validPrice} from '../lib/rivalSpread'

// La liste d'une répartition, rangée par compte : une ligne par compte pour tout voir d'un coup, et ses annonces dessous,
// dans l'ordre des départs. Les filtres montrent seulement ce qui demande un regard.
const plural=(n,one,many)=>n+' '+(n>1?many:one)
export const hourOf=d=>new Date(d).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}).replace(':',' h ')
const shopOf=item=>item.temu?.shop==='shein'?'SHEIN':'Temu'
export const atLoss=r=>{const m=marginOf(r.item,r.price);return m!==null&&m<=0}
// Ce qui demande un regard avant de lancer.
export const doubtsOf=(r,ratio)=>[!validPrice(r.price)&&'prix à indiquer',atLoss(r)?'prix sous le prix d’achat':under(r.item,r.price,ratio)&&'moins de '+shownRatio(ratio),marginOf(r.item)===null&&'prix d’achat inconnu',!supplierPhoto(r.item.temu?.image||'')&&'pas de photo '+shopOf(r.item)].filter(Boolean)
const Shot=({src,alt})=>src?<img src={src} alt={alt} referrerPolicy="no-referrer" loading="lazy"/>:<i/>

function Row({r,ratio,twin,kind,running,state,big,setBig,setPrice,remove}){
  const shop=shopOf(r.item),temu=supplierPhoto(r.item.temu?.image||''),sold=sourceOf(r.item).sold[0],margin=marginOf(r.item,r.price),doubts=doubtsOf(r,ratio),times=ratioOf(r.item,r.price)
  return <li className={doubts.length?'check':''}>
    <b className="rs-hour">{hourOf(r.at)}</b>
    <button type="button" className="rs-shots" aria-expanded={big} aria-label={'Comparer les photos de '+r.item.title} onClick={()=>setBig(big?'':r.key)}><Shot src={sold} alt=""/><Shot src={temu} alt=""/></button>
    <div className="ra-name"><b>{r.item.title}</b>
      <small>{r.group.items.length>1?'Vendu '+r.group.items.length+' fois':'Vendu 1 fois'}{kind==='clothes'&&r.item.size?' · taille '+r.item.size:''}{r.item.temu?.price>0&&' · acheté '+formatMoney(r.item.temu.price)+' sur '+shop}</small>
      {validPrice(r.price)&&String(r.price)!==shownPrice(r.item.price)&&<small>Vendu {formatMoney(r.item.price)} par le concurrent</small>}
      {r.mine>0&&<small className="rs-win">Déjà vendu {r.mine} fois chez toi</small>}
      {twin&&<small className="rs-win">Winner : aussi sur {twin.login} à {hourOf(twin.at)}</small>}
      {doubts.length>0&&<small className="rs-doubt">À vérifier : {doubts.join(', ')}</small>}</div>
    <label className="rs-price"><input value={r.price} disabled={running||!!state} inputMode="decimal" aria-invalid={!validPrice(r.price)||atLoss(r)} aria-label={'Prix de vente de '+r.item.title} onChange={e=>setPrice(r.key,e.target.value)}/><span aria-hidden="true">€</span>
      {margin!==null&&<small className={margin>0?'rs-gain':'rs-loss'}>{margin>0?shownRatio(times)+' · marge '+formatMoney(margin):'à perte'}</small>}</label>
    {state?<span className={'rs-state '+(state.state==='ok'?'ok':state.state==='bad'?'bad':'')} role="status">{state.text}</span>
      :<button type="button" className="ra-link" aria-label={'Retirer '+r.item.title+' de la répartition'} onClick={()=>remove(r.key)}>Retirer</button>}
    {big&&<div className="rs-compare">
      <figure><Shot src={sold} alt="Photo de l’annonce vendue"/><figcaption>Annonce vendue{r.item.url&&<> · <a href={r.item.url} target="_blank" rel="noreferrer">Voir sur Vinted ↗</a></>}</figcaption></figure>
      <figure><Shot src={temu} alt="Photo du produit chez le fournisseur"/><figcaption>{temu?'Produit '+shop:'Pas de photo '+shop}{r.item.temu?.url&&<> · <a href={r.item.temu.url} target="_blank" rel="noreferrer">Voir sur {shop} ↗</a></>}</figcaption></figure>
    </div>}
  </li>
}

export default function SpreadList({rows,ratio,kind,running,progress,setPrice,remove}){
  // Peu d'annonces : tout est ouvert. Sinon, une ligne par compte, à ouvrir.
  const [open,setOpen]=useState(()=>new Set(rows.length<=12?rows.map(r=>r.account):[])),[view,setView]=useState({name:'all'}),[big,setBig]=useState('')
  const twins=new Map(rows.map(r=>[r.key,rows.find(x=>x!==r&&x.group===r.group)]))
  const stateOf=r=>progress[r.key]||(running?{text:'En attente',state:''}:null)
  const tests={all:()=>true,check:r=>doubtsOf(r,ratio).length>0,win:r=>!!twins.get(r.key)||r.mine>0,bad:r=>progress[r.key]?.state==='bad'}
  const count=name=>rows.filter(tests[name]).length
  // « À vérifier » garde les lignes du moment où il est choisi : corriger un prix ne fait pas disparaître la ligne sous les doigts.
  const kept=view.name==='check'?r=>view.keys.has(r.key):tests[view.name],any=rows.some(kept),shown=r=>!any||kept(r),name=any?view.name:'all'
  const pick=next=>{setBig('');setView(next==='check'?{name:next,keys:new Set(rows.filter(tests.check).map(r=>r.key))}:{name:next})}
  const accounts=[...new Map(rows.map(r=>[r.account,r.login]))].map(([id,login])=>({id,login,all:rows.filter(r=>r.account===id).sort((a,b)=>a.at-b.at)})).sort((a,b)=>a.login.localeCompare(b.login,'fr'))
  const full=accounts.every(a=>open.has(a.id)),toggle=id=>setOpen(s=>{const n=new Set(s);n.has(id)?n.delete(id):n.add(id);return n})
  const filters=[['all','Tout'],['check','À vérifier'],['win','Winners'],['bad','Échecs']].filter(([k])=>k==='all'||count(k)>0)
  return <div className="rs-list-box">
    <div className="rs-filters">
      <div role="group" aria-label="Annonces à montrer">{filters.length>1&&filters.map(([k,label])=><button type="button" key={k} className={k} aria-pressed={name===k} onClick={()=>pick(k)}>{label} · {count(k)}</button>)}</div>
      {name==='all'&&accounts.length>1&&<button type="button" className="ra-link" onClick={()=>setOpen(new Set(full?[]:accounts.map(a=>a.id)))}>{full?'Tout fermer':'Tout ouvrir'}</button>}
    </div>
    {accounts.map(a=>{
      const list=a.all.filter(shown),on=name!=='all'||open.has(a.id),doubts=a.all.filter(tests.check).length,ok=a.all.filter(r=>progress[r.key]?.state==='ok').length,bad=a.all.filter(tests.bad).length
      if(!list.length)return null
      const gain=a.all.reduce((n,r)=>n+(marginOf(r.item,r.price)||0),0),first=hourOf(a.all[0].at),last=hourOf(a.all.at(-1).at),started=running||ok>0||bad>0
      return <section className="rs-account" key={a.id} aria-label={'Compte '+a.login}>
        <h4><button type="button" aria-expanded={on} disabled={name!=='all'} onClick={()=>toggle(a.id)}>
          <span className="rs-login">{a.login}</span>
          <span className="rs-info">{plural(a.all.length,'annonce','annonces')} · {first===last?first:first+' → '+last}</span>
          <span className="rs-strip" aria-hidden="true">{a.all.map(r=><Shot key={r.key} src={sourceOf(r.item).sold[0]} alt=""/>)}</span>
          <span className="rs-flags">{started?<em className={bad?'bad':ok===a.all.length?'ok':''}>{ok} / {a.all.length} créées{bad>0&&' · '+plural(bad,'échec','échecs')}</em>:doubts>0&&<em className="warn">{doubts} à vérifier</em>}</span>
          <span className="rs-sumgain">{gain>0?'+ '+formatMoney(gain):''}</span>
        </button></h4>
        <ul className="rs-rows" hidden={!on}>{list.map(r=><Row key={r.key} r={r} ratio={ratio} twin={twins.get(r.key)} kind={kind} running={running} state={stateOf(r)} big={big===r.key} setBig={setBig} setPrice={setPrice} remove={remove}/>)}</ul>
      </section>})}
  </div>
}

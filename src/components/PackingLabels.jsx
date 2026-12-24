import {useEffect,useRef,useState} from 'react'
import ResourceDialog from './ResourceDialog'
import {ShopCover} from './ShopControls'
import {mergeLabels} from '../lib/batchLabels'
import {arrivalInfo,dressMissing,labelNote,parcelLines,patient,pool} from '../lib/packing'
import {query} from '../lib/scalency'
import {parisDay} from '../lib/publications'
import {usePersistedState} from '../lib/usePersistedState'
import './ShopBoard.css'
import './Packing.css'

const plural=(n,one,many)=>n+' '+(n>1?many:one)
// Un téléphone ne sait pas imprimer un PDF affiché dans la page : il l'ouvre, puis l'impression se fait depuis le lecteur.
const printsInPage=()=>navigator.pdfViewerEnabled!==false&&!window.matchMedia?.('(pointer:coarse)').matches

// Bordereaux des ventes choisies : aperçu, impression et « Emballée » dans la même fenêtre.
// mark(rows,packed,{printed}) enregistre l'emballage et renvoie {error,local}.
export default function PackingLabels({rows,arrivals,mark,onClose}){
  const [items,setItems]=useState(()=>Object.fromEntries(rows.map(r=>[r.id,{state:'waiting'}])))
  const [withNote,setWithNote]=usePersistedState('vs-label-note',true)
  const [file,setFile]=useState(null),[error,setError]=useState(''),[ready,setReady]=useState(false)
  const [pause,setPause]=useState(0),[anyway,setAnyway]=useState(false)
  const [work,setWork]=useState(''),[packed,setPacked]=useState([]),[local,setLocal]=useState(0)
  const frame=useRef(null),live=useRef(true)
  const put=(id,value)=>{if(live.current)setItems(before=>({...before,[id]:value}))}
  const load=list=>pool(list,async row=>{
    put(row.id,{state:'running'})
    try{const blob=await patient(()=>query('label',{id:row.id}),{onWait:s=>{if(live.current)setPause(s)}});if(live.current)setPause(0);put(row.id,{state:'done',pdf:await blob.arrayBuffer()})}
    catch(e){put(row.id,{state:'error',message:e.message})}
  })
  useEffect(()=>{live.current=true;load(rows);return ()=>{live.current=false}},[])
  const done=rows.filter(r=>items[r.id].state==='done'),failed=rows.filter(r=>items[r.id].state==='error')
  const finished=done.length+failed.length===rows.length,ids=done.map(r=>r.id).join()
  useEffect(()=>{
    if(!finished||!done.length)return
    let url,stopped=false
    setReady(false);setError('')
    mergeLabels(done.map(r=>items[r.id].pdf),true,withNote?done.map((r,i)=>labelNote(r,arrivals).map((line,n)=>n||done.length<2?line:(i+1)+'/'+done.length+' · '+line)):null).then(bytes=>{
      if(stopped)return
      url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}))
      setFile({url,name:'bordereaux-'+parisDay()+'-'+done.length+'.pdf'})
    }).catch(()=>{if(!stopped)setError('Les bordereaux n’ont pas pu être réunis en un seul PDF. Ferme cette fenêtre puis réessaie.')})
    return ()=>{stopped=true;setFile(null);if(url)URL.revokeObjectURL(url)}
  },[finished,ids,withNote])
  // Imprimer marque la vente emballée, sauf si sa robe n'est pas encore là : elle sortirait de la liste à acheter et n'arriverait jamais.
  const fresh=done.filter(r=>!packed.includes(r.id)&&!r.isPacked),absent=fresh.filter(r=>dressMissing(r,arrivals)),todo=anyway?fresh:fresh.filter(r=>!absent.includes(r))
  function print(){
    if(!printsInPage()||!ready){window.open(file.url,'_blank','noopener,noreferrer');return}
    try{frame.current.contentWindow.focus();frame.current.contentWindow.print()}catch{window.open(file.url,'_blank','noopener,noreferrer')}
  }
  async function change(list,value){
    setWork(value?'Ventes marquées emballées…':'Remise à emballer…');setError('')
    const result=await mark(list,value,{printed:value})
    if(!live.current)return
    const changed=list.filter(r=>!result.failed.some(f=>f.row.id===r.id)).map(r=>r.id)
    setPacked(before=>value?[...before,...changed]:before.filter(id=>!changed.includes(id)))
    setLocal(n=>value?n+result.local:0);setError(result.error);setWork('')
  }
  const mine=rows.filter(r=>packed.includes(r.id)),verb=printsInPage()?'Imprimer':'Ouvrir'
  return <ResourceDialog title={plural(rows.length,'bordereau','bordereaux')+' à imprimer'} onClose={onClose}>
    <div className="pack-print">
      <div className="pack-print-list">
        <p role="status">{finished?plural(done.length,'bordereau prêt','bordereaux prêts')+(failed.length?' · '+failed.length+' en erreur':''):'Récupération des bordereaux… '+(done.length+failed.length)+' / '+rows.length+(pause?' · pause de '+pause+' s demandée par Scalency':'')}</p>
        <ol>{rows.map((r,i)=>{const s=items[r.id],lines=parcelLines(r),first=lines[0]||{}
          return <li key={r.id} className={s.state}><b aria-hidden="true">{s.state==='error'?'!':i+1}</b><span className="shop-mini"><ShopCover src={first.photo} title={first.title} small/></span>
            <span><strong>{first.title||r.title}{lines.length>1?' + '+(lines.length-1):''}</strong><small>{[r.account,first.size&&'Taille '+first.size,packed.includes(r.id)&&'emballée'].filter(Boolean).join(' · ')}</small>
              {!r.isPacked&&dressMissing(r,arrivals)&&<small className="pack-bad">{arrivalInfo(r,arrivals).label}</small>}
              {s.state==='error'&&<small className="pack-bad">{s.message}</small>}</span></li>})}</ol>
        {finished&&failed.length>0&&<button className="shop-button" onClick={()=>load(failed)}>Réessayer {failed.length>1?'les '+failed.length+' bordereaux':'ce bordereau'} en erreur</button>}
      </div>
      <div className="pack-print-act">
        {error&&<p role="alert" className="shop-alert">{error}</p>}
        {file?<>
          {todo.length>0?<button className="shop-primary" disabled={!!work} onClick={()=>{print();change(todo,true)}}>{todo.length<done.length?verb+' les '+done.length+' et en marquer '+todo.length+' '+(todo.length>1?'emballées':'emballée'):verb+' et marquer '+(todo.length>1?'emballées':'emballée')+' ('+todo.length+')'}</button>
            :<button className="shop-primary" onClick={print}>{verb}{absent.length?'':' à nouveau'} ({done.length})</button>}
          {absent.length>0&&<div className="pack-absent"><p>{absent.length>1?absent.length+' robes ne sont pas encore là : leurs ventes restent':'La robe n’est pas encore là : la vente reste'} dans « À emballer » après l’impression.</p>
            <label><input type="checkbox" checked={anyway} onChange={e=>setAnyway(e.target.checked)}/>{absent.length>1?'Les marquer emballées quand même':'La marquer emballée quand même'}</label></div>}
          <div className="pack-print-more">{todo.length>0&&<button className="shop-button" onClick={print}>{verb} seulement</button>}
            <a className="shop-button" href={file.url} download={file.name}>Télécharger le PDF</a></div>
          <label className="pack-note"><input type="checkbox" checked={withNote} onChange={e=>setWithNote(e.target.checked)}/>Écrire la taille, l’article et le SKU en bas du bordereau</label>
          {work&&<p role="status">{work}</p>}
          {mine.length>0&&!work&&<p className="pack-done" role="status">{plural(mine.length,'vente marquée emballée','ventes marquées emballées')}.{' '}
            <button className="shop-link" onClick={()=>change(mine,false)}>L’impression a raté : remettre à emballer</button>
            {local>0&&<small>Noté sur Stock Vinted : Scalency ne l’enregistre pas tant que l’article n’est pas dans son stock.</small>}</p>}
          {printsInPage()&&<iframe ref={frame} title="Aperçu des bordereaux" src={file.url+'#toolbar=0&navpanes=0&view=Fit'} onLoad={()=>setReady(true)}/>}
          <small>Papier 100 × 150 mm, taille réelle (100 %), sans marges.</small>
        </>:!error&&<p className="pack-wait">{finished&&!done.length?'Aucun bordereau récupéré.':'Préparation du PDF…'}</p>}
      </div>
    </div>
  </ResourceDialog>
}

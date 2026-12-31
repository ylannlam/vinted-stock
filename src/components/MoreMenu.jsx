import {useEffect,useRef} from 'react'
import '../clean.css'

// Menu « ⋯ » : les actions secondaires d'une ligne ou d'une page (refonte épurée : un seul bouton visible par ligne).
// Il se referme après un choix, sur un clic ailleurs ou avec Échap. Sans place en dessous (barre du téléphone comprise), il s'ouvre vers le haut.
export default function MoreMenu({label='Autres actions',align='',children}){
  const box=useRef(null)
  useEffect(()=>{
    const close=e=>{const el=box.current;if(el?.open&&(e.type==='keydown'?e.key==='Escape':!el.contains(e.target)))el.open=false}
    document.addEventListener('pointerdown',close);document.addEventListener('keydown',close)
    return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',close)}
  },[])
  const place=()=>{
    const el=box.current,list=el?.querySelector('.cl-more-list')
    if(!el)return
    el.classList.remove('up')
    if(!el.open||!list?.getBoundingClientRect)return
    const at=el.getBoundingClientRect(),height=list.getBoundingClientRect().height,bar=parseFloat(getComputedStyle(list).scrollMarginBottom)||0
    if(at.bottom+height+12>window.innerHeight-bar&&at.top-height-12>60)el.classList.add('up')
  }
  return <details className={'cl-more'+(align?' '+align:'')} ref={box} onToggle={place}><summary aria-label={label} title={label}><span aria-hidden="true">⋯</span></summary>
    <div className="cl-more-list" onClick={e=>{if(e.target.closest('button,a')&&box.current)box.current.open=false}}>{children}</div></details>
}

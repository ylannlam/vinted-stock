// Contrôles d'ordre partagés : préparation SHEIN et brouillon d'annonce.
export default function PhotoOrderControls({index,count,disabled,onMove,onRemove,className='sh-thumb-actions'}){
  const n=index+1
  return <div className={className}>
    {index>0&&<button type="button" title="Mettre en couverture" aria-label={'Mettre la photo '+n+' en couverture'} disabled={disabled} onClick={()=>onMove(0)}>★</button>}
    <button type="button" title="Avancer" aria-label={'Avancer la photo '+n} disabled={disabled||index===0} onClick={()=>onMove(index-1)}>←</button>
    <button type="button" title="Reculer" aria-label={'Reculer la photo '+n} disabled={disabled||index===count-1} onClick={()=>onMove(index+1)}>→</button>
    <button type="button" title="Retirer" aria-label={'Retirer la photo '+n} disabled={disabled} onClick={onRemove}>×</button></div>
}

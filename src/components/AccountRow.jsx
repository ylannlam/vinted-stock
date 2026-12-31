import MoreMenu from './MoreMenu'
import {accountDeadline,creationSteps,hasTemporaryPhone,nextCreationStep,readyWithoutTracking} from '../lib/accountTracking'
import {accountGroup,accountReminder,nextAccountAction} from '../lib/accountOverview'

const dayOf=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short'}),day=value=>dayOf.format(new Date(value))
const ago=(at,now)=>{const d=Math.floor((now-at)/86400000);return d<1?'aujourd’hui':d===1?'hier':'il y a '+d+' jours'}
const posted={post1:'1re annonce postée',post2:'2e annonce postée',wait:'Passer en prêt'}

// Ce qu'il faut dire d'un compte et le seul geste à proposer. « act » : nom du geste, joué par la page.
export function accountState(a,facts={},now=Date.now()){
  const group=accountGroup(a),reminder=accountReminder(a,now),open={act:'open',label:'Ouvrir ›',quiet:true}
  if(group==='shadowban')return {tone:'',title:'Ne plus utiliser',note:'',button:open}
  if(group==='blocked'){
    if(reminder?.overdue)return {tone:'warn',title:reminder.label,note:nextAccountAction(a),button:{act:'stillBlocked',label:'Toujours bloqué'}}
    if(reminder?.missing)return {tone:'warn',title:nextAccountAction(a),note:'Date du blocage inconnue',button:{act:'startReminder',label:'Suivre 5 jours'}}
    return {tone:'',title:nextAccountAction(a),note:reminder?.dueAt?(reminder.kind==='unban'?'fin annoncée le ':'à vérifier le ')+day(reminder.dueAt):reminder?.done?'plus de rappel':'',button:open}
  }
  if(group==='ready'){
    if(reminder?.overdue)return {tone:'warn',title:'Mot de passe à changer',note:facts.block?facts.block.label:'depuis le '+day(reminder.dueAt),button:{act:'passwordChanged',label:'C’est fait'}}
    if(facts.block)return {tone:'late',title:facts.block.label,note:facts.block.until?'jusqu’au '+day(facts.block.until):'',button:open}
    return {tone:'ok',title:'Tout va bien',note:facts.lastSale?'dernière vente '+ago(facts.lastSale,now):reminder?.dueAt?'mot de passe à changer le '+day(reminder.dueAt):'',button:open}
  }
  const deadline=accountDeadline(a,now)?.replace(/^0j /,''),late=!a.planned_at&&Date.parse(a.creation_next_at)<=now
  if(readyWithoutTracking(a))return {tone:'warn',title:'Préparation non renseignée',note:'ancien compte',button:{act:'markReady',label:'Marquer comme prêt'}}
  if(a.creation_stage==='wait')return {tone:late?'ok':'',title:late?'Prêt à passer en normal':'Fin de l’isolement',note:late?'':deadline?'encore '+deadline:'',button:{act:'advance',label:a.followed?'Passer en normal':posted.wait}}
  if(a.planned_at)return {tone:'',title:'Annonce programmée',note:'le '+new Date(a.planned_at).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}),button:open}
  if(a.followed)return {tone:late?'warn':'',title:a.online?'Jour '+(creationSteps.indexOf(a.creation_stage)+1)+' du démarrage':'Pas encore commencé',note:late?'annonce à programmer maintenant':deadline?'prochaine annonce dans '+deadline:'',button:{href:'#comptes/articles',label:a.online?'Programmer la suite':'Lancer le démarrage'}}
  return {tone:late?'warn':'',title:late?'Annonce à poster maintenant':nextAccountAction(a),note:!late&&deadline?'dans '+deadline:'',button:{act:'advance',label:posted[a.creation_stage]||'Ouvrir ›'}}
}

// Les trois pas d'un compte neuf : faits en vert plein, en cours en gris foncé.
function Steps({account}){
  const at={post1:0,post2:1,wait:2}[account.creation_stage]
  if(at===undefined)return <span className="ac-steps"/>
  return <ol className="ac-steps" aria-label="Avancement du démarrage">{['1re annonce',account.target===3?'2e et 3e':'2e annonce','Prêt'].map((label,i)=><li key={label} className={i<at?'done':i===at?'now':''} aria-current={i===at?'step':undefined}>{label}</li>)}</ol>
}

export default function AccountRow({account:a,facts={},now,busy,actions}){
  const group=accountGroup(a),state=accountState(a,facts,now),starting=group==='isolation',reminder=accountReminder(a,now),{button}=state
  const left=a.target?Math.max(0,a.target-(a.online||0)):0
  const under=(starting?[a.target?`${a.online||0} sur ${a.target} en ligne`:'',a.target&&left&&!a.planned_at?left+' à programmer':'',!a.followed&&a.creation_stage?'suivi à la main':'']
    :group==='blocked'?[a.blocked_at?'Bloqué depuis le '+day(a.blocked_at):a.browser]
    :[a.browser,facts.perDay!=null&&group==='ready'?`${facts.perDay} annonce${facts.perDay>1?'s':''} par jour`:'']).filter(Boolean).join(' · ')||a.email||'Navigateur non renseigné'
  const does=name=>()=>actions[name](a)
  const step=starting&&nextCreationStep(a),legacy=readyWithoutTracking(a)
  return <article className="ac-row" aria-label={a.pseudo}>
    <span className={'ac-num'+(['blocked','shadowban'].includes(group)?' off':'')}>{a.ads_power_num?'#'+a.ads_power_num:a.pseudo?.slice(0,2).toUpperCase()}</span>
    <div className="ac-who"><p><button type="button" aria-label={'Ouvrir '+a.pseudo} onClick={does('open')}>{a.pseudo}</button>
        {facts.kind&&group==='ready'&&<i className={facts.kind==='Articles'?'art':''}>{facts.kind}</i>}{hasTemporaryPhone(a)&&<i className="tmp">Numéro temporaire</i>}</p><small>{under}</small></div>
    {starting?<Steps account={a}/>:group!=='shadowban'&&<><p className="ac-fact"><b>{facts.online??'—'}</b><small>en ligne</small></p><p className="ac-fact"><b>{facts.sales??'—'}</b><small>ventes sur 30 j</small></p></>}
    <p className={'ac-state '+state.tone}><b>{state.title}</b>{state.note&&<small>{state.note}</small>}</p>
    <div className="ac-acts">{button.href?<a className="ac-main" href={button.href}>{button.label}</a>
        :<button type="button" className={button.quiet?'ac-open':'ac-main'} disabled={busy&&!button.quiet} aria-label={button.quiet?'Ouvrir la fiche de '+a.pseudo:undefined} onClick={does(button.act)}>{button.label}</button>}
      <MoreMenu label={'Autres actions : '+a.pseudo}>
        {!button.quiet&&<button type="button" onClick={does('open')}>Ouvrir la fiche</button>}
        <button type="button" disabled={busy} onClick={does('edit')}>Modifier</button>
        {a.email&&<button type="button" onClick={does('copyEmail')}>Copier l’e-mail</button>}
        <a href={'#comptes/fonds?account='+encodeURIComponent(a.id)}>Fond et prompts</a>
        {starting&&a.followed&&<a href="#comptes/articles">Articles réels</a>}
        {step&&a.followed&&a.creation_stage!=='wait'&&<button type="button" disabled={busy} onClick={does('advance')}>Cocher l’étape à la main</button>}
        {legacy&&<button type="button" disabled={busy} onClick={does('edit')}>Renseigner les étapes</button>}
        {group==='ready'&&reminder&&!reminder.done&&!reminder.overdue&&<button type="button" disabled={busy} onClick={does('passwordChanged')}>Mot de passe changé</button>}
        {group==='ready'&&reminder?.missing&&<button type="button" disabled={busy} onClick={does('startReminder')}>Démarrer le rappel de 2 jours</button>}
        {group==='blocked'&&!reminder?.overdue&&!reminder?.missing&&<button type="button" disabled={busy} onClick={does('stillBlocked')}>Revérifier dans 5 jours</button>}
        {group!=='shadowban'&&<><hr/><button type="button" className="danger" disabled={busy} onClick={does('abandon')}>Abandonner ce compte</button></>}
      </MoreMenu></div>
  </article>
}

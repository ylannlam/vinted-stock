export const ACCOUNT_VIEWS = [
  {key:'ready',label:'Prêts'}, {key:'isolation',label:'En démarrage'},
  {key:'blocked',label:'Bloqués'}, {key:'shadowban',label:'Abandonnés'},
]
export function accountGroup(a) {
  if(a.is_shadowbanned)return 'shadowban'
  if(['banni_temp','banni_def','suspendu'].includes(a.statut)||a.creation_stage==='blocked')return 'blocked'
  if(a.creation_stage==='ready'||(!a.creation_stage&&a.is_ready))return 'ready'
  return 'isolation'
}
export function nextAccountAction(a) {
  const group=accountGroup(a)
  if(group==='shadowban')return 'Archivé · ne plus utiliser'
  if(group==='blocked')return ({banni_temp:'Bannissement temporaire',banni_def:'Bannissement définitif',suspendu:'Compte suspendu'})[a.statut]||'Compte bloqué'
  if(group==='ready')return 'Prêt · passage sur proxy possible'
  return ({post1:'Jour 1 · première annonce',post2:'Jour 2 · deuxième annonce',wait:'Jour 3 · fin de l’isolement'})[a.creation_stage]||'Préparation à renseigner'
}
export function isAccountDue(a,now=Date.now()) {
  return accountGroup(a)==='isolation'&&!a.planned_at&&!!a.creation_next_at&&Date.parse(a.creation_next_at)<=now || !!accountReminder(a,now)?.overdue
}
export function accountReminder(a,now=Date.now()) {
  const group=accountGroup(a)
  if(a.deleted_at||!['ready','blocked'].includes(group))return null
  if(group==='ready'&&a.password_changed_at)return {kind:'password',done:true,label:'Mot de passe changé',date:a.password_changed_at}
  const blocked=group==='blocked',clock=(dueAt,ended)=>{const diff=dueAt-now,minutes=Math.max(0,Math.ceil(diff/60000));return {dueAt,overdue:diff<=0,label:diff<=0?ended:`${Math.floor(minutes/1440)}j ${Math.floor(minutes%1440/60)}h ${minutes%60}min`}}
  // « Toujours bloqué » repousse le contrôle (creation_next_at) ; sinon la date de fin donnée par Vinted, sinon 5 jours.
  const later=blocked&&a.creation_stage==='blocked'?Date.parse(a.creation_next_at):NaN,end=a.statut==='banni_temp'?Date.parse(a.deban_at):NaN
  if(Number.isFinite(later)&&!(end>later))return {kind:'appeal',days:5,...clock(later,'Compte à revérifier')}
  // Banni définitivement depuis un mois sans nouvelle demande : le rappel s'arrête tout seul.
  if(blocked&&a.statut==='banni_def'&&!(now-Date.parse(a.blocked_at)<30*86400000))return {kind:'appeal',done:true,label:'Définitif · plus de rappel'}
  if(Number.isFinite(end))return {kind:'unban',days:5,...clock(end,'Ban terminé · à vérifier')}
  const start=blocked?a.blocked_at:a.ready_at,days=blocked?5:2
  if(!start||!Number.isFinite(Date.parse(start)))return {kind:group==='blocked'?'appeal':'password',days,missing:true,label:'Début du délai non renseigné'}
  return {kind:blocked?'appeal':'password',days,...clock(Date.parse(start)+days*86400000,blocked?'Réponse à vérifier':'Mot de passe à changer')}
}
export function selectAccounts(accounts,{view='ready',search='',sort='priority',dueOnly=false,now=Date.now()}={}) {
  const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  const needle=normalize(search).trim()
  const selected=accounts.filter(a=>accountGroup(a)===view&&(!dueOnly||isAccountDue(a,now))&&normalize([a.pseudo,a.email,a.telephone,a.ads_power_num,a.browser].join(' ')).includes(needle))
  const collator=new Intl.Collator('fr',{numeric:true,sensitivity:'base'})
  const number=a=>a.ads_power_num?Number(a.ads_power_num):Infinity
  return selected.sort((a,b)=>{
    if(sort==='name')return collator.compare(a.pseudo||'',b.pseudo||'')
    if(sort==='adspower')return number(a)-number(b)||collator.compare(a.pseudo||'',b.pseudo||'')
    if(sort==='newest')return (Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0)
    return Number(isAccountDue(b,now))-Number(isAccountDue(a,now))||(accountReminder(a,now)?.dueAt||Date.parse(a.creation_next_at)||Infinity)-(accountReminder(b,now)?.dueAt||Date.parse(b.creation_next_at)||Infinity)||collator.compare(a.pseudo||'',b.pseudo||'')
  })
}

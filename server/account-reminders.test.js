import test from 'node:test'
import assert from 'node:assert/strict'
import {accountReminder,accountGroup,isAccountDue,selectAccounts} from '../src/lib/accountOverview.js'
const start='2026-11-02T14:00:00.000Z',now=Date.parse(start)
test('five days for blocked accounts, two days for ready accounts, no inferred unblock',()=>{
 const blocked={statut:'suspendu',blocked_at:start},ready={statut:'actif',creation_stage:'ready',ready_at:start}
 assert.equal(accountReminder(blocked,now).label,'5j 0h 0min')
 assert.equal(accountReminder(ready,now).label,'2j 0h 0min')
 assert.equal(accountReminder(blocked,now+5*86400000).label,'Réponse à vérifier')
 assert.equal(accountGroup(blocked),'blocked')
 assert.equal(accountReminder(ready,now+2*86400000).label,'Mot de passe à changer')
 assert.ok(isAccountDue(ready,now+2*86400000))
 assert.equal(accountReminder({...ready,password_changed_at:start},now+3*86400000).done,true)
 assert.equal(isAccountDue({...ready,password_changed_at:start},now+3*86400000),false)
})
test('legacy dates are not invented; archived/deleted accounts have no reminder',()=>{
 assert.ok(accountReminder({statut:'suspendu'},now).missing)
 assert.equal(accountReminder({statut:'suspendu',is_shadowbanned:true},now),null)
 assert.equal(accountReminder({creation_stage:'ready',deleted_at:start},now),null)
 const rows=selectAccounts([{pseudo:'New',statut:'suspendu',blocked_at:start},{pseudo:'Old',statut:'suspendu',blocked_at:new Date(now-6*86400000).toISOString()}],{view:'blocked',now})
 assert.equal(rows[0].pseudo,'Old')
})
test('compte bloqué : « Toujours bloqué » repousse, la date de Vinted compte, un ban définitif ancien se tait',()=>{
 const day=86400000,at=n=>new Date(now+n*day).toISOString()
 assert.ok(isAccountDue({statut:'banni_def',blocked_at:at(-6)},now),'réponse à la demande encore à lire')
 const old=accountReminder({statut:'banni_def',blocked_at:at(-31)},now);assert.equal(old.done,true);assert.equal(isAccountDue({statut:'banni_def',blocked_at:at(-31)},now),false)
 assert.equal(isAccountDue({statut:'suspendu',creation_stage:'blocked',blocked_at:at(-40),creation_next_at:at(5)},now),false)
 assert.equal(accountReminder({statut:'suspendu',creation_stage:'blocked',blocked_at:at(-40),creation_next_at:at(-1)},now).label,'Compte à revérifier')
 const end={statut:'banni_temp',blocked_at:at(-6),deban_at:at(3)}
 assert.deepEqual([accountReminder(end,now).kind,accountReminder(end,now).label],['unban','3j 0h 0min']);assert.equal(isAccountDue(end,now+4*day),true)
 assert.equal(accountReminder({...end,creation_stage:'blocked',creation_next_at:at(9)},now).label,'9j 0h 0min')
 assert.equal(accountReminder({statut:'suspendu',creation_stage:'post1',blocked_at:at(0),creation_next_at:at(-1)},now).label,'5j 0h 0min','vieille échéance d’annonce : ignorée')
 assert.equal(accountReminder({creation_stage:'ready',ready_at:at(0),creation_next_at:at(-9)},now).kind,'password')
})

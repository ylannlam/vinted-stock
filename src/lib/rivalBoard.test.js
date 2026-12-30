import test from 'node:test'
import assert from 'node:assert/strict'
import {accountOf,board,daysOnline,firstStage,gainOf,kindOf,slow,stageAccounts,stageNames,stageOf,stages} from './rivalBoard.js'

const now=Date.parse('2026-12-30T12:00:00Z'),at=h=>new Date(now+h*3600000).toISOString()
let n=0
// Une annonce faite à partir d'une vente : brouillon complet, avec ses 3 photos, sauf indication contraire.
const one=(more={},drop={})=>({id:'a'+(++n),state:'draft',count:3,ready:true,missing:[],updated_at:at(-1),fields:{title:'Annonce '+n,price:'30',drop:{sale:String(n),kind:'articles',...drop}},...more})
const plan=(account,hours,more={})=>({plan:{account,at:at(hours),...more}})

test('étapes : chaque annonce est à une seule étape, dans l’ordre de son parcours',()=>{
  assert.deepEqual(stages.map(s=>stageNames[s]),['À faire','En préparation','Programmées','En ligne','Vendues'])
  // Brouillon prêt sans compte : à programmer. Avec son compte et son heure : il part seul.
  assert.equal(stageOf(one()),'todo');assert.equal(stageOf(one({},plan('c1',2))),'making')
  // Départ annulé (place prise, refus net de Scalency, retrait de la file) : un geste est attendu.
  assert.equal(stageOf(one({},plan('c1',2,{stopped:'Ce compte a déjà toutes ses annonces du jour.'}))),'todo')
  // Réparti mais incomplet : il ne partira pas tout seul.
  assert.equal(stageOf(one({ready:false,missing:['Couleur']},plan('c1',2))),'todo')
  // Photos : rien de lancé, en cours, à relancer, déposées mais pas encore relues.
  assert.equal(stageOf(one({count:0,ready:false})),'todo')
  assert.equal(stageOf(one({count:0,ready:false}),{by:'muse',photos:{1:'a'},at:now},null,now),'making')
  assert.equal(stageOf(one({count:0,ready:false}),{by:'muse',failed:'Muse n’a pas répondu.',at:now},null,now),'todo')
  assert.equal(stageOf(one({count:0,ready:false}),{token:'t',at:now},{state:'sent'},now),'making')
  assert.equal(stageOf(one({count:0,ready:false}),{token:'t',at:now},{state:'generated'},now),'todo','ChatGPT a fini sans dépôt : à récupérer')
  assert.equal(stageOf(one({count:0,ready:false},plan('c1',2)),{token:'t',at:now,deposited:now},null,now),'making')
  // Photos refaites sur une annonce répartie : elle attend leur arrivée, puis part.
  assert.equal(stageOf(one({},plan('c1',2)),{token:'t',at:now},{state:'running'},now),'making')
  // Partie : en file, en ligne, vendue. Envoi sans reçu de Scalency ou refus après l'envoi : à faire.
  assert.equal(stageOf(one({state:'scheduled'})),'queued');assert.equal(stageOf(one({state:'preparing'})),'queued')
  assert.equal(stageOf(one({state:'scheduled',lost:true})),'todo','en file sur un compte bloqué : elle demande un geste')
  assert.equal(stageOf(one({state:'preparing',checkable:true})),'todo');assert.equal(stageOf(one({state:'attention'})),'todo')
  assert.equal(stageOf(one({state:'published'})),'online');assert.equal(stageOf(one({state:'published',sold:true})),'sold')
})

test('tableau : comptes par étape, un seul genre à la fois, et le plus pressant en haut',()=>{
  const list=[
    one({state:'scheduled',scheduled_at:at(5),fields:{title:'tard',price:'30',account_id:'c2',drop:{sale:'1'}}}),
    one({state:'scheduled',scheduled_at:at(1),fields:{title:'tôt',price:'30',account_id:'c1',drop:{sale:'2',kind:'articles'}}}),
    one({fields:{title:'part à 16 h',price:'30',drop:{sale:'3',kind:'articles',...plan('c1',4)}}}),
    one({fields:{title:'part à 14 h',price:'30',drop:{sale:'4',kind:'articles',...plan('c2',2)}}}),
    one({state:'published',published_at:at(-48),fields:{title:'ancienne',price:'30',account_id:'c1',drop:{sale:'5',kind:'articles'}}}),
    one({state:'published',published_at:at(-2),fields:{title:'récente',price:'30',account_id:'c1',drop:{sale:'6',kind:'articles'}}}),
    one({state:'published',sold:true,published_at:at(-30),fields:{title:'vendue',price:'30',account_id:'c1',drop:{sale:'7',kind:'articles'}}}),
    // À faire, dans le désordre : à programmer, à compléter, sans photos, départ annulé, refusée après l'envoi.
    one({updated_at:at(-5),fields:{title:'à programmer',price:'30',drop:{sale:'8',kind:'articles'}}}),
    one({ready:false,missing:['Couleur'],fields:{title:'à compléter',price:'30',drop:{sale:'9',kind:'articles'}}}),
    one({count:0,ready:false,fields:{title:'sans photos',price:'30',drop:{sale:'10',kind:'articles'}}}),
    one({fields:{title:'départ annulé',price:'30',drop:{sale:'11',kind:'articles',...plan('c1',1,{stopped:'Refusée.'})}}}),
    one({state:'attention',fields:{title:'refusée',price:'30',account_id:'c1',drop:{sale:'12',kind:'articles'}}}),
    // Un vêtement, et un article réel (sans vente d'origine) : ni l'un ni l'autre ne compte côté Articles.
    one({fields:{title:'robe',price:'22',drop:{sale:'13',kind:'clothes'}}}),
    {id:'reel',state:'published',fields:{title:'article réel',price:'12',real:true}},null]
  const made=board(list,{jobs:{},states:{}},'articles',now),names=s=>made.rows[s].map(a=>a.fields.title)
  assert.deepEqual(made.counts,{todo:5,making:2,queued:2,online:2,sold:1});assert.equal(made.total,12)
  assert.deepEqual(names('todo'),['refusée','départ annulé','sans photos','à compléter','à programmer'])
  assert.deepEqual(names('making'),['part à 14 h','part à 16 h']);assert.deepEqual(names('queued'),['tôt','tard'])
  assert.deepEqual(names('online'),['récente','ancienne']);assert.deepEqual(names('sold'),['vendue'])
  // Une annonce d'avant les deux côtés, sans genre, compte avec les articles.
  assert.equal(kindOf(list[0]),'articles')
  const clothes=board(list,null,'clothes',now);assert.equal(clothes.total,1);assert.deepEqual(clothes.rows.todo.map(a=>a.fields.title),['robe'])
  assert.equal(board(null,null).total,0);assert.equal(board(undefined,undefined,'clothes').counts.todo,0)
  // Les photos en cours déplacent l'annonce : « sans photos » passe en préparation.
  const busy=board(list,{jobs:{[list[9].id]:{by:'muse',at:now}},states:{}},'articles',now)
  assert.deepEqual([busy.counts.todo,busy.counts.making],[4,3])
})

test('étape ouverte au départ : la première qui n’est pas vide, dans l’ordre du parcours',()=>{
  const counts=(todo,making,queued,online,sold)=>({todo,making,queued,online,sold})
  assert.equal(firstStage(counts(2,5,9,1,1)),'todo');assert.equal(firstStage(counts(0,5,9,1,1)),'making')
  assert.equal(firstStage(counts(0,0,0,0,3)),'sold');assert.equal(firstStage(counts(0,0,0,0,0)),'todo')
})

test('compte d’une annonce : celui où elle est partie, sinon celui de sa répartition ; filtre par compte',()=>{
  assert.equal(accountOf(one()),null)
  assert.deepEqual(accountOf(one({plan_login:'clea'},plan('c1',2))),{id:'c1',login:'clea'})
  assert.deepEqual(accountOf(one({},plan('c1',2))),{id:'c1',login:'c1'},'compte délié : son identifiant')
  assert.deepEqual(accountOf(one({state:'scheduled',login:'fleur',fields:{account_id:'c2',drop:{sale:'1'}}})),{id:'c2',login:'fleur'})
  // Le compte de la répartition ne compte plus une fois l'annonce partie.
  assert.deepEqual(accountOf(one({state:'published',login:'fleur',fields:{account_id:'c2',drop:{sale:'1',...plan('c1',2)}}})),{id:'c2',login:'fleur'})
  assert.equal(accountOf(one({state:'attention',fields:{drop:{sale:'1'}}})),null)
  const list=[one({plan_login:'zoe'},plan('c3',1)),one({plan_login:'clea'},plan('c1',1)),one({plan_login:'clea'},plan('c1',2)),one({plan_login:'ana'},plan('c2',1)),one()]
  assert.deepEqual(stageAccounts(list),[{id:'c1',login:'clea',n:2},{id:'c2',login:'ana',n:1},{id:'c3',login:'zoe',n:1}])
  assert.deepEqual(stageAccounts([]),[])
})

test('marge et ancienneté : marge quand le prix d’achat est connu ; dix jours sans vente, elle traîne',()=>{
  assert.equal(gainOf(one({},{cost:8.47})),21.53);assert.equal(gainOf(one()),null);assert.equal(gainOf(one({},{cost:0})),null)
  assert.equal(gainOf({fields:{price:'',drop:{cost:5}}}),null)
  const online=days=>one({state:'published',published_at:new Date(now-days*86400000).toISOString()})
  assert.equal(daysOnline(online(3),now),3);assert.equal(daysOnline(one({state:'published',published_at:at(5)}),now),0)
  assert.deepEqual([9,10,25].map(d=>slow(online(d),now)),[false,true,true])
  assert.equal(slow({...online(25),sold:true},now),false,'vendue : elle ne traîne pas');assert.equal(slow(one({published_at:at(-999)}),now),false)
})

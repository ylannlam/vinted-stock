import test from 'node:test'
import assert from 'node:assert/strict'
import {crowdedAccounts,goodLine,hiddenRows,hiddenScore,sortHidden} from './hiddenListings.js'

const ad=(id,views,favourites,more={})=>({id:String(id),title:'Robe '+id,account:'lea',accountId:'a1',status:'en ligne',photo:'https://images1.vinted.net/t/'+id+'.webp',price:20,views,favourites,...more})
const hiddenCase=(id,item,more={})=>({id,status:'to_validate',account:'lea',item:String(item),title:'Titre Scalency',reason:'motif non précisé',note:'Masquée par Vinted.',created:'2026-12-20T10:00:00.000Z',updated:'2026-12-21T10:00:00.000Z',...more})
// Vingt annonces en ligne ordinaires (score 4 à 23) et quelques annonces masquées plus ou moins regardées.
const board={groups:[{sku:'sz1',listings:[...Array.from({length:20},(_,k)=>ad(100+k,k+4,0)),ad(1,300,40),ad(2,6,1),ad(3,90,0),ad(4,500,80,{status:'vendue'}),ad(5,10,2,{status:'inactive'})]}]}

test('un favori compte comme trois vues ; « bonnes stats » = le quart du haut des annonces en ligne, jamais moins de 15',()=>{
  assert.equal(hiddenScore({views:10,favourites:5}),25);assert.equal(hiddenScore({}),0)
  assert.equal(goodLine([]),15,'sans annonce en ligne, le plancher')
  assert.equal(goodLine([ad(1,2,0),ad(2,3,0)]),15,'des annonces peu vues ne font pas baisser le seuil')
  assert.equal(goodLine(board.groups[0].listings),19,'la vendue et l’inactive ne comptent pas dans le seuil')
})
test('les cas de Scalency reçoivent les vues, favoris et photo du Dressing ; la bonne annonce est proposée',()=>{
  const rows=hiddenRows([hiddenCase(31,1),hiddenCase(32,2),hiddenCase(33,3),hiddenCase(34,4),hiddenCase(35,999)],board)
  const [best,weak,viewed,sold,unknown]=rows
  assert.deepEqual([best.case,best.title,best.views,best.favourites,best.score,best.sku],[31,'Robe 1',300,40,420,'sz1'])
  assert.equal(best.good,true);assert.equal(weak.good,false);assert.equal(viewed.good,true,'beaucoup de vues suffisent')
  assert.deepEqual([sold.gone,sold.canUnmask,sold.good],['Vendue entre-temps',false,false],'une annonce vendue n’est jamais proposée')
  assert.deepEqual([unknown.title,unknown.views,unknown.score,unknown.canUnmask],['Titre Scalency',null,0,true],'annonce absente du Dressing : affichée sans stats')
})
test('seuls les cas à décider ou en échec ont le bouton ; un état inconnu est classé',()=>{
  const states=Object.fromEntries(['to_validate','failed','new','waiting_agent','done','ignored','no_match','autre'].map((status,k)=>[status,hiddenRows([hiddenCase(k+1,1,{status})],board)[0]]))
  assert.deepEqual(Object.values(states).map(r=>r.state),['open','failed','queued','queued','done','other','other','other'])
  assert.deepEqual(Object.values(states).map(r=>r.canUnmask),[true,true,false,false,false,false,false,false])
  assert.equal(states.done.good,false,'une annonce déjà traitée n’est plus proposée')
})
test('tri : meilleures stats d’abord, ou favoris, vues, date de masquage',()=>{
  const rows=hiddenRows([hiddenCase(1,2,{created:'2026-12-24T10:00:00.000Z'}),hiddenCase(2,3),hiddenCase(3,1),hiddenCase(4,5)],board)
  const order=sort=>sortHidden(rows,sort).map(r=>r.id)
  assert.deepEqual(order('best'),['1','3','5','2']);assert.deepEqual(order('likes'),['1','5','2','3'])
  assert.deepEqual(order('views'),['1','3','5','2']);assert.deepEqual(order('recent')[0],'2')
  assert.deepEqual(rows.map(r=>r.id),['2','3','1','5'],'la liste d’origine n’est pas modifiée')
})
test('27/12/2026 : plusieurs tris cochés ensemble, pour démasquer d’abord les annonces récentes qui marchaient',()=>{
  const day=n=>new Date(Date.parse('2026-12-01T00:00:00Z')+n*86400000).toISOString()
  const listings=[
    ad(11,900,120,{published:day(1)}),            // très regardée, mais ancienne
    ad(12,400,60,{published:day(20)}),            // récente et bien regardée
    ad(13,5,0,{published:day(25)}),               // la plus récente, personne ne la regarde
    ad(14,300,50,{age:10,seen:day(26)}),          // sans date de publication : calculée, le 16
    ad(15,2,0)]                                   // sans date du tout
  const rows=hiddenRows([11,12,13,14,15].map((item,k)=>hiddenCase(k+1,item,{created:day(26-k)})),{groups:[{sku:'s',listings}]})
  const order=sort=>sortHidden(rows,sort).map(r=>r.id).join(' ')
  assert.deepEqual(rows.map(r=>r.published),[day(1),day(20),day(25),day(16),null])
  assert.equal(order('published'),'13 12 14 11 15');assert.equal(order(['published']),'13 12 14 11 15')
  assert.equal(order(['likes']),'11 12 14 13 15');assert.equal(order([]),order('best'));assert.equal(order('inconnu'),order('best'))
  // Publiées récemment + favoris + vues. Places : 11 = 3+0+0, 12 = 1+1+1, 13 = 0+3+3, 14 = 2+2+2, 15 = 4+3+4.
  // 11 et 12 à égalité (3) : la mieux regardée d'abord ; puis 13 et 14 (6), pareil.
  assert.equal(order(['published','likes','views']),'11 12 14 13 15')
  // Publiées récemment + favoris : 11 = 3+0, 12 = 1+1, 13 = 0+3, 14 = 2+2, 15 = 4+3 → la récente bien aimée passe devant.
  assert.equal(order(['published','likes']),'12 11 13 14 15')
  assert.equal(order(['likes','published']),'12 11 13 14 15','l’ordre des coches ne change rien')
})
test('beaucoup d’annonces masquées sur un compte : le compte est signalé',()=>{
  const cases=[...Array.from({length:12},(_,k)=>hiddenCase(k+1,2000+k,{account:'clara'})),hiddenCase(50,1),hiddenCase(51,2,{account:'clara',status:'done'})]
  assert.deepEqual(crowdedAccounts(hiddenRows(cases,board)),[{account:'clara',count:12}],'les cas déjà traités ne comptent pas')
  assert.deepEqual(crowdedAccounts(hiddenRows(cases.slice(0,9),board)),[])
})

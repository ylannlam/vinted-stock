import test from 'node:test'
import assert from 'node:assert/strict'
import {inFilter,itemFor,itemLine,orderLabel,orderLink,ordersLine,orderTotal,parcelLine} from './temuOrders.js'

const when=t=>'le-'+t,day=t=>'jour-'+t
test('commandes Temu : pastille de l’état, lien vers la commande, ligne d’un article et de son annonce',()=>{
  assert.deepEqual(orderLabel('shipped'),{text:'En route',tone:'transit'});assert.deepEqual(orderLabel('delivered'),{text:'Livrée',tone:'arrived'})
  assert.deepEqual(orderLabel('inconnu'),{text:'En préparation chez Temu',tone:'wait'})
  assert.equal(orderLink('PO-211-10000000000000001'),'https://www.temu.com/bgt_order_detail.html?parent_order_sn=PO-211-10000000000000001')
  assert.equal(orderTotal({total:38.1}),'38,10 €');assert.equal(orderTotal({total:null}),'')
  assert.equal(itemLine({qty:2,price:19.05,spec:'Noir'}),'2 × 19,05 € · Noir');assert.equal(itemLine({qty:1,price:null,spec:''}),'prix non lu')
  assert.equal(itemFor({for:[{sku:'TEMU-AAAA111100',title:'Lampe'},{sku:'TEMU-BBBB222200',title:''}]}),'TEMU-AAAA111100 « Lampe », TEMU-BBBB222200');assert.equal(itemFor({}),'')
})
test('commandes Temu : un colis dit son transporteur, son suivi, s’il est livré ou quand il est attendu',()=>{
  assert.equal(parcelLine({no:1,carrier:'Colissimo',tracking:'6A1',delivered:true,delivered_at:'d'},day),'Colis 1 · Colissimo · suivi 6A1 · livré le jour-d')
  assert.equal(parcelLine({no:2,carrier:'',tracking:'',delivered:false,eta_from:'a',eta_to:'b'},day),'Colis 2 · arrivée prévue entre le jour-a et le jour-b')
  assert.equal(parcelLine({no:null,carrier:'DPD',tracking:'',delivered:false,eta_to:'b'},day),'Colis · DPD · arrivée prévue avant le jour-b')
  assert.equal(parcelLine({no:1,delivered:false,status_text:'En Transit'},day),'Colis 1 · en transit');assert.equal(parcelLine({no:1,delivered:true},day),'Colis 1 · livré')
})
test('commandes Temu : la ligne d’état dit ce que fait le robot et quoi faire quand Temu demande une connexion',()=>{
  assert.equal(ordersLine(null,when),'')
  assert.match(ordersLine({on:false},when),/éteint/)
  assert.match(ordersLine({on:true,waiting:'login'},when),/connecte-toi dans la fenêtre Temu qu’il a ouverte/)
  assert.match(ordersLine({on:true,waiting:'check'},when),/Le robot n’y touche pas/)
  assert.match(ordersLine({on:true,paused_until:'p',reason:'login'},when),/en pause\. Nouvel essai le le-p\. Pour débloquer plus tôt, clique sur « Relire maintenant »/)
  assert.match(ordersLine({on:true,paused_until:'p',reason:'human_check'},when),/vérification au robot, qui n’y touche pas.*Nouvel essai le le-p\./)
  assert.match(ordersLine({on:true,read_at:null},when),/n’a pas encore lu tes commandes Temu/)
  assert.equal(ordersLine({on:true,read_at:'r',next_at:'n',last:{orders:12,fresh:3,moved:1}},when),'Dernière lecture le le-r : 12 commandes lues, dont 3 nouvelles, 1 a changé d’état. Prochaine lecture le le-n.')
  assert.equal(ordersLine({on:true,read_at:'r',last:{orders:0}},when),'Dernière lecture le le-r : aucune commande sur Temu.')
  // Premier jour suivi : le site le dit, et ne redonne pas le compte d'une lecture faite avant.
  assert.equal(ordersLine({on:true,read_at:'r',last:{orders:0},since:'2026-12-31'},when),'Dernière lecture le le-r : aucune commande depuis le 31 décembre.')
  assert.equal(ordersLine({on:true,read_at:'r',last:null,since:'2026-12-31',next_at:'n'},when),'Dernière lecture le le-r : les commandes passées avant le 31 décembre ne sont pas suivies. Prochaine lecture le le-n.')
  assert.match(ordersLine({on:true,unreadable:true,read_at:'r'},when),/n’arrive pas à lire.*Dernière lecture réussie le le-r\./)
})
test('commandes Temu : les filtres',()=>{
  const o=state=>({state})
  assert.deepEqual(['all','processing','shipped','delivered','other'].map(f=>inFilter(o('shipped'),f)),[true,false,true,false,false])
  assert.deepEqual(['refunded','cancelled','returned','unpaid'].map(s=>inFilter(o(s),'other')),[true,true,true,true]);assert.equal(inFilter(o('delivered'),'other'),false)
})

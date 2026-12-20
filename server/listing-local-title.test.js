import test from 'node:test'
import assert from 'node:assert/strict'
import {generateListingText} from './listing-studio-core.js'
import {listingColors} from '../src/lib/scalencyQuick.js'
import {listingFacts} from '../src/lib/library.js'

const write=(title,color='',{size='L',url='',fields={},batch}={})=>generateListingText({fields:{title:'',size_text:size,...fields},...(batch?{payload:{batch}}:{})},[],[],listingColors,
  {quick:true,shein:listingFacts({title,color,supplier_url:url},size)})

// Supplier titles read in the real catalogue on 20/12/2026.
const real=[
  ["Elenzga Robe d'été à encolure en V croisée avec taille cintrée et appliqués floraux 3D, robe élégante à ligne A plissée, vert olive",'Vert sapin','Robe évasée plissée cintrée vert sapin à col en V croisé et fleurs 3D taille L'],
  ["Firerie Nouvelle robe style or plissée/asymétrique à ourlet plissé, robe à une épaule dorée, robe de demoiselle d'honneur pour mariage, convient pour vacances à la plage, garden party",'','Robe de cérémonie asymétrique plissée dorée à une épaule pour mariage taille L'],
  ['Skyraze Robe midi bordeaux à bretelles fines, taille en dentelle à volants, style vintage élégant, pour rendez-vous galant, été, tenues de festival pour femmes, soirée','Rouge foncé','Robe de soirée midi bordeaux à fines bretelles et volants en dentelle taille L'],
  ['Elenzga Robe élégante et romantique à col ras-du-cou sans manches en maille avec nœud papillon à la taille et coupe évasée. Convient pour les mariages, les fêtes et les réunions.','Rouge foncé','Robe de cérémonie évasée rouge foncé à col ras du cou pour mariage taille L'],
  ['Skyraze Robe mi-longue élégante pour femme avec épaules dénudées, broderie florale et volants à la taille, pour soirée','Vert','Robe de soirée midi verte à épaules dénudées, broderies et volants taille L'],
  ['Muchica Cardigan ample asymétrique à col montant pour femmes, bleu canard, streetwear décontracté','Vert menthe','Cardigan asymétrique ample streetwear vert menthe à col montant taille L'],
]
test('les titres reprennent les détails de la fiche SHEIN, sans marque ni formule, dans les 100 caractères',()=>{
  for(const [source,color,expected] of real){
    const {title}=write(source,color)
    assert.equal(title,expected);assert.ok(title.length<=100)
  }
})

test('un détail d’une partie ou nié ne décrit pas la robe',()=>{
  assert.doesNotMatch(write('Robe pour femme à manches évasées','Noir').title,/robe évasée/i)
  assert.doesNotMatch(write('Robe midi à manches longues','Noir').title,/midi longue|longue midi/)
  assert.doesNotMatch(write('Robe noire sans dentelle à dos lacé','Noir').title,/en dentelle/)
  assert.equal((write('Pantalon à jambes larges taille haute et taille basse','Noir').title.match(/taille /g)||[]).length,2)
  assert.doesNotMatch(write('Robe de princesse de bal, soirée, tulle','Rose').title,/de soirée/)
  assert.equal(write('Robe','').title,'Robe taille L','rien n’est inventé quand la fiche ne dit rien')
})

test('la couleur du modèle acheté passe avant celle du titre, jusque dans la couleur Vinted',()=>{
  const plum=write('Silquee Robe longue de soirée rose froncée','Prune')
  assert.match(plum.title,/ prune /);assert.deepEqual(plum.color_ids,[6])
  assert.match(write('Robe longue violette','Rouge').title,/rouge/)
  // Colour chosen from the photo, unnamed by the supplier.
  assert.match(write('Robe à col carré, manches bouffantes','',{fields:{color_ids:[10]}}).title,/^Robe verte à col carré/)
})

test('le lien SHEIN complète un titre pauvre',()=>{
  assert.match(write('Robe pour femmes','Rouge',{url:'https://fr.shein.com/Off-Shoulder-Ruffle-Long-Sleeve-Formal-Dress-p-123.html'}).title,
    /^Robe de soirée .*rouge .*épaules dénudées, manches longues et volants/)
})

test('un titre écrit à la main est gardé ; un titre écrit par le site est refait',()=>{
  const source=real[0][0],auto=write(source,'Vert sapin')
  assert.equal(auto.writing.title,auto.title)
  const typed=write(source,'Vert sapin',{fields:{title:'Ma robe préférée taille L'},batch:{writing:auto.writing}})
  assert.equal(typed.title,'Ma robe préférée taille L');assert.equal(typed.writing.title,undefined)
  assert.equal(write(source,'Vert sapin',{fields:{title:typed.title},batch:{writing:typed.writing}}).title,typed.title)
  const old={local:true,title:'Robe plissée verte taille L'}
  assert.equal(write(source,'Vert sapin',{fields:{title:old.title},batch:{writing:old}}).title,auto.title)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {hasSizeMeasures,quickIssues,MISSING_MEASURES} from './scalencyQuick.js'

test('les mesures doivent être celles de la taille de l’annonce',()=>{
  const block='Jolie robe.\n\nTaille : L | État : Très bon état | Mesures : voir ci-dessous\nMesures (taille L) :\n– Poitrine : 92 cm\n– Longueur : 120 cm\n\n#robe'
  assert.equal(hasSizeMeasures(block,'L'),true)
  assert.equal(hasSizeMeasures(block,'M'),false,'mesures d’une autre taille refusées')
  assert.equal(hasSizeMeasures('Taille : M | État : Neuf | Mesures : Poitrine 88 cm, Longueur 118 cm','M'),true)
  assert.equal(hasSizeMeasures('Taille : M | État : Neuf | Mesures : sur demande','M'),false)
  assert.equal(hasSizeMeasures('Taille : M | État : Neuf','M'),false)
  assert.equal(hasSizeMeasures('Mesures (taille S) :\n– Poitrine : 80-84 cm','s'),true)
  assert.equal(hasSizeMeasures('',''),false)
})
test('une fiche sans mesures reste à vérifier',()=>{
  const fields={account_id:'a',price:12,title:'Robe',description:'Taille : L | État : Neuf | Mesures : sur demande',size_text:'L'}
  assert.ok(quickIssues(fields,{}).includes(MISSING_MEASURES))
  assert.ok(!quickIssues({...fields,description:'Taille : L | État : Neuf | Mesures : Poitrine 92 cm'},{}).includes(MISSING_MEASURES))
})

test('cas relevés à la relecture',()=>{
  // Taille entre parenthèses écrite par withMeasures.
  assert.equal(hasSizeMeasures('Mesures (taille L (FR 40)) :\n– Poitrine : 92 cm','L (FR 40)'),true)
  // Pouces écrits en toutes lettres.
  assert.equal(hasSizeMeasures('Taille : M | État : Neuf | Mesures : Poitrine 32-34 inch','M'),true)
  // Bloc sans taille : seulement si la ligne Taille est la bonne.
  assert.equal(hasSizeMeasures('Taille : M | État : Neuf | Mesures : voir ci-dessous\nMesures :\n– Poitrine : 88 cm','L'),false)
  assert.equal(hasSizeMeasures('Taille : L | État : Neuf | Mesures : voir ci-dessous\nMesures :\n– Poitrine : 88 cm','L'),true)
  assert.equal(hasSizeMeasures('Mesures :\n– Poitrine : 88 cm','L'),false)
  // Mesures du mannequin ou du corps : refusées.
  assert.equal(hasSizeMeasures('Mesures (taille L) :\n– Mannequin : 170 cm','L'),false)
  // Pas de taille : jamais prête.
  assert.equal(hasSizeMeasures('Mesures (taille L) :\n– Poitrine : 92 cm',''),false)
})

test('deuxième relecture : taille Vinted, mannequin, colis, autre taille',async()=>{
  const {vintedSizeMatches}=await import('./sizeMeasures.js')
  const sizes=[{id:1,title:'S / 36 / 8'},{id:2,title:'M / 38 / 10'}]
  assert.equal(vintedSizeMatches(sizes,2,'M'),true)
  assert.equal(vintedSizeMatches(sizes,2,'M (FR 38)'),true)
  assert.equal(vintedSizeMatches(sizes,1,'M'),false)
  assert.equal(hasSizeMeasures('Taille : L | État : Neuf | Mesures : Mannequin 170,5 cm','L'),false)
  assert.equal(hasSizeMeasures('Taille : L | État : Neuf | Mesures : Colis 30 cm','L'),false)
  assert.equal(hasSizeMeasures('Taille : L | État : Neuf | Mesures : Poitrine taille M 82 cm','L'),false)
  assert.equal(hasSizeMeasures('Taille : L | État : Neuf | Mesures : Poitrine 92,5 cm, Longueur 120 cm','L'),true)
})
test('un bloc écrit à la main reste pour le même article, disparaît pour un autre',async()=>{
  const {syncDraftMeasures}=await import('./vintedSeo.js')
  const description='Robe.\n\nTaille : L | État : Neuf\nMesures :\n– Poitrine : 88 cm'
  assert.deepEqual(syncDraftMeasures({description},{size:'L',measures:[]}),{})
  assert.doesNotMatch(syncDraftMeasures({description},{size:'L',measures:[]},{sameArticle:false}).description,/88 cm/)
})

test('la taille Vinted XXL convient à un article noté 48 (2XL)',async()=>{
  const {vintedSizeMatches}=await import('./sizeMeasures.js')
  const sizes=[{id:1,title:'XL'},{id:2,title:'XXL'}]
  assert.equal(vintedSizeMatches(sizes,2,'48 (2XL)'),true)
  assert.equal(vintedSizeMatches(sizes,1,'48 (2XL)'),false)
})

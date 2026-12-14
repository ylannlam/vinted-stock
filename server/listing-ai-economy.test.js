import test from 'node:test'
import assert from 'node:assert/strict'
import {generateListingText} from './listing-studio-core.js'
import {listingColors} from '../src/lib/scalencyQuick.js'

test('130 annonces neuves et leurs relances génèrent zéro requête, zéro jeton et aucun transfert photo',async t=>{
  let calls=0
  const forbidden=()=>{calls++;throw Error('Connexion inattendue')}
  t.mock.method(globalThis,'fetch',forbidden)
  for(let i=0;i<130;i++){
    const size=i%2?'XL':'S',value=i%2?'96 cm':'82 cm'
    const row={fields:{sku:'SZ'+i,size_text:size,seo_condition:'Neuf'},photos:[{path:'face'},{path:'dos'}]}
    const shein={title:'SHEIN Belle Robe de bal en dentelle',color:'Bordeaux',size,measures:[{name:'Buste',value}],details:[]}
    const options={quick:true,shein,db:{from:forbidden},fetcher:forbidden}
    const result=generateListingText(row,forbidden,[],listingColors,options)
    assert.equal(result.catalog_id,1777);assert.equal(result.writing.input+result.writing.output,0)
    assert.equal(result.ai_model,null);assert.equal(result.description.match(/#/g).length,16)
    assert.ok(result.description.includes(value));assert.ok(result.title.endsWith('taille '+size))
    assert.doesNotMatch(result.title+' '+result.description,/SHEIN|SZ\d/i)
    assert.deepEqual(generateListingText(row,forbidden,[],listingColors,options),result)
  }
  assert.equal(calls,0)
})

test('une photo seule produit un brouillon à compléter sans inventer taille, couleur ni catégorie',()=>{
  const result=generateListingText({fields:{}},()=>{throw Error('photo lue')},[],listingColors,{quick:true})
  assert.equal(result.catalog_id,null);assert.deepEqual(result.color_ids,[])
  assert.match(result.review_notes,/confirmer/);assert.doesNotMatch(result.description,/Taille : M\b/)
})

test('les renseignements de la taille voisine et les dimensions du mannequin ne passent pas dans la bio',()=>{
  const result=generateListingText({fields:{title:'Body noir',size_text:'XL'}},[],[],listingColors,{
    quick:true,shein:{title:'Body noir',size:'S',measures:[{name:'Buste',value:'81 cm'}]}})
  assert.doesNotMatch(result.description,/81 cm/);assert.equal(result.catalog_id,1835)
})

test('un titre de secours ne peut pas classer une robe en articles pour bébé',()=>{
  const baby={id:345,title:'Autres articles pour bébé et enfant'}
  const fields={title:'Article taille L',size_text:'L',catalog_id:baby.id}
  const row={fields,payload:{batch:{writing:{local:true}}}}
  const blank=generateListingText(row,[],[baby],listingColors,{quick:true})
  assert.equal(blank.catalog_id,null)
  const result=generateListingText(row,[],[baby],listingColors,{quick:true,shein:{title:'Robe longue lavande',color:'Code 01',size:'L'}})
  assert.match(result.title,/robe longue lilas/i);assert.equal(result.catalog_id,1778);assert.deepEqual(result.color_ids,[25])
})

test('14/12/2026 : pantalon à jambes larges, cardigan et veste typée trouvent leur catégorie Vinted femme',async()=>{
  const {womensClothingCatalog}=await import('./womens-clothing-catalog.js')
  const cases=[['SHEIN EZwear Pantalon à jambe large taille haute',1071],['Wide Leg Pants High Waist',1071],['Cardigan en maille côtelé',194],
    ['Gilet long boutonné',194],['Veste en jean oversize',1079],['Blouson aviateur zippé',1078],['Veste courte',null],['Robe cardigan longue',1778]]
  for(const [title,expected] of cases){
    const result=generateListingText({fields:{title,size_text:'M'}},[],womensClothingCatalog,listingColors,{shein:{title,size:'M'}})
    assert.equal(result.catalog_id,expected,title)
  }
  const quick=generateListingText({fields:{title:'Cardigan noir',size_text:'S'}},[],[],listingColors,{quick:true,shein:{title:'Cardigan noir',size:'S'}})
  assert.equal(quick.catalog_id,194)
})

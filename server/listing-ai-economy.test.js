import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {generateListingText,CLAUDE_LISTING_MODEL} from './listing-studio-core.js'
import {listingAiDb} from './test-support/listing-ai-db.js'
import {readAiControls,saveAiControls,reserveAiCall} from './listing-ai-store.js'
import {listingColors} from '../src/lib/scalencyQuick.js'

const gemini='gemini-3.5-flash-lite'
const rates=[gemini,CLAUDE_LISTING_MODEL].map(model=>({model,input_per_million:3,output_per_million:15}))
const catalogs=[{id:1777,title:'Robes de bal'},{id:1778,title:'Robes de soirée'},{id:1835,title:'Bodies'},{id:7000,title:'Vestes en jean'},
  ...Array.from({length:6000},(_,i)=>({id:9000+i,title:'Catégorie sans rapport '+i}))]
function setup(){
  const db=listingAiDb({rates}),requests=[],loaded=[]
  async function run({id=randomUUID(),sku='ref-1',size='S',title='Robe bordeaux',sellerTitle='',cover='face',claude=true,photoCount,notes='',color='Bordeaux',fail=false}={}){
    const row={id,photos:[cover,'dos','detail','extra'].map(path=>({path})),fields:{sku,title:sellerTitle,size_text:size,notes,account_id:'vt-4'}}
    const shein={title,color,size,details:[],measures:[{name:'Buste',value:size==='S'?'82 cm':'96 cm'}],photos:['NE-JAMAIS-ENVOYER']}
    const photos=async selected=>{loaded.push(selected.map(p=>p.path));return selected.map(p=>'https://photos.invalid/'+p.path)}
    return generateListingText(row,photos,catalogs,listingColors,{db,user:randomUUID(),quick:true,shein,photoCount,token:'google',oneProviderKey:claude?'one':'',
      fetcher:async(url,request)=>{
        const body=JSON.parse(request.body),blocks=body.messages.at(-1).content,text=blocks.find(b=>b.type==='text').text
        const data=JSON.parse(text),images=blocks.filter(b=>b.type!=='text')
        const result={title,sentences:['La coupe souligne la silhouette.','Les finitions donnent du relief au vêtement.'],label_size:'',is_dress:title.startsWith('Robe'),is_ball_gown:title.includes('bal'),catalog_id:title.startsWith('Veste')?7000:null,color_ids:[23],review_notes:''}
        requests.push({url,images,data})
        assert.ok(!text.includes('NE-JAMAIS-ENVOYER')&&!text.includes('82 cm')&&!text.includes('96 cm'))
        assert.ok(Buffer.byteLength(text)<3800)
        if(fail)return Response.json({usage:{input_tokens:420,output_tokens:5},content:[]})
        return Response.json(claude?{usage:{input_tokens:420,output_tokens:85},content:[{type:'tool_use',name:'vinted_listing',input:result}]}:
          {usage:{prompt_tokens:420,completion_tokens:85},choices:[{message:{content:JSON.stringify(result)}}]})
      }})
  }
  return {db,requests,loaded,run}
}

test('dix annonces sur les deux API, mesures par taille, références communes et couverture seule',async()=>{
  const {db,requests,loaded,run}=setup()
  for(const [i,title] of ['Robe de bal','Robe de soirée','Body bordeaux','Veste en jean','Robe longue','Body noir','Robe de bal','Jupe droite','Robe courte'].entries()){
    const item=await run({sku:'article-'+i,title,claude:i%2===0})
    assert.equal(item.description.match(/#/g).length,16)
    assert.match(item.description,/82 cm/)
    assert.equal(item.catalog_id,title.startsWith('Robe')?(title.includes('bal')?1777:1778):title.startsWith('Body')?1835:title.startsWith('Veste')?7000:null)
    const call=requests.at(-1)
    assert.ok(call.data.categories.length<=(title.startsWith('Robe')?2:title.startsWith('Body')?1:12))
    assert.equal(call.images.length,1)
  }
  const reuse=await run({sku:'article-0',title:'Robe de bal',size:'XL',cover:'autre-compte',claude:false})
  assert.equal(reuse.cached,true);assert.match(reuse.description,/96 cm/);assert.doesNotMatch(reuse.description,/82 cm/);assert.match(reuse.title,/taille XL$/)
  assert.equal(requests.length,9);assert.equal(db.events.length,9);assert.equal(loaded.length,9)
})

test('relance avant et après sauvegarde, changement de couverture, de couleur et trois vues sur demande',async()=>{
  const {db,requests,loaded,run}=setup(),id=randomUUID()
  const first=await run({id})
  assert.ok((await run({id})).cached)
  assert.ok((await run({id,sellerTitle:first.title})).cached)
  assert.ok(!(await run({id,cover:'nouvelle',sellerTitle:first.title})).cached)
  await run({id,cover:'nouvelle',color:'Noir',sellerTitle:first.title})
  await run({id,cover:'nouvelle',color:'Noir',photoCount:90})
  assert.deepEqual(loaded.at(-1),['nouvelle','dos','detail'])
  assert.equal(requests.length,4)
  await saveAiControls(db,{daily_usd:0,photo_count:1})
  assert.ok((await run({id,cover:'nouvelle',color:'Noir'})).cached)
  await assert.rejects(run({sku:'hors-budget'}),/budget/)
  assert.equal(requests.length,4)
})

test('deux demandes concurrentes du même SKU produisent un seul appel',async()=>{
  const {requests,run}=setup()
  const results=await Promise.allSettled([run(),run()])
  assert.ok(results.some(r=>r.status==='fulfilled'))
  assert.equal(requests.length,1)
  assert.ok((await run()).cached)
})

test('budget commun aux fournisseurs, réservation atomique et refus du tarif inconnu',async()=>{
  const db=listingAiDb({rates})
  assert.deepEqual(await readAiControls(db),{daily_usd:null,photo_count:1})
  await saveAiControls(db,{daily_usd:0.06,photo_count:3})
  const attempts=await Promise.allSettled([gemini,CLAUDE_LISTING_MODEL].map(m=>reserveAiCall(db,m,10000,1000)))
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1)
  await attempts.find(r=>r.status==='fulfilled').value({input_tokens:100,output_tokens:20})
  await reserveAiCall(db,gemini,10000,1000)
  await assert.rejects(reserveAiCall(db,'futur-modele',100,20),/tarif/)
})

test('une réponse facturée mais invalide est comptabilisée sans bascule payante',async()=>{
  const {db,requests,run}=setup()
  await assert.rejects(run({fail:true}),/incomplète/)
  assert.equal(requests.length,1);assert.equal(db.events.length,1)
  assert.equal(db.events[0].input_tokens,420)
})

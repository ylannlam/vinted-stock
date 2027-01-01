import test from 'node:test'
import assert from 'node:assert/strict'
import {inflateSync} from 'node:zlib'
import {mkdtemp,readFile,rm,utimes,writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {createPhone,createPhoneSearch,cutScreen,fitCards,readCards,readDemand,readLink,readNodes,refused,titleStart} from './phone.mjs'
import {phoneReader} from './phone-reader.mjs'
import {phoneScript,preparePhone} from './phone-setup.mjs'

const node=(kind,id,text,desc,box)=>`<node text="${text}" resource-id="${id&&'com.x:id/'+id}" class="android.widget.${kind}" content-desc="${desc}" bounds="[${box[0]},${box[1]}][${box[2]},${box[3]}]">`
const page=(...nodes)=>'<hierarchy>'+nodes.join('</node>')+'</node></hierarchy>'
const temuCard=(x,y,title,price)=>[node('ViewGroup','goods_item_container','',title,[x,y,x+533,y+930]),node('ImageView','goods_iv','','',[x,y,x+533,y+800]),node('TextView','temu',price,'',[x+11,y+850,x+120,y+900]),node('View','temu','','Bouton Ajouter au panier',[x+394,y+830,x+533,y+930])]
const sheinCard=(x,y,title,price,from)=>[node('RelativeLayout','','','',[x,y,x+516,y+883]),node('View','shein','',title,[x,y,x+516,y+688]),...(from?[node('TextView','','Dès','',[x+16,y+778,x+60,y+814])]:[]),node('TextView','',price,'',[x+65,y+759,x+170,y+818])]
const temuPage=page(node('TextView','tv_title','Recherche d’images','',[336,63,743,179]),...temuCard(0,657,'Tapis &amp; tigres','12,51€'),...temuCard(547,657,'Tapis de chemin&#233;e','1 015,87€'))
const sheinPage=page(...sheinCard(16,530,'Sweat ailes d&apos;ange','15,90€',true),...sheinCard(548,530,'Sweat ample noir','18,88€'))
const hoodie='Sweat ailes d\'ange'

test('produits lus : photo, titre entier, prix, « dès » ; une photo presque cachée est laissée',()=>{
  assert.deepEqual(readCards('temu',readNodes(temuPage)),[{title:'Tapis & tigres',price:12.51,from:false,photo:[0,657,533,1457]},{title:'Tapis de cheminée',price:1015.87,from:false,photo:[547,657,1080,1457]}])
  assert.deepEqual(readCards('shein',readNodes(sheinPage)),[{title:hoodie,price:15.9,from:true,photo:[16,530,532,1218]},{title:'Sweat ample noir',price:18.88,from:false,photo:[548,530,1064,1218]}])
  const low=page(node('ViewGroup','goods_item_container','','Tapis bas de page',[0,2000,533,2217]),node('ImageView','goods_iv','','',[0,2000,533,2217]))
  assert.deepEqual(readCards('temu',readNodes(low)),[]);assert.deepEqual(readNodes(''),[])
})
test('bouton de panier ou d’achat : jamais sous le doigt, ni tout près',()=>{
  const nodes=readNodes(temuPage)
  assert.equal(refused(460,1540,nodes),true);assert.equal(refused(380,1540,nodes),true);assert.equal(refused(160,900,nodes),false)
  for(const text of ['AJOUTER AU PANIER','Acheter maintenant','Passer la commande','Panier','Paiement'])assert.equal(refused(500,2100,readNodes(page(node('Button','',text,'',[300,2050,1000,2200])))),true,text)
})
test('connexion et vérification reconnues ; un article « puzzle » ou « vérification » n’en est pas une',()=>{
  assert.equal(readDemand('com.zzkko/.LoginActivity',[]),'login');assert.equal(readDemand('com.x/.RiskVerifyActivity',[]),'check')
  assert.equal(readDemand('a/b',readNodes(page(node('TextView','','Vérification de sécurité','',[0,0,900,90])))),'check')
  assert.equal(readDemand('a/b',readNodes(page(node('EditText','','','',[0,0,900,90]),node('Button','','Se connecter','',[0,100,900,190])))),'login')
  assert.equal(readDemand('a/b',readNodes(page(...temuCard(0,657,'Je suis humain puzzle captcha','5,00€')))),null)
})
test('lien copié : seulement un lien de partage de la bonne appli, même après un long titre',()=>{
  assert.equal(readLink('temu',node('TextView','text_preview','Regarde https://share.temu.com/u8nH1ZngUMB','',[0,0,9,9])),'https://share.temu.com/u8nH1ZngUMB')
  assert.equal(readLink('shein','Sweat;https://onelink.shein.com/65/6crg?shc=2_RzjA&amp;x=1'),'https://onelink.shein.com/65/6crg?shc=2_RzjA')
  assert.equal(readLink('temu','https://onelink.shein.com/65/6crg'),'');assert.equal(readLink('temu','https://share.temu.com.pirate.example/abcd'),'')
})
const screen=(w,h,paint)=>{const raw=Buffer.alloc(16+w*h*4);raw.writeUInt32LE(w);raw.writeUInt32LE(h,4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)raw.set(paint(x,y),16+(y*w+x)*4);return raw}
test('photo découpée dans l’écran : la bonne zone, réduite, en PNG',()=>{
  const png=cutScreen(screen(400,400,(x,y)=>x>=100&&x<300&&y>=100&&y<200?[200,30,10,255]:[0,0,0,255]),[100,100,300,200],100)
  assert.equal(png.subarray(1,4).toString(),'PNG');assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[100,50])
  const data=inflateSync(png.subarray(41,41+png.readUInt32BE(33)))
  assert.equal(data.length,50*301);assert.deepEqual([...data.subarray(0,4)],[0,200,30,10]);assert.deepEqual([...data.subarray(-3)],[200,30,10])
  assert.throws(()=>cutScreen(Buffer.alloc(500),[0,0,10,10]),/illisible/)
})

// Un faux téléphone : il répond comme Temu, écran par écran, et note tout ce qu'on lui fait.
const raw=screen(1080,2280,()=>[90,90,90,255])
const homePage=page(node('ImageView','temu','','',[824,74,921,171]),node('FrameLayout','icon','','Bouton de soumission de la requête',[932,82,1051,163]))
const menu=page(node('TextView','',"Sélectionnez dans l'album",'',[300,1840,780,1910]))
const album=y=>page(node('FrameLayout','','','Photo taken on Dec 29, 2026',[0,y,354,y+354]),node('FrameLayout','','','Photo taken on Dec 28, 2026',[362,y,717,y+354]))
const sheet=page(node('TextView','temu','Copier le lien','',[0,2046,257,2089]))
const product=page(node('FrameLayout','temu','','share',[959,76,1048,165]),node('TextView','','Tapis &amp; tigres','',[32,1553,1048,1649]),node('Button','','Ajouter au panier','',[40,2060,1040,2180]))
async function fake(change={}){
  const did=[],logs=[],starts=[],s={at:'off',boot:true,left:false,reads:0,lost:0,...change}
  const top={home:'com.einnovation.temu/.Home',menu:'com.einnovation.temu/.Menu',album:'com.google/.photopicker.PhotoPickerActivity',results:'com.einnovation.temu/.R',ad:'com.einnovation.temu/.Pub',product:'com.einnovation.temu/.R',sheet:'com.einnovation.temu/.S',copied:'com.einnovation.temu/.R',login:'com.einnovation.temu/.LoginActivity'}
  const run=async args=>{
    const command=args.slice(2).join(' ');did.push(command)
    if(s.break?.(command,s))throw Error('adb 255')
    if(command.includes('getprop'))return Buffer.from(s.boot?'1':'')
    if(command==='emu kill'){s.boot=false;s.at='off';s.reader=!s.wiped&&s.reader;return Buffer.alloc(0)}
    if(command.startsWith('shell ls '))return Buffer.from(s.reader?'/data/local/tmp/stockvinted.dex':'')
    if(args[2]==='push'){if(args[4].endsWith('stockvinted.dex'))s.reader=true;return s.name=args[4].split('/').pop(),Buffer.alloc(0)}
    if(command.includes('content query'))return Buffer.from('Row: 0 _display_name='+s.photo)
    if(command.includes('touch /sdcard'))s.photo=s.name
    if(command.includes('pm path'))return Buffer.from(s.missing?'':'package:/a.apk')
    if(command.includes('PhotoPickerActivity|clip'))return Buffer.from(s.left?'  topResumedActivity=ActivityRecord{1 u0 g/.PhotoPickerActivity t33}\n * Hist #0: ActivityRecord{1 u0 g/.PhotoPickerActivity t33}':'')
    if(command.includes('stack remove 33'))s.left=false
    if(command.includes('monkey'))s.at=s.left?'album':s.login?'login':'home'
    if(command.includes('topResumed'))return Buffer.from('    topResumedActivity=ActivityRecord{1 u0 '+top[s.at]+' t24}')
    if(command==='exec-out screencap')return s.cut&&s.cut-->0?raw.subarray(0,9000):raw
    // « Retour » : le menu se ferme, puis la fiche (ou la publicité), et la liste revient.
    if(command==='shell input keyevent 4; true')s.at={sheet:'product',copied:'product',product:'results',ad:'results'}[s.at]||s.at
    const moved=command.match(/input swipe 540 (1700|1000) 540 (1000|1700) 700/);if(moved&&s.at==='product')s.down=(s.down||0)+(moved[1]==='1700'?1:-1)
    // Le doigt descend (700 → 1900) : la liste remonte d'un écran ; il monte : elle descend d'un écran.
    const swipe=command.match(/input swipe \d+ (\d+) \d+ (\d+)/)
    if(swipe&&s.at==='results'){s.scrolled=Math.max(0,(s.scrolled||0)+(+swipe[1]<+swipe[2]?-1:1));s.swipes=(s.swipes||0)+1}
    const tap=command.match(/input tap (\d+) (\d+)/)
    if(tap){
      const x=+tap[1],y=+tap[2]
      if(s.at==='home'&&x===873)s.at='menu'
      else if(s.at==='menu')s.at='album'
      else if(s.at==='album'){if(s.deaf)s.deaf--;else s.at='results'}
      else if(s.at==='results'){if(s.numb)s.numb--;else if(s.ads){s.ads--;s.at='ad'}else{s.at='product';s.down=0}}
      else if(s.at==='product')s.at='sheet'
      else if(s.at==='sheet'){if(s.open)s.open--;else s.at='copied'}
    }
    if(command.includes('Lecteur')){
      s.reads++
      if(s.at==='album')return Buffer.from(album(s.moves?[1361,900,700][Math.min(2,s.seen=(s.seen??-1)+1)]:700))
      if(s.at==='copied'){
        const bubble=command.includes('windows')&&!(s.late&&s.late-->0)
        if(!command.includes('windows'))s.at='product'
        if(command.includes('windows')&&s.blur&&s.blur-->0)return Buffer.alloc(0)
        return Buffer.from(bubble?page(node('TextView','text_preview','Tapis https://share.temu.com/abcdEF12','',[60,1950,270,2160])):product)
      }
      if(s.at==='product'&&s.tall&&!(s.down>=s.tall))return Buffer.from(product.replace('Tapis &amp; tigres',''))
      if(s.at==='product'&&s.written)return Buffer.from(product.replace('Tapis &amp; tigres',s.written))
      return Buffer.from({home:homePage,menu,results:typeof s.pages==='object'?s.pages[Math.min(s.scrolled||0,s.pages.length-1)]:temuPage,product:s.trap?product.replace('</hierarchy>','')+node('ImageView','','','Panier',[1010,90,1078,150])+'</node></hierarchy>':product,sheet,login:page()}[s.at]||page())
    }
    return Buffer.alloc(0)
  }
  let clock=1e6,launched=0
  const folder=await mkdtemp(path.join(os.tmpdir(),'android-'))
  const phone=createPhone({folder,dataDir:await mkdtemp(path.join(os.tmpdir(),'phone-')),log:l=>logs.push(l),now:()=>clock,wait:async ms=>{clock+=ms},run,launch:()=>{launched++;const shut=s.shuts>0&&s.shuts--;s.boot=!s.dead&&!shut;return Object.assign(async()=>{s.forced=(s.forced||0)+1},{gone:()=>!!shut})},installed:async()=>true,onStart:ok=>starts.push(ok),
    get:change.get||(async()=>new Response(Buffer.from('jpg'),{headers:{'content-type':'image/jpeg'}}))})
  return {phone,did,logs,s,starts,folder,launched:()=>launched,later:ms=>{clock+=ms}}
}
const job={shop:'temu',image:'https://images1.vinted.net/t/1/a.jpeg'},taps=did=>did.filter(d=>d.includes('input tap')).map(d=>d.match(/tap (\d+ \d+)/)[1])

test('du début à la fin : photo déposée, produits lus, bon produit ouvert, lien copié, rien d’autre de touché',async()=>{
  const f=await fake(),found=await f.phone.search(job)
  assert.deepEqual(found.cards.map(({image,...c})=>[c,image.slice(0,22)]),[[{title:'Tapis & tigres',price:12.51,from:false},'data:image/png;base64,'],[{title:'Tapis de cheminée',price:1015.87,from:false},'data:image/png;base64,']])
  assert.deepEqual(await f.phone.link({shop:'temu',title:'Tapis & tigres'}),{link:'https://share.temu.com/abcdEF12'})
  assert.deepEqual(taps(f.did),['873 123','540 1875','177 877','160 1057','1004 121','129 2006'])
  // Aucune photo de l'utilisateur n'est effacée, aucun autre geste.
  assert.ok(f.did.filter(d=>/\brm\b/.test(d)).every(d=>/rm -f \/sdcard\/Pictures\/stockvinted-\*/.test(d)))
  assert.equal(f.launched(),0)
})
test('album : la photo n’est touchée que posée ; un appui sans effet est refait ; un album oublié est retiré',async()=>{
  const f=await fake({moves:true,left:true,deaf:1})
  assert.equal((await f.phone.search(job)).cards.length,2)
  assert.deepEqual(taps(f.did),['873 123','540 1875','177 877','177 877']);assert.ok(f.did.some(d=>d.includes('am stack remove 33')))
})
test('prix caché par le bas de l’écran : lu au défilement suivant, sans produit en plus ; jamais plus de trois défilements',async()=>{
  const cut=(x,y,title)=>temuCard(x,y,title,'1,00€').filter(n=>!n.includes('1,00€')),many=[0,1,2,3,4,5,6].flatMap(i=>temuCard(i%2*547,300,'Produit '+i,(i+1)+',50€'))
  const f=await fake({pages:[page(...many,...cut(0,1300,'Produit bas')),page(...temuCard(0,600,'Produit bas','9,99€'),...temuCard(547,600,'Produit de trop','2,00€'))]})
  const {cards}=await f.phone.search(job)
  assert.equal(cards.length,8);assert.equal(cards.at(-1).price,9.99);assert.equal(f.s.scrolled,1)
  const g=await fake({pages:[page(...cut(0,600,'Sans prix'))]});assert.equal((await g.phone.search(job)).cards[0].price,null);assert.equal(g.s.scrolled,3)
})
test('liaison coupée : une lecture est refaite, un appui jamais ; une image incomplète est reprise',async()=>{
  let n=0
  const read=await fake({cut:2,break:c=>c.includes('Lecteur')&&++n===2})
  assert.equal((await read.phone.search(job)).cards.length,2)
  const tap=await fake({break:c=>c.includes('input tap')})
  assert.deepEqual(await tap.phone.search(job),{problem:'page_unavailable'});assert.equal(taps(tap.did).length,1)
})
test('bulle du lien en retard : relue ; jamais venue : le lien est recopié',async()=>{
  const slow=await fake({late:3});await slow.phone.search(job);assert.ok((await slow.phone.link({shop:'temu',title:'Tapis & tigres'})).link)
  assert.equal(taps(slow.did).filter(t=>t==='1004 121').length,1)
  const f=await fake({late:5});await f.phone.search(job)
  assert.deepEqual(await f.phone.link({shop:'temu',title:'Tapis & tigres'}),{link:'https://share.temu.com/abcdEF12'})
  assert.equal(taps(f.did).filter(t=>t==='1004 121').length,2)
})
test('connexion demandée : arrêt net, aucun appui',async()=>{
  const f=await fake({login:true});assert.deepEqual(await f.phone.search(job),{problem:'login'});assert.deepEqual(taps(f.did),[])
})
test('appli absente, photo étrangère, téléphone qui ne démarre pas',async()=>{
  assert.deepEqual(await (await fake({missing:true})).phone.search(job),{problem:'app_missing'})
  assert.deepEqual(await (await fake()).phone.search({...job,image:'https://pirate.example/a.jpg'}),{problem:'no_photo'})
  const dead=await fake({boot:false,dead:true})
  assert.deepEqual(await dead.phone.search(job),{problem:'phone_off'});assert.equal(await dead.phone.ready(),false)
  assert.equal(dead.s.forced,1,'le démarrage bloqué est arrêté de force');dead.later(16*60000);assert.equal(await dead.phone.ready(),true)
})
test('un bouton de panier recouvre l’icône visée : aucun appui',async()=>{
  const f=await fake({trap:true});await f.phone.search(job);await f.phone.link({shop:'temu',title:'Tapis & tigres'})
  assert.ok(!taps(f.did).includes('1004 121'))
})
test('la bulle montre encore le lien d’un autre produit : il n’est pas rendu',async()=>{
  const f=await fake();await f.phone.search(job);assert.ok((await f.phone.link({shop:'temu',title:'Tapis & tigres'})).link)
  await f.phone.search(job);assert.deepEqual(await f.phone.link({shop:'temu',title:'Tapis de cheminée'}),{problem:'page_unavailable',step:'fiche'})
})
test('le robot allume le téléphone, le redémarre après deux échecs, l’éteint quand il ne sert plus ; jamais celui de l’utilisateur',async()=>{
  const f=await fake({boot:false});await f.phone.search(job);assert.equal(f.launched(),1)
  f.s.break=c=>c.includes('input tap')
  await f.phone.search(job);assert.ok(!f.did.includes('emu kill'));await f.phone.search(job);assert.ok(f.did.includes('emu kill'))
  f.s.break=null;await f.phone.search(job);assert.equal(f.launched(),2)
  const kills=()=>f.did.filter(d=>d==='emu kill').length
  await f.phone.rest();assert.equal(kills(),1);f.later(16*60000);await f.phone.rest();assert.equal(kills(),2)
  const his=await fake({break:c=>c.includes('input tap')});await his.phone.search(job);await his.phone.search(job);his.later(3600000);await his.phone.rest();await his.phone.close();assert.ok(!his.did.includes('emu kill'))
})
test('téléphone ouvert à la main pour se connecter : le robot n’y touche pas et ne l’éteint pas ; un signal oublié ne bloque pas',async()=>{
  for(const stop of ['rest','close']){
    const f=await fake({boot:false}),flag=path.join(f.folder,'occupe');await f.phone.search(job)
    await writeFile(flag,'');f.later(3600000);await f.phone[stop]();assert.ok(!f.did.includes('emu kill'),stop)
  }
  const f=await fake({boot:false}),flag=path.join(f.folder,'occupe');await f.phone.search(job)
  await writeFile(flag,'');assert.equal(await f.phone.ready(),false);await rm(flag)
  assert.equal(await f.phone.ready(),true);f.later(3600000);await f.phone.rest();assert.ok(!f.did.includes('emu kill'),'ce n’est plus le sien')
  await writeFile(flag,'');const old=new Date(Date.now()-4*3600000);await utimes(flag,old,old);assert.equal(await f.phone.ready(),true)
})
test('refermé aussitôt après un plantage : relancé, trois fois au plus',async()=>{
  const f=await fake({boot:false,shuts:2});assert.equal((await f.phone.search(job)).cards.length,2);assert.equal(f.launched(),3)
  const g=await fake({boot:false,shuts:99});assert.deepEqual(await g.phone.search(job),{problem:'phone_off'});assert.equal(g.launched(),4)
})
test('produit choisi introuvable, ou demandé sans recherche : aucun appui',async()=>{
  const f=await fake();assert.deepEqual(await f.phone.link({shop:'temu',title:'Tapis & tigres'}),{problem:'page_unavailable'})
  await f.phone.search(job);const before=taps(f.did).length
  assert.deepEqual(await f.phone.link({shop:'temu',title:'Autre'}),{problem:'page_unavailable',step:'produit'});assert.equal(taps(f.did).length,before)
})

test('la boucle : cherche, rend les produits, puis le lien demandé par le site ; sans téléphone, elle ne demande rien',async()=>{
  const sent=[],plans=[{job:{id:'1',shop:'temu',image:'i'}},{wait:300}];let clock=1e6,ready=false,rested=0
  const phone={ready:async()=>ready,rest:async()=>{rested++},close:async()=>{},search:async()=>({cards:[{title:'A'}]}),link:async q=>(assert.deepEqual(q,{shop:'temu',title:'A'}),{link:'L'})}
  const loop=createPhoneSearch({phone,log:()=>{},now:()=>clock,wait:async()=>{},api:async b=>{sent.push(b);return b.action==='phone_next'?plans.shift():b.cards?{saved:true,open:'A'}:{saved:true}}})
  assert.equal(await loop.turn(),false);assert.equal(sent.length,0)
  ready=true;clock+=60001;assert.equal(await loop.turn(),true)
  assert.deepEqual(sent,[{action:'phone_next'},{action:'phone_report',id:'1',shop:'temu',cards:[{title:'A'}]},{action:'phone_report',id:'1',shop:'temu',link:'L'}])
  assert.equal(await loop.turn(),false);assert.equal(rested,1)
  assert.equal(await loop.turn(),false);assert.equal(sent.length,4,'il attend avant de redemander')
})
test('« Relancer » depuis le site : la recherche par photo repart tout de suite, téléphone relancé, et la recherche coupée ne rend rien',async()=>{
  const sent=[];let clock=1e6,restarted=0,finish
  const phone={ready:async()=>true,rest:async()=>{},close:async()=>{},restart:async()=>{restarted++},search:()=>new Promise(done=>{finish=done}),link:async()=>({link:'L'})}
  const loop=createPhoneSearch({phone,log:()=>{},now:()=>clock,wait:async()=>{},api:async b=>{sent.push(b.action);return b.action==='phone_next'?(sent.length>3?{wait:300}:{job:{id:'1',shop:'temu',image:'i'}}):{saved:true}}})
  // Relancé pendant une recherche : ce qu'elle rend ensuite n'est pas envoyé au site.
  const searching=loop.turn()
  for(let k=0;k<20&&!finish;k++)await new Promise(r=>setTimeout(r,5))
  await loop.restart();assert.equal(restarted,1)
  finish({problem:'page_unavailable'});assert.equal(await searching,false);assert.deepEqual(sent,['phone_next'])
  // En attente (rien à chercher avant cinq minutes) : la relance redemande du travail tout de suite.
  const idle=createPhoneSearch({phone:{...phone,search:async()=>({cards:[]})},log:()=>{},now:()=>clock,wait:async()=>{},api:async b=>{sent.push(b.action);return {wait:300}}})
  sent.length=0;await idle.turn();await idle.turn();assert.equal(sent.length,1)
  await idle.restart();await idle.turn();assert.equal(sent.length,2);assert.equal(restarted,2)
})
test('le lecteur d’écran livré est bien un programme Android, et sa source est fournie',async()=>{
  const data=Buffer.from(phoneReader,'base64')
  assert.equal(data.subarray(0,4).toString(),'dex\n');assert.equal(data.readUInt32LE(32),data.length)
  const source=await readFile(new URL('./phone-reader.java',import.meta.url),'utf8')
  assert.doesNotMatch(source,/performAction|injectInput|FileOutput|Socket/)
})
test('le téléphone démarre sans fenêtre noire',async()=>{
  // « detached » fait ouvrir par Windows une fenêtre noire à chaque programme du téléphone (vu sur le PC portable).
  const source=await readFile(new URL('./phone.mjs',import.meta.url),'utf8')
  assert.match(source,/emulator\.exe'\),start,\{stdio:'ignore',windowsHide:true/);assert.doesNotMatch(source,/detached:/)
})
test('installateur : posé à chaque démarrage, icône créée une seule fois, même après un échec',async()=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'pose-')),dataDir=await mkdtemp(path.join(os.tmpdir(),'pose-data-')),made=[],logs=[]
  await assert.rejects(preparePhone({folder,dataDir,log:l=>logs.push(l),icon:async()=>{throw Error('bureau')}}),/bureau/)
  for(let k=0;k<2;k++)await preparePhone({folder,dataDir,log:l=>logs.push(l),icon:async f=>{made.push(f)}})
  assert.deepEqual(made,[folder]);assert.equal(logs.length,1)
  assert.match(await readFile(path.join(folder,'telephone.cmd'),'utf8'),/telephone\.ps1/)
  const script=await readFile(path.join(folder,'telephone.ps1'),'utf8')
  assert.ok([...script].every(c=>c.charCodeAt(0)<128),'sans accent : PowerShell 5 les abîmerait');assert.doesNotMatch(script,/[^\r]\n/)
  // Seulement le site officiel de Google, et chaque fichier est vérifié.
  assert.deepEqual([...new Set(phoneScript.match(/https:\/\/[^/'"]+/g))].sort(),['https://developer.android.com','https://dl.google.com'])
  assert.equal(phoneScript.match(/sha1='[0-9a-f]{40}'/g).length,3)
})

test('article resté introuvable : 16 produits lus au lieu de 8, et la lecture s’arrête à la fin des résultats',async()=>{
  const screenOf=from=>page(...[0,1,2,3].flatMap(i=>temuCard(i%2*547,300+Math.floor(i/2)*950,'Produit '+(from+i),(from+i+1)+',50€')))
  const pages=[0,4,8,12,16,20].map(screenOf)
  const usual=await fake({pages}),short=await usual.phone.search(job)
  assert.deepEqual([short.cards.length,usual.s.scrolled],[8,1],'d’habitude : 8 produits, comme avant')
  const f=await fake({pages}),{cards}=await f.phone.search({...job,cards:16})
  assert.deepEqual([cards.length,cards[0].title,cards.at(-1).title,f.s.scrolled],[16,'Produit 0','Produit 15',3])
  // 16 photos pèsent moins lourd que 8 d'habitude n'en pèseraient en double : elles sont découpées plus petites.
  const weight=list=>list.reduce((n,c)=>n+c.image.length,0)
  assert.ok(weight(cards)<1.3*weight(short.cards),'16 photos : '+weight(cards)+' contre '+weight(short.cards)+' pour 8')
  // Jamais plus de 16, même si le site en demandait plus ; un nombre illisible : 8.
  assert.equal((await (await fake({pages})).phone.search({...job,cards:99})).cards.length,16)
  assert.equal((await (await fake({pages})).phone.search({...job,cards:'beaucoup'})).cards.length,8)
  // Six produits en tout : deux défilements sans rien de neuf, et la lecture s'arrête là.
  const few=await fake({pages:[screenOf(0),page(...temuCard(0,300,'Produit 4','5,50€'),...temuCard(547,300,'Produit 5','6,50€'))]})
  const got=await few.phone.search({...job,cards:16})
  assert.deepEqual([got.cards.length,few.s.scrolled],[6,3])
  // Le lien du produit choisi se copie après une lecture longue, même s'il est tout en haut de la liste : elle est remontée.
  const named=n=>pages.map(p=>p.replace('content-desc="Produit '+n+'"','content-desc="Tapis &amp; tigres"'))
  const low=await fake({pages:named(12)});await low.phone.search({...job,cards:16})
  assert.deepEqual(await low.phone.link({shop:'temu',title:'Tapis & tigres'}),{link:'https://share.temu.com/abcdEF12'});assert.equal(low.s.swipes,3,'déjà à l’écran : aucun défilement de plus')
  const top=await fake({pages:named(1)});await top.phone.search({...job,cards:16})
  assert.deepEqual(await top.phone.link({shop:'temu',title:'Tapis & tigres'}),{link:'https://share.temu.com/abcdEF12'})
  assert.equal(top.s.swipes,6,'remontée d’autant d’écrans que la lecture en avait descendu')
  // Deux produits par écran : sept défilements pour en lire 16, et le premier de la liste se retrouve quand même.
  const pair=from=>page(...temuCard(0,300,from?'Produit '+from:'Tapis &amp; tigres',(from+1)+',50€'),...temuCard(547,300,'Produit '+(from+1),(from+2)+',50€'))
  const long=await fake({pages:[0,2,4,6,8,10,12,14,16].map(pair)}),read=await long.phone.search({...job,cards:16})
  assert.deepEqual([read.cards.length,long.s.scrolled],[16,7])
  assert.deepEqual(await long.phone.link({shop:'temu',title:'Tapis & tigres'}),{link:'https://share.temu.com/abcdEF12'})
})
test('le lecteur d’écran et les réglages sont posés une fois par démarrage du téléphone, plus à chaque recherche',async()=>{
  const f=await fake(),pushes=()=>f.did.filter(d=>d.includes('stockvinted.dex')&&d.startsWith('push')).length,sets=()=>f.did.filter(d=>d.includes('animator_duration_scale')).length
  await f.phone.search(job);await f.phone.search(job);await f.phone.search(job)
  assert.deepEqual([pushes(),sets()],[1,1])
  // Le téléphone a été remis à neuf entre deux recherches : le lecteur n'y est plus, il est reposé.
  f.s.reader=false;await f.phone.search(job);assert.deepEqual([pushes(),sets()],[2,2])
  // Rallumé par le robot : reposé aussi.
  const g=await fake({boot:false});await g.phone.search(job);g.later(16*60000);await g.phone.rest();await g.phone.search(job)
  assert.equal(g.did.filter(d=>d.includes('animator_duration_scale')).length,2)
})
test('le téléphone dit s’il a démarré ; s’il ne démarre jamais, les essais s’espacent jusqu’à 6 heures au lieu d’insister',async()=>{
  const ok=await fake({boot:false});await ok.phone.search(job);await ok.phone.search(job)
  assert.deepEqual(ok.starts,[true,true],'démarré, puis déjà allumé')
  const dead=await fake({boot:false,dead:true}),minutes=[]
  for(let k=0;k<7;k++){
    assert.deepEqual(await dead.phone.search(job),{problem:'phone_off'})
    let waited=0;while(!await dead.phone.ready()){dead.later(60000);waited++}
    minutes.push(waited)
  }
  assert.deepEqual(minutes,[15,30,60,120,240,360,360])
  assert.deepEqual(dead.starts,Array(7).fill(false))
  assert.deepEqual(dead.logs.filter(l=>l.startsWith('Recherche par photo')).slice(0,3),['Recherche par photo : le téléphone ne démarre pas.','Recherche par photo : le téléphone ne démarre pas, nouvel essai dans 30 min.','Recherche par photo : le téléphone ne démarre pas, nouvel essai dans 1 h.'])
  // Il finit par démarrer : le compteur repart de zéro.
  dead.s.dead=false;assert.equal((await dead.phone.search(job)).cards.length,2);assert.equal(dead.starts.at(-1),true)
  dead.s.dead=true;dead.s.boot=false;dead.later(16*60000);await dead.phone.rest()
  assert.deepEqual(await dead.phone.search(job),{problem:'phone_off'})
  let waited=0;while(!await dead.phone.ready()){dead.later(60000);waited++}
  assert.equal(waited,15)
})
test('envoi trop lourd pour le site : les derniers produits lus sont laissés, jamais les premiers',()=>{
  const card=(k,size)=>({title:'Produit '+k,price:1,from:false,image:'x'.repeat(size)})
  const light=Array.from({length:16},(_,k)=>card(k,150000));assert.equal(fitCards(light).length,16)
  const heavy=Array.from({length:16},(_,k)=>card(k,400000)),kept=fitCards(heavy)
  assert.deepEqual([kept.length,kept[0].title,kept.at(-1).title],[8,'Produit 0','Produit 7'])
  assert.ok(JSON.stringify(kept).length<4.5*1024*1024-200000)
  assert.deepEqual(fitCards([]),[])
})

// Ce qui peut empêcher de copier le lien du bon produit. « link » : combien de fois l'icône de partage est touchée.
const hurdles={'grande photo, titre plus bas que l’écran':{tall:1},'titre encore plus bas':{tall:3},'titre écrit autrement sur la fiche':{written:'TAPIS - Tigres'},'appui sans effet sur le produit':{numb:1},
  'publicité à la place de la fiche':{ads:1},'menu de partage resté ouvert':{open:1},'bulle illisible un instant':{blur:4}}
test('lien du bon produit : les obstacles de passage sont franchis sans refaire la recherche',async()=>{
  for(const [name,change] of Object.entries(hurdles)){
    const f=await fake(change);await f.phone.search(job)
    assert.deepEqual(await f.phone.link({shop:'temu',title:'Tapis & tigres'}),{link:'https://share.temu.com/abcdEF12'},name)
    assert.ok(!taps(f.did).some(t=>{const [x,y]=t.split(' ').map(Number);return f.s.at==='product'&&y>=2035&&y<=2200&&x!==129}),name+' : jamais près du panier')
  }
})
test('même produit choisi deux fois de suite : son lien identique est accepté ; un raté dit à quelle étape',async()=>{
  const f=await fake()
  for(let k=0;k<2;k++){await f.phone.search(job);assert.deepEqual(await f.phone.link({shop:'temu',title:'Tapis & tigres'}),{link:'https://share.temu.com/abcdEF12'})}
  const never=await fake({late:99});await never.phone.search(job)
  assert.deepEqual(await never.phone.link({shop:'temu',title:'Tapis & tigres'}),{problem:'page_unavailable',step:'bulle'})
  assert.equal(titleStart('Top sélection Étagère d’angle — bois'),titleStart('etagere d angle bois'))
})
test('internet coupé pendant la photo : l’article sera repris, et le téléphone n’est pas redémarré pour ça ; photo retirée : dit comme tel',async()=>{
  let answer=()=>{throw Error('réseau')}
  const f=await fake({get:async()=>answer()})
  for(let k=0;k<4;k++)assert.deepEqual(await f.phone.search(job),{problem:'page_unavailable'})
  assert.ok(!f.did.includes('emu kill'))
  answer=()=>new Response('',{status:503});assert.deepEqual(await f.phone.search(job),{problem:'page_unavailable'})
  answer=()=>new Response('',{status:404});assert.deepEqual(await f.phone.search(job),{problem:'no_photo'})
})

test('deux boutiques, le même titre à deux prix : les deux sont rendues, et celle demandée par le site est ouverte',async()=>{
  const pages=[page(...temuCard(0,657,'Tapis &amp; tigres','15,00€'),...temuCard(547,657,'Tapis &amp; tigres','11,00€'))]
  const f=await fake({pages}),{cards}=await f.phone.search(job)
  assert.deepEqual(cards.map(c=>[c.title,c.price]),[['Tapis & tigres',15],['Tapis & tigres',11]])
  assert.deepEqual(await f.phone.link({shop:'temu',title:'Tapis & tigres',price:11}),{link:'https://share.temu.com/abcdEF12'})
  assert.ok(Number(taps(f.did)[3].split(' ')[0])>547,'le doigt se pose sur la boutique la moins chère')
  const g=await fake({pages});await g.phone.search(job)
  assert.deepEqual(await g.phone.link({shop:'temu',title:'Tapis & tigres',price:9}),{problem:'page_unavailable',step:'produit'},'jamais une autre boutique à sa place')
})
test('titre coupé à 200 lettres sur un espace : le produit est retrouvé dans la liste',async()=>{
  const long='Tapis tigres '+'a'.repeat(186)+' et la suite du titre',f=await fake({pages:[page(...temuCard(0,657,long,'12,51€'))],written:long}),{cards}=await f.phone.search(job)
  assert.equal(cards[0].title.length,199)
  for(const title of [cards[0].title,cards[0].title+' '])assert.deepEqual(await (async()=>{await f.phone.search(job);return f.phone.link({shop:'temu',title})})(),{link:'https://share.temu.com/abcdEF12'})
})
test('la boucle transmet le prix quand le site le donne',async()=>{
  const asked=[],plans=[{job:{id:'1',shop:'temu',image:'i'}}]
  const phone={ready:async()=>true,rest:async()=>{},close:async()=>{},search:async()=>({cards:[{title:'A'}]}),link:async q=>(asked.push(q),{link:'L'})}
  await createPhoneSearch({phone,log:()=>{},now:()=>1e6,wait:async()=>{},api:async b=>b.action==='phone_next'?plans.shift():b.cards?{saved:true,open:'A',price:11}:{saved:true}}).turn()
  assert.deepEqual(asked,[{shop:'temu',title:'A',price:11}])
})

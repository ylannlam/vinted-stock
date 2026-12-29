import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm,readFile} from 'node:fs/promises'
import {EventEmitter} from 'node:events'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {findPhotoBrowser,openInBrowser,photosPage} from './photos-page.mjs'

test('le robot trouve le navigateur et le profil où l’extension photo est active',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'photos-'))
  try{
    const manifest=JSON.parse(await readFile(new URL('../../extensions/chat-photo/manifest.json',import.meta.url),'utf8'))
    const folder=async(name,title)=>{const dir=path.join(root,name);await mkdir(dir);await writeFile(path.join(dir,'manifest.json'),JSON.stringify({name:title}));return dir}
    const photo=await folder('photo',manifest.name),shein=await folder('shein','Stock Vinted — bibliothèque Shein')
    const exe=path.join(root,'chrome.exe');await writeFile(exe,'')
    const prefs=async(profile,settings)=>{await mkdir(path.join(root,'data',profile),{recursive:true});await writeFile(path.join(root,'data',profile,'Secure Preferences'),JSON.stringify({extensions:{settings}}))}
    const list=[{name:'Absent',data:root,files:[path.join(root,'rien.exe')]},{name:'Chrome',data:path.join(root,'data'),files:[exe]}]
    await prefs('Default',{a:{path:shein},b:{path:photo,disable_reasons:[1]}});await prefs('Guest Profile',{a:{path:photo}})
    assert.equal(await findPhotoBrowser(list),null,'extension désactivée ou autre extension : ce PC ne se propose pas')
    await prefs('Profile 2',{a:{path:photo,disable_reasons:[]}})
    assert.deepEqual(await findPhotoBrowser(list),{name:'Chrome',exe,profile:'Profile 2'})
  }finally{await rm(root,{recursive:true,force:true})}
})
test('seule la page de génération du site est ouverte, dans ce profil',async()=>{
  const calls=[],start=(...args)=>{calls.push(args);const child=new EventEmitter();child.unref=()=>{child.free=true};queueMicrotask(()=>child.emit(args[0]==='absent'?'error':'spawn',Error('introuvable')));return child}
  await openInBrowser({exe:'chrome.exe',profile:'Default'},undefined,start)
  assert.deepEqual(calls[0].slice(0,2),['chrome.exe',['--profile-directory=Default',photosPage]])
  assert.equal(new URL(photosPage).origin,'https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev')
  await assert.rejects(openInBrowser({exe:'absent',profile:'Default'},undefined,start),/introuvable/)
})

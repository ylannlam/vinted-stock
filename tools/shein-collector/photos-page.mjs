import {readFile,readdir,access} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import path from 'node:path'

// The only address this module opens. The site never supplies it: it only answers « open it now ».
export const photosPage='https://stock-site.stock-vinted-bd46f562da6a-pc.workers.dev/#alicia?generer=1'
const extensionName=/^Stock Vinted . Photos dans ChatGPT$/
const readJSON=async file=>{try{return JSON.parse(await readFile(file,'utf8'))}catch{return null}}
export function browsers(env=process.env){
  const programs=[env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA].filter(Boolean)
  return [
    {name:'Chrome',data:path.join(env.LOCALAPPDATA||'','Google','Chrome','User Data'),files:programs.map(d=>path.join(d,'Google','Chrome','Application','chrome.exe'))},
    {name:'Edge',data:path.join(env.LOCALAPPDATA||'','Microsoft','Edge','User Data'),files:programs.map(d=>path.join(d,'Microsoft','Edge','Application','msedge.exe'))}
  ]
}
// Finds the browser profile where the photo extension is loaded. Only the extensions' folders are looked at.
export async function findPhotoBrowser(list=browsers()){
  for(const browser of list){
    const exe=(await Promise.all(browser.files.map(f=>access(f).then(()=>f,()=>null)))).find(Boolean)
    if(!exe)continue
    const profiles=(await readdir(browser.data).catch(()=>[])).filter(n=>n==='Default'||/^Profile \d+$/.test(n)).sort()
    for(const profile of profiles)for(const file of ['Secure Preferences','Preferences']){
      const settings=(await readJSON(path.join(browser.data,profile,file)))?.extensions?.settings
      for(const entry of Object.values(settings||{})){
        if(typeof entry?.path!=='string'||!path.isAbsolute(entry.path)||entry.state===0)continue
        const off=entry.disable_reasons
        if(Array.isArray(off)?off.length:off)continue
        if(extensionName.test((await readJSON(path.join(entry.path,'manifest.json')))?.name||''))return {name:browser.name,exe,profile}
      }
    }
  }
  return null
}
export function openInBrowser(found,url=photosPage,start=spawn){
  return new Promise((resolve,reject)=>{
    const child=start(found.exe,['--profile-directory='+found.profile,url],{detached:true,stdio:'ignore'})
    child.once('error',reject)
    child.once('spawn',()=>{child.unref();resolve()})
  })
}

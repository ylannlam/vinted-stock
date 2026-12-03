import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {zipFiles} from '../src/lib/zip.js'

const files=['Demarrer.cmd','LISEZ-MOI.txt','robot.mjs','chat.mjs','package.json','package-lock.json']
const entries=await Promise.all(files.map(async name=>{
  const source=await readFile(new URL('../tools/chat-photo-robot/'+name,import.meta.url),'utf8')
  return {name,data:name.endsWith('.cmd')?source.replace(/\r?\n/g,'\r\n'):source}
}))
const dir=new URL('../dist/downloads/',import.meta.url)
await mkdir(dir,{recursive:true})
await writeFile(new URL('robot-photos-chatgpt.zip',dir),zipFiles(entries))

import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createQueue} from './local-queue.js'

test('fichier de la file abîmé par une coupure de courant : les lots repartent, l’ancien fichier est gardé à côté',async()=>{
  // Une coupure au mauvais moment laisse un fichier vide, rempli de zéros ou coupé au milieu : chaque lot était ensuite refusé.
  for(const broken of ['','\0\0\0\0','[{"message":{"lot":"a"']){
    const dir=await mkdtemp(path.join(tmpdir(),'file-')),file=path.join(dir,'publications.json'),sent=[]
    await writeFile(file,broken)
    const queue=createQueue({file});await queue.send({lot:'b'});await queue.tick(async m=>sent.push(m))
    assert.deepEqual(sent,[{lot:'b'}]);assert.equal(await readFile(file,'utf8'),'[]')
    const aside=(await readdir(dir)).find(name=>name.includes('abime'))
    assert.equal(await readFile(path.join(dir,aside),'utf8'),broken)
  }
})

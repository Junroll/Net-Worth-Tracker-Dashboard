import test from 'node:test'
import assert from 'node:assert/strict'
import {protect,unpack,protectedFile,encode,decode} from '../src/core/backup.ts'

test('both file modes round-trip, including multi-chunk exports',async()=>{
 const bytes=new Uint8Array(100000).fill(204)
 assert.deepEqual(decode(encode(bytes)),bytes)
 assert.equal(await unpack(await protect(bytes,''),''),bytes)
 const file=await protect(bytes,'café 🪐')
 assert.ok(protectedFile(file))
 assert.notDeepEqual(file,await protect(bytes,'café 🪐'))
 assert.deepEqual(await unpack(file,'café 🪐'),bytes)
 await assert.rejects(unpack(file,'wrong password'))
 file[50]^=1
 await assert.rejects(unpack(file,'café 🪐'))
})

import {backupReader,backupWriter,frameSize} from '../src/core/backup.ts'
async function readFrames(blob,password){
 const chunks=[]
 for await(const bytes of backupReader(blob,password))chunks.push(bytes)
 return chunks
}
test('v2 frames authenticate order, contents, password and final frame',async()=>{
 const writer=await backupWriter('pass')
 const full=new Uint8Array(frameSize).fill(53)
 const a=await writer(full,false), b=await writer(full,false), c=await writer(full,true)
 const file=new Blob([a,b,c])
 assert.ok(protectedFile(a))
 assert.deepEqual(await readFrames(file,'pass'),[full,full,full])
 await assert.rejects(readFrames(file,'bad'))
 await assert.rejects(readFrames(new Blob([a,b]),'pass'))
 await assert.rejects(readFrames(new Blob([a,c,b]),'pass'))
 b[1]^=1
 await assert.rejects(readFrames(new Blob([a,b,c]),'pass'))
})
test('new reader supports legacy encrypted files and short plaintext final frames',async()=>{
 const original=new Uint8Array(frameSize+1).fill(1)
 for(const file of [original,await protect(original,'old')]){
   const [first,last]=await readFrames(new Blob([file]),'old')
   assert.deepEqual(first,original.slice(0,frameSize))
   assert.deepEqual(last,original.slice(frameSize))
 }
})

import {checkBackupFile} from '../src/core/backup.ts'
test('backup selection accepts .lumen only and rejects empty files',()=>{
  checkBackupFile({name:'My ledger.LUMEN',size:10})
  for(const name of ['backup.db','copy.lumen.zip','lumen','backup.json'])
    assert.throws(()=>checkBackupFile({name,size:10}),/\.lumen/)
  assert.throws(()=>checkBackupFile({name:'empty.lumen',size:0}),/empty/)
})

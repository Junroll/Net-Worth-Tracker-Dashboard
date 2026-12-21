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

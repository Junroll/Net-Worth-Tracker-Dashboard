// File version 1. Unprotected files contain the gzip archive as-is. Protected files
// use a fixed header, 16-byte salt, 12-byte IV and an authenticated ciphertext.
const encoder = new TextEncoder()
const magic = encoder.encode('LUMEN01!')
export function protectedFile(data: Uint8Array) {
  return magic.every((v,i) => data[i] === v) || encryptedV2(data)
}
async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},material,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
export async function protect(bytes: Uint8Array<ArrayBuffer>, password: string) {
  if (!password) return bytes
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:magic},
    await derive(password,salt),bytes)
  const file = new Uint8Array(36+encrypted.byteLength)
  file.set(magic)
  file.set(salt,8)
  file.set(iv,24)
  file.set(new Uint8Array(encrypted),36)
  return file
}
export async function unpack(bytes: Uint8Array<ArrayBuffer>, password: string) {
  if (!protectedFile(bytes)) return bytes
  try {
    const key = await derive(password,bytes.slice(8,24))
    return new Uint8Array(await crypto.subtle.decrypt({
      name:'AES-GCM',iv:bytes.slice(24,36),additionalData:magic,
    },key,bytes.slice(36)))
  } catch {
    throw Error('Check the password and file. Lumen could not unlock this backup.')
  }
}
export function encode(bytes: Uint8Array) {
  const chunks = []
  for(let i=0;i<bytes.length;i+=24576)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))))
  return chunks.join('')
}
export function decode(value: string) {
  const str = atob(value)
  const result = new Uint8Array(str.length)
  for(let i=0;i<str.length;i++) result[i] = str.charCodeAt(i)
  return result
}

// V2 encrypted envelope. The authenticated final flag also covers exact multiples
// of the frame size. The per-file key and prefix are fresh on every export.
export const frameSize = 512 * 1024
const marker = encoder.encode('LUMEN02!')
const encryptedV2 = (data:Uint8Array) => marker.every((v,i)=>data[i]===v)
type Bytes = Uint8Array<ArrayBuffer>
function frame(header:Bytes,index:number,last:boolean) {
  if(index>=2**32) throw Error('Too many backup frames.')
  const iv=new Uint8Array(12)
  iv.set(header.subarray(24))
  new DataView(iv.buffer).setUint32(8,index)
  const additionalData=new Uint8Array(33)
  additionalData.set(header)
  additionalData[32]=Number(last)
  return {name:'AES-GCM',iv,additionalData}
}
export async function backupWriter(password:string) {
  if(!password)return async (bytes:Bytes,_last:boolean)=>bytes
  const header=crypto.getRandomValues(new Uint8Array(32))
  header.set(marker)
  const key=await derive(password,header.slice(8,24))
  let index=0
  return async (bytes:Bytes,last:boolean)=>{
    if(!bytes.length || bytes.length>frameSize || (!last && bytes.length!==frameSize))throw Error('Invalid backup frame.')
    const encrypted=await crypto.subtle.encrypt(frame(header,index,last),key,bytes)
    if(index++>0)return new Uint8Array(encrypted)
    const first=new Uint8Array(header.length+encrypted.byteLength)
    first.set(header)
    first.set(new Uint8Array(encrypted),header.length)
    return first
  }
}
type BackupSource = {
  size: number
  slice(start:number, end:number): {arrayBuffer():Promise<ArrayBuffer>}
}
export type BackupFile = BackupSource & {name:string, close?:()=>void}
export function checkBackupFile(file:BackupFile) {
  if (!/\.lumen$/i.test(file.name)) throw Error('Choose a .lumen backup file.')
  if (!file.size) throw Error('This backup is empty.')
}
export async function* backupReader(file:BackupSource,password:string) {
  const header=new Uint8Array(await file.slice(0,32).arrayBuffer())
  if(encryptedV2(header)){
    const key=await derive(password,header.slice(8,24))
    let index=0
    for(let i=32;i<file.size;i+=frameSize+16){
      const end=Math.min(file.size,i+frameSize+16)
      const data=await file.slice(i,end).arrayBuffer()
      const plain=await crypto.subtle.decrypt(frame(header,index++,end===file.size),key,data)
        .catch(()=>{throw Error('Incorrect password or damaged backup.')})
      yield new Uint8Array(plain)
    }
    if(!index) throw Error('Incomplete backup.')
    return
  }
  if(protectedFile(header)){
    // V1 used one GCM tag, so it must authenticate in full before yielding data.
    if(file.size>280*1024*1024)throw Error('Oversized legacy backup.')
    const legacy = new Uint8Array(file.size)
    for(let i=0;i<file.size;i+=frameSize)
      legacy.set(new Uint8Array(await file.slice(i,i+frameSize).arrayBuffer()),i)
    file=new Blob([await unpack(legacy,password)])
  }
  for(let i=0;i<file.size;i+=frameSize)
    yield new Uint8Array(await file.slice(i,i+frameSize).arrayBuffer())
}

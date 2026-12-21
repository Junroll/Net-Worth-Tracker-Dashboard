// File version 1. Unprotected files contain the gzip archive as-is. Protected files
// use a fixed header, 16-byte salt, 12-byte IV and an authenticated ciphertext.
const encoder = new TextEncoder()
const magic = encoder.encode('LUMEN01!')
export function protectedFile(data: Uint8Array) {
  return magic.every((v,i) => data[i] === v)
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

const fs = require('node:fs')
const path = require('node:path')

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp`
  fs.writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tempPath, filePath)
}

function createSecretStore(options = {}) {
  const filePath = options.filePath || null
  const safeStorage = options.safeStorage || null
  const memoryFallback = new Map()

  function canEncryptToDisk() {
    return Boolean(
      filePath &&
        safeStorage &&
        typeof safeStorage.isEncryptionAvailable === 'function' &&
        safeStorage.isEncryptionAvailable(),
    )
  }

  let encryptedMap = {}
  if (canEncryptToDisk()) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        encryptedMap = parsed
      }
    } catch {
      encryptedMap = {}
    }
  }

  function persistEncrypted() {
    if (!canEncryptToDisk()) return
    writeJsonAtomic(filePath, encryptedMap)
  }

  function setSecret(key, value) {
    if (typeof key !== 'string' || !key.trim()) return { ok: false, error: 'Chave de segredo inválida.' }
    if (typeof value !== 'string') return { ok: false, error: 'Valor de segredo inválido.' }
    const cleanKey = key.trim()
    if (!value) {
      deleteSecret(cleanKey)
      return { ok: true, persisted: canEncryptToDisk() }
    }
    if (canEncryptToDisk()) {
      const cipher = safeStorage.encryptString(value)
      encryptedMap[cleanKey] = cipher.toString('base64')
      persistEncrypted()
      return { ok: true, persisted: true }
    }
    // Sem safeStorage disponível (ex.: testes), mantém apenas em memória — nunca grava em texto puro
    memoryFallback.set(cleanKey, value)
    return { ok: true, persisted: false }
  }

  function getSecret(key) {
    if (typeof key !== 'string' || !key.trim()) return null
    const cleanKey = key.trim()
    if (canEncryptToDisk() && typeof encryptedMap[cleanKey] === 'string') {
      try {
        return safeStorage.decryptString(Buffer.from(encryptedMap[cleanKey], 'base64'))
      } catch {
        return null
      }
    }
    return memoryFallback.has(cleanKey) ? memoryFallback.get(cleanKey) : null
  }

  function hasSecret(key) {
    if (typeof key !== 'string' || !key.trim()) return false
    const cleanKey = key.trim()
    if (canEncryptToDisk() && typeof encryptedMap[cleanKey] === 'string') return true
    return memoryFallback.has(cleanKey)
  }

  function deleteSecret(key) {
    if (typeof key !== 'string' || !key.trim()) return
    const cleanKey = key.trim()
    let changed = false
    if (cleanKey in encryptedMap) {
      delete encryptedMap[cleanKey]
      changed = true
    }
    memoryFallback.delete(cleanKey)
    if (changed) persistEncrypted()
  }

  function deleteByPrefix(prefix) {
    if (typeof prefix !== 'string' || !prefix) return
    let changed = false
    for (const k of Object.keys(encryptedMap)) {
      if (k.startsWith(prefix)) {
        delete encryptedMap[k]
        changed = true
      }
    }
    for (const k of [...memoryFallback.keys()]) {
      if (k.startsWith(prefix)) {
        memoryFallback.delete(k)
      }
    }
    if (changed) persistEncrypted()
  }

  return {
    isPersistentEncryptionAvailable: canEncryptToDisk,
    setSecret,
    getSecret,
    hasSecret,
    deleteSecret,
    deleteByPrefix,
  }
}

module.exports = {
  createSecretStore,
}

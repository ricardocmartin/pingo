const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { isValidModelName } = require('../llm/config.cjs')

const VALID_PROFILES = Object.freeze(['personal', 'work'])
const DEFAULT_EMBEDDING_MODEL = 'embeddinggemma'
const MAX_ESSENTIAL_FILES = 5
const MAX_MEMORY_LENGTH = 500
const MAX_MEMORIES_PER_PROFILE = 100

const DEFAULT_CONTEXT_CONFIG = Object.freeze({
  activeProfile: 'personal',
  embeddingModel: DEFAULT_EMBEDDING_MODEL,
  profiles: {
    personal: { rootDir: null, essentialFiles: [] },
    work: { rootDir: null, essentialFiles: [] },
  },
})

function isValidProfile(profile) {
  return profile === 'personal' || profile === 'work'
}

function sanitizeProfileEntry(raw) {
  if (!raw || typeof raw !== 'object') {
    return { rootDir: null, essentialFiles: [] }
  }
  const rootDir = typeof raw.rootDir === 'string' && raw.rootDir.trim() ? raw.rootDir.trim() : null
  const essentialFiles = Array.isArray(raw.essentialFiles)
    ? [...new Set(raw.essentialFiles.filter((f) => typeof f === 'string' && f.trim()).map((f) => f.trim()))].slice(
        0,
        MAX_ESSENTIAL_FILES,
      )
    : []
  return { rootDir, essentialFiles }
}

function sanitizeContextConfig(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      activeProfile: DEFAULT_CONTEXT_CONFIG.activeProfile,
      embeddingModel: DEFAULT_CONTEXT_CONFIG.embeddingModel,
      profiles: {
        personal: { rootDir: null, essentialFiles: [] },
        work: { rootDir: null, essentialFiles: [] },
      },
    }
  }
  const activeProfile = isValidProfile(raw.activeProfile)
    ? raw.activeProfile
    : DEFAULT_CONTEXT_CONFIG.activeProfile
  const embeddingModel = isValidModelName(raw.embeddingModel)
    ? raw.embeddingModel.trim()
    : DEFAULT_CONTEXT_CONFIG.embeddingModel
  return {
    activeProfile,
    embeddingModel,
    profiles: {
      personal: sanitizeProfileEntry(raw.profiles?.personal),
      work: sanitizeProfileEntry(raw.profiles?.work),
    },
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp`
  fs.writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tempPath, filePath)
}

function loadContextConfig(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    return sanitizeContextConfig(JSON.parse(raw))
  } catch {
    return sanitizeContextConfig(null)
  }
}

function saveContextConfig(filePath, config) {
  const clean = sanitizeContextConfig(config)
  writeJsonAtomic(filePath, clean)
  return clean
}

function float32ToBuffer(vec) {
  if (!vec) return null
  const arr = vec instanceof Float32Array ? vec : new Float32Array(vec)
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)
}

function bufferToFloat32(buf) {
  if (!buf || buf.byteLength === 0 || buf.byteLength % 4 !== 0) return null
  const copy = new Uint8Array(buf.byteLength)
  copy.set(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
  return new Float32Array(copy.buffer)
}

function createProfileStore(baseDir) {
  const dbs = new Map()

  function getDbPath(profile) {
    if (!isValidProfile(profile)) throw new Error('Perfil inválido')
    return path.join(baseDir, 'profiles', profile, 'context.sqlite')
  }

  function getDb(profile) {
    if (dbs.has(profile)) return dbs.get(profile)
    const dbPath = getDbPath(profile)
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    const db = new DatabaseSync(dbPath)
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS files (
        relative_path TEXT PRIMARY KEY,
        mtime_ms INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        indexed_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        relative_path TEXT NOT NULL,
        section TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        text TEXT NOT NULL,
        embedding BLOB
      );
      CREATE INDEX IF NOT EXISTS idx_chunks_file ON chunks(relative_path);
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    dbs.set(profile, db)
    return db
  }

  function getMeta(profile, key) {
    const db = getDb(profile)
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key)
    return row ? String(row.value) : null
  }

  function setMeta(profile, key, value) {
    const db = getDb(profile)
    db.prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run(key, String(value))
  }

  function getIndexedFiles(profile) {
    const db = getDb(profile)
    return db
      .prepare('SELECT relative_path, mtime_ms, sha256, indexed_at FROM files ORDER BY relative_path ASC')
      .all()
      .map((row) => ({
        relativePath: String(row.relative_path),
        mtimeMs: Number(row.mtime_ms),
        sha256: String(row.sha256),
        indexedAt: Number(row.indexed_at),
      }))
  }

  function upsertFileChunks(profile, fileRecord, chunks) {
    const db = getDb(profile)
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM chunks WHERE relative_path = ?').run(fileRecord.relativePath)
      db.prepare(
        `INSERT INTO files (relative_path, mtime_ms, sha256, indexed_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(relative_path) DO UPDATE SET
           mtime_ms = excluded.mtime_ms,
           sha256 = excluded.sha256,
           indexed_at = excluded.indexed_at`,
      ).run(fileRecord.relativePath, fileRecord.mtimeMs, fileRecord.sha256, fileRecord.indexedAt)

      const insertChunk = db.prepare(
        `INSERT INTO chunks (relative_path, section, chunk_index, text, embedding)
         VALUES (?, ?, ?, ?, ?)`,
      )
      for (const chunk of chunks) {
        insertChunk.run(
          fileRecord.relativePath,
          chunk.section,
          chunk.chunkIndex,
          chunk.text,
          float32ToBuffer(chunk.embedding),
        )
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  function deleteFile(profile, relativePath) {
    const db = getDb(profile)
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM chunks WHERE relative_path = ?').run(relativePath)
      db.prepare('DELETE FROM files WHERE relative_path = ?').run(relativePath)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  function clearIndex(profile) {
    const db = getDb(profile)
    db.exec('BEGIN')
    try {
      db.prepare('DELETE FROM chunks').run()
      db.prepare('DELETE FROM files').run()
      db.prepare('DELETE FROM meta').run()
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  function getAllChunks(profile) {
    const db = getDb(profile)
    return db
      .prepare('SELECT id, relative_path, section, chunk_index, text, embedding FROM chunks ORDER BY id ASC')
      .all()
      .map((row) => ({
        id: Number(row.id),
        relativePath: String(row.relative_path),
        section: String(row.section),
        chunkIndex: Number(row.chunk_index),
        text: String(row.text),
        embedding: bufferToFloat32(row.embedding),
      }))
  }

  function getIndexStats(profile) {
    const db = getDb(profile)
    const fileRow = db.prepare('SELECT COUNT(*) AS cnt FROM files').get()
    const chunkRow = db.prepare('SELECT COUNT(*) AS cnt FROM chunks').get()
    const vecRow = db.prepare('SELECT COUNT(*) AS cnt FROM chunks WHERE embedding IS NOT NULL').get()
    return {
      fileCount: Number(fileRow?.cnt || 0),
      chunkCount: Number(chunkRow?.cnt || 0),
      vectorCount: Number(vecRow?.cnt || 0),
      indexedEmbeddingModel: getMeta(profile, 'embedding_model'),
      lastIndexedAt: Number(getMeta(profile, 'last_indexed_at') || 0) || null,
    }
  }

  function listMemories(profile) {
    const db = getDb(profile)
    return db
      .prepare('SELECT id, text, source, created_at, updated_at FROM memories ORDER BY updated_at DESC')
      .all()
      .map((row) => ({
        id: String(row.id),
        text: String(row.text),
        source: String(row.source),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      }))
  }

  function addMemory(profile, text, source = 'manual') {
    const clean = typeof text === 'string' ? text.trim() : ''
    if (!clean) return { ok: false, error: 'A memória não pode ficar vazia.' }
    if (clean.length > MAX_MEMORY_LENGTH) {
      return { ok: false, error: `Memória excede o limite de ${MAX_MEMORY_LENGTH} caracteres.` }
    }
    const db = getDb(profile)
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM memories').get()
    if (Number(countRow?.cnt || 0) >= MAX_MEMORIES_PER_PROFILE) {
      return { ok: false, error: `Limite de ${MAX_MEMORIES_PER_PROFILE} memórias atingido neste perfil.` }
    }
    const now = Date.now()
    const id = crypto.randomUUID()
    const cleanSource = typeof source === 'string' && source.trim() ? source.trim().slice(0, 64) : 'manual'
    db.prepare(
      'INSERT INTO memories (id, text, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(id, clean, cleanSource, now, now)
    return {
      ok: true,
      memory: { id, text: clean, source: cleanSource, createdAt: now, updatedAt: now },
    }
  }

  function updateMemory(profile, id, text) {
    if (typeof id !== 'string' || !id.trim()) {
      return { ok: false, error: 'Identificador de memória inválido.' }
    }
    const clean = typeof text === 'string' ? text.trim() : ''
    if (!clean) return { ok: false, error: 'A memória não pode ficar vazia.' }
    if (clean.length > MAX_MEMORY_LENGTH) {
      return { ok: false, error: `Memória excede o limite de ${MAX_MEMORY_LENGTH} caracteres.` }
    }
    const db = getDb(profile)
    const now = Date.now()
    const info = db
      .prepare('UPDATE memories SET text = ?, updated_at = ? WHERE id = ?')
      .run(clean, now, id.trim())
    if (info.changes === 0) {
      return { ok: false, error: 'Memória não encontrada.' }
    }
    return { ok: true }
  }

  function deleteMemory(profile, id) {
    if (typeof id !== 'string' || !id.trim()) {
      return { ok: false, error: 'Identificador de memória inválido.' }
    }
    const db = getDb(profile)
    db.prepare('DELETE FROM memories WHERE id = ?').run(id.trim())
    return { ok: true }
  }

  function clearMemories(profile) {
    const db = getDb(profile)
    db.prepare('DELETE FROM memories').run()
    return { ok: true }
  }

  function closeAll() {
    for (const db of dbs.values()) {
      try {
        db.close()
      } catch {
        // ignora erro ao fechar
      }
    }
    dbs.clear()
  }

  return {
    getMeta,
    setMeta,
    getIndexedFiles,
    upsertFileChunks,
    deleteFile,
    clearIndex,
    getAllChunks,
    getIndexStats,
    listMemories,
    addMemory,
    updateMemory,
    deleteMemory,
    clearMemories,
    closeAll,
  }
}

module.exports = {
  VALID_PROFILES,
  DEFAULT_EMBEDDING_MODEL,
  MAX_ESSENTIAL_FILES,
  MAX_MEMORY_LENGTH,
  MAX_MEMORIES_PER_PROFILE,
  DEFAULT_CONTEXT_CONFIG,
  isValidProfile,
  sanitizeContextConfig,
  loadContextConfig,
  saveContextConfig,
  createProfileStore,
}

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const MAX_MARKDOWN_FILE_BYTES = 512 * 1024
const MAX_MARKDOWN_FILES = 500
const MAX_CHUNK_CHARS = 1100
const CHUNK_OVERLAP_CHARS = 120
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.obsidian', '.trash', '.vscode', 'dist'])

function isMarkdownFile(filePath) {
  if (typeof filePath !== 'string') return false
  const lower = filePath.toLowerCase()
  return lower.endsWith('.md') || lower.endsWith('.markdown')
}

function resolveAuthorizedRoot(dirPath) {
  if (typeof dirPath !== 'string' || !dirPath.trim()) {
    return { ok: false, error: 'Caminho de diretório inválido.' }
  }
  if (dirPath.includes('\0')) {
    return { ok: false, error: 'Caminho contém caracteres inválidos.' }
  }
  try {
    const realRoot = fs.realpathSync(dirPath.trim())
    const stat = fs.statSync(realRoot)
    if (!stat.isDirectory()) {
      return { ok: false, error: 'O caminho selecionado não é uma pasta.' }
    }
    return { ok: true, realRoot }
  } catch {
    return { ok: false, error: 'Pasta não encontrada ou sem permissão de leitura.' }
  }
}

function isPathInsideRoot(realRoot, candidateRealPath) {
  const rel = path.relative(realRoot, candidateRealPath)
  if (rel === '') return true
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false
  return true
}

function resolveSafeRelativePath(authorizedRoot, relativeOrTargetPath) {
  const rootRes = resolveAuthorizedRoot(authorizedRoot)
  if (!rootRes.ok) return rootRes

  if (typeof relativeOrTargetPath !== 'string' || !relativeOrTargetPath.trim()) {
    return { ok: false, error: 'Caminho de arquivo inválido.' }
  }
  if (relativeOrTargetPath.includes('\0')) {
    return { ok: false, error: 'Caminho de arquivo contém caracteres inválidos.' }
  }

  const candidate = path.isAbsolute(relativeOrTargetPath)
    ? relativeOrTargetPath
    : path.resolve(rootRes.realRoot, relativeOrTargetPath)

  // Checa antes do realpath para rejeitar traversal óbvio
  if (!isPathInsideRoot(rootRes.realRoot, candidate)) {
    return { ok: false, error: 'Acesso negado: caminho fora da pasta autorizada.' }
  }

  let realTarget
  try {
    realTarget = fs.realpathSync(candidate)
  } catch {
    return { ok: false, error: 'Arquivo não encontrado na pasta autorizada.' }
  }

  // Checa novamente após resolver symlinks
  if (!isPathInsideRoot(rootRes.realRoot, realTarget)) {
    return { ok: false, error: 'Acesso negado: symlink aponta para fora da pasta autorizada.' }
  }

  let stat
  try {
    stat = fs.statSync(realTarget)
  } catch {
    return { ok: false, error: 'Não foi possível ler metadados do arquivo.' }
  }

  if (!stat.isFile()) {
    return { ok: false, error: 'O caminho não aponta para um arquivo regular.' }
  }

  if (!isMarkdownFile(realTarget)) {
    return { ok: false, error: 'Apenas arquivos Markdown (.md, .markdown) são permitidos.' }
  }

  const relativePath = path.relative(rootRes.realRoot, realTarget).split(path.sep).join('/')
  return {
    ok: true,
    realPath: realTarget,
    relativePath,
    mtimeMs: Math.round(stat.mtimeMs),
    size: stat.size,
  }
}

function listMarkdownFiles(authorizedRoot, options = {}) {
  const rootRes = resolveAuthorizedRoot(authorizedRoot)
  if (!rootRes.ok) return { ok: false, error: rootRes.error, files: [] }

  const maxFiles = typeof options.maxFiles === 'number' ? options.maxFiles : MAX_MARKDOWN_FILES
  const maxBytes = typeof options.maxBytes === 'number' ? options.maxBytes : MAX_MARKDOWN_FILE_BYTES

  const files = []
  const visitedDirs = new Set([rootRes.realRoot])

  function walk(currentDir) {
    if (files.length >= maxFiles) return
    let entries
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (files.length >= maxFiles) break
      if (entry.name.startsWith('.') && entry.name !== '.md') {
        if (IGNORED_DIRS.has(entry.name) || entry.isDirectory()) continue
      }
      if (IGNORED_DIRS.has(entry.name)) continue

      const fullPath = path.join(currentDir, entry.name)
      let realPath
      try {
        realPath = fs.realpathSync(fullPath)
      } catch {
        continue
      }
      if (!isPathInsideRoot(rootRes.realRoot, realPath)) {
        continue
      }

      let stat
      try {
        stat = fs.statSync(realPath)
      } catch {
        continue
      }

      if (stat.isDirectory()) {
        if (!visitedDirs.has(realPath)) {
          visitedDirs.add(realPath)
          walk(realPath)
        }
        continue
      }

      if (!stat.isFile() || !isMarkdownFile(realPath) || stat.size > maxBytes) {
        continue
      }

      const relativePath = path.relative(rootRes.realRoot, realPath).split(path.sep).join('/')
      files.push({
        relativePath,
        realPath,
        mtimeMs: Math.round(stat.mtimeMs),
        size: stat.size,
      })
    }
  }

  walk(rootRes.realRoot)
  return { ok: true, realRoot: rootRes.realRoot, files }
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

function splitLongSection(text, maxChars = MAX_CHUNK_CHARS, overlap = CHUNK_OVERLAP_CHARS) {
  const trimmed = text.trim()
  if (!trimmed) return []
  if (trimmed.length <= maxChars) return [trimmed]

  const paragraphs = trimmed.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const parts = []
  let current = ''

  for (const para of paragraphs) {
    if (para.length > maxChars) {
      if (current) {
        parts.push(current)
        current = ''
      }
      let start = 0
      while (start < para.length) {
        const slice = para.slice(start, start + maxChars).trim()
        if (slice) parts.push(slice)
        if (start + maxChars >= para.length) break
        start += Math.max(1, maxChars - overlap)
      }
      continue
    }

    const candidate = current ? `${current}\n\n${para}` : para
    if (candidate.length <= maxChars) {
      current = candidate
    } else {
      if (current) parts.push(current)
      current = para
    }
  }

  if (current) parts.push(current)
  return parts
}

function chunkMarkdown(relativePath, rawContent) {
  if (typeof rawContent !== 'string' || !rawContent.trim()) return []
  const lines = rawContent.replace(/\r\n/g, '\n').split('\n')
  const sections = []
  let currentTitle = 'Geral'
  let currentLines = []

  const flush = () => {
    const body = currentLines.join('\n').trim()
    if (body) {
      sections.push({ section: currentTitle, body })
    }
    currentLines = []
  }

  for (const line of lines) {
    const headingMatch = /^(#{1,4})\s+(.+?)\s*#*$/.exec(line)
    if (headingMatch) {
      flush()
      currentTitle = headingMatch[2].trim().slice(0, 120) || 'Seção'
      continue
    }
    currentLines.push(line)
  }
  flush()

  const chunks = []
  let chunkIndex = 0
  for (const sec of sections) {
    const pieces = splitLongSection(sec.body)
    for (const piece of pieces) {
      chunks.push({
        relativePath,
        section: sec.section,
        chunkIndex: chunkIndex++,
        text: piece,
      })
    }
  }
  return chunks
}

module.exports = {
  MAX_MARKDOWN_FILE_BYTES,
  MAX_MARKDOWN_FILES,
  MAX_CHUNK_CHARS,
  isMarkdownFile,
  resolveAuthorizedRoot,
  isPathInsideRoot,
  resolveSafeRelativePath,
  listMarkdownFiles,
  sha256Text,
  chunkMarkdown,
}

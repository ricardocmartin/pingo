const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const MAX_TITLE_LENGTH = 200
const MAX_IN_MINUTES = 60 * 24 * 30 // 30 dias

function getLocalTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

function formatDueAt(dueAtMs, timezone) {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: timezone || getLocalTimezone(),
    }).format(new Date(dueAtMs))
  } catch {
    return new Date(dueAtMs).toISOString()
  }
}

function resolveDueTimestamp({ dueAtIso, inMinutes }) {
  const now = Date.now()
  if (typeof inMinutes === 'number' && Number.isFinite(inMinutes)) {
    if (inMinutes < 1 || inMinutes > MAX_IN_MINUTES) {
      return { ok: false, error: `inMinutes deve ficar entre 1 e ${MAX_IN_MINUTES} minutos.` }
    }
    return { ok: true, dueAtMs: Math.round(now + inMinutes * 60 * 1000) }
  }
  if (typeof dueAtIso === 'string' && dueAtIso.trim()) {
    const parsed = Date.parse(dueAtIso.trim())
    if (!Number.isFinite(parsed)) {
      return { ok: false, error: 'Data/hora inválida. Use formato ISO-8601 (ex.: 2026-12-21T15:00:00-03:00).' }
    }
    if (parsed <= now - 5000) {
      return { ok: false, error: 'A data/hora do lembrete precisa estar no futuro.' }
    }
    return { ok: true, dueAtMs: parsed }
  }
  return { ok: false, error: 'Informe dueAtIso (ISO-8601) ou inMinutes (minutos a partir de agora).' }
}

function createRemindersStore(dbPath) {
  if (!dbPath) throw new Error('dbPath é obrigatório para RemindersStore')
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      due_at INTEGER NOT NULL,
      timezone TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      fired_at INTEGER,
      cancelled_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_reminders_status_due ON reminders(status, due_at);
  `)

  function serializeRow(row) {
    const dueAt = Number(row.due_at)
    const timezone = String(row.timezone)
    return {
      id: String(row.id),
      title: String(row.title),
      dueAt,
      dueAtIso: new Date(dueAt).toISOString(),
      dueAtFormatted: formatDueAt(dueAt, timezone),
      timezone,
      status: String(row.status),
      createdAt: Number(row.created_at),
      firedAt: row.fired_at ? Number(row.fired_at) : null,
      cancelledAt: row.cancelled_at ? Number(row.cancelled_at) : null,
    }
  }

  function createReminder({ title, dueAtIso, inMinutes, timezone }) {
    const cleanTitle = typeof title === 'string' ? title.trim() : ''
    if (!cleanTitle) return { ok: false, error: 'Título do lembrete não pode ficar vazio.' }
    if (cleanTitle.length > MAX_TITLE_LENGTH) {
      return { ok: false, error: `Título excede ${MAX_TITLE_LENGTH} caracteres.` }
    }
    const due = resolveDueTimestamp({ dueAtIso, inMinutes })
    if (!due.ok) return due

    const tz = typeof timezone === 'string' && timezone.trim() ? timezone.trim().slice(0, 64) : getLocalTimezone()
    const id = crypto.randomUUID().slice(0, 8)
    const now = Date.now()

    db.prepare(
      `INSERT INTO reminders (id, title, due_at, timezone, status, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?)`,
    ).run(id, cleanTitle, due.dueAtMs, tz, now)

    const row = db.prepare('SELECT * FROM reminders WHERE id = ?').get(id)
    return { ok: true, reminder: serializeRow(row) }
  }

  function listReminders({ includeAll = false } = {}) {
    const rows = includeAll
      ? db.prepare('SELECT * FROM reminders ORDER BY due_at ASC LIMIT 50').all()
      : db.prepare("SELECT * FROM reminders WHERE status = 'pending' ORDER BY due_at ASC LIMIT 50").all()
    return rows.map(serializeRow)
  }

  function cancelReminder(id) {
    const cleanId = typeof id === 'string' ? id.trim() : ''
    if (!cleanId) return { ok: false, error: 'Informe o ID do lembrete.' }
    const now = Date.now()
    const info = db
      .prepare("UPDATE reminders SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'pending'")
      .run(now, cleanId)
    if (info.changes === 0) {
      return { ok: false, error: 'Lembrete pendente não encontrado com este ID.' }
    }
    const row = db.prepare('SELECT * FROM reminders WHERE id = ?').get(cleanId)
    return { ok: true, reminder: serializeRow(row) }
  }

  function claimDueReminders(nowMs = Date.now()) {
    const rows = db
      .prepare("SELECT * FROM reminders WHERE status = 'pending' AND due_at <= ? ORDER BY due_at ASC")
      .all(nowMs)
    if (rows.length === 0) return []
    const claimed = []
    db.exec('BEGIN')
    try {
      const deleteStmt = db.prepare("DELETE FROM reminders WHERE id = ? AND status = 'pending'")
      for (const row of rows) {
        const res = deleteStmt.run(row.id)
        if (res.changes > 0) {
          claimed.push(serializeRow({ ...row, status: 'fired', fired_at: nowMs }))
        }
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return claimed
  }

  function close() {
    try {
      db.close()
    } catch {
      // ignora
    }
  }

  return {
    createReminder,
    listReminders,
    cancelReminder,
    claimDueReminders,
    close,
  }
}

module.exports = {
  getLocalTimezone,
  formatDueAt,
  resolveDueTimestamp,
  createRemindersStore,
}

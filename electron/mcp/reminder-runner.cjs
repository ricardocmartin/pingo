const { createRemindersStore } = require('./reminders-store.cjs')

const DEFAULT_POLL_MS = 15000

function createReminderRunner(options = {}) {
  const dbPath = options.dbPath
  if (!dbPath) throw new Error('dbPath é obrigatório para ReminderRunner')
  const pollMs = typeof options.pollMs === 'number' && options.pollMs >= 100 ? options.pollMs : DEFAULT_POLL_MS
  const onReminderFired = typeof options.onReminderFired === 'function' ? options.onReminderFired : () => {}

  const store = createRemindersStore(dbPath)
  let timer = null

  function tick(nowMs = Date.now()) {
    const due = store.claimDueReminders(nowMs)
    for (const reminder of due) {
      try {
        onReminderFired(reminder)
      } catch {
        // não interrompe outros lembretes
      }
    }
    return due
  }

  function start() {
    if (timer) return
    tick()
    timer = setInterval(() => {
      tick()
    }, pollMs)
    if (typeof timer.unref === 'function') timer.unref()
  }

  function stop() {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    store.close()
  }

  return {
    start,
    stop,
    tick,
    listReminders: (opts) => store.listReminders(opts),
    createReminder: (args) => store.createReminder(args),
    cancelReminder: (id) => store.cancelReminder(id),
  }
}

module.exports = {
  createReminderRunner,
}

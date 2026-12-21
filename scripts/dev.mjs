import { spawn } from 'node:child_process'
import electron from 'electron'
import { createServer } from 'vite'

const server = await createServer()
await server.listen()
const child = spawn(electron, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, PINGO_DEV: '1' },
})
let stopping = false
async function stop(code = 0) {
  if (stopping) return
  stopping = true
  if (child.exitCode === null) child.kill()
  await server.close()
  process.exitCode = code
}
child.on('error', (error) => {
  console.error(error)
  void stop(1)
})
child.on('exit', (code) => { void stop(code ?? 0) })
process.on('SIGINT', () => { void stop() })
process.on('SIGTERM', () => { void stop() })

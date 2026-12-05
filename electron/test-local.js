'use strict'

/**
 * Prueba de extremo a extremo del modo local, sin Electron ni ACE-Step.
 *
 * Arranca el servidor, genera una canción corta, comprueba que el WAV es
 * válido, prueba el historial, la subida de referencia y el borrado.
 *
 *   node electron/test-local.js
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { startServer } = require('./server')

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'melodyflow-test-'))
let server = null
const results = []

function check(name, condition, detail = '') {
  results.push({ name, condition: Boolean(condition) })
  console.log(`[${condition ? 'OK   ' : 'FALLO'}] ${name}${detail ? ' — ' + detail : ''}`)
}

async function postJson(base, route, payload) {
  const res = await fetch(base + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return { res, json: await res.json() }
}

async function main() {
  server = await startServer({
    rootDir: path.join(__dirname, '..'),
    outputDir: path.join(tmpDir, 'output'),
    refsDir: path.join(tmpDir, 'refs'),
    historyFile: path.join(tmpDir, 'history.json'),
    aceStepUrl: 'http://127.0.0.1:1',
    port: 0,
    // "auto" es lo que usa la app: sin ACE-Step debe caer en local solo.
    mode: 'auto',
  })

  check('sin ACE-Step cae en modo local', server.mode === 'local', server.url)

  const health = await (await fetch(server.url + '/health')).json()
  check('health informa del modo local', health.code === 200 && health.data.mode === 'local')

  const page = await fetch(server.url + '/index.html?app=1')
  const html = await page.text()
  check('sirve la interfaz', page.ok && html.includes('MelodyFlow'))

  const { res: releaseRes, json: release } = await postJson(server.url, '/release_task', {
    prompt: 'rock épico alegre con guitarra',
    lyrics: '',
    duration: 4,
    bpm: 120,
    batch_size: 1,
    task_type: 'text2music',
  })
  const taskId = release && release.data && release.data.task_id
  check('crea la tarea de generación', releaseRes.ok && Boolean(taskId), taskId)

  let item = null
  for (let attempt = 0; attempt < 150; attempt++) {
    const { json } = await postJson(server.url, '/query_result', { task_id_list: [taskId] })
    item = (json.data || []).find((entry) => entry.task_id === taskId)
    if (item && item.status !== 0) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  check('la generación termina', item && item.status === 1, item ? 'status ' + item.status : 'sin respuesta')

  const audios = item && item.status === 1 ? JSON.parse(item.result) : []
  check('devuelve una pista', Array.isArray(audios) && audios.length === 1)
  check('los metadatos son coherentes',
    audios[0] && audios[0].bpm === 120 && Number(audios[0].duration) === 4 && Boolean(audios[0].keyscale),
    audios[0] ? `${audios[0].bpm} BPM, ${audios[0].duration}s, ${audios[0].keyscale}` : '')

  const audioRes = await fetch(server.url + audios[0].file)
  const audioBuffer = Buffer.from(await audioRes.arrayBuffer())
  check('el audio es un WAV válido',
    audioRes.ok && audioBuffer.slice(0, 4).toString() === 'RIFF' && audioBuffer.length > 44100,
    audioBuffer.length + ' bytes')

  const history = await (await fetch(server.url + '/get_history')).json()
  check('la canción aparece en el historial',
    Array.isArray(history.data) && history.data.some((entry) => entry.task_id === taskId))

  // Subida de referencia (necesaria para el modo remix de la interfaz).
  const form = new FormData()
  form.append('file', new Blob([audioBuffer], { type: 'audio/wav' }), 'referencia.wav')
  const uploadRes = await fetch(server.url + '/upload_reference', { method: 'POST', body: form })
  const upload = await uploadRes.json()
  check('acepta audio de referencia',
    uploadRes.ok && upload.code === 200 && Boolean(upload.data && upload.data.path))
  const refRes = await fetch(server.url + '/v1/audio?path=' + encodeURIComponent(upload.data.path))
  check('sirve el audio de referencia', refRes.ok)

  const { json: deleted } = await postJson(server.url, '/delete_result', { task_id: taskId })
  check('elimina la canción', deleted.code === 200)
  const afterDelete = await fetch(server.url + audios[0].file)
  check('el archivo eliminado ya no existe', afterDelete.status === 404)

  const failed = results.filter((entry) => !entry.condition).length
  console.log(`\nRESULTADO: ${results.length - failed} pasaron, ${failed} fallaron`)

  // La limpieza del temporal nunca debe afectar el resultado de la prueba.
  const cleanup = async () => {
    try {
      await server.close()
    } catch {
      // Ignorado: el servidor se cierra igual en el catch.
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // En Windows a veces falla el borrado de temporales: no es un fallo
      // de la prueba, solo de limpieza.
    }
  }

  await cleanup()
  process.exit(failed ? 1 : 0)
}

main().catch(async (err) => {
  console.error('ERROR:', err && err.stack ? err.stack : err)
  try {
    if (server) await server.close()
  } catch {
    // Nada que hacer.
  }
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  } catch {
    // Ignorado: la limpieza nunca debe enmascarar el error real.
  }
  process.exit(1)
})

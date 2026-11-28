'use strict'
const test = require('node:test')
const assert = require('node:assert')
const createPlugin = require('..')

function mockApp (position) {
  const app = {
    position,
    messages: [],
    status: '',
    getSelfPath: (path) => (path === 'navigation.position' && app.position ? { value: app.position } : undefined),
    handleMessage: (id, delta) => app.messages.push(delta),
    setPluginStatus: (s) => { app.status = s },
    debug: () => {}
  }
  return app
}

const valuesOf = (app) => app.messages.flatMap((m) => m.updates.flatMap((u) => u.values || []))
const paths = (app) => new Set(valuesOf(app).map((v) => v.path))

test('publishes meta, times and current state, then recomputes times only when needed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date('2024-06-21T20:00:00Z') })
  const app = mockApp({ latitude: 34.4, longitude: -119.7 })
  const plugin = createPlugin(app)
  plugin.start({})
  assert.ok(app.messages[0].updates[0].meta.length > 10)

  t.mock.timers.tick(1000)
  const first = paths(app)
  for (const p of ['environment.sunlight.times.sunrise', 'environment.sunlight.times.sunset',
    'environment.sun', 'environment.mode', 'environment.moon.fraction', 'environment.moon.phaseName',
    'environment.moon.azimuth', 'environment.moon.altitude', 'environment.moon.visible',
    'environment.moon.times.rise', 'environment.sunlight.times.nextSunrise']) {
    assert.ok(first.has(p), p)
  }
  const sun = valuesOf(app).find((v) => v.path === 'environment.sun').value
  assert.strictEqual(sun, 'day')
  assert.match(app.status, /^day · sunrise \d\d:\d\d, sunset \d\d:\d\d · moon \d+%/)

  // Next tick, same place: no times, no repeated mode.
  app.messages = []
  t.mock.timers.tick(5 * 60000)
  assert.ok(!paths(app).has('environment.sunlight.times.sunrise'))
  assert.ok(!paths(app).has('environment.mode'))
  assert.ok(paths(app).has('environment.moon.azimuth'))

  // Moved 30 nm: times recomputed.
  app.messages = []
  app.position = { latitude: 34.9, longitude: -119.7 }
  t.mock.timers.tick(5 * 60000)
  assert.ok(paths(app).has('environment.sunlight.times.sunrise'))
  plugin.stop()
})

test('wakes at sunset to flip environment.mode', (t) => {
  // Sunset in Santa Barbara 2024-06-22T03:14:30Z; start 3 minutes before.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date('2024-06-22T03:11:30Z') })
  const app = mockApp({ latitude: 34.4, longitude: -119.7 })
  const plugin = createPlugin(app)
  plugin.start({ updateInterval: 60 })
  t.mock.timers.tick(1000)
  assert.deepStrictEqual(valuesOf(app).filter((v) => v.path === 'environment.mode').map((v) => v.value), ['day'])
  t.mock.timers.tick(4 * 60000) // well inside the 60-minute interval
  assert.deepStrictEqual(valuesOf(app).filter((v) => v.path === 'environment.mode').map((v) => v.value), ['day', 'night'])
  plugin.stop()
})

test('waits for a position, or uses the fallback', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date('2024-06-21T20:00:00Z') })
  const app = mockApp(null)
  const plugin = createPlugin(app)
  plugin.start({})
  t.mock.timers.tick(1000)
  assert.match(app.status, /Waiting/)
  plugin.stop()

  const app2 = mockApp(null)
  const plugin2 = createPlugin(app2)
  plugin2.start({ fallbackLatitude: 34.4, fallbackLongitude: -119.7 })
  t.mock.timers.tick(1000)
  assert.ok(paths(app2).has('environment.sun'))
  plugin2.stop()
})

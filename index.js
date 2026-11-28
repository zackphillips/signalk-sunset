'use strict'

const astro = require('./lib/astro')

const MIN = 60000
const NM = 1852
const MODE_ALTITUDE = -0.833 * (Math.PI / 180) // sunrise/sunset

const SUN_TIME_NAMES = ['nightEnd', 'nauticalDawn', 'dawn', 'sunrise', 'sunriseEnd', 'solarNoon',
  'sunsetStart', 'sunset', 'dusk', 'nauticalDusk', 'night', 'nadir']

const META = {
  'environment.sun': { description: "Phase of the sun at the vessel's position: night, nauticalDawn, dawn, sunrise, day, sunset, dusk or nauticalDusk" },
  'environment.mode': { description: 'day or night, switched at sunrise and sunset' },
  'environment.sunlight.altitude': { units: 'rad', description: 'Altitude of the sun above the horizon' },
  'environment.sunlight.azimuth': { units: 'rad', description: 'Azimuth of the sun, clockwise from true north' },
  'environment.sunlight.times.nextSunrise': { units: 'RFC 3339 (UTC)', description: 'The next sunrise' },
  'environment.sunlight.times.nextSunset': { units: 'RFC 3339 (UTC)', description: 'The next sunset' },
  'environment.moon.fraction': { units: 'ratio', description: 'Illuminated fraction of the moon' },
  'environment.moon.phase': { units: 'ratio', description: 'Moon phase: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter' },
  'environment.moon.phaseName': { description: 'Name of the moon phase' },
  'environment.moon.angle': { units: 'rad', description: 'Midpoint angle of the bright limb (negative while waxing)' },
  'environment.moon.altitude': { units: 'rad', description: 'Altitude of the moon above the horizon' },
  'environment.moon.azimuth': { units: 'rad', description: 'Azimuth of the moon, clockwise from true north' },
  'environment.moon.visible': { description: 'Whether the moon is above the horizon' },
  'environment.moon.times.rise': { units: 'RFC 3339 (UTC)', description: 'Moonrise today (local mean time), if any' },
  'environment.moon.times.set': { units: 'RFC 3339 (UTC)', description: 'Moonset today (local mean time), if any' }
}
for (const name of SUN_TIME_NAMES) {
  META[`environment.sunlight.times.${name}`] = { units: 'RFC 3339 (UTC)', description: `Time today of ${name} at the vessel's position` }
}

function distanceMetres (a, b) {
  const r = Math.PI / 180
  const dLat = (b.latitude - a.latitude) * r
  const dLon = (b.longitude - a.longitude) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * r) * Math.cos(b.latitude * r) * Math.sin(dLon / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)))
}

const isPosition = (p) => p != null && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) &&
  Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180

const iso = (d) => (d ? d.toISOString() : null)

module.exports = function (app) {
  const plugin = {
    id: 'signalk-sunset',
    name: 'Sunset — sun & moon',
    description: 'Sunrise, sunset, day/night and moon phase, position and rise/set — computed locally, a few times an hour'
  }

  let options = {}
  let timer = null
  let daily = null // { day, position, sun, sunTomorrow, moon }
  let publishedMode
  let stopped = true

  plugin.schema = {
    type: 'object',
    properties: {
      updateInterval: {
        type: 'number',
        title: 'Update interval (minutes)',
        description: 'How often to refresh sun and moon position. Day/night and phase changes are also scheduled for the exact minute they happen.',
        default: 5,
        minimum: 1
      },
      recomputeDistance: {
        type: 'number',
        title: 'Recompute distance (nautical miles)',
        description: "Recompute the day's rise and set times once the vessel has moved this far. 10 nm shifts sunrise by under a minute.",
        default: 10,
        minimum: 0.1
      },
      publishMode: {
        type: 'boolean',
        title: 'Set environment.mode to day/night at sunrise and sunset',
        description: 'Published only when it changes, so a manual day/night switch holds until the next sunrise or sunset.',
        default: true
      },
      fallbackLatitude: { type: 'number', title: 'Fallback latitude (used when there is no navigation.position)' },
      fallbackLongitude: { type: 'number', title: 'Fallback longitude (used when there is no navigation.position)' }
    }
  }

  function currentPosition () {
    const p = app.getSelfPath('navigation.position')
    const value = p && p.value !== undefined ? p.value : p
    if (isPosition(value)) return { latitude: value.latitude, longitude: value.longitude }
    const fallback = { latitude: options.fallbackLatitude, longitude: options.fallbackLongitude }
    return isPosition(fallback) ? fallback : null
  }

  function send (values) {
    app.handleMessage(plugin.id, { updates: [{ values }] })
  }

  // Rise/set times: once per local day, or when the boat has moved far enough.
  function computeDaily (now, pos) {
    const midnight = astro.localMidnight(now, pos.longitude)
    const day = midnight.valueOf()
    const moved = daily ? distanceMetres(daily.position, pos) : Infinity
    if (daily && daily.day === day && moved < options.recomputeDistance * NM) return false

    daily = {
      day,
      position: pos,
      sun: astro.sunTimes(midnight, pos.latitude, pos.longitude),
      sunTomorrow: astro.sunTimes(new Date(day + 1440 * MIN), pos.latitude, pos.longitude),
      moon: astro.moonTimes(midnight, pos.latitude, pos.longitude),
      moonTomorrow: astro.moonTimes(new Date(day + 1440 * MIN), pos.latitude, pos.longitude)
    }
    app.debug(`Recomputed rise/set times for ${midnight.toISOString()} at ${pos.latitude.toFixed(3)},${pos.longitude.toFixed(3)}`)
    return true
  }

  function nextOf (name, now) {
    for (const times of [daily.sun, daily.sunTomorrow]) {
      if (times[name] && times[name] > now) return times[name]
    }
    return null
  }

  // The next moment something we publish changes state: a sun phase boundary,
  // or moonrise/moonset.
  function nextEvent (now) {
    const candidates = []
    for (const times of [daily.sun, daily.sunTomorrow]) {
      for (const [, rise, set] of astro.SUN_EVENTS) candidates.push(times[rise], times[set])
    }
    candidates.push(daily.moon.rise, daily.moon.set, daily.moonTomorrow.rise, daily.moonTomorrow.set)
    return candidates.filter((t) => t && t > now).sort((a, b) => a - b)[0] || null
  }

  function update () {
    timer = null
    if (stopped) return
    const now = new Date()
    const pos = currentPosition()
    if (!pos) {
      app.setPluginStatus('Waiting for navigation.position (or set a fallback position)')
      schedule(MIN / 2)
      return
    }

    const values = []
    if (computeDaily(now, pos)) {
      for (const name of SUN_TIME_NAMES) values.push({ path: `environment.sunlight.times.${name}`, value: iso(daily.sun[name]) })
      values.push(
        { path: 'environment.moon.times.rise', value: iso(daily.moon.rise) },
        { path: 'environment.moon.times.set', value: iso(daily.moon.set) },
        { path: 'environment.moon.times.alwaysUp', value: daily.moon.alwaysUp },
        { path: 'environment.moon.times.alwaysDown', value: daily.moon.alwaysDown }
      )
    }

    // Current state: a handful of trig calls, cheap enough to do every tick.
    const sun = astro.sunPosition(now, pos.latitude, pos.longitude)
    const sunSoon = astro.sunPosition(new Date(now.valueOf() + MIN), pos.latitude, pos.longitude)
    const phase = astro.sunPhase(sun.altitude, sunSoon.altitude > sun.altitude)
    const mode = sun.altitude >= MODE_ALTITUDE ? 'day' : 'night'
    const moon = astro.moonPosition(now, pos.latitude, pos.longitude)
    const illum = astro.moonIllumination(now)
    const nextSunrise = nextOf('sunrise', now)
    const nextSunset = nextOf('sunset', now)

    values.push(
      { path: 'environment.sun', value: phase },
      { path: 'environment.sunlight.altitude', value: sun.altitude },
      { path: 'environment.sunlight.azimuth', value: sun.azimuth },
      { path: 'environment.sunlight.times.nextSunrise', value: iso(nextSunrise) },
      { path: 'environment.sunlight.times.nextSunset', value: iso(nextSunset) },
      { path: 'environment.moon.fraction', value: illum.fraction },
      { path: 'environment.moon.phase', value: illum.phase },
      { path: 'environment.moon.phaseName', value: astro.moonPhaseName(illum.phase) },
      { path: 'environment.moon.angle', value: illum.angle },
      { path: 'environment.moon.altitude', value: moon.altitude },
      { path: 'environment.moon.azimuth', value: moon.azimuth },
      { path: 'environment.moon.visible', value: moon.aboveHorizon }
    )
    if (options.publishMode && mode !== publishedMode) {
      values.push({ path: 'environment.mode', value: mode })
      publishedMode = mode
    }
    send(values)

    const hhmm = (d) => (d ? d.toTimeString().slice(0, 5) : '—')
    app.setPluginStatus(
      `${phase} · sunrise ${hhmm(nextSunrise)}, sunset ${hhmm(nextSunset)} · ` +
      `moon ${Math.round(illum.fraction * 100)}% ${astro.moonPhaseName(illum.phase).toLowerCase()}` +
      `${moon.aboveHorizon ? ', up' : ', down'}`
    )

    // Wake at the next tick, or just after the next phase change if sooner.
    let delay = options.updateInterval * MIN
    const event = nextEvent(now)
    if (event) delay = Math.min(delay, event - now + 5000)
    // At local midnight the day rolls over and times are recomputed.
    delay = Math.min(delay, daily.day + 1440 * MIN - now + 5000)
    schedule(Math.max(delay, 5000))
  }

  function schedule (ms) {
    if (timer) clearTimeout(timer)
    timer = setTimeout(update, ms)
  }

  plugin.start = function (opts) {
    options = Object.assign({ updateInterval: 5, recomputeDistance: 10, publishMode: true }, opts)
    stopped = false
    daily = null
    publishedMode = undefined
    app.handleMessage(plugin.id, {
      updates: [{ meta: Object.entries(META).map(([path, value]) => ({ path, value })) }]
    })
    schedule(1000) // let the position arrive first
  }

  plugin.stop = function () {
    stopped = true
    if (timer) clearTimeout(timer)
    timer = null
  }

  return plugin
}

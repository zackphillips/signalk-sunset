#!/usr/bin/env node
'use strict'

// Development check, never run by the plugin: compares lib/astro.js with
//   1. astronomy-engine (a devDependency, offline, VSOP87-grade): sun events,
//      moonrise/moonset, illumination and moon altitude/azimuth. This is the
//      strict reference.
//   2. sunrise-sunset.org (free, no key): sun rise/set, noon and twilights —
//      an independent sanity check against gross bugs (wrong day, sign, time
//      zone). It holds the sun's declination fixed through the day, which puts
//      it several minutes out at high latitudes, so it gets a looser tolerance
//      there.
//
//   npm run verify             both
//   npm run verify -- --offline   astronomy-engine only
//
// Exits 1 if anything is outside tolerance.

const A = require('astronomy-engine')
const astro = require('../lib/astro')

const offline = process.argv.includes('--offline')

const PLACES = [
  ['Santa Barbara', 34.4, -119.7],
  ['Helsinki', 60.17, 24.94],
  ['Sydney', -33.86, 151.21],
  ['Gulf of Guinea', 0, 0],
  ['Honolulu', 21.3, -157.86],
  ['Tromsø', 69.65, 18.96]
]
const DATES = ['2026-01-15', '2026-03-20', '2026-06-21', '2026-09-23', '2026-11-28']

const TOL = {
  sunMin: 1, // minutes
  apiMin: (lat) => (Math.abs(lat) <= 55 ? 1 : 5),
  moonMin: 2,
  fraction: 0.005,
  angleDeg: 0.1
}

const deg = 180 / Math.PI
const results = { checked: 0, failed: 0, skipped: 0 }
const worst = {}

function check (label, kind, error, tolerance, detail) {
  results.checked++
  worst[kind] = Math.max(worst[kind] || 0, error)
  if (error > tolerance) {
    results.failed++
    console.log(`  ✖ ${label}: off by ${error.toFixed(3)} (tolerance ${tolerance}) ${detail || ''}`)
  }
}

// The local mean-time days around the API's date, so an event is matched to
// whichever of ours is nearest regardless of how either side defines "the day".
function nearestEvent (name, when, lat, lon, fn) {
  const mid = astro.localMidnight(when, lon).valueOf()
  const day = 86400000
  return [mid - day, mid, mid + day]
    .map((t) => fn(new Date(t), lat, lon)[name])
    .filter(Boolean)
    .sort((a, b) => Math.abs(a - when) - Math.abs(b - when))[0] || null
}

const minutes = (a, b) => Math.abs(a - b) / 60000

// ---- sunrise-sunset.org ----

const API_EVENTS = {
  sunrise: 'sunrise',
  sunset: 'sunset',
  solar_noon: 'solarNoon',
  civil_twilight_begin: 'dawn',
  civil_twilight_end: 'dusk',
  nautical_twilight_begin: 'nauticalDawn',
  nautical_twilight_end: 'nauticalDusk',
  astronomical_twilight_begin: 'nightEnd',
  astronomical_twilight_end: 'night'
}

async function verifyApi () {
  console.log('sunrise-sunset.org')
  for (const [place, lat, lon] of PLACES) {
    for (const date of DATES) {
      const url = `https://api.sunrise-sunset.org/json?lat=${lat}&lng=${lon}&date=${date}&formatted=0`
      let body
      try {
        const res = await fetch(url, { headers: { 'User-Agent': 'signalk-sunset-verify' }, signal: AbortSignal.timeout(15000) })
        body = await res.json()
        if (body.status !== 'OK') throw new Error(body.status)
      } catch (err) {
        results.skipped++
        console.log(`  – ${place} ${date}: request failed (${err.message}), skipped`)
        continue
      }
      for (const [key, ours] of Object.entries(API_EVENTS)) {
        const theirs = new Date(body.results[key])
        // The API reports an event that doesn't happen as 1970-01-01.
        if (theirs.getUTCFullYear() < 2000) continue
        const mine = nearestEvent(ours, theirs, lat, lon, astro.sunTimes)
        if (!mine) {
          results.checked++
          results.failed++
          console.log(`  ✖ ${place} ${date} ${ours}: API has ${theirs.toISOString()}, we have none`)
          continue
        }
        check(`${place} ${date} ${ours}`, 'API sun events (min)', minutes(mine, theirs), TOL.apiMin(lat),
          `ours ${mine.toISOString()} vs ${theirs.toISOString()}`)
      }
      await new Promise((resolve) => setTimeout(resolve, 250)) // be polite
    }
  }
}

// ---- astronomy-engine ----

const AE_SUN = [[-0.833, 'sunrise', 'sunset'], [-6, 'dawn', 'dusk'], [-12, 'nauticalDawn', 'nauticalDusk']]

function verifyAstronomyEngine () {
  console.log('astronomy-engine')
  for (const [place, lat, lon] of PLACES) {
    const obs = new A.Observer(lat, lon, 0)
    for (const date of DATES) {
      const start = astro.localMidnight(new Date(`${date}T12:00:00Z`), lon)

      for (const [h, rise, set] of AE_SUN) {
        for (const [dir, name] of [[+1, rise], [-1, set]]) {
          const ev = h === -0.833
            ? A.SearchRiseSet(A.Body.Sun, obs, dir, start, 1)
            : A.SearchAltitude(A.Body.Sun, obs, dir, start, 1, h)
          const mine = astro.sunTimes(start, lat, lon)[name]
          if (!ev && !mine) continue
          if (!ev || !mine) {
            results.checked++
            results.failed++
            console.log(`  ✖ ${place} ${date} ${name}: reference ${ev ? ev.date.toISOString() : 'none'}, ours ${mine ? mine.toISOString() : 'none'}`)
            continue
          }
          check(`${place} ${date} ${name}`, 'AE sun events (min)', minutes(mine, ev.date), TOL.sunMin)
        }
      }

      const mt = astro.moonTimes(start, lat, lon)
      for (const [dir, name] of [[+1, 'rise'], [-1, 'set']]) {
        const ev = A.SearchRiseSet(A.Body.Moon, obs, dir, start, 1)
        const mine = mt[name]
        if (!ev && !mine) continue
        if (!ev || !mine) {
          results.checked++
          results.failed++
          console.log(`  ✖ ${place} ${date} moon${name}: reference ${ev ? ev.date.toISOString() : 'none'}, ours ${mine ? mine.toISOString() : 'none'}`)
          continue
        }
        check(`${place} ${date} moon${name}`, 'AE moonrise/set (min)', minutes(mine, ev.date), TOL.moonMin)
      }

      for (let hour = 0; hour < 24; hour += 3) {
        const t = new Date(start.valueOf() + hour * 3600000)
        const ill = A.Illumination(A.Body.Moon, t)
        check(`${place} ${t.toISOString()} moon fraction`, 'AE moon fraction', Math.abs(ill.phase_fraction - astro.moonIllumination(t).fraction), TOL.fraction)

        const eq = A.Equator(A.Body.Moon, t, obs, true, true)
        const hor = A.Horizon(t, obs, eq.ra, eq.dec, 'normal')
        if (hor.altitude < 2 || hor.altitude > 80) continue // refraction models differ low down; azimuth is ill-defined overhead
        const mine = astro.moonPosition(t, lat, lon)
        check(`${place} ${t.toISOString()} moon altitude`, 'AE moon altitude (°)', Math.abs(hor.altitude - mine.altitude * deg), TOL.angleDeg)
        const dAz = Math.abs(hor.azimuth - mine.azimuth * deg) % 360
        check(`${place} ${t.toISOString()} moon azimuth`, 'AE moon azimuth (°)', Math.min(dAz, 360 - dAz), TOL.angleDeg)
      }
    }
  }
}

async function main () {
  if (offline) console.log('sunrise-sunset.org skipped (--offline)')
  else await verifyApi()
  verifyAstronomyEngine()

  console.log('\nWorst errors:')
  for (const [kind, error] of Object.entries(worst)) console.log(`  ${kind.padEnd(24)} ${error.toFixed(3)}`)
  console.log(`\n${results.checked} checks, ${results.failed} failed, ${results.skipped} API requests skipped`)
  process.exitCode = results.failed ? 1 : 0
}

main()

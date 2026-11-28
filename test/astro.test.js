'use strict'
const test = require('node:test')
const assert = require('node:assert')
const astro = require('../lib/astro')

const deg = 180 / Math.PI
const minutesApart = (a, b) => Math.abs(a - b) / 60000

// Reference times from astronomy-engine 2.1.19 (topocentric, standard refraction).
test('sunrise and sunset, Santa Barbara, 2024-06-21', () => {
  const mid = astro.localMidnight(new Date('2024-06-21T19:00:00Z'), -119.7)
  const t = astro.sunTimes(mid, 34.4, -119.7)
  assert.ok(minutesApart(t.sunrise, new Date('2024-06-21T12:47:04Z')) < 2, t.sunrise.toISOString())
  assert.ok(minutesApart(t.sunset, new Date('2024-06-22T03:14:30Z')) < 2, t.sunset.toISOString())
  assert.ok(t.dawn < t.sunrise && t.sunrise < t.sunriseEnd && t.sunriseEnd < t.solarNoon)
  assert.ok(t.solarNoon < t.sunsetStart && t.sunsetStart < t.sunset && t.sunset < t.dusk)
})

test('polar day and polar night give null rise and set', () => {
  const summer = astro.sunTimes(astro.localMidnight(new Date('2024-06-21T12:00:00Z'), 18.9), 78.2, 18.9)
  assert.strictEqual(summer.sunrise, null)
  assert.strictEqual(summer.sunset, null)
  const winter = astro.sunTimes(astro.localMidnight(new Date('2024-12-21T12:00:00Z'), 18.9), 78.2, 18.9)
  assert.strictEqual(winter.sunrise, null)
  assert.strictEqual(winter.dawn, null)
})

test('sun phase follows altitude and direction', () => {
  assert.strictEqual(astro.sunPhase(10 / deg, true), 'day')
  assert.strictEqual(astro.sunPhase(-0.5 / deg, true), 'sunrise')
  assert.strictEqual(astro.sunPhase(-0.5 / deg, false), 'sunset')
  assert.strictEqual(astro.sunPhase(-3 / deg, false), 'dusk')
  assert.strictEqual(astro.sunPhase(-9 / deg, true), 'nauticalDawn')
  assert.strictEqual(astro.sunPhase(-30 / deg, true), 'night')
})

test('moon illumination at known phases', () => {
  const full = astro.moonIllumination(new Date('2024-06-22T01:08:00Z'))
  assert.ok(full.fraction > 0.99)
  assert.strictEqual(astro.moonPhaseName(full.phase), 'Full Moon')
  const fresh = astro.moonIllumination(new Date('2024-07-05T22:57:00Z'))
  assert.ok(fresh.fraction < 0.01)
  assert.strictEqual(astro.moonPhaseName(fresh.phase), 'New Moon')
  const firstQuarter = astro.moonIllumination(new Date('2024-07-13T22:49:00Z'))
  assert.ok(Math.abs(firstQuarter.fraction - 0.5) < 0.02)
  assert.ok(Math.abs(firstQuarter.phase - 0.25) < 0.01)
})

test('moon times agree with moon altitude', () => {
  const mid = astro.localMidnight(new Date('2024-06-25T12:00:00Z'), -119.7)
  const t = astro.moonTimes(mid, 34.4, -119.7)
  for (const event of [t.rise, t.set].filter(Boolean)) {
    const before = astro.moonPosition(new Date(event - 120000), 34.4, -119.7).aboveHorizon
    const after = astro.moonPosition(new Date(event.valueOf() + 120000), 34.4, -119.7).aboveHorizon
    assert.notStrictEqual(before, after)
  }
})

test('positions are in range and azimuth is from north', () => {
  const noon = astro.sunPosition(new Date('2024-06-21T20:00:00Z'), 34.4, -119.7)
  assert.ok(Math.abs(noon.azimuth * deg - 180) < 20, `${noon.azimuth * deg}`)
  const m = astro.moonPosition(new Date(), 34.4, -119.7)
  assert.ok(m.azimuth >= 0 && m.azimuth < 2 * Math.PI)
  assert.ok(m.distance > 356e6 && m.distance < 407e6)
})

test('local midnight follows longitude', () => {
  const now = new Date('2024-06-21T03:00:00Z') // evening of the 20th in California
  assert.strictEqual(astro.localMidnight(now, -120).toISOString(), '2024-06-20T08:00:00.000Z')
  assert.strictEqual(astro.localMidnight(now, 0).toISOString(), '2024-06-21T00:00:00.000Z')
})

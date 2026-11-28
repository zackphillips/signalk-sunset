'use strict'

// Sun and moon positions good enough for a boat, at a few dozen trig calls
// each, with no ephemeris and no dependencies.
//
//   Sun:  the Astronomical Almanac's low-precision formulae (~0.01°).
//   Moon: Meeus, Astronomical Algorithms ch. 47, truncated to its largest
//         terms (~0.1°), corrected for topocentric parallax.
//
// Rise, set and twilight times come from sampling altitude hourly across the
// day and bisecting each horizon crossing, so they are as good as the
// positions: within a minute or so outside the polar circles.
//
// Angles returned are radians; azimuth is clockwise from true north.

const PI = Math.PI
const TWO_PI = 2 * PI
const rad = PI / 180
const HOUR = 3600000
const DAY = 24 * HOUR
const EARTH_RADIUS_KM = 6378.14
const MOON_RADIUS_KM = 1737.4

const normalize = (a) => ((a % TWO_PI) + TWO_PI) % TWO_PI
const signed = (a) => normalize(a + PI) - PI
const julianDay = (date) => date.valueOf() / DAY + 2440587.5
const daysJ2000 = (date) => julianDay(date) - 2451545.0

function obliquity (d) {
  return rad * (23.439291 - 0.0130042 * (d / 36525))
}

function toEquatorial (lon, lat, eps) {
  return {
    ra: Math.atan2(Math.sin(lon) * Math.cos(eps) - Math.tan(lat) * Math.sin(eps), Math.cos(lon)),
    dec: Math.asin(Math.sin(lat) * Math.cos(eps) + Math.cos(lat) * Math.sin(eps) * Math.sin(lon))
  }
}

// Greenwich mean sidereal time, radians.
const gmst = (d) => normalize(rad * (280.46061837 + 360.98564736629 * d))

function toHorizontal (date, d, ra, dec, lat, lon) {
  const phi = lat * rad
  const H = gmst(d) + lon * rad - ra
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H))
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H))
  return { altitude: alt, azimuth: normalize(az), hourAngle: signed(H) }
}

// Atmospheric refraction (Sæmundsson), radians in and out, for apparent
// altitude reported to the user. Clamped below the horizon.
function refraction (h) {
  const hd = Math.max(h / rad, -1)
  return rad * (1.02 / Math.tan(rad * (hd + 10.3 / (hd + 5.11)))) / 60
}

// ---- sun ----

function sunEcliptic (d) {
  const g = rad * (357.528 + 0.9856003 * d)
  const L = rad * (280.460 + 0.9856474 * d)
  return normalize(L + rad * (1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)))
}

function sunEquatorial (d) {
  return toEquatorial(sunEcliptic(d), 0, obliquity(d))
}

/** Geometric (unrefracted) altitude and azimuth of the sun's centre. */
function sunPosition (date, lat, lon) {
  const d = daysJ2000(date)
  const { ra, dec } = sunEquatorial(d)
  return toHorizontal(date, d, ra, dec, lat, lon)
}

// Sun event altitudes, degrees. -0.833 is the upper limb on the horizon
// after refraction; -0.3 the lower limb.
const SUN_EVENTS = [
  [-0.3, 'sunriseEnd', 'sunsetStart'],
  [-0.833, 'sunrise', 'sunset'],
  [-6, 'dawn', 'dusk'],
  [-12, 'nauticalDawn', 'nauticalDusk'],
  [-18, 'nightEnd', 'night']
]

/**
 * Times the function `altitudeAt(ms)` crosses `target` in [t0, t0 + span),
 * as { rising: Date[], setting: Date[] }. `samples` are altitudes at each
 * hour from t0, shared between targets so each costs only its bisections.
 */
function crossings (altitudeAt, samples, t0, target) {
  const rising = []
  const setting = []
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i] - target
    const b = samples[i + 1] - target
    if ((a < 0) === (b < 0)) continue
    let lo = t0 + i * HOUR
    let hi = lo + HOUR
    let flo = a
    for (let k = 0; k < 12; k++) { // 1 h / 2^12 ≈ 1 s
      const mid = (lo + hi) / 2
      const fm = altitudeAt(mid) - target
      if ((fm < 0) === (flo < 0)) { lo = mid; flo = fm } else hi = mid
    }
    ;(a < 0 ? rising : setting).push(new Date((lo + hi) / 2))
  }
  return { rising, setting }
}

function hourlySamples (altitudeAt, t0) {
  const samples = []
  for (let i = 0; i <= 24; i++) samples.push(altitudeAt(t0 + i * HOUR))
  return samples
}

/**
 * Sun events in the 24 hours from `start` (normally local midnight):
 * solarNoon, nadir, and each name in SUN_EVENTS. An event that does not
 * happen that day (polar day or night) is null.
 */
function sunTimes (start, lat, lon) {
  const t0 = start.valueOf()
  const altitudeAt = (ms) => sunPosition(new Date(ms), lat, lon).altitude
  const samples = hourlySamples(altitudeAt, t0)
  const result = {}
  for (const [h, riseName, setName] of SUN_EVENTS) {
    const c = crossings(altitudeAt, samples, t0, h * rad)
    result[riseName] = c.rising[0] || null
    result[setName] = c.setting[0] || null
  }
  // Transit: step the hour angle to zero (converges in two passes).
  let noon = t0 + 12 * HOUR
  for (let k = 0; k < 3; k++) noon -= (sunPosition(new Date(noon), lat, lon).hourAngle / TWO_PI) * DAY * 0.99727
  result.solarNoon = new Date(noon)
  result.nadir = new Date(noon - 12 * HOUR)
  return result
}

/**
 * Sun phase from its altitude and whether it is climbing: night,
 * nauticalDawn, dawn, sunrise, day, sunset, dusk or nauticalDusk — the values
 * signalk-derived-data uses for environment.sun.
 */
function sunPhase (altitude, rising) {
  const h = altitude / rad
  if (h >= -0.3) return 'day'
  if (h >= -0.833) return rising ? 'sunrise' : 'sunset'
  if (h >= -6) return rising ? 'dawn' : 'dusk'
  if (h >= -12) return rising ? 'nauticalDawn' : 'nauticalDusk'
  return 'night'
}

// ---- moon ----

// Meeus table 47.A (largest terms): D, M, M', F, Σl (1e-6°), Σr (1e-3 km)
const MOON_LR = [
  [0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111],
  [2, 0, 0, 0, 658314, -2955968], [0, 0, 2, 0, 213618, -569925],
  [0, 1, 0, 0, -185116, 48888], [0, 0, 0, 2, -114332, -3149],
  [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138],
  [2, 0, 1, 0, 53322, -170733], [2, -1, 0, 0, 45758, -204586],
  [0, 1, -1, 0, -40923, -129620], [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321],
  [0, 0, 1, 2, -12528, 0], [0, 0, 1, -2, 10980, 79661],
  [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208],
  [2, 1, 0, 0, -6766, 30824], [1, 0, -1, 0, -5163, -8379],
  [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831]
]
// Meeus table 47.B (largest terms): D, M, M', F, Σb (1e-6°)
const MOON_B = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693],
  [2, 0, 0, -1, 173237], [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271],
  [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198], [2, 0, 1, -1, 9266],
  [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324],
  [2, 0, 1, 1, 4200]
]

/** Geocentric ecliptic longitude, latitude (radians) and distance (km). */
function moonEcliptic (d) {
  const T = d / 36525
  const Lp = rad * (218.3164477 + 481267.88123421 * T)
  const D = rad * (297.8501921 + 445267.1114034 * T)
  const M = rad * (357.5291092 + 35999.0502909 * T)
  const Mp = rad * (134.9633964 + 477198.8675055 * T)
  const F = rad * (93.2720950 + 483202.0175233 * T)
  const E = 1 - 0.002516 * T
  let sl = 0
  let sr = 0
  let sb = 0
  for (const [cd, cm, cmp, cf, l, r] of MOON_LR) {
    const arg = cd * D + cm * M + cmp * Mp + cf * F
    const e = cm === 0 ? 1 : E
    sl += l * e * Math.sin(arg)
    sr += r * e * Math.cos(arg)
  }
  for (const [cd, cm, cmp, cf, b] of MOON_B) {
    sb += b * (cm === 0 ? 1 : E) * Math.sin(cd * D + cm * M + cmp * Mp + cf * F)
  }
  return {
    lon: normalize(Lp + rad * sl * 1e-6),
    lat: rad * sb * 1e-6,
    dist: 385000.56 + sr / 1000
  }
}

/** Topocentric geometric altitude, azimuth and distance (km) of the moon. */
function moonTopocentric (date, lat, lon) {
  const d = daysJ2000(date)
  const ecl = moonEcliptic(d)
  const { ra, dec } = toEquatorial(ecl.lon, ecl.lat, obliquity(d))
  const pos = toHorizontal(date, d, ra, dec, lat, lon)
  // Parallax lowers the moon by up to ~1° near the horizon.
  pos.altitude -= Math.asin((EARTH_RADIUS_KM / ecl.dist) * Math.cos(pos.altitude))
  pos.distance = ecl.dist
  return pos
}

// Altitude of the moon's centre when its upper limb is on the apparent
// horizon: refraction plus semi-diameter below it.
const moonHorizon = (distKm) => -(0.5667 * rad + Math.asin(MOON_RADIUS_KM / distKm))

/**
 * Apparent (refracted) altitude and azimuth in radians, distance in metres,
 * and whether any of the disc is above the horizon.
 */
function moonPosition (date, lat, lon) {
  const p = moonTopocentric(date, lat, lon)
  return {
    altitude: p.altitude + refraction(p.altitude),
    azimuth: p.azimuth,
    distance: p.distance * 1000,
    aboveHorizon: p.altitude > moonHorizon(p.distance)
  }
}

/**
 * fraction: illuminated fraction, 0–1.
 * phase: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter.
 * angle: position angle of the bright limb's midpoint, radians, measured
 * from north towards east (about +90° waning, -90°/270° waxing).
 */
function moonIllumination (date) {
  const d = daysJ2000(date)
  const eps = obliquity(d)
  const m = moonEcliptic(d)
  const sunLon = sunEcliptic(d)
  const s = toEquatorial(sunLon, 0, eps)
  const q = toEquatorial(m.lon, m.lat, eps)
  const sunDist = 149598000
  const psi = Math.acos(Math.sin(s.dec) * Math.sin(q.dec) + Math.cos(s.dec) * Math.cos(q.dec) * Math.cos(s.ra - q.ra))
  const i = Math.atan2(sunDist * Math.sin(psi), m.dist - sunDist * Math.cos(psi))
  const angle = Math.atan2(
    Math.cos(s.dec) * Math.sin(s.ra - q.ra),
    Math.sin(s.dec) * Math.cos(q.dec) - Math.cos(s.dec) * Math.sin(q.dec) * Math.cos(s.ra - q.ra)
  )
  return {
    fraction: (1 + Math.cos(i)) / 2,
    phase: normalize(m.lon - sunLon) / TWO_PI,
    angle
  }
}

const PHASE_NAMES = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous',
  'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent']

/** Eight names; each principal phase gets a window of ±1/16 of a cycle. */
function moonPhaseName (phase) {
  return PHASE_NAMES[Math.floor((((phase + 1 / 16) % 1) + 1) % 1 * 8) % 8]
}

/**
 * Moonrise and moonset in the 24 hours from `start`. Either may be null (the
 * moon rises about 50 minutes later each day, so most months have one day
 * without a rise and one without a set); if both are, alwaysUp or alwaysDown
 * says which.
 */
function moonTimes (start, lat, lon) {
  const t0 = start.valueOf()
  const altitudeAt = (ms) => {
    const p = moonTopocentric(new Date(ms), lat, lon)
    return p.altitude - moonHorizon(p.distance)
  }
  const samples = hourlySamples(altitudeAt, t0)
  const c = crossings(altitudeAt, samples, t0, 0)
  const rise = c.rising[0] || null
  const set = c.setting[0] || null
  const none = !rise && !set
  return { rise, set, alwaysUp: none && samples[0] > 0, alwaysDown: none && samples[0] <= 0 }
}

/**
 * Midnight, local mean time at `lon`, that begins the day containing `date`,
 * so "today" follows the boat's longitude rather than the server's time zone.
 */
function localMidnight (date, lon) {
  const offset = (lon / 360) * DAY
  return new Date(Math.floor((date.valueOf() + offset) / DAY) * DAY - offset)
}

module.exports = {
  sunPosition,
  sunTimes,
  sunPhase,
  moonPosition,
  moonIllumination,
  moonPhaseName,
  moonTimes,
  localMidnight,
  SUN_EVENTS
}

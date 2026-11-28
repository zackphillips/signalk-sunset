# signalk-sunset

A Signal K server plugin that publishes sunrise, sunset and twilight times, whether it is day or night, and the moon's phase, illumination, position and rise/set — a small, focused alternative to the sun and moon calculations in `signalk-derived-data`.

It is built to be cheap:

- **No dependencies.** The sun and moon positions are compact closed-form models (the Astronomical Almanac's low-precision sun; Meeus's lunar series, truncated, with topocentric parallax).
- **Low frequency.** It doesn't subscribe to position updates. It reads `navigation.position` on a timer (default every 5 minutes).
- **Rise and set times are computed once per day.** They are recomputed when the local day rolls over or when the vessel has moved more than a set distance (default 10 nm, which moves sunrise by under a minute).
- **Changes land on time anyway.** Between ticks it sets one timer for the next sun-phase boundary or moonrise/moonset, so `environment.mode` flips at sunset itself, not up to a tick later.

On a Raspberry Pi 4 a daily recompute takes about 2 ms and each tick about 0.02 ms.

## Accuracy

`npm run verify` checks this plugin against [astronomy-engine](https://github.com/cosinekitty/astronomy) at six places from 34°S to 70°N on five dates across 2026. That's 932 checks. The worst errors:

| Quantity | Worst error |
| --- | --- |
| Sunrise, sunset, twilights | 0.1 min |
| Moonrise / moonset | 0.3 min |
| Moon altitude / azimuth | 0.04° / 0.1° |
| Moon illuminated fraction | < 0.001 |

The offline calculation is accurate enough that the plugin doesn't need an internet API, and it keeps working offshore.

## Paths

All times are RFC 3339 UTC strings. All angles are in radians, and azimuths are measured clockwise from true north. "Today" means the local mean-time day at the vessel's longitude, not the server's time zone.

### Sun

| Path | Value | Published |
| --- | --- | --- |
| `environment.sun` | `night`, `nauticalDawn`, `dawn`, `sunrise`, `day`, `sunset`, `dusk`, `nauticalDusk` | every tick and at each change |
| `environment.mode` | `day` / `night` | only when it changes (see below) |
| `environment.sunlight.altitude` | sun altitude | every tick |
| `environment.sunlight.azimuth` | sun azimuth | every tick |
| `environment.sunlight.times.nextSunrise` / `nextSunset` | the next one, today or tomorrow | every tick |
| `environment.sunlight.times.{nightEnd, nauticalDawn, dawn, sunrise, sunriseEnd, solarNoon, sunsetStart, sunset, dusk, nauticalDusk, night, nadir}` | today's times (`null` if it doesn't happen, e.g. polar day) | on recompute |

### Moon

| Path | Value | Published |
| --- | --- | --- |
| `environment.moon.fraction` | illuminated fraction, 0–1 | every tick |
| `environment.moon.phase` | 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter | every tick |
| `environment.moon.phaseName` | `New Moon`, `Waxing Crescent`, … `Waning Crescent` | every tick |
| `environment.moon.angle` | position angle of the bright limb | every tick |
| `environment.moon.altitude` | apparent altitude (refracted, topocentric) | every tick |
| `environment.moon.azimuth` | azimuth | every tick |
| `environment.moon.visible` | `true` if any part of the disc is above the horizon | every tick |
| `environment.moon.times.rise` / `set` | today's moonrise / moonset, or `null` | on recompute |
| `environment.moon.times.alwaysUp` / `alwaysDown` | when there is neither a rise nor a set today | on recompute |

### `environment.mode`

Like `signalk-derived-data`, the plugin publishes `environment.mode` only at sunrise and sunset. Other things set this path too, such as App Dock's day/night button. Because the plugin doesn't restate it every tick, a manual switch holds until the next sunrise or sunset. You can turn mode publishing off in the plugin config.

### Phases

`environment.sun` comes from the sun's altitude and whether it is rising or setting:

| Altitude | Rising | Setting |
| --- | --- | --- |
| ≥ −0.3° | day | day |
| −0.3° to −0.833° | sunrise | sunset |
| −0.833° to −6° | dawn | dusk |
| −6° to −12° | nauticalDawn | nauticalDusk |
| below −12° | night | night |

## Configuration

| Option | Default | |
| --- | --- | --- |
| Update interval | 5 min | How often to refresh positions and state |
| Recompute distance | 10 nm | How far the vessel must move before the day's times are recomputed |
| Publish `environment.mode` | on | |
| Fallback latitude / longitude | — | Used when there is no `navigation.position`, e.g. at a dock with no GPS |

## Running alongside signalk-derived-data

This plugin writes the same `environment.sun`, `environment.mode`, `environment.sunlight.times.*` and `environment.moon.*` paths as derived-data's **Sun**, **Sun Time** and **Moon** calculations. If you use this plugin, turn those three off in derived-data so the two don't fight over the same paths.

## Development

```bash
npm test                     # unit tests and plugin tests, offline
npm run verify               # compare against astronomy-engine and sunrise-sunset.org
npm run verify -- --offline  # astronomy-engine only
```

There are no runtime dependencies, so there is nothing to build. `astronomy-engine` is a devDependency used only by `verify`.

`verify` uses two references:

- **astronomy-engine** is the strict reference. Its tolerances are 1 min for sun events, 2 min for moon events, 0.1° for moon position and 0.005 for illumination.
- **sunrise-sunset.org** is an independent online check that catches gross errors such as the wrong day, a sign error or a time-zone error. It uses the sun's noon declination for the whole day, which puts it up to about 4 min off at high latitudes. Because of that, its tolerance is 1 min up to 55° and 5 min above that.

A failed request is reported as skipped. It isn't counted as a failure.

## Credits

The structure follows [SunCalc](https://github.com/mourner/suncalc) by Vladimir Agafonkin. The lunar series is from Jean Meeus, *Astronomical Algorithms*, 2nd ed., chapter 47.

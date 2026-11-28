# signalk-sunset

Signal K plugin that publishes sunrise, sunset, twilight, day/night, and moon phase, position and rise/set times.

I wanted the sun and moon data from `signalk-derived-data` without the rest of that plugin, and without recalculating on every position update. This plugin reads the position every few minutes and works out rise and set times once a day. Everything is calculated on the boat, so it works offshore with no internet connection. It has no dependencies.

## Install

Install it from the Appstore. To install by hand:

```bash
cd ~/.signalk
npm install signalk-sunset
```

Restart the server and enable the plugin under Server → Plugin Config.

If you also run `signalk-derived-data`, turn off its **Sun**, **Sun Time** and **Moon** calculations. Both plugins write to the same paths.

## Paths

Times are UTC (RFC 3339). Angles are in radians, and azimuths are measured clockwise from true north. "Today" means the local day at the boat's longitude, not the server's time zone.

### Sun

| Path | What it is |
| --- | --- |
| `environment.sun` | `night`, `nauticalDawn`, `dawn`, `sunrise`, `day`, `sunset`, `dusk` or `nauticalDusk` |
| `environment.mode` | `day` or `night` |
| `environment.sunlight.altitude` | Sun altitude |
| `environment.sunlight.azimuth` | Sun azimuth |
| `environment.sunlight.times.nextSunrise` | Next sunrise, today or tomorrow |
| `environment.sunlight.times.nextSunset` | Next sunset, today or tomorrow |
| `environment.sunlight.times.*` | Today's `nightEnd`, `nauticalDawn`, `dawn`, `sunrise`, `sunriseEnd`, `solarNoon`, `sunsetStart`, `sunset`, `dusk`, `nauticalDusk`, `night` and `nadir`. Each is `null` if it doesn't happen today, for example during polar day. |

`environment.sun` depends on the sun's altitude and on whether it's rising or setting:

| Sun altitude | Morning | Evening |
| --- | --- | --- |
| above −0.3° | day | day |
| −0.3° to −0.833° | sunrise | sunset |
| −0.833° to −6° | dawn | dusk |
| −6° to −12° | nauticalDawn | nauticalDusk |
| below −12° | night | night |

`environment.mode` is only sent when it changes, at sunrise and sunset. If you flip day/night by hand (for example with App Dock's button), your setting stays until the next sunrise or sunset. You can turn this off in the config.

### Moon

| Path | What it is |
| --- | --- |
| `environment.moon.fraction` | Illuminated fraction, 0 to 1 |
| `environment.moon.phase` | 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter |
| `environment.moon.phaseName` | `New Moon`, `Waxing Crescent`, `First Quarter`, `Waxing Gibbous`, `Full Moon`, `Waning Gibbous`, `Last Quarter` or `Waning Crescent` |
| `environment.moon.angle` | Angle of the lit edge of the moon |
| `environment.moon.altitude` | Moon altitude, including refraction and parallax |
| `environment.moon.azimuth` | Moon azimuth |
| `environment.moon.visible` | `true` if any of the moon is above the horizon |
| `environment.moon.times.rise` | Today's moonrise, or `null` if there isn't one |
| `environment.moon.times.set` | Today's moonset, or `null` if there isn't one |
| `environment.moon.times.alwaysUp` | `true` if the moon stays up all day with no rise or set |
| `environment.moon.times.alwaysDown` | `true` if the moon stays down all day with no rise or set |

## Settings

| Setting | Default | |
| --- | --- | --- |
| Update interval | 5 min | How often to update positions and day/night |
| Recompute distance | 10 nm | How far the boat has to move before today's times are recalculated. 10 nm moves sunrise by less than a minute. |
| Set `environment.mode` | on | |
| Fallback latitude / longitude | none | Used when there's no `navigation.position`, for example at the dock with the GPS off |

## How often it runs

The plugin reads `navigation.position` once per update interval instead of subscribing to it. Each update recalculates the sun and moon positions, the sun phase and the moon's illumination. On a Raspberry Pi 4 that takes about 0.02 ms.

Rise, set and twilight times for today and tomorrow are recalculated after local midnight, or when the boat has moved more than the recompute distance. That takes about 2 ms.

The plugin doesn't wait for the next update when something changes. It sets a timer for the next sunrise, sunset, twilight boundary, moonrise or moonset, so `environment.mode` switches at sunset itself rather than up to 5 minutes later.

## Accuracy

The sun position uses the low-precision formulas from the Astronomical Almanac. The moon position uses the main terms of Meeus's lunar series (*Astronomical Algorithms*, chapter 47), corrected for the observer's position on the Earth.

`npm run verify` compares the plugin against [astronomy-engine](https://github.com/cosinekitty/astronomy) at six places between 34°S and 70°N on five dates. The largest differences:

| | Largest difference |
| --- | --- |
| Sunrise, sunset and twilight | 0.1 min |
| Moonrise and moonset | 0.3 min |
| Moon altitude and azimuth | 0.1° |
| Moon illumination | less than 0.1% |

## Development

```bash
npm test                      # unit and plugin tests
npm run verify                # compare against astronomy-engine and sunrise-sunset.org
npm run verify -- --offline   # astronomy-engine only
```

`astronomy-engine` is a dev dependency, used only by `verify`.

`verify` also checks the sun times against the free API at sunrise-sunset.org, to catch bigger mistakes such as the wrong day or time zone. That API is less accurate at high latitudes: it was up to 4 minutes off at Tromsø, where the plugin and astronomy-engine agree to within seconds. So it's allowed 5 minutes above 55° latitude and 1 minute everywhere else. A request that fails counts as skipped, not as a failure.

## Releasing

Releases are published by CI, not from a laptop. Add a `## x.y.z - date` entry to `CHANGELOG.md`, commit it, then:

```bash
npm version patch          # or minor; bumps package.json, commits and tags vX.Y.Z
git push origin main --follow-tags
```

The tag runs `.github/workflows/publish.yml`. It checks the tag against `package.json` and the changelog, runs the tests, and publishes with npm trusted publishing, so no npm token is needed.

## Credits

The code layout follows Vladimir Agafonkin's [SunCalc](https://github.com/mourner/suncalc).

## Author

Written by Zack Phillips, [zackphillips.com](https://zackphillips.com).

## License

BSD-3-Clause

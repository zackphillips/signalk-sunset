# Changelog

## 0.1.2 - 2026-11-28

- Added an Author section to the README and a website to the package's author field.

There is no 0.1.1 on npm. That tag's release stopped because the changelog entry was missing.

## 0.1.0 - 2026-11-28

First release.

- Sunrise, sunset, twilight, solar noon and nadir times for today, plus the next sunrise and sunset.
- `environment.sun` phase and `environment.mode` day/night. The mode is only sent at sunrise and sunset, so a manual switch holds until then.
- Sun altitude and azimuth.
- Moon illumination, phase, phase name, bright-limb angle, altitude, azimuth, visibility, and moonrise/moonset.
- Rise and set times recalculated once a day or after moving 10 nm. Positions updated every 5 minutes, with a timer for the next sunrise, sunset or moonrise in between.
- Optional fallback position for when there's no GPS.

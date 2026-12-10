import { describe, expect, it } from 'vitest';
import { sunPosition, subsolarPoint } from '../sun';
import {
  aeSunAltAz, angleDeg, compose, earthOrbitalSpeedKmS, earthSunDistanceAU, eclipticGalacticTiltDeg,
  ecefUp, galacticYearMyr, gastDeg, latLonFromEcef, modelSunAltAz, moonDistanceKm, mul, northPoleScene,
  refractionDeg, sceneFromEcef, sceneFromEqjAtObserver, sunDirScene, sunFixedYaw, sunFromBarycentreScene,
  sunriseShiftSec, transpose, azAltScene, radecVec, SCN_FROM_EQJ, type Vec3,
} from './astro';

const GREENWICH = { lat: 51.4779, lon: -0.0015 };
const SITES = [GREENWICH, { lat: 39.74, lon: -104.99 }, { lat: -33.8688, lon: 151.2093 }, { lat: 69.6492, lon: 18.9553 }, { lat: -0.1807, lon: -78.4678 }];
const TIMES = ['2026-03-20T14:46:00Z', '2026-06-21T17:00:00Z', '2026-09-23T12:00:00Z', '2026-12-21T19:30:00Z', '2026-10-05T21:00:00Z'].map((s) => new Date(s));

describe('frames', () => {
  it('the Earth-fixed -> scene matrix is a rotation', () => {
    const m = sceneFromEcef(TIMES[0]);
    const i = compose(m, transpose(m));
    [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, k) => expect(i[k]).toBeCloseTo(v, 12));
  });

  it('Earth\'s axis is tilted ~23.44° from ecliptic north (scene +Y)', () => {
    expect(angleDeg(northPoleScene(TIMES[0]), [0, 1, 0])).toBeCloseTo(23.44, 1);
  });

  it('GAST at J2000.0 matches the IAU value (18h 41m 50.5s ≈ 280.46°)', () => {
    expect(gastDeg(new Date('2000-01-01T12:00:00Z'))).toBeCloseTo(280.46, 1);
  });

  it('lat/lon round-trips through ECEF', () => {
    const p = latLonFromEcef(ecefUp(GREENWICH.lat, GREENWICH.lon));
    expect(p.lat).toBeCloseTo(GREENWICH.lat, 9);
    expect(p.lon).toBeCloseTo(GREENWICH.lon, 9);
  });

  it('sun-fixed yaw brings the Sun to +X', () => {
    const s = sunDirScene(TIMES[1]);
    const y = sunFixedYaw(s);
    // three.js rotation.y = yaw.
    const c = Math.cos(y), sn = Math.sin(y);
    const r: Vec3 = [c * s[0] + sn * s[2], s[1], -sn * s[0] + c * s[2]];
    expect(r[0]).toBeCloseTo(1, 6);
    expect(r[2]).toBeCloseTo(0, 9);
  });
});

describe('the 3D model agrees with the app\'s NOAA sun numbers', () => {
  it('the subsolar point on the 3D globe faces the Sun (< 0.03°)', () => {
    for (const t of TIMES) {
      const ss = subsolarPoint(t);
      const v = mul(sceneFromEcef(t), ecefUp(ss.lat, ss.lon));
      expect(angleDeg(v, sunDirScene(t))).toBeLessThan(0.03);
    }
  });

  it('sun elevation & azimuth read off the globe match NOAA (< 0.03°)', () => {
    for (const site of SITES) for (const t of TIMES) {
      const m = modelSunAltAz(t, site.lat, site.lon);
      const n = sunPosition(t, site.lat, site.lon);
      expect(Math.abs(m.el - n.geometricElevation)).toBeLessThan(0.03);
      if (n.geometricElevation > -85 && n.geometricElevation < 85) {
        const dAz = Math.abs(((m.az - n.azimuth + 540) % 360) - 180) * Math.cos(m.el * Math.PI / 180);
        expect(dAz).toBeLessThan(0.03);
      }
    }
  });

  it('NOAA and Astronomy Engine (VSOP87) agree on the sky position (< 0.03°)', () => {
    for (const site of SITES) for (const t of TIMES) {
      const a = aeSunAltAz(t, site.lat, site.lon);
      const n = sunPosition(t, site.lat, site.lon);
      expect(Math.abs(a.el - n.geometricElevation)).toBeLessThan(0.03);
    }
  });
});

describe('sky view frame', () => {
  it('the star-sphere rotation places the Sun at its alt/az', () => {
    const t = TIMES[4];
    const m = sceneFromEqjAtObserver(t, GREENWICH.lat, GREENWICH.lon);
    const sunEqj = mul(transpose(SCN_FROM_EQJ), sunDirScene(t));
    const a = aeSunAltAz(t, GREENWICH.lat, GREENWICH.lon);
    expect(angleDeg(mul(m, sunEqj), azAltScene(a.az, a.el))).toBeLessThan(0.02);
  });

  it('Polaris sits at about the observer\'s latitude above due north', () => {
    const m = sceneFromEqjAtObserver(TIMES[4], GREENWICH.lat, GREENWICH.lon);
    const p = mul(m, radecVec(37.95, 89.264));
    const alt = Math.asin(p[1]) * 180 / Math.PI;
    expect(Math.abs(alt - GREENWICH.lat)).toBeLessThan(1);
  });
});

describe('solar system and galaxy facts', () => {
  it('Earth–Sun distance and orbital speed are in the known range', () => {
    const dJan = earthSunDistanceAU(new Date('2026-01-03T00:00:00Z'));
    const dJul = earthSunDistanceAU(new Date('2026-07-06T00:00:00Z'));
    expect(dJan).toBeCloseTo(0.9833, 3);
    expect(dJul).toBeCloseTo(1.0167, 3);
    expect(earthOrbitalSpeedKmS(new Date('2026-01-03T00:00:00Z'))).toBeCloseTo(30.29, 1);
    expect(earthOrbitalSpeedKmS(new Date('2026-07-06T00:00:00Z'))).toBeCloseTo(29.29, 1);
  });

  it('Moon distance stays between perigee and apogee', () => {
    for (const t of TIMES) {
      const d = moonDistanceKm(t);
      expect(d).toBeGreaterThan(356_000);
      expect(d).toBeLessThan(407_000);
    }
  });

  it('the Sun wobbles around the barycentre by up to ~2 solar radii', () => {
    const d = Math.hypot(...sunFromBarycentreScene(TIMES[0])) * 149_597_870.7 / 695_700;
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThan(2.2);
  });

  it('the ecliptic is tilted ~60.2° to the galactic plane', () => {
    expect(eclipticGalacticTiltDeg()).toBeCloseTo(60.19, 1);
  });

  it('a galactic year is ~215 million years at 233 km/s', () => {
    expect(galacticYearMyr()).toBeGreaterThan(205);
    expect(galacticYearMyr()).toBeLessThan(225);
  });
});

describe('refraction under real air', () => {
  it('standard horizon refraction is ~0.57°', () => {
    expect(refractionDeg(0)).toBeCloseTo(0.57, 1);
  });
  it('cold, dense air bends more, so sunrise comes earlier', () => {
    const s = sunriseShiftSec(GREENWICH.lat, -5, 1035, -15)!;
    expect(s).toBeGreaterThan(5);
    expect(s).toBeLessThan(60);
  });
});

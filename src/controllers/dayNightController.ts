/**
 * World day and night for the home view: turns the stored time of day (state/timeOfDay.ts) into a
 * sky state (lib/dayNight.ts) and lays it over the scene's lighting (viewer/scene.ts
 * setDayNightLighting), lights the village lamps after dusk, and runs the auto-cycle.
 *
 * Day/night *modulates* the active lighting preset rather than replacing it: tints and scales on
 * the preset's own colors and strengths, all neutral at midday. Going into the creator it fades to
 * that midday (`close` 1), because skins have to be easy to judge there, and back again at home.
 * Preview and studio get the plain preset (thumbnail captures also suspend it themselves).
 */
import * as THREE from 'three';
import {
  DAY_SKY_COLOR,
  DEFAULT_DAY_LENGTH_SECONDS,
  REFERENCE_LIGHT_DIRECTION,
  advanceTimeOfDay,
  skyStateAt,
  type SkyState,
} from '../lib/dayNight';
import { applyWeatherToSky, type WeatherLevels } from '../lib/weather';
import { setDayNightLighting, type DayNightLighting } from '../viewer/scene';
import { DEFAULT_LAMP_EMISSIVE, LAMP_LIGHT_NAME } from '../viewer/worldMesh';

type Route = 'creator' | 'viewer' | 'preview' | 'studio';

export type DayNightControllerDeps = {
  scene: THREE.Scene;
  store: {
    get: () => { readonly time: number; readonly auto: boolean };
    setTime: (time: number, save?: boolean) => void;
    persist: () => void;
  };
  /** The world's lamps (omit with `?world=0`: the sky and lights still change). */
  lamps?: {
    /** Read again after refreshLamps (a getter is fine). */
    positions: readonly { x: number; y: number; z: number }[];
    setGlow: (emissiveIntensity: number) => void;
    isShown: () => boolean;
  } | null;
  /**
   * The home view's weather (controllers/weatherController.ts): how much rain and snow is in the
   * air. It dims and greys this controller's sky state before it reaches the scene, so weather is
   * part of the one day/night modulation and is handed back with it. All zero = no effect.
   */
  weather?: { getLevels: () => Readonly<WeatherLevels> } | null;
  /** Seconds of real time for a full day while Auto is on. */
  dayLengthSeconds?: number;
};

/** Real lights cost every pixel: only this many lamps (nearest the plaza) cast light. */
const MAX_LAMP_LIGHTS = 4;
const LAMP_LIGHT_COLOR = 0xffb45a;
/** Point light strength at full glow, and how far it reaches (world units = blocks). */
const LAMP_LIGHT_INTENSITY = 7;
const LAMP_LIGHT_DISTANCE = 9;
/** Lamp block emissive: a soft unlit lantern by day, bright at night. */
const LAMP_EMISSIVE_DAY = 0.6;
const LAMP_EMISSIVE_NIGHT = 2.4;
/** While Auto runs, write the time to storage this often (not every frame). */
const AUTO_SAVE_SECONDS = 5;

/** `lighting` moved toward midday, which changes nothing about the preset: 0 is as given, 1 is midday. */
export function towardMidday(lighting: DayNightLighting, t: number): DayNightLighting {
  if (t <= 0) return lighting;
  const to = (value: number, plain = 1) => value + (plain - value) * t;
  const tint = ([r, g, b]: readonly [number, number, number]): [number, number, number] => [to(r), to(g), to(b)];
  const [x, y, z] = lighting.lightDirection.map((v, i) => to(v, lighting.referenceDirection[i])) as [number, number, number];
  const length = Math.hypot(x, y, z) || 1;
  return {
    ...lighting,
    skyScale: tint(lighting.skyScale),
    lightDirection: [x / length, y / length, z / length],
    presetDirection: to(lighting.presetDirection),
    sunTint: tint(lighting.sunTint),
    sunScale: to(lighting.sunScale),
    ambientTint: tint(lighting.ambientTint),
    ambientScale: to(lighting.ambientScale),
    fogScale: to(lighting.fogScale ?? 1),
  };
}

export type DayNightController = ReturnType<typeof createDayNightController>;

export function createDayNightController(deps: DayNightControllerDeps) {
  const { scene, store, lamps = null, weather = null, dayLengthSeconds = DEFAULT_DAY_LENGTH_SECONDS } = deps;

  /** Lamp lights are made the first time the world shows. */
  let lampLights: THREE.PointLight[] | null = null;
  function ensureLampLights(): THREE.PointLight[] {
    if (lampLights) return lampLights;
    const nearest = [...(lamps?.positions ?? [])]
      .sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))
      .slice(0, MAX_LAMP_LIGHTS);
    lampLights = nearest.map((p) => {
      const light = new THREE.PointLight(LAMP_LIGHT_COLOR, 0, LAMP_LIGHT_DISTANCE, 2);
      light.name = LAMP_LIGHT_NAME;
      light.position.set(p.x, p.y, p.z);
      light.castShadow = false;
      light.visible = false;
      scene.add(light);
      return light;
    });
    return lampLights;
  }

  function applyLamps(glow: number, lightsOn: boolean, close = 0): void {
    const emissive = THREE.MathUtils.lerp(LAMP_EMISSIVE_DAY, LAMP_EMISSIVE_NIGHT, glow);
    lamps?.setGlow(lightsOn ? THREE.MathUtils.lerp(emissive, DEFAULT_LAMP_EMISSIVE, close) : DEFAULT_LAMP_EMISSIVE);
    if (!lightsOn && !lampLights) return;
    for (const light of ensureLampLights()) {
      // Visible whenever the world is, not just at night: showing or hiding a light makes three.js
      // rebuild every material's shader, which would hitch at each dusk, and on the way to the creator.
      light.visible = lightsOn;
      light.intensity = lightsOn ? LAMP_LIGHT_INTENSITY * glow * (1 - close) : 0;
    }
  }

  function applySky(s: SkyState, fogScale: number, close: number): void {
    setDayNightLighting(towardMidday({
      // The sky color is defined against a clear midday; scale whatever sky the preset/theme has.
      skyScale: [
        s.skyColor[0] / DAY_SKY_COLOR[0],
        s.skyColor[1] / DAY_SKY_COLOR[1],
        s.skyColor[2] / DAY_SKY_COLOR[2],
      ],
      lightDirection: s.lightDirection,
      referenceDirection: REFERENCE_LIGHT_DIRECTION,
      presetDirection: s.daylight,
      sunTint: s.sunColor,
      sunScale: s.sunIntensity,
      ambientTint: s.ambientTint,
      ambientScale: s.ambientIntensity,
      fogScale,
    }, close));
  }

  let applied = false;
  let appliedTime = NaN;
  let appliedLampsShown: boolean | null = null;
  let appliedRain = 0;
  let appliedSnow = 0;
  let appliedClose = 0;
  let sinceSave = 0;

  /** Give the scene back to the plain lighting preset. */
  function release(): void {
    if (!applied) return;
    applied = false;
    appliedTime = NaN;
    appliedLampsShown = null;
    setDayNightLighting(null);
    applyLamps(0, false);
    if (sinceSave > 0) {
      store.persist();
      sinceSave = 0;
    }
  }

  /**
   * Per frame (after the block world's own update, so its visibility is current). `close` is how far
   * the view is into the creator: 0 at home, 1 in the creator.
   */
  function update(delta: number, route: Route, close = 0): void {
    if (route !== 'viewer' && route !== 'creator') {
      release();
      return;
    }
    const { auto, time: before } = store.get();
    if (auto && delta > 0 && route === 'viewer') {
      store.setTime(advanceTimeOfDay(before, delta, dayLengthSeconds), false);
      sinceSave += delta;
      if (sinceSave >= AUTO_SAVE_SECONDS) {
        store.persist();
        sinceSave = 0;
      }
    }
    const time = store.get().time;
    const lampsShown = lamps?.isShown() ?? false;
    const levels = weather?.getLevels();
    const rain = levels?.rain ?? 0;
    const snow = levels?.snow ?? 0;
    const sameWeather = rain === appliedRain && snow === appliedSnow;
    if (applied && time === appliedTime && lampsShown === appliedLampsShown && sameWeather && close === appliedClose) return;
    applied = true;
    appliedTime = time;
    appliedLampsShown = lampsShown;
    appliedRain = rain;
    appliedSnow = snow;
    appliedClose = close;
    const s = skyStateAt(time);
    // Clear weather gives back `s` itself and a fog scale of 1: exactly the plain day/night.
    const overcast = levels ? applyWeatherToSky(s, levels) : null;
    applySky(overcast?.sky ?? s, overcast?.fogScale ?? 1, close);
    applyLamps(s.lampGlow, lampsShown, close);
  }

  /**
   * Another world is on, with its own lamps. Drop the point lights (remade on the next frame for the
   * lamps nearest the middle; the rest glow through their emissive blocks) and reapply the glow.
   */
  function refreshLamps(): void {
    for (const light of lampLights ?? []) {
      scene.remove(light);
      light.dispose();
    }
    lampLights = null;
    appliedLampsShown = null; // forces the next update to apply lamps again
    if (!applied) applyLamps(0, false);
  }

  return { update, release, refreshLamps };
}

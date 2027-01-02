/**
 * The home view's world, made of schematics (lib/schematic/packed.ts, drawn by
 * viewer/schematicWorld.ts), or plain ground where there is none. Hands out the walk rules that keep characters out of walls, trees and water: a CrowdNav for the crowd and
 * planWalk/clampWalkTarget for the animation manager (the selected character's Move panel and AI
 * walks). Worlds have hills and stairs, so there characters also stand at the floor's height.
 *
 * The world shows in the home view and the editor; preview keeps the plain ground disc, and
 * thumbnail captures hide it (viewer/thumbnailCapture.ts).
 * Turn it off with `?world=0`.
 */
import * as THREE from 'three';
import { cellCenter, createNavGrid, findPath, isClearAt, isWalkableAt, nearestWalkable, type GridXZ, type NavGrid } from '../lib/gridPath';
import { floorHeight } from '../lib/schematic/ground';
import { listOf, type LoadedWorld } from '../lib/schematic/packed';
import type { CrowdNav } from '../animation/crowd';
import { BLOCK_WORLD_NAME, createEmptyWorldMesh, createSchematicWorldMesh, isLeftOut, setGroundVisible, setVillageHaze, setVillageLook, type WorldMesh } from '../viewer';

type Route = 'creator' | 'viewer' | 'preview' | 'studio';
type XYZ = { x: number; y: number; z: number };

/** Half a character's width: paths keep the body this far from walls. */
const BODY_RADIUS = 0.3;
/** Half the width of the plain ground, and how far inside its edge wander targets stay. */
const PLAIN_REACH = 18;
const WANDER_MARGIN = 3;
/** Worlds are large, so one sees far. */
const SCHEMATIC_HAZE = 2;
/** Blocks a character climbs or drops in one frame at most. */
const MOST_RISE = 0.1;
/** Blocks a character walks in one frame at most; further is being put somewhere else. */
const MOST_STEP = 0.5;
/** In a large world residents keep this near the start, so that there is company. */
const WANDER_REACH = 32;
/** How far around the start gatherings meet, and how near a lamp is shelter. */
const PLAZA_REACH = 5;
const LAMP_REACH = 2.3;

export type BlockWorldController = ReturnType<typeof createBlockWorldController>;

/** A world as the rest of the app sees it. */
type Stage = {
  /** The world's id; null for plain ground. */
  id: string | null;
  view: WorldMesh;
  nav: NavGrid;
  /** How far targets may be from the middle, and the camera. */
  reach: GridXZ;
  spawn: GridXZ;
  spots: GridXZ[];
  plaza: GridXZ[];
  restSpots: GridXZ[];
  gates: readonly GridXZ[];
  lamps: XYZ[];
  heightAt: (p: GridXZ) => number | undefined;
  /** Is there a roof over this place? */
  isIndoors: (p: GridXZ) => boolean;
  /** What a ray from the pointer hits first. */
  surface: THREE.Mesh | null;
};

/** Nothing but flat ground, for a computer without worlds (and while the first one loads). */
function plainStage(): Stage {
  const nav = createNavGrid(2 * PLAIN_REACH, 2 * PLAIN_REACH, -PLAIN_REACH, -PLAIN_REACH);
  const spots: GridXZ[] = [];
  for (let row = 0; row < nav.rows; row++)
    for (let col = 0; col < nav.cols; col++) {
      const p = cellCenter(nav, col, row);
      if (Math.hypot(p.x, p.z) < PLAIN_REACH - WANDER_MARGIN) spots.push(p);
    }
  const edge = PLAIN_REACH - 0.5;
  return {
    id: null,
    view: createEmptyWorldMesh(),
    nav,
    reach: { x: PLAIN_REACH, z: PLAIN_REACH },
    spawn: { x: 0, z: 0 },
    spots,
    plaza: spots.filter((p) => Math.hypot(p.x, p.z) < PLAZA_REACH),
    restSpots: [],
    gates: [{ x: 0, z: edge }, { x: 0, z: -edge }, { x: edge, z: 0 }, { x: -edge, z: 0 }],
    lamps: [],
    heightAt: () => 0,
    isIndoors: () => false,
    surface: null,
  };
}

function schematicStage(loaded: LoadedWorld): Stage {
  const { world } = loaded;
  const floor = listOf(loaded, 'floor');
  const open = listOf(loaded, 'open');
  const nav = createNavGrid(world.width, world.length, -world.width / 2, -world.length / 2);
  nav.links = listOf(loaded, 'links');
  floor.forEach((height, i) => (nav.blocked[i] = Number.isNaN(height) ? 1 : 0));
  const spawn = { x: world.spawn[0], z: world.spawn[1] };
  const spots: GridXZ[] = [];
  floor.forEach((_, i) => {
    const p = cellCenter(nav, i % nav.cols, Math.floor(i / nav.cols));
    // Out in the open, with somewhere to step to on every side.
    if (!nav.blocked[i] && open[i] && nav.links![i] === 15 && Math.hypot(p.x - spawn.x, p.z - spawn.z) < WANDER_REACH) spots.push(p);
  });
  const lamps = world.lamps.map(([x, y, z]) => ({ x, y, z }));
  const heightAt = (p: GridXZ) => floorHeight(nav, floor, p);
  const isLit = (p: GridXZ) => lamps.some((l) => Math.hypot(l.x - p.x, l.z - p.z) < LAMP_REACH && Math.abs(l.y - (heightAt(p) ?? 0)) < 5);
  const gates = world.gates.map(([x, z]) => ({ x, z }));
  const view = createSchematicWorldMesh(loaded);
  return {
    id: world.id,
    view,
    nav,
    reach: { x: world.width / 2, z: world.length / 2 },
    spawn,
    spots: spots.length > 0 ? spots : [spawn],
    plaza: spots.filter((p) => Math.hypot(p.x - spawn.x, p.z - spawn.z) < PLAZA_REACH),
    restSpots: spots.filter(isLit),
    gates: gates.length > 0 ? gates : [spawn],
    lamps,
    heightAt,
    isIndoors: (p) => {
      const col = Math.floor(p.x - nav.originX), row = Math.floor(p.z - nav.originZ);
      return isWalkableAt(nav, p) && open[row * nav.cols + col] === 0;
    },
    surface: view.solid,
  };
}

export function createBlockWorldController(scene: THREE.Scene) {
  const plain = plainStage();
  /** The world being shown and walked in. */
  let stage = plain;
  /** Holds whichever world is on, so that thumbnails find and hide it by name. */
  const holder = new THREE.Group();
  holder.name = BLOCK_WORLD_NAME;
  holder.visible = false;
  holder.add(stage.view.group);
  scene.add(holder);

  let lampGlow: number | null = null;

  const route = (from: GridXZ, to: GridXZ) => findPath(stage.nav, from, to, { radius: BODY_RADIUS });

  /** The crowd's view of the world. One object for good: a change refreshes its lists in place. */
  const crowdNav: { -readonly [K in keyof CrowdNav]: CrowdNav[K] } = {
    spots: [],
    gates: [],
    findPath: route,
    // A little under BODY_RADIUS so a sidestep along a wall isn't refused outright.
    isClear: (p) => isClearAt(stage.nav, p, BODY_RADIUS * 0.8),
  };

  const changeListeners = new Set<() => void>();

  /** Put a world on, and let everyone who walks in it or lights it know. */
  function use(next: Stage, tell = true): void {
    if (next !== stage) {
      holder.remove(stage.view.group);
      stage.view.setCutaway(null);
      holder.add(next.view.group);
      stage = next;
    }
    stage.view.useLight();
    setVillageHaze(stage.id ? SCHEMATIC_HAZE : 1);
    if (lampGlow !== null) stage.view.setLampGlow(lampGlow);
    if (cutawayOn) stage.view.setCutaway({ eye: lastEye, focus: lastFocus, radius: lastRadius });
    crowdNav.spots = stage.spots;
    crowdNav.plaza = stage.plaza;
    crowdNav.restSpots = stage.restSpots;
    crowdNav.gates = stage.gates;
    if (tell) for (const listener of changeListeners) listener();
  }

  /** Show a world, or plain ground with null. */
  function setSchematicWorld(loaded: LoadedWorld | null): void {
    const old = stage;
    use(loaded ? schematicStage(loaded) : plain);
    if (shown !== null) setGroundVisible(!shown || stage === plain);
    if (old !== plain && old !== stage) old.view.dispose();
  }

  /** Where someone standing at `p` should be: `p` itself if walkable, else the nearest walkable cell. */
  function nudgeToWalkable(p: GridXZ): GridXZ | null {
    if (isWalkableAt(stage.nav, p)) return null;
    // From outside a smaller world: in from its edge.
    const { x, z } = stage.reach;
    return nearestWalkable(stage.nav, { x: THREE.MathUtils.clamp(p.x, 0.5 - x, x - 0.5), z: THREE.MathUtils.clamp(p.z, 0.5 - z, z - 0.5) });
  }

  /** Keep a walk target on the map and on walkable ground (in place). */
  function clampWalkTarget(target: THREE.Vector3): void {
    target.y = 0;
    const { x, z } = stage.reach;
    target.x = THREE.MathUtils.clamp(target.x, 0.5 - x, x - 0.5);
    target.z = THREE.MathUtils.clamp(target.z, 0.5 - z, z - 0.5);
    if (!isWalkableAt(stage.nav, target)) {
      const near = nearestWalkable(stage.nav, target);
      if (near) target.set(near.x, 0, near.z);
    }
  }

  function planWalk(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] | null {
    const path = route(from, to);
    return path ? path.map((p) => new THREE.Vector3(p.x, 0, p.z)) : null;
  }

  const raycaster = new THREE.Raycaster();
  const sight = new THREE.Ray();
  /** Can `point` be seen from `eye`, or are there blocks in front of it? */
  function isInSight(eye: THREE.Vector3, point: THREE.Vector3): boolean {
    sight.origin.copy(eye);
    sight.direction.subVectors(point, eye).normalize();
    return !firstHit(sight, eye.distanceTo(point) - 0.2);
  }

  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const blockAt = new THREE.Vector3();
  /** The first block a ray from the camera meets, of those that are drawn. */
  function firstHit(ray: THREE.Ray, far = Infinity): THREE.Vector3 | null {
    if (!stage.surface) return null;
    raycaster.ray.copy(ray);
    raycaster.far = far;
    for (const { point, face } of raycaster.intersectObject(stage.surface, false)) {
      blockAt.copy(point).addScaledVector(face!.normal, -0.01).floor().addScalar(0.5);
      if (!isLeftOut(blockAt, ray.origin)) return point;
    }
    return null;
  }

  /** Where a ray from the camera meets the world, or null for the sky. */
  function surfaceAt(ray: THREE.Ray): THREE.Vector3 | null {
    return firstHit(ray) ?? ray.intersectPlane(groundPlane, new THREE.Vector3());
  }

  /** Hide blocks between the camera and the character (see setCutaway). */
  const CUTAWAY_RADIUS = 0.9;
  const lastEye = new THREE.Vector3(Infinity, 0, 0);
  const lastFocus = new THREE.Vector3(Infinity, 0, 0);
  let lastRadius = CUTAWAY_RADIUS;
  let cutawayOn = false;

  /** Per frame: keep the view from the camera to `focus` clear of walls and trees. */
  function updateCutaway(eye: THREE.Vector3 | null, focus: THREE.Vector3 | null, radius = CUTAWAY_RADIUS): void {
    if (!eye || !focus) {
      if (cutawayOn) stage.view.setCutaway(null);
      cutawayOn = false;
      return;
    }
    if (cutawayOn && radius === lastRadius && eye.distanceToSquared(lastEye) < 1e-6 && focus.distanceToSquared(lastFocus) < 1e-6) return;
    lastEye.copy(eye);
    lastFocus.copy(focus);
    lastRadius = radius;
    cutawayOn = true;
    stage.view.setCutaway({ eye, focus, radius });
  }
  use(plain, false);

  let onUnevenGround = false;
  /** Where each character was last stood. */
  const stoodAt = new WeakMap<object, XYZ>();
  /**
   * Per frame, after everyone has moved: stand them on the floor. Everything that moves characters
   * works on flat ground, so the height is set here and nowhere else.
   */
  function standOnGround(containers: readonly { position: THREE.Vector3 }[]): void {
    const uneven = shown === true && stage !== plain;
    if (!uneven && !onUnevenGround) return;
    onUnevenGround = uneven;
    for (const container of containers) {
      const { position } = container;
      const last = stoodAt.get(container);
      let height = (uneven ? stage.heightAt(position) : 0) ?? last?.y ?? 0;
      // Soften what the ramps leave over, but not when someone was put somewhere else.
      if (uneven && last && Math.abs(height - last.y) < 1.5 && Math.hypot(position.x - last.x, position.z - last.z) < MOST_STEP)
        height = THREE.MathUtils.clamp(height, last.y - MOST_RISE, last.y + MOST_RISE);
      position.y = height;
      stoodAt.set(container, { x: position.x, y: height, z: position.z });
    }
  }

  let shown: boolean | null = null;
  /**
   * Per frame: the world shows in the home view and the editor (the character stays where it
   * was), in place of the ground disc. Preview renders keep the plain ground. `close` is how far the
   * view is into the editor, where the light is softer: 0 at home, 1 in the editor.
   */
  function update(r: Route, close = 0): void {
    const show = r === 'viewer' || r === 'creator';
    // The studio has its own stage, in the soft light of the editor.
    if (r === 'studio') setVillageLook(true, 1);
    else setVillageLook(show && stage !== plain, close);
    if (show === shown) return;
    shown = show;
    holder.visible = show;
    setGroundVisible(!show || stage === plain);
  }

  return {
    crowdNav,
    setSchematicWorld,
    /** The world shown, or null for plain ground. */
    get schematicId(): string | null {
      return stage.id;
    },
    /** Where the first character stands. */
    get spawn(): GridXZ {
      return stage.spawn;
    },
    standOnGround,
    /** Height of the floor at a place, if it can be walked on. */
    heightAt: (p: GridXZ) => stage.heightAt(p),
    isIndoors: (p: GridXZ) => stage.isIndoors(p),
    surfaceAt,
    isInSight,
    nudgeToWalkable,
    /** Called after every change of world. Returns an unsubscribe. */
    onChange(listener: () => void): () => void {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
    clampWalkTarget,
    planWalk,
    update,
    updateCutaway,
    /** Is the world on screen (home view and editor)? */
    isShown: () => shown === true,
    /** Lamp block centers and their glow, for day/night (controllers/dayNightController.ts). */
    get lampPositions(): readonly { x: number; y: number; z: number }[] {
      return stage.lamps;
    },
    setLampGlow: (emissiveIntensity: number) => {
      lampGlow = emissiveIntensity;
      stage.view.setLampGlow(emissiveIntensity);
    },
    /** Distance from the origin the camera may pan to (the map's corner). */
    get roamRadius(): number {
      return Math.hypot(stage.reach.x, stage.reach.z);
    },
  };
}

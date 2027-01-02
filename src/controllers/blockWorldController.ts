/**
 * The home view's world: the block village (domain/blockWorld.ts, drawn by viewer/blockWorldMesh.ts)
 * or one made of schematics (lib/schematic/packed.ts, drawn by viewer/schematicWorld.ts). Hands out
 * the walk rules that keep characters out of walls, trees and water: a CrowdNav for the crowd and
 * planWalk/clampWalkTarget for the animation manager (the selected character's Move panel and AI
 * walks). Schematic worlds have hills and stairs, so there characters also stand at the floor's height.
 *
 * The world shows in the home view and the editor; preview keeps the plain ground disc, and
 * thumbnail captures hide it (viewer/thumbnailCapture.ts).
 * Build mode (controllers/villageEditorController.ts) repaints the village through setMap.
 * Turn it off with `?world=0`.
 */
import * as THREE from 'three';
import { buildBlockWorld, walkableCellsWithin, type BlockWorld } from '../domain/blockWorld';
import { cellCenter, createNavGrid, findPath, isClearAt, isWalkableAt, nearestWalkable, type GridXZ, type NavGrid } from '../lib/gridPath';
import { floorHeight } from '../lib/schematic/ground';
import { listOf, type LoadedWorld } from '../lib/schematic/packed';
import type { CrowdNav } from '../animation/crowd';
import { BLOCK_WORLD_NAME, createBlockWorldMesh, createSchematicWorldMesh, setGroundVisible, setVillageHaze, setVillageLook } from '../viewer';
import type { BlockWorldMesh } from '../viewer/blockWorldMesh';

type Route = 'creator' | 'viewer' | 'preview' | 'studio';
type XYZ = { x: number; y: number; z: number };

/** Half a character's width: paths keep the body this far from walls. */
const BODY_RADIUS = 0.3;
/** Wander targets stay this far inside the map edge so nobody idles on the cliff. */
const WANDER_MARGIN = 3;
/** Schematic worlds are larger than the village, so one sees further. */
const SCHEMATIC_HAZE = 2;
/** Blocks a character climbs or drops in one frame at most. */
const MOST_RISE = 0.1;
/** In a large world residents keep this near the start, so that there is company. */
const WANDER_REACH = 32;
/** How far around the start gatherings meet, and how near a lamp is shelter. */
const PLAZA_REACH = 5;
const LAMP_REACH = 2.3;

export type BlockWorldController = ReturnType<typeof createBlockWorldController>;

/** A world as the rest of the app sees it. */
type Stage = {
  /** The schematic world's id; null for the village. */
  id: string | null;
  view: BlockWorldMesh;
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

function villageStage(world: BlockWorld): Stage {
  const halfSize = Math.min(world.cols, world.rows) / 2;
  const spots = walkableCellsWithin(world, halfSize - WANDER_MARGIN);
  const isSpot = (p: GridXZ) => spots.some((s) => s.x === p.x && s.z === p.z);
  return {
    id: null,
    view: createBlockWorldMesh(world),
    nav: world.nav,
    reach: { x: halfSize, z: halfSize },
    spawn: { x: 0, z: 0 },
    spots,
    // Where gatherings meet (may be empty: the crowd then meets on any open ground), and where
    // residents like to stand after dark or in the rain (lamp posts, doorsteps).
    plaza: world.plaza.filter(isSpot),
    restSpots: [...world.lampSides, ...world.doorsteps].filter(isSpot),
    gates: world.gates,
    lamps: world.blocks.filter((b) => b.kind === 'lamp').map((b) => ({ x: b.x, y: b.y, z: b.z })),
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

export function createBlockWorldController(scene: THREE.Scene, initialMap?: readonly string[]) {
  let world: BlockWorld = buildBlockWorld(initialMap);
  let village = villageStage(world);
  /** The world being shown and walked in. */
  let stage = village;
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

  /**
   * Rebuild the village from a new map (Build mode): data, nav grid, mesh and every derived list.
   * Listeners then move anyone off newly blocked ground and refresh the lamp lights.
   */
  function setMap(map: readonly string[]): void {
    world = buildBlockWorld(map);
    const old = village;
    village = villageStage(world);
    if (stage === old) use(village);
    old.view.dispose();
  }

  /** Show a schematic world, or the village again with null. */
  function setSchematicWorld(loaded: LoadedWorld | null): void {
    const old = stage;
    use(loaded ? schematicStage(loaded) : village);
    if (old !== village) old.view.dispose();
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
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  /** Where a ray from the camera meets the world, or null for the sky. */
  function surfaceAt(ray: THREE.Ray): THREE.Vector3 | null {
    if (stage.surface) {
      raycaster.ray.copy(ray);
      const hit = raycaster.intersectObject(stage.surface, false)[0];
      if (hit) return hit.point;
    }
    return ray.intersectPlane(groundPlane, new THREE.Vector3());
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
  use(village, false);

  let onUnevenGround = false;
  /** Height each character was last stood at. */
  const stoodAt = new WeakMap<object, number>();
  /**
   * Per frame, after everyone has moved: stand them on the floor. Everything that moves characters
   * works on flat ground, so the height is set here and nowhere else.
   */
  function standOnGround(containers: readonly { position: THREE.Vector3 }[]): void {
    const uneven = shown === true && stage !== village;
    if (!uneven && !onUnevenGround) return;
    onUnevenGround = uneven;
    for (const container of containers) {
      const { position } = container;
      const last = stoodAt.get(container);
      let height = (uneven ? stage.heightAt(position) : 0) ?? last ?? 0;
      // Soften what the ramps leave over, but not when someone was put somewhere else.
      if (uneven && last !== undefined && Math.abs(height - last) < 1.5) height = THREE.MathUtils.clamp(height, last - MOST_RISE, last + MOST_RISE);
      position.y = height;
      stoodAt.set(container, height);
    }
  }

  let shown: boolean | null = null;
  /**
   * Per frame: the world shows in the home view and the editor (the character stays where it
   * was), in place of the ground disc. Preview renders keep the plain ground.
   */
  function update(r: Route): void {
    const show = r === 'viewer' || r === 'creator';
    setVillageLook(!show ? 'off' : r === 'creator' ? 'close' : 'whole');
    if (show === shown) return;
    shown = show;
    holder.visible = show;
    setGroundVisible(!show);
  }

  return {
    /** The current village data (replaced by setMap). */
    get world(): BlockWorld {
      return world;
    },
    crowdNav,
    setMap,
    setSchematicWorld,
    /** The schematic world shown, or null for the village. */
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
    nudgeToWalkable,
    /** Called after every change of world or map. Returns an unsubscribe. */
    onChange(listener: () => void): () => void {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
    /** The ground plane's cell under a world point (col/row in the map), for Build mode. */
    cellAt: (p: { x: number; z: number }) => ({ col: Math.floor(p.x - world.originX), row: Math.floor(p.z - world.originZ) }),
    /** World center of a map cell. */
    cellCenter: (col: number, row: number) => ({ x: world.originX + col + 0.5, z: world.originZ + row + 0.5 }),
    clampWalkTarget,
    planWalk,
    update,
    updateCutaway,
    /** Is the village on screen (home view and editor)? */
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

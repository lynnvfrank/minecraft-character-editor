/**
 * The Wardrobe's stage in the scene (`creator/lineup.ts` says which outfits are on it):
 *
 *  - Lineup: five models in a row, each holding a pose of its own. A pose is a moment of an
 *    ordinary clip, held still; every few seconds a model eases into another one.
 *  - Runway: models come out at the far end one after another, walk down to the front, do a
 *    move, turn and walk back, so the looks keep coming.
 *
 * The models are copies of Me. They are loaded with the shared
 * `loadCharacter` and then taken out of the scene's `characters` record, like the studio's backup
 * dancers: they are not part of the crowd, the character AI or the animation manager, and this
 * controller runs their mixers. They exist only while a stage view is open; the model being
 * dressed steps out of view for that time.
 */
import * as THREE from 'three';
import { logger } from '../lib';
import type { AnimationEntry, SkinEntry } from '../domain';
import { stageToWorld, type StageOffset } from '../domain/groupDance';
import type { TaggedSkin } from '../styler/mixParts';
import {
  composeLineupSkin,
  getLineup,
  setLookAside,
  toggleLiked,
  LINEUP_SIZE,
  STAGE_MODEL_COUNT,
  nextRunwayOutfit,
  refreshLineupOutfits,
  selectLineupModel,
  setRunwayState,
  type StageMode,
} from '../creator/lineup';
import { buildCharacterConfig, type CharacterConfig, type CharacterState } from './characterTypes';
import type { AlphaMode, TexturePreset } from '../viewer';

type Route = 'creator' | 'viewer' | 'preview' | 'studio';

export type LineupDeps = {
  getSceneContext: () => {
    scene: THREE.Scene;
    characters: Record<string, CharacterState>;
    camera: THREE.PerspectiveCamera;
    renderer: { domElement: HTMLCanvasElement };
  };
  /** The model being dressed (the primary character). */
  getLead: () => CharacterState | undefined;
  /** Visual heading of the lead (radians). */
  getFacing: () => number;
  loadCharacter: (config: CharacterConfig, skins: SkinEntry[]) => void;
  getSkins: () => SkinEntry[];
  getAnimations: () => AnimationEntry[];
  preprocessSkinTexture: (texture: THREE.Texture) => THREE.Texture;
  applySkinToModel: (model: THREE.Group, texture: THREE.Texture, preset: TexturePreset, alphaMode: AlphaMode, skinPath?: string, modelPath?: string) => void;
  /** Any library skin: a copy loads in it and is dressed before it is shown. */
  placeholderSkin: string;
  /**
   * Look at the middle of the stage, `forward` in front of where the lead stands, from just far
   * enough back to see `halfWidth` to each side of it. Resolves when the camera has arrived.
   */
  frameLineup: (halfWidth: number, forward: number) => Promise<unknown>;
  /** The lineup closed: put the camera back on the model alone. */
  frameModel: () => void;
};

/** Where the models of the lineup stand, relative to the lead: a shallow arc, the middle one in front. */
const PLACES: readonly StageOffset[] = [
  { side: -2.9, forward: -0.6 },
  { side: -1.45, forward: -0.2 },
  { side: 0, forward: 0 },
  { side: 1.45, forward: -0.2 },
  { side: 2.9, forward: -0.6 },
];
/** Wide enough apart for the like and not-for-me buttons at each model's shoulders. */
const PLACE_STEP = 1.45;
/** The outer models, plus room for an arm held out. */
const ROW_HALF_WIDTH = 3.75;

/**
 * Runway: models come out far back, walk down one side to the front, do a quick move, turn and
 * walk back up the other side. They follow each other closely enough that several are out at a
 * time, and far enough apart that the one at the front has left when the next one gets there.
 */
const RUNWAY_FAR = -10;
const RUNWAY_FRONT = -0.6;
const RUNWAY_LANE = 0.85;
const RUNWAY_HALF_WIDTH = 3.6;
/** The camera looks at (and circles) this point of the runway, not the very front. */
const RUNWAY_CENTER = -2.5;
const WALK_SPEED = 2.1;
const RUNWAY_MOVE_SEC = 2;
/** A walker that is reacting steps this far out to the side, clear of the ones still walking. */
const RUNWAY_ASIDE = 2.1;
const RUNWAY_TURN_SEC = 0.6;
const RUNWAY_GAP_SEC = RUNWAY_MOVE_SEC + RUNWAY_TURN_SEC + 0.25;
/** Models kept dressed and waiting to come out. */
const RUNWAY_READY = 2;
const WALK_CLIP = 'walking';
/** The model the pointer chose grows by this much. */
const POINTED_GROW = 0.04;
/** The pointer has to rest this long on another model before the choice moves to it. */
const HOVER_DWELL_SEC = 0.08;
/** Roughly a model's size, for telling which one the pointer is over. */
const MODEL_HALF_WIDTH = 0.55;
const MODEL_HEIGHT = 2.1;

/**
 * Clip and how far into it (0 to 1) the held moment is. Only moments that keep the face
 * to the camera: a head thrown back or a bow hides the hair and the outfit.
 */
const POSES: readonly (readonly [string, number])[] = [
  ['bashful', 0.5],
  ['thinking', 0.5],
  ['waving', 0.4],
  ['look-around', 0.3],
  ['arm-stretching', 0.5],
  ['bored', 0.5],
  ['surprised', 0.5],
  ['happy', 0.4],
];
const POSE_HOLD_SEC = [5, 10] as const;
const POSE_FADE_SEC = 0.9;
/** A reaction eases in from the pose the model is holding over this long. */
const REACT_FADE_SEC = 0.5;

/** Models load far below the ground, so a load that fails halfway leaves nothing in view. */
const OFFSTAGE_Y = -1000;
const LOAD_TIMEOUT_SEC = 30;

const RING_SELECTED = 0x60a5fa;
/** The buttons sit this far out from the model's middle, at this share of its height. */
const SHOULDER_REACH = 0.72;
const SHOULDER_HEIGHT = 0.66;
/** A decided look stays this long to say goodbye, fading out over the last part, and the next fades in. */
const LEAVE_SEC = { like: [1.1, 2.1], aside: [1.5, 2.3] } as const;
const LEAVE_FADE_SEC = 0.8;
/** What a look dissolves into as it fades: hearts and petals when liked, ashes when not. */
const DUST = {
  like: { colors: [0xff2d4f, 0xff7a92, 0xffc2cc, 0xffffff], rise: [0.5, 1.3], life: [0.9, 1.6], size: [0.05, 0.1] },
  aside: { colors: [0x1c1c1c, 0x3d3d3d, 0x6e6e6e, 0xa3a3a3], rise: [-0.5, 0.15], life: [0.8, 1.5], size: [0.03, 0.08] },
} as const;
const DUST_PER_SEC = 110;
const dustBlock = new THREE.BoxGeometry(1, 1, 1);
const dustColors = new Map<number, THREE.MeshBasicMaterial>();
const dustMaterial = (color: number) => {
  let made = dustColors.get(color);
  if (!made) dustColors.set(color, (made = new THREE.MeshBasicMaterial({ color })));
  return made;
};
type Dust = { mesh: THREE.Mesh; velocity: THREE.Vector3; spin: number; size: number; life: number; total: number; drift: number };
const ENTER_FADE_SEC = 0.35;
/** How a look reacts to being liked, or to being told it is not for you: one of these, never the same twice running. */
const LEAVE_CLIPS = {
  like: ['blow-akiss', 'happy', 'excited', 'clapping', 'standing-thumbs-up', 'laughing', 'quick-informal-bow', 'backflip', 'jump', 'waving'],
  aside: ['crying', 'shrugging', 'oof', 'faint', 'surprised', 'bored', 'bashful'],
} as const;
/** How far above a head bone the top of the head is, as a share of the model's height. */
const HEAD_TOP = 0.27;
/** A press that moves further than this is a camera drag, not a click. */
const CLICK_SLOP_PX = 6;

type Walk = {
  phase: 'ready' | 'down' | 'move' | 'turn' | 'back';
  forward: number;
  side: number;
  /** Turned this far away from the camera (radians). */
  turned: number;
  time: number;
  /** Which model of the show this is: later ones have higher numbers. */
  number: number;
};

type Slot = {
  id: string;
  place: number;
  /** The outfit this model wears or is being dressed in, and its turn for a skin tone. */
  path: string | null;
  turn: number;
  walk: Walk | null;
  modelPath: string;
  /** Null while the model is loading. */
  char: CharacterState | null;
  requested: boolean;
  waited: number;
  /** What the copy wears now (outfit and the version of Me it was put together from). */
  shown: string | null;
  dressing: string | null;
  texture: THREE.Texture | null;
  ring: THREE.Mesh;
  pose: number;
  poseAction: THREE.AnimationAction | null;
  /** Clips still easing out under the current one, so a change of pose never snaps. */
  fading: { action: THREE.AnimationAction; left: number }[];
  nextPoseIn: number;
  /** The model's own size, and how far (0 to 1) it has grown from being pointed at. */
  baseScale: number;
  /** The head, to put the buttons and the liked heart on top of it wherever a pose leans it. */
  head: THREE.Object3D | null;
  /** A small heart over the head of a liked look. */
  /** Over the head: the same block hearts, whole for a liked look, withered for one that is leaving. */
  over: readonly [StageHeart, StageHeart];
  heartPop: number;
  /** Where the heart that was clicked hung, so the one overhead flies up from there. */
  flyFrom: THREE.Vector3 | null;
  /** The like and not-for-me hearts at the shoulders, and how far out (0 to 1) they have come. */
  hearts: readonly [StageHeart, StageHeart];
  heartsOut: number;
  lift: number;
  /** A look that was just liked or set aside, saying goodbye before the next one takes its place. */
  leaving: { kind: 'like' | 'aside'; left: number; total: number } | null;
  /** How solid the model is drawn (0 to 1), and whether the next look is waiting to fade in. */
  alpha: number;
  entering: boolean;
  /** Runway: the look was already liked when it came out, so it walks on instead of leaving. */
  cameOutLiked: boolean;
};

/** The skin as an image file in memory, so it goes through the same loading as a library skin. */
function skinUrl(skin: TaggedSkin): string {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const image = new ImageData(64, 64);
  image.data.set(skin.pixels.data);
  canvas.getContext('2d')?.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

/** A heart built of little blocks, nine wide: the edge cells are drawn dark, the rest filled. */
const HEART_CELLS = ['.XX...XX.', 'XXXX.XXXX', 'XXXXXXXXX', 'XXXXXXXXX', '.XXXXXXX.', '..XXXXX..', '...XXX...', '....X....'];
/** The withered heart is the same heart with holes in it: these cells are left out. */
const WITHER_HOLES = new Set(['2,2', '6,2', '4,3', '3,4', '5,5', '4,6']);
/** The hearts hang this far towards the camera, in front of the neighbours' arms. */
const HEART_NEAR = 1.1;
/** How long the chosen heart takes to fly from the shoulder to over the head. */
const HEART_FLY_SEC = 0.45;
const HEART_CELL = 0.046;
const HEART_REACH = 0.24;
const HEART_COLORS = {
  like: { edge: 0x4a0d18, rest: 0xffd5dc, lit: 0xff2d4f },
  aside: { edge: 0x15110e, rest: 0x8a7d70, lit: 0x3a302a },
} as const;
type HeartKind = 'like' | 'aside';
/** One of the two choices floating at a model's shoulders, in the world. */
type StageHeart = { kind: HeartKind; group: THREE.Group; fill: THREE.MeshBasicMaterial; edge: THREE.MeshBasicMaterial; lit: number };
const heartBlock = new THREE.BoxGeometry(HEART_CELL, HEART_CELL, HEART_CELL);
const heartShine = new THREE.MeshBasicMaterial({ color: 0xffffff });

let glow: THREE.Texture | null = null;
/** A soft white cloud, drawn once: it sits behind a heart to set it off from what is behind. */
function glowTexture(): THREE.Texture {
  if (glow) return glow;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c2d = canvas.getContext('2d');
  if (c2d) {
    const fade = c2d.createRadialGradient(64, 64, 8, 64, 64, 64);
    fade.addColorStop(0, 'rgba(255,255,255,0.95)');
    fade.addColorStop(0.55, 'rgba(255,255,255,0.6)');
    fade.addColorStop(1, 'rgba(255,255,255,0)');
    c2d.fillStyle = fade;
    c2d.fillRect(0, 0, 128, 128);
  }
  glow = new THREE.CanvasTexture(canvas);
  return glow;
}

function makeHeart(kind: HeartKind): StageHeart {
  const group = new THREE.Group();
  const cells = HEART_CELLS;
  const cloud = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, depthWrite: false }));
  cloud.scale.setScalar(1.05);
  cloud.position.z = -0.08;
  group.add(cloud);
  const edge = new THREE.MeshBasicMaterial({ color: HEART_COLORS[kind].edge });
  const fill = new THREE.MeshBasicMaterial({ color: HEART_COLORS[kind].rest });
  const has = (x: number, y: number) => cells[y]?.[x] === 'X';
  for (let y = 0; y < cells.length; y++) {
    for (let x = 0; x < 9; x++) {
      if (!has(x, y)) continue;
      const onEdge = !has(x - 1, y) || !has(x + 1, y) || !has(x, y - 1) || !has(x, y + 1);
      if (!onEdge && kind === 'aside' && WITHER_HOLES.has(`${x},${y}`)) continue;
      const block = new THREE.Mesh(heartBlock, onEdge ? edge : kind === 'like' && x === 2 && y === 2 ? heartShine : fill);
      block.position.set((x - 4) * HEART_CELL, ((cells.length - 1) / 2 - y) * HEART_CELL, 0);
      group.add(block);
    }
  }
  group.visible = false;
  return { kind, group, fill, edge, lit: 0 };
}

export function createLineupController(deps: LineupDeps) {
  const slots: Slot[] = [];
  /** Copies dropped while loading: dispose of them if they show up after all. */
  const abandoned = new Set<string>();
  let serial = 0;
  let open: StageMode | null = null;
  let runwayNumber = 0;
  let sinceLastOut = RUNWAY_GAP_SEC;
  /** Where the pointer is over the canvas, if it is. */
  let pointer: { x: number; y: number } | null = null;
  let leadHidden: CharacterState | null = null;
  let loadFailed = false;

  function dispose(char: CharacterState): void {
    char.mixer.stopAllAction();
    char.mixer.uncacheRoot(char.model);
    char.container.removeFromParent();
    char.container.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m?.dispose();
      }
    });
  }

  function adoptLoaded(): void {
    const chars = deps.getSceneContext().characters;
    for (const id of abandoned) {
      const late = chars[id];
      if (!late) continue;
      abandoned.delete(id);
      delete chars[id];
      dispose(late);
    }
    for (const slot of slots) {
      if (slot.char) continue;
      const loaded = chars[slot.id];
      if (!loaded) continue;
      delete chars[slot.id];
      loaded.container.visible = false;
      slot.char = loaded;
      slot.poseAction = loaded.currentAction ?? loaded.idleAction ?? null;
      slot.baseScale = loaded.container.scale.x;
      loaded.model.traverse((obj) => {
        if (!slot.head && (obj as THREE.Bone).isBone && /head/i.test(obj.name)) slot.head = obj;
      });
    }
  }

  function removeSlot(slot: Slot): void {
    const i = slots.indexOf(slot);
    if (i >= 0) slots.splice(i, 1);
    for (const h of [...slot.hearts, ...slot.over]) {
      h.group.removeFromParent();
      h.fill.dispose();
      h.edge.dispose();
    }

    slot.ring.removeFromParent();
    slot.ring.geometry.dispose();
    (slot.ring.material as THREE.Material).dispose();
    slot.texture?.dispose();
    if (slot.char) dispose(slot.char);
    else if (slot.requested) abandoned.add(slot.id);
  }

  function addSlot(place: number, modelPath: string): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.5, 40),
      new THREE.MeshBasicMaterial({ color: RING_SELECTED, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.visible = false;
    deps.getSceneContext().scene.add(ring);
    const hearts = [makeHeart('aside'), makeHeart('like')] as const;
    const over = [makeHeart('aside'), makeHeart('like')] as const;
    for (const h of [...hearts, ...over]) deps.getSceneContext().scene.add(h.group);
    const slot: Slot = {
      id: `lineup-${++serial}`,
      place,
      path: null,
      turn: place,
      walk: null,
      modelPath,
      char: null,
      requested: true,
      waited: 0,
      shown: null,
      dressing: null,
      texture: null,
      ring,
      pose: -1,
      poseAction: null,
      fading: [],
      nextPoseIn: 0,
      baseScale: 1,
      head: null,
      over,
      heartPop: 0,
      flyFrom: null,
      hearts,
      heartsOut: 0,
      lift: 0,
      leaving: null,
      alpha: 1,
      entering: false,
      cameOutLiked: false,
    };
    slots.push(slot);
    const cfg = buildCharacterConfig(deps.placeholderSkin, deps.getAnimations(), slot.id, modelPath);
    cfg.label = `Stage model ${place + 1}`;
    cfg.position = new THREE.Vector3(0, OFFSTAGE_Y, 0);
    deps.loadCharacter(cfg, deps.getSkins());
  }

  /** Put Me in this outfit on the copy; it is shown once the first outfit is on. */
  function dress(slot: Slot, path: string, key: string): void {
    slot.dressing = key;
    composeLineupSkin(path, slot.turn).then(
      (skin) => {
        if (!skin || slot.dressing !== key || !slots.includes(slot)) return;
        new THREE.TextureLoader().load(skinUrl(skin), (loaded) => {
          const char = slot.char;
          if (!char || slot.dressing !== key || !slots.includes(slot)) return;
          const texture = deps.preprocessSkinTexture(loaded);
          deps.applySkinToModel(char.model, texture, char.texturePreset, char.alphaMode, path, slot.modelPath);
          slot.texture?.dispose();
          slot.texture = texture;
          slot.shown = key;
        });
      },
      (err) => logger.warn('general', 'Lineup outfit could not be put together', { path, error: String(err) }),
    );
  }

  const holdTime = () => POSE_HOLD_SEC[0] + Math.random() * (POSE_HOLD_SEC[1] - POSE_HOLD_SEC[0]);

  /** A pose nobody else in the row is holding. */
  function freshPose(slot: Slot): number {
    const taken = new Set(slots.map((s) => s.pose));
    const free = POSES.map((_, i) => i).filter((i) => !taken.has(i) && slot.char?.actions[POSES[i]![0]]);
    return free.length ? free[Math.floor(Math.random() * free.length)]! : slot.pose;
  }

  function setPose(slot: Slot, pose: number, fadeSec: number): void {
    const entry = POSES[pose];
    const action = slot.char && entry ? slot.char.actions[entry[0]] : undefined;
    slot.nextPoseIn = holdTime();
    if (!entry || !action) return;
    slot.pose = pose;
    play(slot, action, fadeSec, entry[1]);
  }

  function updatePose(slot: Slot, delta: number): void {
    endFade(slot, delta);
    slot.nextPoseIn -= delta;
    if (slot.pose < 0) setPose(slot, freshPose(slot), 0);
    else if (slot.nextPoseIn <= 0) setPose(slot, freshPose(slot), POSE_FADE_SEC);
  }

  /** Play a clip on a model: running, or held still at `holdAt` (0 to 1) of its length. */
  function play(slot: Slot, action: THREE.AnimationAction | undefined, fadeSec: number, holdAt: number | null): void {
    const char = slot.char;
    const previous = slot.poseAction;
    if (!char || !action || previous === action) return;
    action.reset();
    action.setLoop(THREE.LoopRepeat, Infinity);
    if (holdAt != null) action.time = action.getClip().duration * holdAt;
    action.paused = holdAt != null;
    action.setEffectiveWeight(1);
    action.play();
    if (previous && fadeSec > 0) {
      // The new clip eases in over the pose the model is in, whatever that is; a clip that was
      // still easing out carries on doing so.
      previous.crossFadeTo(action, fadeSec, false);
      slot.fading = slot.fading.filter((f) => f.action !== action);
      slot.fading.push({ action: previous, left: fadeSec });
    } else {
      previous?.stop();
      for (const f of slot.fading) if (f.action !== action) f.action.stop();
      slot.fading = [];
    }
    slot.poseAction = action;
    char.currentAction = action;
  }

  function endFade(slot: Slot, delta: number): void {
    for (const f of slot.fading) {
      f.left -= delta;
      if (f.left <= 0 && f.action !== slot.poseAction) f.action.stop();
    }
    slot.fading = slot.fading.filter((f) => f.left > 0);
  }

  const lookKey = (slot: Slot, lookVersion: number) => (slot.path ? `${slot.path}|${lookVersion}|${slot.turn}` : null);

  /** One model's step along the runway. Returns false when it has walked off. */
  function walkOn(slot: Slot, walk: Walk, delta: number): boolean {
    const actions = slot.char?.actions ?? {};
    if (walk.phase === 'down') {
      walk.forward += WALK_SPEED * delta;
      if (walk.forward < RUNWAY_FRONT) return true;
      walk.forward = RUNWAY_FRONT;
      walk.phase = 'move';
      walk.time = 0;
      const move = POSES[Math.floor(Math.random() * POSES.length)]!;
      // The move runs instead of being held, starting a little before its best moment.
      const action = actions[move[0]];
      play(slot, action, 0.3, null);
      if (action && slot.poseAction === action) action.time = action.getClip().duration * Math.max(0, move[1] - 0.2);
    } else if (walk.phase === 'move') {
      walk.time += delta;
      if (walk.time < RUNWAY_MOVE_SEC) return true;
      walk.phase = 'turn';
      walk.time = 0;
      play(slot, actions[WALK_CLIP], 0.3, null);
    } else if (walk.phase === 'turn') {
      walk.time += delta;
      const done = Math.min(1, walk.time / RUNWAY_TURN_SEC);
      walk.turned = Math.PI * done;
      walk.side = -RUNWAY_LANE + 2 * RUNWAY_LANE * done;
      if (done >= 1) walk.phase = 'back';
    } else if (walk.phase === 'back') {
      walk.forward -= WALK_SPEED * delta;
      if (walk.forward <= RUNWAY_FAR) return false;
    }
    return true;
  }

  function updateRunway(delta: number, lookVersion: number, realDelta: number): void {
    const { liked, setAside, onlyLiked } = getLineup();
    for (const slot of slots) {
      if (slot.leaving) {
        // It stops where it is to say goodbye, also while the show is paused.
        slot.leaving.left -= realDelta;
        // It steps out to the side, so the ones still walking have the lane.
        if (slot.walk) slot.walk.side += (Math.sign(slot.walk.side || 1) * RUNWAY_ASIDE - slot.walk.side) * Math.min(1, realDelta * 4);
        if (slot.leaving.left > 0) continue;
        slot.leaving = null;
        slot.walk = null;
        slot.path = null;
        continue;
      }
      if (slot.walk && slot.path) {
        const kind = setAside.includes(slot.path) ? 'aside' : !onlyLiked && !slot.cameOutLiked && liked.includes(slot.path) ? 'like' : null;
        if (kind && slot.walk.phase === 'ready') {
          slot.walk = null;
          slot.path = null;
          continue;
        }
        if (kind && slot.char) {
          startLeaving(slot, kind);
          slot.walk.turned = 0;
          continue;
        }
      }
      if (slot.walk && !walkOn(slot, slot.walk, delta)) {
        slot.walk = null;
        slot.path = null;
      }
    }
    // A couple of models are always dressed and waiting, so one can come out as soon as there is room.
    while (slots.filter((s) => s.walk?.phase === 'ready').length < RUNWAY_READY) {
      const free = slots.find((s) => s.char && !s.walk);
      const path = free ? nextRunwayOutfit() : null;
      if (!free || !path) break;
      free.path = path;
      free.cameOutLiked = liked.includes(path);
      free.alpha = 1;
      free.turn = runwayNumber;
      free.walk = { phase: 'ready', forward: RUNWAY_FAR, side: -RUNWAY_LANE, turned: 0, time: 0, number: runwayNumber++ };
    }
    sinceLastOut += delta;
    const waiting = slots
      .filter((s) => s.walk?.phase === 'ready' && s.shown === lookKey(s, lookVersion))
      .sort((x, y) => x.walk!.number - y.walk!.number)[0];
    if (waiting?.walk && delta > 0 && sinceLastOut >= RUNWAY_GAP_SEC) {
      sinceLastOut = 0;
      waiting.walk.phase = 'down';
      play(waiting, waiting.char?.actions[WALK_CLIP], 0, null);
    }
    const out = slots.filter((s) => s.walk && s.walk.phase !== 'ready' && s.path && !s.leaving).sort((x, y) => x.walk!.number - y.walk!.number);
    const front = out.find((s) => s.walk!.phase === 'move' || s.walk!.phase === 'turn') ?? out.filter((s) => s.walk!.phase === 'down').pop() ?? null;
    setRunwayState(out.map((s) => s.path!), front?.path ?? null);
  }

  const dust: Dust[] = [];
  const between = ([low, high]: readonly [number, number]) => low + Math.random() * (high - low);

  /** A fading look comes apart into little blocks: hearts-red ones that rise, or ashes that sink. */
  function shed(slot: Slot, kind: HeartKind, delta: number): void {
    const look = DUST[kind];
    const from = slot.char!.container.position;
    const { scene } = deps.getSceneContext();
    for (let n = Math.round(DUST_PER_SEC * delta + Math.random() - 0.5); n > 0 && dust.length < 400; n--) {
      const mesh = new THREE.Mesh(dustBlock, dustMaterial(look.colors[Math.floor(Math.random() * look.colors.length)]!));
      mesh.position.set(from.x + (Math.random() - 0.5) * 0.7, from.y + Math.random() * MODEL_HEIGHT * 0.95, from.z + (Math.random() - 0.5) * 0.45);
      const life = between(look.life);
      dust.push({ mesh, velocity: new THREE.Vector3((Math.random() - 0.5) * 0.5, between(look.rise), (Math.random() - 0.5) * 0.5), spin: (Math.random() - 0.5) * 6, size: between(look.size), life, total: life, drift: Math.random() * 6 });
      scene.add(mesh);
    }
  }

  function driftDust(delta: number): void {
    for (let i = dust.length - 1; i >= 0; i--) {
      const d = dust[i]!;
      d.life -= delta;
      if (d.life <= 0) {
        d.mesh.removeFromParent();
        dust.splice(i, 1);
        continue;
      }
      // It wanders a little on the air and shrinks away.
      d.mesh.position.addScaledVector(d.velocity, delta);
      d.mesh.position.x += Math.sin(d.drift + d.life * 4) * 0.25 * delta;
      d.mesh.rotation.x += d.spin * delta;
      d.mesh.rotation.y += d.spin * 0.7 * delta;
      d.mesh.scale.setScalar(d.size * Math.min(1, (d.life / d.total) * 1.6));
    }
  }

  const lastReaction: { like: string | null; aside: string | null } = { like: null, aside: null };

  /** A look was liked or set aside: the heart that was clicked flies up from its shoulder. */
  function startLeaving(slot: Slot, kind: HeartKind): void {
    // A reaction of its own each time, and long enough to see most of it.
    // Not the clip the model is already holding as its pose: that one would not start over.
    const clips = LEAVE_CLIPS[kind].filter((name) => slot.char?.actions[name] && name !== lastReaction[kind] && slot.char.actions[name] !== slot.poseAction);
    const clip = clips[Math.floor(Math.random() * clips.length)];
    const action = clip ? slot.char?.actions[clip] : undefined;
    if (clip) lastReaction[kind] = clip;
    const [least, most] = LEAVE_SEC[kind];
    const total = Math.min(most, Math.max(least, action?.getClip().duration ?? least)) + REACT_FADE_SEC;
    slot.leaving = { kind, left: total, total };
    play(slot, action, REACT_FADE_SEC, null);
    const clicked = slot.hearts.find((h) => h.kind === kind);
    slot.flyFrom = clicked && slot.heartsOut > 0.5 ? clicked.group.position.clone() : null;
    slot.heartPop = 0;
    slot.heartsOut = 0;
  }

  /** The top of a model's head in the world, following the head through whatever pose it is in. */
  function headTop(slot: Slot): THREE.Vector3 {
    const char = slot.char!;
    const height = MODEL_HEIGHT * (char.container.scale.x / slot.baseScale);
    if (!slot.head) return char.container.position.clone().setY(char.container.position.y + height);
    const at = slot.head.getWorldPosition(new THREE.Vector3());
    at.y += height * HEAD_TOP;
    return at;
  }

  /** Draw a model partly see-through while it fades out or in. */
  function fade(slot: Slot, alpha: number): void {
    slot.char?.model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        const was = material.userData.stageSolid as boolean | undefined;
        if (alpha < 1) {
          if (was === undefined) material.userData.stageSolid = material.transparent;
          if (!material.transparent) material.needsUpdate = true;
          material.transparent = true;
          material.opacity = alpha;
        } else if (was !== undefined) {
          material.transparent = was;
          material.opacity = 1;
          material.needsUpdate = true;
          delete material.userData.stageSolid;
        }
      }
    });
  }

  function showLead(): void {
    if (leadHidden) leadHidden.container.visible = true;
    leadHidden = null;
  }

  function close(): void {
    for (const slot of [...slots]) removeSlot(slot);
    for (const d of dust) d.mesh.removeFromParent();
    dust.length = 0;
    showLead();
    if (!open) return;
    open = null;
    loadFailed = false;
    setRunwayState([], null);
    hoverHeart = null;
    deps.getSceneContext().renderer.domElement.style.cursor = '';
    deps.frameModel();
  }

  /** Put the camera back on the whole stage; null when no stage view is open. */
  function reframe(): Promise<unknown> | null {
    if (!open) return null;
    return open === 'runway' ? deps.frameLineup(RUNWAY_HALF_WIDTH, RUNWAY_CENTER) : deps.frameLineup(ROW_HALF_WIDTH, 0);
  }

  /** Every frame, on every route (outside the stage views it only cleans up). */
  function update(delta: number, route: Route): void {
    adoptLoaded();
    const lead = deps.getLead();
    const lineup = getLineup();
    const mode = lineup.mode;
    if (route !== 'creator' || !lead || !mode) {
      close();
      return;
    }
    if (open !== mode) {
      if (!open) refreshLineupOutfits();
      open = mode;
      for (const slot of slots) {
        slot.walk = null;
        slot.path = null;
        slot.pose = -1;
      }
      void reframe();
    }
    if (leadHidden !== lead) showLead();
    leadHidden = lead;
    lead.container.visible = false;

    // The models are Me, so they have Me's arms: a change of arm width loads them again.
    for (const slot of [...slots]) if (slot.modelPath !== lead.modelPath) removeSlot(slot);
    if (!loadFailed && deps.getSkins().length > 0) {
      for (let place = 0; place < STAGE_MODEL_COUNT; place++) {
        if (!slots.some((s) => s.place === place)) addSlot(place, lead.modelPath);
      }
    }
    for (const slot of [...slots]) {
      if (slot.char) continue;
      slot.waited += Math.min(delta, 0.1);
      if (slot.waited <= LOAD_TIMEOUT_SEC) continue;
      logger.warn('general', 'Stage model never loaded; dropped', { id: slot.id });
      removeSlot(slot);
      loadFailed = true;
    }

    const moving = mode === 'runway' && lineup.paused ? 0 : delta;
    if (mode === 'runway') updateRunway(moving, lineup.lookVersion, delta);
    else {
      // Everybody keeps their place: only a look that has gone is replaced, where it stood.
      const row = lineup.paths;
      const standing = slots.filter((s) => s.place < LINEUP_SIZE).sort((x, y) => x.place - y.place);
      const staying = new Set(standing.filter((s) => !s.leaving && s.path && row.includes(s.path)).map((s) => s.path));
      if (staying.size === 0 && !standing.some((s) => s.leaving)) {
        // A whole new row: it stands in the middle, also when it is fewer than five.
        const first = Math.floor((LINEUP_SIZE - row.length) / 2);
        rowShift = ((LINEUP_SIZE - row.length) / 2 - first) * PLACE_STEP;
        for (const slot of standing) slot.path = row[slot.place - first] ?? null;
      } else {
        const spare = row.filter((path) => !staying.has(path));
        for (const slot of standing) {
          if (slot.leaving) {
            slot.leaving.left -= delta;
            if (slot.leaving.left > 0) continue;
            slot.leaving = null;
            slot.entering = true;
            slot.alpha = 0;
            slot.pose = -1;
            slot.path = null;
          } else if (slot.path && !row.includes(slot.path)) {
            // Liked or not for me: the look says goodbye before the next one takes its place.
            const kind = lineup.setAside.includes(slot.path) ? 'aside' : !lineup.onlyLiked && lineup.liked.includes(slot.path) ? 'like' : null;
            if (kind && slot.char?.container.visible) {
              startLeaving(slot, kind);
              continue;
            }
            slot.path = null;
          }
          if (!slot.path) slot.path = spare.shift() ?? null;
        }
      }
      for (const slot of slots) {
        slot.turn = slot.place;
        if (slot.place >= LINEUP_SIZE) slot.path = null;
      }
    }

    // A row of fewer than five (a small selection) stands in the middle, not at the left end.
    if (mode !== 'lineup') rowShift = 0;
    const yaw = deps.getFacing();
    const { camera } = deps.getSceneContext();
    const origin = lead.container.position;
    for (const slot of slots) {
      const char = slot.char;
      if (!char) continue;
      const key = lookKey(slot, lineup.lookVersion);
      if (key && slot.path && slot.shown !== key && slot.dressing !== key) dress(slot, slot.path, key);
      const walk = mode === 'runway' ? slot.walk : null;
      const place = PLACES[slot.place] ?? PLACES[0]!;
      const d = stageToWorld(walk ?? { side: place.side + rowShift, forward: place.forward }, yaw);
      char.container.position.set(origin.x + d.x, origin.y, origin.z + d.z);
      char.model.rotation.copy(lead.model.rotation);
      if (walk) char.model.rotation.y += walk.turned;
      char.container.visible = mode === 'runway'
        ? walk != null && walk.phase !== 'ready'
        : slot.path != null && slot.shown != null && !(slot.entering && slot.shown !== key);
      if (slot.leaving) slot.alpha = Math.min(1, Math.max(0, slot.leaving.left / LEAVE_FADE_SEC));
      else if (char.container.visible) slot.alpha = Math.min(1, slot.alpha + delta / ENTER_FADE_SEC);
      if (slot.alpha >= 1) slot.entering = false;
      fade(slot, slot.alpha);
      if (slot.leaving && slot.leaving.left < LEAVE_FADE_SEC && char.container.visible) shed(slot, slot.leaving.kind, delta);
      if (mode === 'lineup' && !slot.leaving) updatePose(slot, delta);
      else endFade(slot, slot.leaving ? delta : moving);
      char.mixer.update(slot.leaving ? delta : moving);

      const picked = slot.path != null && slot.path === lineup.selected;
      const liked = slot.path != null && lineup.liked.includes(slot.path);
      // The model the pointer chose stands a little taller and its ring beats, so it is plain which one it is.
      slot.lift += ((picked && lineup.pointedAt === slot.path ? 1 : 0) - slot.lift) * Math.min(1, delta * 12);
      char.container.scale.setScalar(slot.baseScale * (1 + POINTED_GROW * slot.lift));
      slot.ring.scale.setScalar(picked ? 1.25 + 0.08 * Math.sin(performance.now() / 160) : 1);
      slot.ring.visible = char.container.visible && picked;
      // A liked look wears a small heart over its head; the chosen one has its buttons there instead.
      // A liked look wears a whole heart over its head; one saying goodbye has its heart, whole
      // or withered, floating up from it. The model pointed at shows its hearts at its shoulders instead.
      const gone = slot.leaving ? 1 - slot.leaving.left / slot.leaving.total : 0;
      const overKind = slot.leaving ? slot.leaving.kind : liked && slot.heartsOut < 0.5 ? 'like' : null;
      const flying = slot.leaving ? slot.flyFrom : null;
      slot.heartPop = char.container.visible && overKind ? Math.min(1, slot.heartPop + delta / (flying ? HEART_FLY_SEC : 0.2)) : 0;
      // It springs into place: a little too big, then settling.
      const pop = 1 + 2.2 * Math.pow(slot.heartPop - 1, 3) + 1.2 * Math.pow(slot.heartPop - 1, 2);
      for (const heart of slot.over) {
        heart.group.visible = char.container.visible && overKind != null && heart.kind === overKind;
        if (!heart.group.visible) continue;
        const sway = performance.now() / 1000 + slot.place;
        heart.group.position.copy(headTop(slot)).y += 0.32 + gone * 0.6 + Math.sin(sway * 2.6) * 0.03;
        // The heart that was clicked is the one that goes up: from the shoulder, in an arc.
        const flown = slot.heartPop * slot.heartPop * (3 - 2 * slot.heartPop);
        if (flying) heart.group.position.lerpVectors(flying, heart.group.position, flown).y += Math.sin(flown * Math.PI) * 0.25;
        heart.group.quaternion.copy(camera.quaternion);
        heart.group.rotateY(Math.sin(sway * 1.7) * 0.4 + (flying ? (1 - flown) * Math.PI * 2 : 0));
        heart.group.scale.setScalar(slot.leaving ? (flying ? 1.4 - 0.25 * flown : 1.15 * pop) * Math.min(1, slot.alpha + 0.35) : 0.7 * pop);
        heart.fill.color.setHex(heart.kind === 'like' ? HEART_COLORS.like.lit : HEART_COLORS.aside.rest);
      }
      slot.ring.position.set(char.container.position.x, origin.y + 0.03, char.container.position.z);
      floatHearts(slot, delta, picked && lineup.pointedAt === slot.path && !slot.leaving && char.container.visible, liked);
    }
    driftDust(delta);
    pickUnderPointer(delta);
  }

  /** The outfit of the model under a point of the canvas, if there is one. */
  function outfitAt(clientX: number, clientY: number): string | null {
    const { camera, renderer } = deps.getSceneContext();
    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const at = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(at, camera);
    const box = new THREE.Box3();
    const hit = new THREE.Vector3();
    let nearest: { distance: number; path: string } | null = null;
    for (const slot of slots) {
      const path = slot.path;
      if (!slot.char?.container.visible || !path || slot.leaving) continue;
      const p = slot.char.container.position;
      box.min.set(p.x - MODEL_HALF_WIDTH, p.y, p.z - MODEL_HALF_WIDTH);
      box.max.set(p.x + MODEL_HALF_WIDTH, p.y + MODEL_HEIGHT, p.z + MODEL_HALF_WIDTH);
      if (!raycaster.ray.intersectBox(box, hit)) continue;
      const distance = hit.distanceTo(raycaster.ray.origin);
      if (!nearest || distance < nearest.distance) nearest = { distance, path };
    }
    return nearest?.path ?? null;
  }

  /** Half a place sideways when the row has an even number of models, so it stands in the middle. */
  let rowShift = 0;
  let resting: { path: string; time: number } | null = null;
  /** The heart the pointer is on. */
  let hoverHeart: { slot: Slot; kind: HeartKind } | null = null;
  /** While the selection is on stage, a click holds the choice on a model until the next click. */
  let held: string | null = null;

  /**
   * The model under the pointer is the one the buttons are about. Passing over a neighbour does
   * not move the choice at once: the pointer has to rest there for a moment.
   */
  function pickUnderPointer(delta: number): void {
    const lineup = getLineup();
    if (!lineup.onlyLiked || held !== lineup.pointedAt) held = null;
    // On a heart the choice stays with its model, though the heart may hang in front of a neighbour.
    hoverHeart = open && pointer ? heartAt(pointer.x, pointer.y) : null;
    canvas.style.cursor = hoverHeart ? 'pointer' : '';
    if (hoverHeart) {
      resting = null;
      return;
    }
    if (!open || !pointer || held) {
      resting = null;
      return;
    }
    const path = outfitAt(pointer.x, pointer.y);
    const current = lineup.pointedAt;
    if (!path || path === current) {
      resting = null;
      return;
    }
    resting = resting?.path === path ? { path, time: resting.time + delta } : { path, time: 0 };
    if (current && resting.time < HOVER_DWELL_SEC) return;
    resting = null;
    selectLineupModel(path);
  }

  const tint = new THREE.Color();
  const tintTo = new THREE.Color();

  /**
   * The two hearts of a model: they flow out of its chest to its shoulders when it is pointed at
   * (withered at its left, whole at its right), bob there, and flow back in when it is not.
   */
  function floatHearts(slot: Slot, delta: number, out: boolean, liked: boolean): void {
    const char = slot.char!;
    slot.heartsOut += ((out ? 1 : 0) - slot.heartsOut) * Math.min(1, delta * 11);
    const shown = slot.heartsOut > 0.03;
    const { camera } = deps.getSceneContext();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const sight = new THREE.Vector3();
    const grown = char.container.scale.x / slot.baseScale;
    const now = performance.now() / 1000;
    for (const heart of slot.hearts) {
      heart.group.visible = shown;
      if (!shown) {
        heart.lit = 0;
        continue;
      }
      const side = heart.kind === 'like' ? 1 : -1;
      const pointed = hoverHeart?.slot === slot && hoverHeart.kind === heart.kind;
      heart.lit += ((pointed ? 1 : 0) - heart.lit) * Math.min(1, delta * 14);
      heart.group.position.copy(char.container.position).addScaledVector(right, side * SHOULDER_REACH * grown * slot.heartsOut);
      heart.group.position.y += MODEL_HEIGHT * SHOULDER_HEIGHT * grown + Math.sin(now * 2.6 + side) * 0.035;
      // Towards the eye along the line of sight, so it stays at the shoulder at any angle.
      heart.group.position.add(sight.copy(camera.position).sub(heart.group.position).normalize().multiplyScalar(HEART_NEAR));
      heart.group.quaternion.copy(camera.quaternion);
      heart.group.rotateZ(Math.sin(now * 2.1 + side * 2) * 0.1 - side * (1 - slot.heartsOut) * 1.2);
      heart.group.rotateY(Math.sin(now * 1.7 + side) * 0.35);
      heart.group.scale.setScalar(slot.heartsOut * (1 + 0.4 * heart.lit + 0.04 * Math.sin(now * 5 + side)));
      const colors = HEART_COLORS[heart.kind];
      heart.fill.color.copy(tint.setHex(colors.rest)).lerp(tintTo.setHex(colors.lit), heart.kind === 'like' && liked ? 1 : heart.lit);
    }
  }

  /** The heart under a point of the canvas, if one is out there. */
  function heartAt(clientX: number, clientY: number): { slot: Slot; kind: HeartKind } | null {
    const { camera, renderer } = deps.getSceneContext();
    const rect = renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1), camera);
    for (const slot of slots) {
      if (slot.heartsOut < 0.5 || slot.leaving) continue;
      for (const heart of slot.hearts) {
        const reach = HEART_REACH * heart.group.scale.x;
        if (raycaster.ray.distanceSqToPoint(heart.group.position) < reach * reach) return { slot, kind: heart.kind };
      }
    }
    return null;
  }

  // Pressing and dragging always belongs to the camera. Only a plain click counts here: it
  // chooses the model (for a touch screen, which has no hover) and, in the selection, holds it.
  let pressedAt: { x: number; y: number } | null = null;
  const canvas = deps.getSceneContext().renderer.domElement;
  canvas.addEventListener('pointermove', (e) => {
    pointer = e.buttons === 0 ? { x: e.clientX, y: e.clientY } : null;
  });
  canvas.addEventListener('pointerleave', () => {
    pointer = null;
  });
  canvas.addEventListener('pointerdown', (e) => {
    pressedAt = open && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  });
  canvas.addEventListener('pointerup', (e) => {
    const from = pressedAt;
    pressedAt = null;
    if (!open || !from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_SLOP_PX) return;
    const heart = heartAt(e.clientX, e.clientY);
    if (heart?.slot.path) {
      if (heart.kind === 'like') toggleLiked(heart.slot.path);
      else setLookAside(heart.slot.path);
      return;
    }
    const path = outfitAt(e.clientX, e.clientY);
    held = path && getLineup().onlyLiked ? path : null;
    if (path) selectLineupModel(path);
  });

  return {
    update,
    reframe,
    /** The loaded copies (they aren't in the scene's `characters` record). */
    characters: (): CharacterState[] => slots.flatMap((s) => (s.char ? [s.char] : [])),
  };
}

export type LineupController = ReturnType<typeof createLineupController>;

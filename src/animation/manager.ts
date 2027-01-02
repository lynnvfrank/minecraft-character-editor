/**
 * Animation queue, playSequence, walkTo, and idle wanderer.
 * Integrates with characters, fadeToAction, and getAction from main.
 * Uses clock-driven lerp for movement (no TWEEN) so it runs in sync with the render loop.
 * Character movement is constrained to a trapezoid derived from the camera view frustum.
 */
import * as THREE from 'three';
import { logger } from '../lib';
import { logFacingChange } from '../debug/debugFacing';
import {
  getTrapezoidBounds,
  clampToTrapezoid,
  WALK_CYCLE_DISTANCE
} from '../lib/trapezoidBounds';
import { DEFAULT_CHARACTER_ID } from '../domain';
import type { BlendStep } from '../domain/sequences';
import {
  WANDER_EMOTES,
  WAYPOINT_RELATIVE,
  lerpAngleRad,
  pickWanderWaypoint,
  smoothstep,
  waypointToWorld,
  wrapAngle,
} from './wander';
import { LOOK_AHEAD, stepPace, steerYaw } from './walkSteer';

/** Minimal character state required for animation manager (main's CharacterState extends this) */
export type CharacterStateLike = {
  id: string;
  container: THREE.Group;
  model: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
  currentAction: THREE.AnimationAction | null;
  idleAction: THREE.AnimationAction | undefined;
};

export type SequenceStep =
  | { type: 'animation'; name: string; duration?: number }
  /** Several clips at once with fixed weights (saved from the dance studio). */
  | BlendStep
  | { type: 'walkTo'; target: THREE.Vector3 | [number, number, number]; speed?: number }
  | {
      type: 'pause';
      /** Fixed duration in seconds */
      duration?: number;
      /** Variable duration: random in [min, max] seconds. Use when both present. */
      min?: number;
      max?: number;
    };

export type TurnStrategy = 'snap' | 'lerp' | 'reset';

type AnimationManagerDeps = {
  getCharacter: (id: string) => CharacterStateLike | undefined;
  fadeToAction: (char: CharacterStateLike, action: THREE.AnimationAction, duration: number) => void;
  getAction: (charId: string, name: string) => THREE.AnimationAction | undefined;
  getCamera: () => THREE.PerspectiveCamera;
  clock?: THREE.Clock;
  /** @deprecated Ignored. Turns now use root-yaw compensation for any angle. */
  getTurnStrategy?: () => TurnStrategy;
  /**
   * Clamp a walk target into the walkable area (in place). When given, it replaces the
   * camera-aligned trapezoid, e.g. the home view's round creative zone.
   */
  clampWalkTarget?: (target: THREE.Vector3) => void;
  /**
   * Route a walk around obstacles: waypoints from `from` to `to` (excluding `from`, ending at the
   * possibly adjusted target). Return null for no route; the walk is then skipped.
   * Without it, walks are a straight line.
   */
  planWalk?: (from: THREE.Vector3, to: THREE.Vector3) => THREE.Vector3[] | null;
};

/** Point at distance `d` along the polyline `points` (cumulative lengths in `cum`); writes `out`. */
function samplePolyline(points: THREE.Vector3[], cum: number[], d: number, out: THREE.Vector3): number {
  const last = points.length - 1;
  if (d <= 0 || last === 0) {
    out.copy(points[0]!);
    return 0;
  }
  for (let i = 1; i <= last; i++) {
    if (d <= cum[i]! || i === last) {
      const segLen = cum[i]! - cum[i - 1]!;
      const t = segLen > 1e-9 ? Math.min((d - cum[i - 1]!) / segLen, 1) : 1;
      out.lerpVectors(points[i - 1]!, points[i]!, t);
      return i - 1;
    }
  }
  out.copy(points[last]!);
  return last - 1;
}

function randomInRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/** Find BonesCharacter (armature root). Turn clip animates its quaternion. */
function findBonesCharacter(model: THREE.Group): THREE.Object3D | null {
  let result: THREE.Object3D | null = null;
  model.traverse((obj) => {
    if (obj.name === 'BonesCharacter') result = obj;
  });
  return result;
}

/** Get BonesCharacter Y rotation (deg). Turn clip animates this. Returns null if not found. */
function getBonesCharacterYawDeg(model: THREE.Group): number | null {
  const bc = findBonesCharacter(model);
  if (!bc) return null;
  const euler = new THREE.Euler().setFromQuaternion(bc.quaternion, 'YXZ');
  return (euler.y * 180) / Math.PI;
}

/** All FBX clips are 30 fps. Frame-aligned walk transitions (Approach 2). */
const FPS = 30;
const START_WALKING_FRAMES = 16;   // frames 1–16: acceleration phase
const WALKING_START_FRAME = 7;     // walking starts at frame 7 (aligns with start-walking)
const STOP_WALKING_FRAMES = 7;    // stop-walking length; frame 1 matches walking frame 1

export function createAnimationManager(deps: AnimationManagerDeps) {
  // getTurnStrategy is accepted for compatibility but no longer used: facing is driven by
  // live root-yaw compensation (see 'Facing model' below), which works for any turn angle.
  const { getCharacter, getAction, getCamera } = deps;
  const CHAR_ID = DEFAULT_CHARACTER_ID;

  /**
   * Extra layers of the last blend step (everything except the dominant clip, which is
   * char.currentAction). They fade out alongside whatever the character does next, so the
   * blend hands over smoothly instead of lingering under the next clip.
   */
  let blendExtras: THREE.AnimationAction[] = [];
  function releaseBlendExtras(duration: number): void {
    for (const a of blendExtras) if (a.isRunning()) a.fadeOut(duration);
    blendExtras = [];
  }
  function fadeToAction(char: CharacterStateLike, action: THREE.AnimationAction, duration: number): void {
    releaseBlendExtras(duration);
    deps.fadeToAction(char, action, duration);
  }

  let queue: SequenceStep[] = [];
  let isPlaying = false;
  let sequenceGeneration = 0;
  let wanderIntervalId: ReturnType<typeof setInterval> | null = null;
  let idleWanderEnabled = false;
  let lastActivityTime = Date.now();

  type WalkPhase = 0 | 1 | 2; // 0=start-walking, 1=walking, 2=stop-walking
  let activeWalk: {
    root: THREE.Group;
    start: THREE.Vector3;
    end: THREE.Vector3;
    /** start, waypoints…, end (two points for a straight walk). */
    points: THREE.Vector3[];
    /** Cumulative distance along `points`. */
    cum: number[];
    /** Units per second at full pace. */
    speed: number;
    /** Share of full pace right now: picks up from standing, drops while turning. */
    pace: number;
    /** Distance covered along `points`. */
    travelled: number;
    /** Durations for transition clips (0 if clip missing) */
    startPhaseSec: number;
    stopPhaseSec: number;
    /** When the stop clip began, and how far along the walk was then. */
    stopping: { at: number; from: number } | null;
    /** Another walk takes over in mid-stride: no idle clip in between. */
    handingOver: boolean;
    elapsed: number;
    phase: WalkPhase;
    resolve: () => void;
  } | null = null;

  /**
   * Facing model
   * ------------
   * Turn clips rotate the rig root (BonesCharacter) by a fixed amount (~90°), but real turns
   * can be anywhere from ~17° to 180°. We keep one "desired visual facing" and every tick set:
   *
   *     model.rotation.y = facing - turnClipYaw * turnClipWeight
   *
   * turnClipYaw is how far the turn clip has rotated its root from its own first keyframe,
   * sampled from the clip's BonesCharacter.quaternion track at the action's current time.
   * Only the turn clip's contribution is cancelled; other clips (idle, walk) keep whatever
   * root orientation they have, exactly as before, so model.rotation.y == facing outside turns.
   */
  let facing: number | null = null;
  /** Seconds to keep compensating after a turn while the turn clip fades out. */
  let settleSec = 0;
  /** True while manager should write model.rotation.y (turn, walk, settle). */
  let ownsFacing = false;
  /** Most recent turn action (kept through the fade-out so its weight can be cancelled). */
  let lastTurnAction: THREE.AnimationAction | null = null;

  let activeTurn: {
    action: THREE.AnimationAction | null;
    startYaw: number;
    targetYaw: number;
    elapsed: number;
    durationSec: number;
    resolvePromise: () => void;
  } | null = null;

  /** Compensation must outlast the fade out of the turn clip. */
  const TURN_SETTLE_SEC = 0.6;
  /** The stop clip begins this far before the end. */
  const STOP_DISTANCE = 0.12;

  /** Cached root-rotation interpolants per clip. */
  const rootInterpolants = new WeakMap<THREE.AnimationClip, THREE.Interpolant | null>();

  function getRootInterpolant(clip: THREE.AnimationClip): THREE.Interpolant | null {
    if (rootInterpolants.has(clip)) return rootInterpolants.get(clip)!;
    const track = clip.tracks.find((t) => t.name.endsWith('BonesCharacter.quaternion')) ?? null;
    const interp = track ? track.createInterpolant() : null;
    rootInterpolants.set(clip, interp);
    return interp;
  }

  const _q0 = new THREE.Quaternion();
  const _qt = new THREE.Quaternion();
  const _fwd = new THREE.Vector3();

  /**
   * Yaw (radians, about parent Y) the clip's root has rotated at `time` relative to its first frame.
   * Measured by rotating a forward vector by the parent-space delta, so it is gimbal-safe even when
   * the root carries a ±90° X axis-conversion rotation.
   */
  function clipRootYaw(clip: THREE.AnimationClip, time: number): number {
    const interp = getRootInterpolant(clip);
    if (!interp) return 0;
    const a = interp.evaluate(0);
    _q0.set(a[0], a[1], a[2], a[3]);
    const b = interp.evaluate(time);
    _qt.set(b[0], b[1], b[2], b[3]);
    // Parent-space delta: qt * q0^-1
    _qt.multiply(_q0.invert());
    _fwd.set(0, 0, 1).applyQuaternion(_qt);
    if (_fwd.x * _fwd.x + _fwd.z * _fwd.z < 1e-6) return 0;
    return Math.atan2(_fwd.x, _fwd.z);
  }

  /** How much yaw the (possibly fading) turn clip currently adds to the visual. */
  function turnCompensation(): number {
    const action = lastTurnAction;
    if (!action) return 0;
    const weight = action.getEffectiveWeight();
    if (weight <= 0) return 0;
    return clipRootYaw(action.getClip(), action.time) * weight;
  }

  /** Current visual facing (radians, wrapped). */
  function getFacing(): number {
    const char = getCharacter(CHAR_ID);
    if (!char) return facing ?? 0;
    if (!ownsFacing || facing == null) facing = wrapAngle(char.model.rotation.y);
    return facing;
  }

  /** Set visual facing directly (e.g. characterAI turning toward the camera). */
  function setFacing(yaw: number): void {
    const char = getCharacter(CHAR_ID);
    facing = wrapAngle(yaw);
    if (!char) return;
    const comp = ownsFacing ? turnCompensation() : 0;
    char.model.rotation.y = wrapAngle(facing - comp);
  }

  /** True from start of walkTo until it resolves (includes turn phase). Lets characterAI avoid overwriting rotation. */
  let isInWalkTo = false;

  /** Character home position (trapezoid origin) — fixed at spawn */
  const CHAR_START_X = 0;
  const CHAR_START_Z = 0;

  function getBounds(): ReturnType<typeof getTrapezoidBounds> | null {
    const cam = getCamera();
    return getTrapezoidBounds(cam, CHAR_START_X, CHAR_START_Z, WALK_CYCLE_DISTANCE);
  }

  /** Check if a sequence is currently playing */
  function isBusy(): boolean {
    return isPlaying;
  }

  /** Stop current sequence and clear queue. Leaves character at current position (no teleport). */
  function stop() {
    sequenceGeneration++;
    logger.info('animation', 'Sequence cancelled', { generation: sequenceGeneration });
    queue = [];
    isPlaying = false;
    isInWalkTo = false;
    releaseBlendExtras(0.3);
    if (activeWalk) {
      activeWalk.resolve();
      activeWalk = null;
    }
    if (activeTurn) {
      activeTurn.resolvePromise();
      activeTurn = null;
      // Let the turn clip fade out without the body snapping
      settleSec = TURN_SETTLE_SEC;
    }
    stopIdleWanderer();
  }

  /** Play animation for a duration (looping) */
  function playAnimationForDuration(
    char: CharacterStateLike,
    name: string,
    duration: number
  ): Promise<void> {
    return new Promise((resolve) => {
      const action = getAction(CHAR_ID, name);
      if (!action) {
        resolve();
        return;
      }
      action.setLoop(THREE.LoopRepeat, Infinity);
      fadeToAction(char, action, 0.3);
      setTimeout(() => resolve(), (duration || 2) * 1000);
    });
  }

  /**
   * Play several clips at once with fixed weights for `duration` seconds. The heaviest clip
   * becomes char.currentAction (so the next fadeToAction crossfades from it); the rest are
   * tracked in blendExtras and fade out with the next transition.
   */
  function playBlendForDuration(char: CharacterStateLike, step: BlendStep): Promise<void> {
    const FADE = 0.3;
    const layers = step.layers
      .map((l) => ({ l, action: getAction(CHAR_ID, l.name) }))
      .filter((x): x is { l: (typeof step.layers)[number]; action: THREE.AnimationAction } => !!x.action && x.l.weight > 0);
    const durationMs = (step.duration ?? 2) * 1000;
    if (layers.length === 0) return new Promise((r) => setTimeout(r, durationMs));

    // Fade out whatever is running that isn't part of this blend (including a previous blend).
    const mine = new Set(layers.map((x) => x.action));
    releaseBlendExtras(FADE);
    for (const a of Object.values(char.actions)) {
      if (!mine.has(a) && a.isRunning()) a.fadeOut(FADE);
    }
    layers.sort((x, y) => y.l.weight - x.l.weight);
    for (const { l, action } of layers) {
      // Already the visible clip: keep its phase and just retarget the weight (no dip to 0).
      const continuing = action.isRunning() && action === char.currentAction;
      if (!continuing) action.reset();
      action.enabled = true;
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
      action.setEffectiveTimeScale(l.timeScale ?? 1);
      action.setEffectiveWeight(l.weight); // also cancels any fade in progress
      if (!continuing) action.fadeIn(FADE);
      action.play();
    }
    char.currentAction = layers[0]!.action;
    blendExtras = layers.slice(1).map((x) => x.action);
    logger.info('animation', 'Blend start', {
      layers: layers.map(({ l }) => `${l.name}@${l.weight}`),
      duration: step.duration ?? 2,
    });
    return new Promise((r) => setTimeout(r, durationMs));
  }

  /**
   * Turn in place to face targetFacing (visual heading, radians).
   * The visual heading eases from current → target over the turn; the turn clip only
   * provides footwork. Its root rotation is cancelled in tick(), so any angle works.
   */
  async function playTurnToFace(
    char: CharacterStateLike,
    targetFacing: number,
    distance: number,
    _gen: number
  ): Promise<void> {
    const MIN_DISTANCE_FOR_TURN = 0.5;
    const TURN_THRESHOLD = 0.3; // ~17°

    if (distance < MIN_DISTANCE_FOR_TURN) {
      logger.debug('animation', 'Turn skipped', { reason: 'distance', distance });
      return;
    }

    const startYaw = getFacing();
    const target = wrapAngle(targetFacing);
    const angleDiff = wrapAngle(target - startYaw);
    const absDeg = Math.abs((angleDiff * 180) / Math.PI);

    if (Math.abs(angleDiff) < TURN_THRESHOLD) {
      logger.debug('animation', 'Turn skipped', { reason: 'already_facing', angleDiffDeg: absDeg.toFixed(1) });
      return;
    }

    const turnName = angleDiff > 0 ? 'left-turn' : 'right-turn';
    const turnAction = getAction(CHAR_ID, turnName);
    const clipDurationSec = turnAction?.getClip()?.duration ?? 0.8;
    // Scale duration with angle: small turns are quick, 180° turns take a bit longer than the clip.
    const durationSec = THREE.MathUtils.clamp(clipDurationSec * (absDeg / 90), 0.35, clipDurationSec * 1.6);

    logger.info('animation', 'Turn start', {
      clip: turnAction ? turnName : 'none (procedural)',
      startYawDeg: ((startYaw * 180) / Math.PI).toFixed(1),
      targetFacingDeg: ((target * 180) / Math.PI).toFixed(1),
      angleDiffDeg: ((angleDiff * 180) / Math.PI).toFixed(1),
      durationSec: durationSec.toFixed(2)
    });

    // Take ownership of facing; capture rig baseline before the turn clip influences it.
    facing = startYaw;
    ownsFacing = true;

    if (turnAction) {
      turnAction.reset();
      turnAction.setLoop(THREE.LoopOnce, 0);
      turnAction.clampWhenFinished = true;
      // Stretch/compress the clip so the steps line up with the eased rotation.
      turnAction.timeScale = clipDurationSec / durationSec;
      lastTurnAction = turnAction;
      fadeToAction(char, turnAction, 0.15);
    }

    return new Promise<void>((resolve) => {
      activeTurn = {
        action: turnAction ?? null,
        startYaw,
        targetYaw: target,
        elapsed: 0,
        durationSec,
        resolvePromise: () => {
          logFacingChange('turnToFace (final)', startYaw, target);
          if (turnAction) turnAction.timeScale = 1;
          resolve();
        }
      };
    });
  }

  /** Turn to face a world angle (radians) without walking. For isolated turn testing. */
  async function turnTo(targetFacingRad: number): Promise<void> {
    const char = getCharacter(CHAR_ID);
    if (!char) return;
    await playTurnToFace(char, targetFacingRad, 1, sequenceGeneration);
    // Fade out the clamped turn clip; compensation follows its weight down.
    if (char.idleAction && !activeWalk) fadeToAction(char, char.idleAction, 0.3);
  }

  /**
   * Walk somewhere at once, dropping whatever was going on. A character already walking keeps its
   * stride and bends toward the new place.
   */
  function walkNow(target: THREE.Vector3, speed = 1): Promise<void> {
    const walk = activeWalk;
    const pace = walk && walk.phase === 1 ? walk.pace : 0;
    if (walk) walk.handingOver = pace > 0;
    stop();
    return walkTo(target, speed, pace);
  }

  /**
   * Move character to target over time, turning on the way. Target is clamped to trapezoid bounds.
   * `pace` above 0 carries on from a walk in progress (see walkNow).
   */
  async function walkTo(
    target: THREE.Vector3 | [number, number, number],
    speed = 1,
    pace = 0
  ): Promise<void> {
    const char = getCharacter(CHAR_ID);
    if (!char) return;

    isInWalkTo = true;

    const root = char.container;
    const start = root.position.clone();
    let end =
      target instanceof THREE.Vector3 ? target.clone() : new THREE.Vector3(...target);
    if (deps.clampWalkTarget) {
      deps.clampWalkTarget(end);
    } else {
      const bounds = getBounds();
      if (bounds) clampToTrapezoid(end, bounds);
    }
    let points = [start.clone(), end];
    if (deps.planWalk) {
      const route = deps.planWalk(start, end);
      if (!route || route.length === 0) {
        isInWalkTo = false;
        if (pace > 0 && char.idleAction) fadeToAction(char, char.idleAction, 0.3);
        return;
      }
      points = [start.clone(), ...route];
      end = points[points.length - 1]!;
    }
    const cum = [0];
    for (let i = 1; i < points.length; i++) cum.push(cum[i - 1]! + points[i - 1]!.distanceTo(points[i]!));
    const distance = cum[cum.length - 1]!;
    if (distance < 0.05) {
      isInWalkTo = false;
      if (pace > 0 && char.idleAction) fadeToAction(char, char.idleAction, 0.3);
      return;
    }

    // Walk steering owns facing from here (also keeps cancelling a turn clip as it fades)
    if (!ownsFacing) {
      facing = getFacing();
      ownsFacing = true;
    }

    const walkAction = getAction(CHAR_ID, 'walking');
    const startWalkingAction = getAction(CHAR_ID, 'start-walking');
    const stopWalkingAction = getAction(CHAR_ID, 'stop-walking');

    const startPhaseSec = startWalkingAction ? START_WALKING_FRAMES / FPS : 0;
    const stopPhaseSec = stopWalkingAction ? STOP_WALKING_FRAMES / FPS : 0;

    logger.info('animation', 'Walk start', {
      start: [start.x, start.y, start.z],
      end: [end.x, end.y, end.z],
      distance,
      startPhaseSec,
      stopPhaseSec,
      speed
    });

    if (pace > 0) {
      // Still walking: the walk clip just goes on.
    } else if (startWalkingAction) {
      startWalkingAction.reset();
      startWalkingAction.setLoop(THREE.LoopOnce, 0);
      startWalkingAction.clampWhenFinished = true;
      fadeToAction(char, startWalkingAction, 0.3);
    } else if (walkAction) {
      fadeToAction(char, walkAction, 0.4);
    } else if (char.idleAction) {
      fadeToAction(char, char.idleAction, 0.4);
    }

    return new Promise<void>((resolve) => {
      activeWalk = {
        root,
        start,
        end,
        points,
        cum,
        speed: Math.max(speed, 0.1),
        pace,
        travelled: 0,
        startPhaseSec: pace > 0 ? 0 : startPhaseSec,
        stopPhaseSec,
        stopping: null,
        handingOver: false,
        elapsed: 0,
        phase: pace > 0 ? 1 : 0,
        resolve: () => {
          const facingDeg = ((char.model.rotation.y * 180) / Math.PI).toFixed(1);
          logger.info('animation', 'Walk end', {
            pos: [root.position.x, root.position.y, root.position.z],
            facingDeg
          });
          if (char.idleAction && !activeWalk?.handingOver) fadeToAction(char, char.idleAction, 0.3);
          isInWalkTo = false;
          settleSec = Math.max(settleSec, 0.3);
          resolve();
        }
      };
    });
  }

  /** Execute next step in queue */
  async function runNextStep(gen: number): Promise<void> {
    if (gen !== sequenceGeneration) return;

    const step = queue.shift();
    if (!step) {
      isPlaying = false;
      const char = getCharacter(CHAR_ID);
      if (char?.idleAction) fadeToAction(char, char.idleAction, 0.5);
      return;
    }

    const char = getCharacter(CHAR_ID);
    if (!char) {
      await runNextStep(gen);
      return;
    }

    if (step.type === 'animation') {
      const facingDeg = ((char.model.rotation.y * 180) / Math.PI).toFixed(1);
      logger.info('animation', 'Sequence step', {
        type: 'animation',
        name: step.name,
        duration: step.duration ?? 2
      });
      logger.info('animation', 'Emote start', {
        name: step.name,
        facingDeg,
        pos: [char.container.position.x, char.container.position.y, char.container.position.z]
      });
      await playAnimationForDuration(char, step.name, step.duration ?? 2);
    } else if (step.type === 'blend') {
      await playBlendForDuration(char, step);
    } else if (step.type === 'walkTo') {
      const target =
        step.target instanceof THREE.Vector3
          ? step.target
          : new THREE.Vector3(...step.target);
      logger.info('animation', 'Sequence step', {
        type: 'walkTo',
        target: Array.isArray(step.target) ? step.target : [target.x, target.y, target.z],
        speed: step.speed ?? 1
      });
      await walkTo(target, step.speed ?? 1);
    } else if (step.type === 'pause') {
      const durationSec =
        step.min != null && step.max != null
          ? randomInRange(step.min, step.max)
          : (step.duration ?? 0.5);
      logger.info('animation', 'Sequence step', {
        type: 'pause',
        durationSec,
        ...(step.min != null && step.max != null ? { min: step.min, max: step.max } : {})
      });
      await new Promise<void>((r) => setTimeout(r, durationSec * 1000));
    }

    if (gen !== sequenceGeneration) return;
    if (queue.length > 0) {
      await runNextStep(gen);
    } else {
      isPlaying = false;
      if (char.idleAction) fadeToAction(char, char.idleAction, 0.5);
    }
  }

  /** Play a sequence of animation + movement steps. Replaces any current sequence. */
  function playSequence(sequence: SequenceStep[]): void {
    if (sequence.length === 0) return;

    sequenceGeneration++;
    queue = [...sequence];
    isPlaying = true;
    logger.info('animation', 'Sequence started', { generation: sequenceGeneration, steps: sequence.length });
    runNextStep(sequenceGeneration);
  }

  /** Next wander target: smallest turn from current facing, preferring within 90° (see wander.ts). */
  function pickWanderTarget(): THREE.Vector3 {
    const bounds = getBounds();
    if (!bounds) return new THREE.Vector3(0, 0, 0);
    const pos = getCharacter(CHAR_ID)?.container.position ?? { x: 0, z: 0 };
    const waypoints = WAYPOINT_RELATIVE.map((rel) => waypointToWorld(rel, bounds, WALK_CYCLE_DISTANCE));
    const { x, z } = pickWanderWaypoint(waypoints, pos, getFacing());
    return new THREE.Vector3(x, 0, z);
  }

  function doOneWanderStep(): void {
    const char = getCharacter(CHAR_ID);
    if (!char || !idleWanderEnabled || isPlaying) return;

    const target = pickWanderTarget();
    const emote =
      WANDER_EMOTES[Math.floor(Math.random() * WANDER_EMOTES.length)];

    playSequence([
      { type: 'walkTo', target: target, speed: 0.8 },
      { type: 'pause', min: 0.5, max: 1.2 },
      { type: 'animation', name: emote, duration: 1.5 },
      { type: 'pause', min: 0.6, max: 1.5 },
      { type: 'walkTo', target: new THREE.Vector3(0, 0, 0), speed: 0.8 }
    ]);
  }

  function startIdleWanderer() {
    if (wanderIntervalId) return;
    idleWanderEnabled = true;
    logger.info('stateMachine', 'Idle wanderer start', {});
    wanderIntervalId = setInterval(() => {
      if (!idleWanderEnabled || isPlaying) return;
      doOneWanderStep();
    }, 8000);
  }

  function stopIdleWanderer() {
    if (idleWanderEnabled || wanderIntervalId) {
      logger.info('stateMachine', 'Idle wanderer stop', {});
    }
    idleWanderEnabled = false;
    if (wanderIntervalId) {
      clearInterval(wanderIntervalId);
      wanderIntervalId = null;
    }
  }

  /** Turn progress: ease visual facing from start → target. */
  function tickTurn(deltaSec: number): void {
    if (!activeTurn) return;
    const turn = activeTurn;
    turn.elapsed += deltaSec;
    const t = Math.min(turn.elapsed / turn.durationSec, 1);
    facing = lerpAngleRad(turn.startYaw, turn.targetYaw, smoothstep(t));
    if (t >= 1) {
      facing = turn.targetYaw;
      activeTurn = null;
      settleSec = TURN_SETTLE_SEC;
      logger.info('animation', 'Turn done', { facingDeg: ((facing * 180) / Math.PI).toFixed(1) });
      turn.resolvePromise();
    }
  }

  /**
   * Apply facing to the model, cancelling any root yaw the current clips put on BonesCharacter.
   * Runs after mixer.update so the rig yaw is this frame's value.
   */
  function applyFacing(deltaSec: number): void {
    if (!ownsFacing || facing == null) return;
    const char = getCharacter(CHAR_ID);
    if (!char) return;
    const comp = turnCompensation();
    char.model.rotation.y = wrapAngle(facing - comp);

    if (!activeTurn && !activeWalk) {
      settleSec -= deltaSec;
      const turnStillBlended = (lastTurnAction?.getEffectiveWeight() ?? 0) > 0.001;
      if (settleSec <= 0 && !turnStillBlended) {
        // Turn clip has faded out completely. Hand facing back.
        settleSec = 0;
        char.model.rotation.y = facing;
        ownsFacing = false;
        lastTurnAction = null;
      }
    }
  }

  const lookAt = new THREE.Vector3();

  function tick(deltaSec: number) {
    tickTurn(deltaSec);
    if (activeWalk) {
      const aw = activeWalk;
      aw.elapsed += deltaSec;
      const total = aw.cum[aw.cum.length - 1]!;

      // Turn toward a point a little ahead on the route, and go as fast as that allows.
      const segment = samplePolyline(aw.points, aw.cum, aw.travelled, aw.root.position);
      const ahead = aw.travelled + LOOK_AHEAD;
      let from = aw.root.position;
      let to = lookAt;
      if (ahead < total) {
        samplePolyline(aw.points, aw.cum, ahead, lookAt);
      } else {
        // The last leg's own heading, so it never jitters near the end.
        from = aw.points[segment]!;
        to = aw.points[segment + 1]!;
      }
      const wanted = Math.atan2(to.x - from.x, to.z - from.z);
      facing = steerYaw(facing ?? wanted, wanted, deltaSec);

      const prevPhase = aw.phase;
      if (!aw.stopping) {
        aw.pace = stepPace(aw.pace, facing, wanted, deltaSec);
        aw.travelled += aw.pace * aw.speed * deltaSec;
        if (aw.travelled >= total - STOP_DISTANCE) aw.stopping = { at: aw.elapsed, from: Math.min(aw.travelled, total) };
      }
      aw.phase = aw.stopping ? 2 : aw.elapsed >= aw.startPhaseSec ? 1 : 0;
      const transitionToWalk = prevPhase === 0 && aw.phase === 1;
      const transitionToStop = prevPhase !== 2 && aw.phase === 2;
      if (aw.stopping) {
        const t = aw.stopPhaseSec > 0 ? Math.min((aw.elapsed - aw.stopping.at) / aw.stopPhaseSec, 1) : 1;
        aw.travelled = aw.stopping.from + (total - aw.stopping.from) * t;
      }
      samplePolyline(aw.points, aw.cum, aw.travelled, aw.root.position);

      const char = getCharacter(CHAR_ID);
      if (char) {
        if (transitionToWalk) {
          const walkAction = getAction(CHAR_ID, 'walking');
          if (walkAction) {
            walkAction.reset();
            walkAction.time = WALKING_START_FRAME / FPS;
            walkAction.setLoop(THREE.LoopRepeat, Infinity);
            fadeToAction(char, walkAction, 0.3);
          }
        } else if (transitionToStop) {
          const stopAction = getAction(CHAR_ID, 'stop-walking');
          if (stopAction) {
            stopAction.reset();
            stopAction.setLoop(THREE.LoopOnce, 0);
            stopAction.clampWhenFinished = true;
            fadeToAction(char, stopAction, 0.3);
          }
        }
      }

      // With a custom walk area only the target is clamped: the walk may start outside it
      // (a character picked while still walking in) and must not snap inside.
      if (!deps.clampWalkTarget) {
        const bounds = getBounds();
        if (bounds) clampToTrapezoid(aw.root.position, bounds);
      }

      logger.trace('position', 'Walk tick', {
        phase: aw.phase,
        travelled: aw.travelled,
        x: aw.root.position.x,
        y: aw.root.position.y,
        z: aw.root.position.z
      });

      if (aw.stopping && aw.elapsed >= aw.stopping.at + aw.stopPhaseSec) {
        aw.root.position.copy(aw.end);
        const { resolve } = aw;
        activeWalk = null;
        resolve();
      }
    }
    applyFacing(deltaSec);
  }

  function setLastActivity() {
    lastActivityTime = Date.now();
    logger.debug('stateMachine', 'User activity', { explicit: true });
  }

  /** 30s no messages → idle anim. 60s no messages → start wanderer. */
  function checkIdleTimers() {
    const now = Date.now();
    const idleSec = (now - lastActivityTime) / 1000;

    logger.trace('stateMachine', 'Timer check', { idleSec });
    if (idleSec >= 60) {
      if (!idleWanderEnabled) startIdleWanderer();
    } else if (idleSec >= 30) {
      stopIdleWanderer();
      const char = getCharacter(CHAR_ID);
      if (char?.idleAction && !isPlaying) fadeToAction(char, char.idleAction, 0.5);
    } else {
      stopIdleWanderer();
    }
  }

  function isWalking(): boolean {
    return activeWalk !== null;
  }

  /** True during turn phase and walk (so characterAI does not override rotation) */
  function isInWalkToPhase(): boolean {
    return isInWalkTo;
  }

  /** Debug state for step-frame and overlay. Call after tick to inspect current frame. */
  function getDebugState(): {
    activeWalk: { t: number; phase: WalkPhase; start: [number, number, number]; end: [number, number, number]; pos: [number, number, number] } | null;
    activeTurn: { actionTime: number; clipDurationSec: number; progress: number } | null;
    facingDeg: number | null;
    ownsFacing: boolean;
    isInWalkToPhase: boolean;
    isWalking: boolean;
    isBusy: boolean;
    modelYawDeg: number | null;
    bonesCharYawDeg: number | null;
    containerPos: [number, number, number] | null;
  } {
    const char = getCharacter(CHAR_ID);
    const modelYawDeg = char ? (char.model.rotation.y * 180) / Math.PI : null;
    const bonesCharYawDeg = char ? getBonesCharacterYawDeg(char.model) : null;
    const containerPos: [number, number, number] | null = char
      ? [char.container.position.x, char.container.position.y, char.container.position.z]
      : null;

    const aw = activeWalk
      ? {
          t: activeWalk.travelled / activeWalk.cum[activeWalk.cum.length - 1]!,
          phase: activeWalk.phase,
          start: [activeWalk.start.x, activeWalk.start.y, activeWalk.start.z] as [number, number, number],
          end: [activeWalk.end.x, activeWalk.end.y, activeWalk.end.z] as [number, number, number],
          pos: [
            activeWalk.root.position.x,
            activeWalk.root.position.y,
            activeWalk.root.position.z
          ] as [number, number, number]
        }
      : null;

    const at = activeTurn
      ? {
          actionTime: activeTurn.action?.time ?? 0,
          clipDurationSec: activeTurn.durationSec,
          progress: activeTurn.durationSec > 0 ? activeTurn.elapsed / activeTurn.durationSec : 0
        }
      : null;

    return {
      activeWalk: aw,
      activeTurn: at,
      facingDeg: facing != null ? (facing * 180) / Math.PI : null,
      ownsFacing,
      isInWalkToPhase: isInWalkTo,
      isWalking: activeWalk !== null,
      isBusy: isPlaying,
      modelYawDeg,
      bonesCharYawDeg,
      containerPos
    };
  }

  return {
    playSequence,
    walkTo,
    walkNow,
    turnTo,
    getFacing,
    setFacing,
    isBusy,
    isWalking,
    isInWalkToPhase,
    getDebugState,
    stop,
    tick,
    setLastActivity,
    checkIdleTimers,
    startIdleWanderer,
    stopIdleWanderer,
    /** Run one wander step immediately (walk to waypoint + emote). Used by characterAI. */
    runOneWanderStep: doOneWanderStep
  };
}

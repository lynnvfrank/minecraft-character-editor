/**
 * Steering for the main character's walks: it sets off right away and turns while it gets going,
 * instead of turning on the spot first. Used by animation/manager.ts.
 */
import { wrapAngle } from './wander';

/** How quickly the heading closes in on where the walk leads, and the fastest it turns (rad/s). */
const STEER_RATE = 8;
const MAX_TURN_RATE = 7;
/** Seconds to get from standing to full pace. */
const SPEED_UP_SEC = 0.35;
/** Looking this far ahead along the route rounds off its corners. */
export const LOOK_AHEAD = 0.35;

/** The heading after `dt` seconds of turning from `facing` toward `wanted`, the short way round. */
export function steerYaw(facing: number, wanted: number, dt: number): number {
  const off = wrapAngle(wanted - facing);
  const turn = Math.min(Math.abs(off) * (1 - Math.exp(-STEER_RATE * dt)), MAX_TURN_RATE * dt);
  return wrapAngle(facing + Math.sign(off) * turn);
}

/**
 * Share of full pace (0..1) after `dt` more seconds. Nobody walks backward or sideways, so the pace
 * is no higher than how far the character faces the way it is going.
 */
export function stepPace(pace: number, facing: number, wanted: number, dt: number): number {
  const ahead = Math.max(0, Math.cos(wrapAngle(wanted - facing)));
  return Math.min(pace + dt / SPEED_UP_SEC, ahead);
}

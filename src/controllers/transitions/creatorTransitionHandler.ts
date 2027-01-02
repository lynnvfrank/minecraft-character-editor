/**
 * Creator transition handler: coordinates viewer↔creator transitions
 * with camera animation and mode machine sync.
 *
 * Design click → enterCreator() → hash → mode machine → applyRoute
 * Home button → exitCreator() → hash → mode machine → applyRoute
 * "Dance in studio" → exitCreator('#/studio'): the same exit, landing on another route.
 */

import { type EditMode, type DrawingTool } from '../../creator/api';
import { getPrimaryCharacterId } from '../../domain';
import type { CharacterState } from '../characterTypes';
import type { CameraPose } from '../creatorPose';

export type CreatorTransitionHandlerDeps = {
  getRoute: () => string;
  getEditMode: () => EditMode;
  getCharacter: (id: string) => CharacterState | undefined;
  getCurrentActionRemainingSec: (char: CharacterState) => number;
  applyCreatorCharacterPose: () => void;
  /** Exactly where the creator puts the camera when it opens, so that nothing jumps on arrival. */
  getCreatorEntryPose: () => CameraPose;
  /** The camera for home: where it is now, with home's lens. */
  getHomePose: () => CameraPose;
  animateCameraToCreatorView: (pose: CameraPose) => Promise<void>;
  normalizeLayerStateForNonEditMode: () => void;
  setActiveTool: (tool: DrawingTool) => void;
  getCreatorHash: (mode?: EditMode) => string;
  sleep: (ms: number) => Promise<void>;
  updateRouteButtonsState: () => void;
  logTransition: (stage: string, extra?: Record<string, unknown>) => void;
  animationManager: {
    stop: () => void;
    stopIdleWanderer?: () => void;
  } | null;
  resumeHomeMode: () => void;
  CREATOR_EXIT_ANIMATION_MS: number;
};

export function createCreatorTransitionHandler(deps: CreatorTransitionHandlerDeps) {
  let transitionInFlight = false;
  /** Where things are headed while a transition runs. */
  let heading: 'creator' | 'out' | null = null;

  function setInFlight(value: boolean) {
    transitionInFlight = value;
    deps.updateRouteButtonsState();
  }

  /** The route follows the hash a moment later; until then this is still the same transition. */
  async function arrive(left: string): Promise<void> {
    for (let i = 0; i < 20 && deps.getRoute() === left; i++) await deps.sleep(10);
  }

  async function enterCreator(): Promise<void> {
    if (transitionInFlight || deps.getRoute() !== 'viewer') return;
    heading = 'creator';
    setInFlight(true);
    const transitionStart = performance.now();
    deps.logTransition('design-clicked');
    // Home-only panels (Move) slide out while the camera heads into the creator.
    document.body.dataset.homeExiting = '1';
    try {
      const char = deps.getCharacter(getPrimaryCharacterId());
      if (char) {
        const remainingSec = deps.getCurrentActionRemainingSec(char);
        const waitSec = Math.min(remainingSec, 1.2);
        if (waitSec > 0) {
          deps.logTransition('waiting-current-clip', { waitSec: Number(waitSec.toFixed(2)) });
          await deps.sleep(waitSec * 1000);
        }
      }

      deps.animationManager?.stop();
      deps.animationManager?.stopIdleWanderer?.();
      deps.applyCreatorCharacterPose();
      const pose = deps.getCreatorEntryPose();
      deps.logTransition('camera-move-start', {
        elapsedMs: Math.round(performance.now() - transitionStart),
        endTarget: pose.target,
        endPosition: pose.position
      });
      await deps.animateCameraToCreatorView(pose);
      deps.logTransition('camera-move-end', { elapsedMs: Math.round(performance.now() - transitionStart) });
      location.hash = deps.getCreatorHash(deps.getEditMode());
      await arrive('viewer');
    } finally {
      heading = null;
      document.body.removeAttribute('data-home-exiting');
      setInFlight(false);
    }
  }

  async function exitCreator(targetHash = '#/'): Promise<void> {
    if (transitionInFlight || deps.getRoute() !== 'creator') return;
    heading = 'out';
    setInFlight(true);
    deps.normalizeLayerStateForNonEditMode();
    deps.setActiveTool('navigate');
    deps.updateRouteButtonsState();
    try {
      document.body.dataset.creatorExiting = '1';
      await Promise.all([
        deps.sleep(deps.CREATOR_EXIT_ANIMATION_MS),
        targetHash === '#/' ? deps.animateCameraToCreatorView(deps.getHomePose()) : undefined,
      ]);
      location.hash = targetHash;
      document.body.removeAttribute('data-creator-exiting');
      await deps.sleep(50);
      if (deps.getRoute() === 'viewer') {
        deps.resumeHomeMode();
      }
    } finally {
      heading = null;
      setInFlight(false);
    }
  }

  function getTransitionInFlight(): boolean {
    return transitionInFlight;
  }

  return { enterCreator, exitCreator, getTransitionInFlight, getHeading: () => heading };
}

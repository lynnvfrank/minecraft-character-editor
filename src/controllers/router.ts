/**
 * Applies a route (viewer / creator / preview / studio) to the scene and UI. Called by the mode machine
 * whenever the hash route changes. Extracted from main.ts `applyRoute`.
 */
import * as THREE from 'three';
import type { EditMode } from '../creator/api';
import { placeAroundCharacter, type PreviewPreset } from '../domain';
import { getPreviewPreset } from '../viewer/previewPresets';
import type { CharacterState } from './characterTypes';
import type { CameraPose, CreatorPoseController } from './creatorPose';
import type { AppRoute, RouteInfo } from './modes/appModeMachine';
import { isSkinCheckHash } from '../domain/skinCheckRoute';
import type { PreviewRouteRuntime } from './previewRouteRuntime';

type Vec3 = { x: number; y: number; z: number };

/** The camera for a preview preset, around where the character stands and whichever way it faces. */
export function presetPoseAt(preset: PreviewPreset, origin: Vec3, yaw: number): Required<CameraPose> {
  const anchor = { x: origin.x, y: origin.y, z: origin.z, yaw };
  const position = placeAroundCharacter(preset.cameraPosition, anchor);
  const target = placeAroundCharacter(preset.cameraTarget, anchor);
  return {
    position: new THREE.Vector3(position.x, position.y, position.z),
    target: new THREE.Vector3(target.x, target.y, target.z),
    fov: preset.fov ?? 35,
  };
}

/**
 * Whether entering the creator should (re)load the character's skin into the editor canvas:
 * yes if the canvas is empty or the user picked a different skin on the home screen.
 */
export function shouldReloadCreatorSkin(
  currentSkin: string | null | undefined,
  canvasPopulated: boolean,
  lastLoadedPath: string | null
): currentSkin is string {
  if (!currentSkin) return false;
  return !canvasPopulated || currentSkin !== lastLoadedPath;
}

/** Creator API the router needs (from src/creator.ts). */
export type RouterCreatorApi = {
  init: () => void;
  getEditMode: () => EditMode;
  setEditMode: (mode: EditMode, opts: { syncUrl: boolean }) => void;
  getFocusedCreationEnabled: () => boolean;
  getCanvasPopulated: () => boolean;
  loadSkinFromPath: (path: string) => Promise<void> | void;
};

export type RouterDeps = {
  creator: RouterCreatorApi;
  defaultCreatorMode: EditMode;
  creatorPose: () => CreatorPoseController;
  previewRuntime: PreviewRouteRuntime;
  getRoute: () => AppRoute;
  getPrimaryCharacter: () => CharacterState | undefined;
  /** Move the 3D view into the creator's main area or side slot for the current edit mode. */
  updateCreatorViewPlacement: () => void;
  /** Put the 3D view back in the full-width viewer layout. */
  ensureViewerLayout: () => void;
  /** Return the character to idle/wander on the home screen. */
  resumeHome: () => void;
  /** Refresh anything that depends on the route (nav buttons). */
  onApplied: () => void;
  /** Dance studio: take over the primary character's mixer / hand it back. */
  studio?: { enter: () => void; exit: () => void };
};

export function createRouter(deps: RouterDeps) {
  let lastApplied: RouteInfo | null = null;
  /** Path last loaded into the creator canvas (from the gallery or on route enter). */
  let lastCreatorLoadedPath: string | null = null;
  /** The character on show is not in the creator canvas yet: the canvas still holds another skin. */
  let awaitingSkin = false;

  /** Where the camera stands when the creator opens. The Design button glides there first. */
  function creatorEntryPose(): CameraPose {
    const pose = deps.creatorPose();
    const char = deps.getPrimaryCharacter();
    const focusedWardrobe = deps.creator.getEditMode() === 'wardrobe' && deps.creator.getFocusedCreationEnabled();
    if (!focusedWardrobe || !char) return pose.getCreatorCameraPose();
    return presetPoseAt(getPreviewPreset('fullOutfit'), char.container.position, pose.getCharacterYaw());
  }

  /** The character's skin, if the creator still has to load it. */
  function skinToLoad(): string | null {
    const skin = deps.getPrimaryCharacter()?.currentSkin;
    return !isSkinCheckHash(location.hash) && shouldReloadCreatorSkin(skin, deps.creator.getCanvasPopulated(), lastCreatorLoadedPath) ? skin : null;
  }

  function enterCreator(info: RouteInfo): void {
    const { creator } = deps;
    const pose = deps.creatorPose();
    const desiredMode = info.creatorMode ?? deps.defaultCreatorMode;

    // Already in the creator: only the edit mode (hash suffix) changed.
    if (lastApplied?.route === 'creator') {
      if (creator.getEditMode() !== desiredMode) {
        creator.setEditMode(desiredMode, { syncUrl: false });
        deps.updateCreatorViewPlacement();
      }
      return;
    }

    if (creator.getEditMode() !== desiredMode) creator.setEditMode(desiredMode, { syncUrl: false });
    pose.applyCreatorCharacterPose();
    creator.init();
    awaitingSkin = skinToLoad() !== null;
    deps.updateCreatorViewPlacement();

    const mode = creator.getEditMode();
    if (mode === '3d' || mode === '2d') {
      requestAnimationFrame(() => {
        if (deps.getRoute() === 'creator' && creator.getEditMode() === mode) pose.applyCreatorCharacterPose();
      });
    }
    window.setTimeout(() => {
      if (deps.getRoute() === 'creator') pose.snapCameraToCreatorView(creatorEntryPose());
      deps.updateCreatorViewPlacement();
      window.dispatchEvent(new Event('resize'));
      const skin = skinToLoad();
      if (!skin) {
        awaitingSkin = false;
        return;
      }
      lastCreatorLoadedPath = skin;
      void Promise.resolve(creator.loadSkinFromPath(skin)).finally(() => (awaitingSkin = false));
    }, 0);
  }

  function apply(info: RouteInfo): void {
    document.body.dataset.route = info.route;
    if (lastApplied?.route === 'studio' && info.route !== 'studio') deps.studio?.exit();
    if (info.route === 'studio') {
      deps.previewRuntime.exit();
      deps.ensureViewerLayout();
      deps.studio?.enter();
    } else if (info.route === 'creator') {
      deps.previewRuntime.exit();
      enterCreator(info);
    } else if (info.route === 'preview') {
      deps.ensureViewerLayout();
      deps.creatorPose().lockCharacterToCreatorIdle();
      window.setTimeout(() => {
        void deps.previewRuntime.sync();
        window.dispatchEvent(new Event('resize'));
      }, 0);
    } else {
      deps.ensureViewerLayout();
      deps.previewRuntime.exit();
      deps.resumeHome();
    }
    deps.onApplied();
    lastApplied = info;
  }

  return {
    apply,
    creatorEntryPose,
    /** False while the creator canvas holds a skin that is not the character's own. */
    isCreatorSkinReady: (): boolean => !awaitingSkin,
    /** Record a skin the creator loaded itself (gallery pick) so re-entry doesn't reload it. */
    noteCreatorLoadedPath(path: string): void {
      lastCreatorLoadedPath = path;
    },
  };
}

export type Router = ReturnType<typeof createRouter>;

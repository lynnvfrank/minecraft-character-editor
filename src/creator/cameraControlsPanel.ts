/**
 * Camera controls UI: compact toolbar of icons (their names are in the tooltips) for Creator.Wardrobe and Creator.3D.
 * Publishes events only; camera movement is handled by creatorCameraController.
 */

import { publish, subscribe, CREATOR_EVENTS } from '../events/appEvents';
import { createEl } from './dom';
import { createIcon, type IconName } from './icons';
import {
  LIGHTING_PRESETS,
  LIGHTING_PRESET_ORDER,
  getLightingPreset,
  setLightingPreset,
} from '../viewer/scene';

const BUTTONS: Array<{
  id: string;
  title: string;
  event: (typeof CREATOR_EVENTS)[keyof typeof CREATOR_EVENTS];
  icon: IconName;
  detail?: { degrees?: number };
}> = [
  { id: 'camera-left-45', icon: 'modeCameraLeft', title: 'Turn the camera left', event: CREATOR_EVENTS.CAMERA_YAW_RIGHT, detail: { degrees: 45 } },
  { id: 'camera-pitch-up', icon: 'modeCameraUp', title: 'Camera up', event: CREATOR_EVENTS.CAMERA_PITCH_UP, detail: { degrees: 30 } },
  { id: 'camera-zoom-in', icon: 'modeCameraIn', title: 'Zoom in', event: CREATOR_EVENTS.CAMERA_ZOOM_IN },
  { id: 'camera-recenter', icon: 'modeCameraRecenter', title: 'Back to the front view', event: CREATOR_EVENTS.CAMERA_RECENTER },
  { id: 'camera-zoom-out', icon: 'modeCameraOut', title: 'Zoom out', event: CREATOR_EVENTS.CAMERA_ZOOM_OUT },
  { id: 'camera-pitch-down', icon: 'modeCameraDown', title: 'Camera down', event: CREATOR_EVENTS.CAMERA_PITCH_DOWN, detail: { degrees: 30 } },
  { id: 'camera-right-45', icon: 'modeCameraRight', title: 'Turn the camera right', event: CREATOR_EVENTS.CAMERA_YAW_LEFT, detail: { degrees: 45 } },
];

const ICON_OPTS = { width: 17, height: 17 };

const LIGHT_ICONS: Record<string, IconName> = {
  shader: 'modeLightShader',
  sunset: 'modeLightSunset',
  night: 'modeLightNight',
  classic: 'modeLightClassic',
};

let moveStartEndBound = false;

function setButtonsDisabled(value: boolean): void {
  const toolbar = document.getElementById('creator-camera-controls-toolbar');
  if (!toolbar) return;
  toolbar.querySelectorAll<HTMLButtonElement>('.creator-camera-controls-btn').forEach((btn) => {
    btn.disabled = value;
  });
}

export type BuildCameraControlsOptions = {
  getFocusedCreationEnabled: () => boolean;
  setFocusedCreationEnabled: (enabled: boolean) => void;
  subscribeFocusedCreationChanged?: (cb: () => void) => () => void;
};

export function buildCameraControls(options?: BuildCameraControlsOptions): void {
  let container = document.getElementById('creator-top-center-panels');
  if (!container) {
    const wrapper = document.getElementById('creator-view-wrapper');
    if (!wrapper) return;
    container = document.createElement('div');
    container.id = 'creator-top-center-panels';
    container.className = 'creator-top-center-panels';
    container.setAttribute('aria-label', 'Camera controls');
    wrapper.insertBefore(container, wrapper.firstChild);
  }

  const oldToolbar = document.getElementById('creator-camera-controls-toolbar');
  if (oldToolbar) oldToolbar.remove();

  const toolbar = createEl('div', {
    id: 'creator-camera-controls-toolbar',
    className: 'creator-camera-controls-toolbar',
    role: 'group',
    'aria-label': 'Camera controls',
  });
  let disabled = false;

  for (const cfg of BUTTONS) {
    const btn = createEl('button', {
      type: 'button',
      id: cfg.id,
      className: 'creator-camera-controls-btn',
      title: cfg.title,
      'aria-label': cfg.title,
      'data-action': cfg.event,
    });
    btn.append(createIcon(cfg.icon, ICON_OPTS));
    btn.addEventListener('click', () => {
      if (disabled) return;
      publish(cfg.event, cfg.detail ?? {});
    });
    toolbar.appendChild(btn);
  }

  if (options) {
    const focusedBtn = createEl('button', {
      type: 'button',
      id: 'camera-focused-toggle',
      className: 'creator-camera-controls-btn creator-camera-controls-btn-focused',
    });
    const syncFocusedBtn = () => {
      const on = options.getFocusedCreationEnabled();
      focusedBtn.replaceChildren(createIcon(on ? 'modeCameraFocused' : 'modeCameraFree', ICON_OPTS));
      focusedBtn.title = on
        ? 'Focused: the camera follows the part you pick. Click for a free camera.'
        : 'Free camera. Click to have it follow the part you pick.';
      focusedBtn.setAttribute('aria-label', 'Camera follows the part you pick');
      focusedBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    };
    syncFocusedBtn();
    focusedBtn.addEventListener('click', () => {
      if (disabled) return;
      options.setFocusedCreationEnabled(!options.getFocusedCreationEnabled());
      syncFocusedBtn();
    });
    options.subscribeFocusedCreationChanged?.(syncFocusedBtn);
    toolbar.prepend(focusedBtn);
  }

  // Lighting preset cycler: Shader → Sunset → Night → Classic.
  const lightBtn = createEl('button', {
    type: 'button',
    id: 'camera-lighting-toggle',
    className: 'creator-camera-controls-btn creator-camera-controls-btn-lighting',
  });
  const syncLightBtn = () => {
    const p = LIGHTING_PRESETS[getLightingPreset()];
    lightBtn.replaceChildren(createIcon(LIGHT_ICONS[getLightingPreset()] ?? 'modeLightClassic', ICON_OPTS));
    lightBtn.title = `Lighting: ${p.title}. Click to cycle.`;
    lightBtn.setAttribute('aria-label', `Lighting preset: ${p.label}. Click to change.`);
  };
  syncLightBtn();
  lightBtn.addEventListener('click', () => {
    const i = LIGHTING_PRESET_ORDER.indexOf(getLightingPreset());
    setLightingPreset(LIGHTING_PRESET_ORDER[(i + 1) % LIGHTING_PRESET_ORDER.length]);
    syncLightBtn();
  });
  toolbar.appendChild(lightBtn);

  if (!moveStartEndBound) {
    moveStartEndBound = true;
    subscribe(CREATOR_EVENTS.CAMERA_MOVE_START, () => setButtonsDisabled(true));
    subscribe(CREATOR_EVENTS.CAMERA_MOVE_END, () => setButtonsDisabled(false));
  }

  container.appendChild(toolbar);
}

/**
 * Keeps the primary character dressed in the saved armor outfit. Armor shows on the home view
 * and in the creator's Armor tab; the paint, Wardrobe and Me tabs show the bare skin.
 */
import type * as THREE from 'three';
import type { EditMode } from '../creator/api';
import { syncArmor } from './armorModel';
import { getShownArmorLoadout, loadArmorManifest, type AvailableManifest } from './catalog';
import type { AppRoute } from '../controllers/modes/appModeMachine';
import { updateGlint } from './textures';

export type ArmorControllerDeps = {
  getModel: () => THREE.Group | null;
  getEditMode: () => EditMode;
};

export function createArmorController(deps: ArmorControllerDeps) {
  let manifest: AvailableManifest | null = null;
  void loadArmorManifest().then((m) => {
    manifest = m.available ? m : null;
  });
  return {
    onFrame(route: AppRoute): void {
      const visible = route === 'viewer' || (route === 'creator' && deps.getEditMode() === 'armor');
      syncArmor(deps.getModel(), getShownArmorLoadout(), manifest, visible);
      updateGlint(performance.now());
    },
  };
}

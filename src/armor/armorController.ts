/**
 * Keeps every character in line with its own armor (armor/catalog.ts). Armor shows on the home
 * view, on the selected character and the crowd alike, and in the creator's Armor tab; the paint,
 * Wardrobe and Me tabs show the bare skin.
 */
import type * as THREE from 'three';
import type { EditMode } from '../creator/api';
import { isOutfitKey } from '../domain/residents';
import { syncArmor } from './armorModel';
import {
  carryArmor,
  getArmorLoadoutOf,
  getShownArmorLoadout,
  loadArmorManifest,
  setArmorCharacter,
  type AvailableManifest,
} from './catalog';
import type { AppRoute } from '../controllers/modes/appModeMachine';
import { updateGlint } from './textures';

type Wearer = { model: THREE.Group; currentSkin: string };

export type ArmorControllerDeps = {
  /** The selected character: the one the Armor tab dresses. */
  getPrimary: () => Wearer | undefined;
  /** Everyone in the scene, the selected character included. */
  getCharacters: () => Iterable<Wearer>;
  /** Character key for a worn skin: an outfit's key for its image, any other skin unchanged. */
  keyOf: (skin: string) => string;
  getEditMode: () => EditMode;
};

export function createArmorController(deps: ArmorControllerDeps) {
  let manifest: AvailableManifest | null = null;
  void loadArmorManifest().then((m) => {
    manifest = m.available ? m : null;
  });
  let last: { wearer: Wearer; key: string } | null = null;

  /** Point the Armor tab at the selected character. */
  function trackPrimary(primary: Wearer | undefined): void {
    const key = primary?.currentSkin ? deps.keyOf(primary.currentSkin) : null;
    if (primary && key && last?.wearer === primary && last.key !== key && isOutfitKey(key)) carryArmor(last.key, key);
    last = primary && key ? { wearer: primary, key } : null;
    setArmorCharacter(key);
  }

  return {
    onFrame(route: AppRoute): void {
      const primary = deps.getPrimary();
      trackPrimary(primary);
      const home = route === 'viewer';
      for (const char of deps.getCharacters()) {
        if (char === primary) {
          syncArmor(char.model, getShownArmorLoadout(), manifest, home || (route === 'creator' && deps.getEditMode() === 'armor'));
        } else {
          syncArmor(char.model, char.currentSkin ? getArmorLoadoutOf(deps.keyOf(char.currentSkin)) : null, manifest, home);
        }
      }
      updateGlint(performance.now());
    },
  };
}

/** Put a skin and the matching arms on the studio's lead, and wait until both are on. */
import type { CharacterState } from './characterTypes';
import { ARM_MODEL_PATHS, type ArmModel } from '../skin/armModel';

export type DressDeps = {
  getCharacter: () => CharacterState | undefined;
  switchSkin: (skinPath: string) => void;
  setModel: (modelPath: string) => Promise<void>;
};

export const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export async function waitFor(test: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const start = performance.now();
  while (!test()) {
    if (performance.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

export async function dressCharacter(deps: DressDeps, skinPath: string, armModel: ArmModel): Promise<void> {
  deps.switchSkin(skinPath);
  await waitFor(() => deps.getCharacter()?.currentSkin === skinPath, 15_000, 'the skin');
  // Let the automatic arm-model detection finish its own swap before forcing ours.
  await sleep(400);
  await deps.setModel(ARM_MODEL_PATHS[armModel]);
}

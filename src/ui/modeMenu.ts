/**
 * The mode menu, bottom left on every screen: a button that says where you are (Home, Design or
 * Studio) and flips up a list of the places to go. The creator and the other screens have their own
 * left column, so there is one menu in each `[data-mode-menu]` element; only one shows at a time.
 */
import type { IconName } from '../creator/icons';
import { createFlipUpMenu, type FlipUpMenu } from './flipUpMenu';
import { MODES, modeOfRoute, type ModeId } from './modeMenuState';

const ICONS: Record<ModeId, IconName> = { home: 'modeHome', design: 'modeCreator', studio: 'modeStudio' };

export type ModeMenuDeps = {
  getRoute: () => string;
  /** While the camera is on its way between modes the button waits. */
  getTransitionInFlight: () => boolean;
};

export function createModeMenu(deps: ModeMenuDeps) {
  let menus: FlipUpMenu[] = [];

  function update(): void {
    const moving = deps.getTransitionInFlight();
    for (const menu of menus) {
      if (moving) menu.close();
      menu.button.disabled = moving;
      menu.setChosen(modeOfRoute(deps.getRoute()));
    }
  }

  function setup(go: (mode: ModeId) => void): void {
    menus = [...document.querySelectorAll<HTMLElement>('[data-mode-menu]')].map((root) =>
      createFlipUpMenu(root, {
        label: 'Go to another mode',
        items: MODES.map((mode) => ({ ...mode, icon: ICONS[mode.id] })),
        onPick: (id) => {
          if (id !== modeOfRoute(deps.getRoute())) go(id as ModeId);
        },
      })
    );
    update();
  }

  return { setup, update };
}

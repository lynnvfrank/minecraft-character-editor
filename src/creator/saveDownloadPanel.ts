/**
 * Panel above the mode menu in all Creator modes, for what to do with the skin being made.
 * "Add to Outfits" puts it in the Outfits panel, "Download" saves it as a 64×64 PNG file.
 * The answer (`app:creator:save-status`) shows in the line under the buttons.
 */

import { createEl } from './dom';
import { createIcon } from './icons';
import type { DisposableScope } from './lifecycle';
import { APP_EVENTS, subscribe } from '../events/appEvents';

export type SaveDownloadPanelContext = {
  onSave: () => void;
  onDownload: () => void;
};

export function buildSaveDownloadPanel(ctx: SaveDownloadPanelContext, scope: DisposableScope): void {
  const host = document.getElementById('creator-lower-left-panels');
  if (!host) return;

  const existing = document.getElementById('creator-save-download-panel');
  if (existing) existing.remove();

  const panel = createEl(
    'div',
    {
      id: 'creator-save-download-panel',
      className: 'creator-save-download-panel',
      role: 'group',
      'aria-label': 'Add to Outfits or download',
    },
    createEl(
      'button',
      {
        type: 'button',
        className: 'creator-btn creator-save-download-btn',
        id: 'creator-save-btn',
        title: 'Keep this skin in your Outfits here in the app',
      },
      createIcon('modeCreatorKeep', { width: 18, height: 18 }),
      ' Add to Outfits'
    ),
    createEl(
      'button',
      {
        type: 'button',
        className: 'creator-btn creator-save-download-btn',
        id: 'creator-download-skin-btn',
        title: 'Save this skin as a picture file (PNG) on your computer',
      },
      createIcon('modeCreatorSave', { width: 18, height: 18 }),
      ' Download'
    ),
    createEl('div', { id: 'creator-save-status', className: 'creator-save-status', role: 'status' })
  );

  const status = panel.querySelector<HTMLElement>('#creator-save-status');
  scope.track(
    subscribe(APP_EVENTS['app:creator:save-status'], (e) => {
      // textContent only: the message may carry an outfit's (stored) name one day.
      if (status) status.textContent = e.detail?.message ?? '';
    })
  );

  panel.querySelector('#creator-save-btn')?.addEventListener('click', ctx.onSave);
  panel.querySelector('#creator-download-skin-btn')?.addEventListener('click', ctx.onDownload);

  const homePanel = document.getElementById('creator-home-panel');
  host.insertBefore(panel, homePanel ?? host.firstChild);
}

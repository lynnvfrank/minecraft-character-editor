/**
 * Which skins the Wardrobe's lists offer: the editor's own or the Daily Dress library. The Outfits
 * list and every list of pieces follow the same choice.
 */
import type { SkinEntry } from '../domain';

export type SkinSource = 'editor' | 'daily-dress';

let shown: SkinSource = 'editor';
let dailyDressSkins: SkinEntry[] = [];
const listeners = new Set<() => void>();

export const getShownSkinSource = (): SkinSource => shown;
export const getDailyDressSkins = (): readonly SkinEntry[] => dailyDressSkins;

function changed(): void {
  listeners.forEach((listener) => listener());
}

export function showSkinSource(source: SkinSource): void {
  if (source === shown) return;
  shown = source;
  changed();
}

/** With no Daily Dress skins, the choice between the two isn't shown. */
export function setDailyDressSkins(skins: SkinEntry[]): void {
  dailyDressSkins = skins;
  if (skins.length === 0) shown = 'editor';
  changed();
}

export function onSkinSourceChange(listener: () => void): void {
  listeners.add(listener);
}

/** Fills a row with the two buttons, or updates the ones it has. */
export function renderSkinSourceButtons(row: HTMLElement, labels: Record<SkinSource, string>): void {
  row.hidden = dailyDressSkins.length === 0;
  const sources: SkinSource[] = ['editor', 'daily-dress'];
  if (row.childElementCount === 0) {
    for (const source of sources) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'creator-arm-model-btn';
      btn.addEventListener('click', () => showSkinSource(source));
      row.appendChild(btn);
    }
  }
  sources.forEach((source, i) => {
    const btn = row.children[i] as HTMLButtonElement;
    btn.textContent = labels[source];
    btn.classList.toggle('active', source === shown);
    btn.setAttribute('aria-pressed', String(source === shown));
  });
}

/** What the mode menu shows (kept apart from the DOM code so node:test can load it). */

export type ModeId = 'home' | 'design' | 'studio';

export const MODES: readonly { id: ModeId; label: string; hint: string }[] = [
  { id: 'home', label: 'Home', hint: 'The village and who lives there' },
  { id: 'design', label: 'Design', hint: 'Outfits, armor and painting' },
  { id: 'studio', label: 'Studio', hint: 'Dances, music and video' },
];

/** The mode a route belongs to. */
export function modeOfRoute(route: string): ModeId {
  if (route === 'creator') return 'design';
  return route === 'studio' ? 'studio' : 'home';
}

/** The item that gets the focus after an arrow, Home or End key; null for any other key. */
export function nextItemIndex(key: string, current: number, count: number): number | null {
  if (key === 'ArrowDown') return (current + 1) % count;
  if (key === 'ArrowUp') return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  return key === 'End' ? count - 1 : null;
}

/**
 * Dragging something from the studio's library (a move, a camera shot, music, backup dancers) to its
 * timeline. The library reports the drag; the timeline, which is drawn elsewhere, takes the drop.
 */
export type StudioItem = { kind: 'move' | 'shot' | 'music' | 'dancers'; id: string };
export type StudioDrag = { item: StudioItem; x: number; y: number; phase: 'over' | 'drop' | 'cancel' };

const listeners = new Set<(drag: StudioDrag) => void>();

export function onStudioDrag(listener: (drag: StudioDrag) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const START_PX = 5;

/** Let `handle` be dragged as `item`; `label` follows the pointer. A plain click calls `onClick`. */
export function makeDraggable(handle: HTMLElement, item: StudioItem, label: string, onClick: () => void): void {
  let from: { x: number; y: number } | null = null;
  let ghost: HTMLElement | null = null;
  const tell = (e: { clientX: number; clientY: number }, phase: StudioDrag['phase']) =>
    listeners.forEach((fn) => fn({ item, x: e.clientX, y: e.clientY, phase }));

  function end(e: PointerEvent | null): void {
    const wasDragging = !!ghost;
    const wasDown = !!from;
    from = null;
    ghost?.remove();
    ghost = null;
    window.removeEventListener('keydown', onKey, true);
    if (wasDragging) tell(e ?? { clientX: 0, clientY: 0 }, e ? 'drop' : 'cancel');
    else if (wasDown && e) onClick();
  }
  function onKey(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    end(null);
  }

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input')) return;
    from = { x: e.clientX, y: e.clientY };
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('dragstart', (e) => e.preventDefault());
  handle.addEventListener('pointermove', (e) => {
    if (!from) return;
    if (!ghost) {
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < START_PX) return;
      ghost = document.createElement('div');
      ghost.className = 'studio-drag-ghost';
      ghost.textContent = label;
      document.body.append(ghost);
      window.addEventListener('keydown', onKey, true);
    }
    ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY - 14}px)`;
    tell(e, 'over');
  });
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', () => end(null));
  handle.addEventListener('lostpointercapture', () => end(null));
}

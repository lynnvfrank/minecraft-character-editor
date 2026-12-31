/** Undo and redo over whole snapshots of a small, immutable state. */
export function createUndoHistory<T>(initial: T, limit = 100) {
  let past: T[] = [];
  let present = initial;
  let future: T[] = [];
  return {
    present: (): T => present,
    push(next: T): void {
      past = [...past, present].slice(-limit);
      present = next;
      future = [];
    },
    /** Take a new present without making it something to undo. */
    replace(next: T): void {
      present = next;
    },
    reset(next: T): void {
      past = [];
      future = [];
      present = next;
    },
    undo(): T | null {
      if (past.length === 0) return null;
      future = [present, ...future];
      present = past[past.length - 1]!;
      past = past.slice(0, -1);
      return present;
    },
    redo(): T | null {
      if (future.length === 0) return null;
      past = [...past, present];
      present = future[0]!;
      future = future.slice(1);
      return present;
    },
    canUndo: (): boolean => past.length > 0,
    canRedo: (): boolean => future.length > 0,
  };
}

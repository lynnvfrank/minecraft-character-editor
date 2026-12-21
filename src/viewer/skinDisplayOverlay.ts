/**
 * A display-only pass over the creator's skin before it reaches the 3D model (e.g. the part
 * outlines in the Me and 3D tabs). It never changes the skin canvas itself.
 */
export type SkinDisplayDecorator = (data: Uint8ClampedArray, size: number) => Uint8ClampedArray | null;

let decorator: SkinDisplayDecorator | null = null;
let redraw: (() => void) | null = null;

export function setSkinDisplayDecorator(fn: SkinDisplayDecorator | null): void {
  decorator = fn;
  redraw?.();
}

export function hasSkinDisplayDecorator(): boolean {
  return decorator != null;
}

export function decorateSkinDisplay(data: Uint8ClampedArray, size: number): Uint8ClampedArray | null {
  return decorator?.(data, size) ?? null;
}

/** Ask for the model's texture to be rebuilt (the decoration changed). */
export function requestSkinDisplayRedraw(): void {
  redraw?.();
}

/** The 3D preview registers how to rebuild the model's texture. */
export function setSkinDisplayRedraw(fn: (() => void) | null): void {
  redraw = fn;
}

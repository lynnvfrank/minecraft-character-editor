/**
 * The music and backdrop of the intro on stage, as they are saved with it. They live in the beat and
 * backdrop stores; the volume, mute and snap stay out of it, those are the user's own settings.
 */
import type { IntroScenery } from '../domain/dailyIntro';
import { CUSTOM_BACKDROP_ID, DEFAULT_BACKDROP_ID } from '../lib/studioBackdrop';
import { createSubscribable, type Unsubscribe } from '../lib/subscribable';
import type { StudioBackdropStore } from './studioBackdrop';
import type { StudioBeatStore } from './studioBeatStore';

export function createIntroScenery(
  beat: Pick<StudioBeatStore, 'get' | 'set' | 'subscribe'>,
  backdrop: Pick<StudioBackdropStore, 'get' | 'replace' | 'subscribe'>
) {
  const slice = createSubscribable();

  function get(): IntroScenery {
    const { onTimeline, groove, bpm, bounce } = beat.get();
    const { id, customColor, floor } = backdrop.get();
    return {
      ...(onTimeline ? { music: { groove, bpm, ...(bounce > 0 ? { bounce } : {}) } } : {}),
      ...(id !== DEFAULT_BACKDROP_ID || !floor
        ? { backdrop: { id, ...(id === CUSTOM_BACKDROP_ID ? { color: customColor } : {}), ...(floor ? {} : { floor: false }) } }
        : {}),
    };
  }

  let last = JSON.stringify(get());
  function check(): void {
    const now = JSON.stringify(get());
    if (now === last) return;
    last = now;
    slice.notify();
  }
  beat.subscribe(check);
  backdrop.subscribe(check);

  return {
    get,
    /** Without music or a backdrop: silent, and the usual sky and floor. */
    set({ music, backdrop: scene }: IntroScenery): void {
      beat.set(music ? { onTimeline: true, groove: music.groove, bpm: music.bpm, bounce: music.bounce ?? 0 } : { onTimeline: false });
      backdrop.replace({
        id: scene?.id ?? DEFAULT_BACKDROP_ID,
        customColor: scene?.color ?? backdrop.get().customColor,
        floor: scene?.floor !== false,
      });
    },
    subscribe: (listener: () => void): Unsubscribe => slice.subscribe(listener),
  };
}

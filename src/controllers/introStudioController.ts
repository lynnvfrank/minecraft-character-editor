/**
 * The studio's intro editor (`#/studio`, dev server only): opens a Daily Intro into the studio
 * (its skin on the lead, its steps in the Routine section, its camera moves and backup dancers),
 * and saves the changed version for whichever outfit the lead wears. ui/studioIntrosPanel.ts is
 * its panel; the routine itself stays in the studio panel, reached through `routine`.
 */
import { createSubscribable, type Unsubscribe } from '../lib/subscribable';
import { stepStart, toRoutineSteps, toSavedSteps, hasBlend, totalDuration, type RoutineStep } from '../animation/studioRoutine';
import { fillShots, type Shot } from '../animation/introCamera';
import {
  introForOutfit,
  introStageCenter,
  newIntroId,
  outfitNameOf,
  outfitSkinPath,
  relabelIntro,
  type DailyIntro,
  type IntroCameraKey,
  type IntroOutfit,
} from '../domain/dailyIntro';
import type { GroupDanceSettings, StageOffset } from '../domain/groupDance';
import type { SkinEntry } from '../domain';
import type { ArmModel } from '../skin/armModel';
import type { RoutinePlayOptions } from './studioController';

export type IntroStudioDeps = {
  api: {
    fetchIntros: () => Promise<{ intros: DailyIntro[]; outfits: IntroOutfit[] }>;
    saveIntro: (intro: DailyIntro) => Promise<DailyIntro>;
    recordIntro: (outfit: string) => Promise<void>;
  };
  studio: {
    lookThrough: (keys: readonly IntroCameraKey[], t: number, center: StageOffset) => void;
    viewAsShot: (center: StageOffset) => Shot | null;
    stopRoutine: () => void;
  };
  /** The Routine section's steps. */
  routine: {
    get: () => readonly RoutineStep[];
    set: (steps: readonly RoutineStep[]) => void;
    selected: () => number | null;
    play: () => void;
    subscribe: (listener: () => void) => Unsubscribe;
  };
  dancers: {
    getSettings: () => GroupDanceSettings;
    setSettings: (patch: Partial<GroupDanceSettings>) => void;
    subscribe: (listener: () => void) => Unsubscribe;
    /** Skins of the dancers on stage, in formation order. */
    skins: () => string[];
  };
  /** Put a skin on the lead; null arms means work them out from the skin. */
  dress: (skinPath: string, armModel: ArmModel | null) => Promise<void>;
  getLibrarySkins: () => readonly SkinEntry[];
  stopTurntable: () => void;
};

export type IntroStudioSnapshot = {
  intros: readonly DailyIntro[];
  outfits: readonly IntroOutfit[];
  librarySkins: readonly SkinEntry[];
  /** The intro that was opened, or null. */
  openId: string | null;
  label: string;
  /** Skin the lead was dressed in here, or null before that. */
  skinPath: string | null;
  camera: readonly IntroCameraKey[];
  useCamera: boolean;
  dancers: GroupDanceSettings;
  cast: readonly (string | null)[];
  /** What saving writes to: the lead's outfit and the intro it has now. */
  target: { outfit: string; label: string; inDailyDress: boolean; existing: DailyIntro | null } | null;
  dirty: boolean;
  busy: 'loading' | 'saving' | 'recording' | null;
  message: string;
  length: number;
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function createIntroStudioController(deps: IntroStudioDeps) {
  const slice = createSubscribable();
  let intros: DailyIntro[] = [];
  let outfits: IntroOutfit[] = [];
  let openId: string | null = null;
  let label = '';
  let skinPath: string | null = null;
  let camera: (IntroCameraKey & Shot)[] = [];
  let useCamera = true;
  let cast: (string | null)[] = [];
  let dirty = false;
  let busy: IntroStudioSnapshot['busy'] = null;
  let message = '';
  /** Set while an intro is being put on stage, so its own changes don't count as edits. */
  let opening = false;

  const labelOf = (outfit: string) =>
    outfits.find((o) => o.name === outfit)?.label ??
    deps.getLibrarySkins().find((s) => outfitNameOf(s.path) === outfit)?.label ??
    outfit;
  const center = () => introStageCenter(deps.dancers.getSettings());

  function target(): IntroStudioSnapshot['target'] {
    const outfit = skinPath && outfitNameOf(skinPath);
    if (!outfit) return null;
    return {
      outfit,
      label: labelOf(outfit),
      inDailyDress: outfits.some((o) => o.name === outfit),
      existing: introForOutfit(intros, outfit) ?? null,
    };
  }

  function edited(): void {
    if (opening) return;
    dirty = true;
    message = '';
    slice.notify();
  }
  deps.routine.subscribe(edited);
  deps.dancers.subscribe(edited);

  /** Run one task at a time and show what went wrong, if anything. */
  async function run(kind: NonNullable<typeof busy>, doing: string, task: () => Promise<string>): Promise<boolean> {
    if (busy) return false;
    busy = kind;
    message = doing;
    slice.notify();
    let ok = true;
    try {
      message = await task();
    } catch (err) {
      ok = false;
      message = `That didn't work: ${errorText(err)}`;
    }
    busy = null;
    slice.notify();
    return ok;
  }

  async function dressLead(path: string): Promise<void> {
    const outfit = outfits.find((o) => outfitSkinPath(o.name) === path);
    deps.studio.stopRoutine();
    await deps.dress(path, outfit?.armModel ?? null);
    skinPath = path;
  }

  return {
    subscribe: (listener: () => void): Unsubscribe => slice.subscribe(listener),
    getSnapshot: (): IntroStudioSnapshot => ({
      intros,
      outfits,
      librarySkins: deps.getLibrarySkins(),
      openId,
      label,
      skinPath,
      camera,
      useCamera,
      dancers: deps.dancers.getSettings(),
      cast,
      target: target(),
      dirty,
      busy,
      message,
      length: totalDuration(deps.routine.get()),
    }),
    getCast: (): readonly (string | null)[] => cast,

    load(): Promise<boolean> {
      return run('loading', 'Loading intros…', async () => {
        ({ intros, outfits } = await deps.api.fetchIntros());
        return '';
      });
    },

    /** Put an intro on stage: its steps, camera and dancers, and its outfit if it has one. */
    open(id: string): Promise<boolean> {
      const intro = intros.find((i) => i.id === id);
      if (!intro) return Promise.resolve(false);
      return run('loading', `Opening ${intro.label}…`, async () => {
        opening = true;
        try {
          if (intro.outfit) {
            const known = outfits.some((o) => o.name === intro.outfit);
            const library = deps.getLibrarySkins().find((s) => outfitNameOf(s.path) === intro.outfit);
            const path = known ? outfitSkinPath(intro.outfit) : library?.path;
            if (path) await dressLead(path);
          }
          deps.stopTurntable();
          openId = id;
          label = intro.label;
          camera = fillShots(intro.camera ?? []);
          cast = [...(intro.dancers?.skins ?? [])];
          deps.dancers.setSettings(intro.dancers ?? { count: 0 });
          deps.routine.set(toRoutineSteps(intro.steps));
          dirty = false;
        } finally {
          opening = false;
        }
        return '';
      });
    },

    /** Keep everything as it is and put another skin on the lead. */
    wear(path: string): Promise<boolean> {
      return run('loading', 'Changing outfit…', async () => {
        const before = target()?.label;
        await dressLead(path);
        const now = target()?.label;
        if (before && now) label = relabelIntro(label, before, now);
        dirty = true;
        return '';
      });
    },

    setLabel(next: string): void {
      if (next === label) return;
      label = next;
      edited();
    },
    setUseCamera(on: boolean): void {
      useCamera = on;
      slice.notify();
    },
    setCast(place: number, path: string | null): void {
      const next = [...cast];
      while (next.length <= place) next.push(null);
      next[place] = path;
      cast = next;
      edited();
    },

    play: (): void => deps.routine.play(),
    /** Camera moves for playing the routine, or null to leave the view alone. */
    playbackCamera(): RoutinePlayOptions['camera'] {
      if (!useCamera || (openId === null && camera.length === 0)) return null;
      deps.stopTurntable();
      return { keys: camera, center: center() };
    },

    /** Add the current view as a shot at the start of the selected step (or of the intro). */
    addShot(): void {
      const shot = deps.studio.viewAsShot(center());
      if (!shot) return;
      const t = stepStart(deps.routine.get(), deps.routine.selected() ?? 0);
      camera = [...camera.filter((k) => k.t !== t), { t, ...shot }].sort((a, b) => a.t - b.t);
      edited();
    },
    lookAtShot(index: number): void {
      const key = camera[index];
      if (key) deps.studio.lookThrough(camera, key.t, center());
    },
    /** Reframe a shot to the current view. */
    setShotFromView(index: number): void {
      const shot = deps.studio.viewAsShot(center());
      if (!shot || !camera[index]) return;
      // Keep whole turns, so a move that spins around the dancer still does.
      const was = camera[index]!.yaw;
      const yaw = shot.yaw + Math.round((was - shot.yaw) / 360) * 360;
      camera = camera.map((k, i) => (i === index ? { t: k.t, ...shot, yaw } : k));
      edited();
    },
    setShotTime(index: number, t: number): void {
      if (!camera[index] || !Number.isFinite(t)) return slice.notify();
      const time = Math.round(Math.max(0, t) * 1000) / 1000;
      camera = camera.map((k, i) => (i === index ? { ...k, t: time } : k)).sort((a, b) => a.t - b.t);
      edited();
    },
    removeShot(index: number): void {
      camera = camera.filter((_, i) => i !== index);
      edited();
    },

    /** Save what is on stage as the intro of the outfit the lead wears. */
    save(): Promise<boolean> {
      const to = target();
      const steps = deps.routine.get();
      if (!to || !hasBlend(steps)) {
        message = to ? 'Add a step with a move first.' : 'Pick a dancer first.';
        slice.notify();
        return Promise.resolve(false);
      }
      return run('saving', 'Saving…', async () => {
        const settings = deps.dancers.getSettings();
        const skins = Array.from({ length: settings.count }, (_, i) => cast[i] ?? deps.dancers.skins()[i]);
        if (skins.some((s) => !s || !outfitNameOf(s))) throw new Error('the backup dancers are still loading');
        const name = label.trim() || to.label;
        const saved = await deps.api.saveIntro({
          id: to.existing?.id ?? newIntroId(to.label, intros.map((i) => i.id)),
          label: name,
          outfit: to.outfit,
          steps: toSavedSteps(steps),
          ...(camera.length ? { camera } : {}),
          ...(settings.count > 0 ? { dancers: { ...settings, skins: skins as string[] } } : {}),
        });
        ({ intros, outfits } = await deps.api.fetchIntros());
        openId = saved.id;
        label = saved.label;
        cast = skins as string[];
        dirty = false;
        return to.inDailyDress ? `Saved for ${to.label}. Record it to see it in the game.` : `Saved for ${to.label}.`;
      });
    },

    /** Record the outfit's saved intro into the game. */
    record(): Promise<boolean> {
      const to = target();
      if (!to?.existing || !to.inDailyDress || dirty) return Promise.resolve(false);
      return run('recording', `Recording ${to.label}… this takes a little while.`, async () => {
        await deps.api.recordIntro(to.outfit);
        return `${to.label} is recorded. In the game, type /dailyintro reload, then /dailyintro play.`;
      });
    },
  };
}

export type IntroStudioController = ReturnType<typeof createIntroStudioController>;

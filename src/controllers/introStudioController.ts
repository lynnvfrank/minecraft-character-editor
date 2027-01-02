/**
 * The studio's intro editor (`#/studio`, dev server only): opens a Daily Intro into the studio
 * (its skin on the lead, its steps in the Moves section, its camera moves and backup dancers),
 * or starts a blank one, and saves it for any outfit or for the one the lead wears. Whole intros also travel as
 * .intro files, opened from and exported to disk. ui/studioIntrosPanel.ts is
 * its panel; the routine itself stays in the studio panel, reached through `routine`.
 */
import { INTRO_STYLES } from '../domain/introStyles';
import { createSubscribable, type Unsubscribe } from '../lib/subscribable';
import { stepStart, toRoutineSteps, toSavedSteps, hasBlend, totalDuration, type RoutineStep } from '../animation/studioRoutine';
import { fillShots, type Shot } from '../animation/introCamera';
import {
  copyLabel,
  introForOutfit,
  introStageCenter,
  newIntroId,
  outfitNameOf,
  outfitSkinPath,
  relabelIntro,
  type DailyIntro,
  type IntroCameraKey,
  type SlowMoment,
  type IntroClip,
  type IntroExport,
  type IntroLists,
  type IntroOutfit,
  type IntroScenery,
  type OpenedFile,
} from '../domain/dailyIntro';
import { WHOLE_DANCE, type GroupDanceSettings, type StageOffset } from '../domain/groupDance';
import type { SkinEntry } from '../domain';
import type { ArmModel } from '../skin/armModel';
import type { RoutinePlayOptions } from './studioController';

export type IntroStudioDeps = {
  api: {
    fetchIntros: () => Promise<IntroLists>;
    saveIntro: (intro: DailyIntro) => Promise<DailyIntro>;
    deleteIntro: (id: string) => Promise<void>;
    recordIntro: (outfit: string) => Promise<void>;
    openIntroFile: (file: Blob) => Promise<OpenedFile>;
    exportIntroFile: (intro: IntroExport, as: 'intro' | 'apng') => Promise<Blob>;
    animateClip: (file: Blob) => Promise<Blob>;
    packClip: (file: Blob, skinPath: string, label: string) => Promise<Blob>;
    installClip: (file: Blob, outfit: string, label: string) => Promise<void>;
  };
  studio: {
    lookThrough: (keys: readonly IntroCameraKey[], t: number, center: StageOffset) => void;
    viewAsShot: (center: StageOffset) => Shot | null;
    stopRoutine: () => void;
  };
  /** The Moves section's steps. */
  routine: {
    get: () => readonly RoutineStep[];
    set: (steps: readonly RoutineStep[]) => void;
    selected: () => number | null;
    subscribe: (listener: () => void) => Unsubscribe;
  };
  dancers: {
    getSettings: () => GroupDanceSettings;
    setSettings: (patch: Partial<GroupDanceSettings>) => void;
    subscribe: (listener: () => void) => Unsubscribe;
    /** Skins of the dancers on stage, in formation order. */
    skins: () => string[];
  };
  /** The music and backdrop around the intro. */
  scenery: {
    get: () => IntroScenery;
    set: (scenery: IntroScenery) => void;
    subscribe: (listener: () => void) => Unsubscribe;
  };
  /** Put a skin on the lead; null arms means work them out from the skin. Gives the arms it got. */
  dress: (skinPath: string, armModel: ArmModel | null) => Promise<ArmModel>;
  download: (fileName: string, file: Blob) => void;
  getLibrarySkins: () => readonly SkinEntry[];
  stopTurntable: () => void;
};

export type IntroStudioSnapshot = {
  intros: readonly DailyIntro[];
  outfits: readonly IntroOutfit[];
  /** Skins that came inside opened .intro files. */
  fromFiles: readonly IntroOutfit[];
  librarySkins: readonly SkinEntry[];
  /** The intro that was opened, or null. */
  openId: string | null;
  label: string;
  /** Skin the lead was dressed in here, or null before that. */
  skinPath: string | null;
  camera: readonly IntroCameraKey[];
  slow: readonly SlowMoment[];
  useCamera: boolean;
  dancers: GroupDanceSettings;
  cast: readonly (string | null)[];
  /** Saved for any outfit, rather than for the one the lead wears. */
  shared: boolean;
  /** The intro that Save would replace, when it is not the one that is open. */
  replaces: DailyIntro | null;
  /** The lead's outfit and the intro it has now. */
  target: { outfit: string; label: string; inDailyDress: boolean; hasClip: boolean; existing: DailyIntro | null } | null;
  /** A finished clip that was opened, waiting to be given to an outfit; `preview` is an animated PNG. */
  clip: (IntroClip & { preview: Blob }) | null;
  dirty: boolean;
  busy: 'loading' | 'saving' | 'recording' | 'exporting' | null;
  message: string;
  length: number;
  /** Goes up each time another intro is put on stage. */
  stageSerial: number;
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function createIntroStudioController(deps: IntroStudioDeps) {
  const slice = createSubscribable();
  let intros: DailyIntro[] = [];
  let outfits: IntroOutfit[] = [];
  let fromFiles: IntroOutfit[] = [];
  let openId: string | null = null;
  let clip: (IntroClip & { file: Blob; preview: Blob }) | null = null;
  let label = '';
  let shared = true;
  let skinPath: string | null = null;
  let armModel: ArmModel = 'slim';
  let camera: (IntroCameraKey & Shot)[] = [];
  let slow: readonly SlowMoment[] = [];
  let useCamera = true;
  let cast: (string | null)[] = [];
  let dirty = false;
  let busy: IntroStudioSnapshot['busy'] = null;
  let message = '';
  /** Set while an intro is being put on stage, so its own changes don't count as edits. */
  let opening = false;
  let stageSerial = 0;

  const labelOf = (outfit: string) =>
    [...outfits, ...fromFiles].find((o) => o.name === outfit)?.label ??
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
      hasClip: !!outfits.find((o) => o.name === outfit)?.hasClip,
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
  deps.scenery.subscribe(edited);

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

  async function loadLists(): Promise<void> {
    ({ intros, outfits, fromFiles } = await deps.api.fetchIntros());
  }

  async function dressLead(path: string): Promise<void> {
    const outfit = [...outfits, ...fromFiles].find((o) => outfitSkinPath(o.name) === path);
    deps.studio.stopRoutine();
    armModel = await deps.dress(path, outfit?.armModel ?? null);
    skinPath = path;
  }

  const openIntro = () => intros.find((i) => i.id === openId) ?? null;

  /** Put an intro on stage: its skin on the lead, its steps, camera and dancers. */
  async function stage(intro: Omit<DailyIntro, 'id'>, path: string | undefined): Promise<void> {
    opening = true;
    stageSerial++;
    try {
      if (path) await dressLead(path);
      deps.stopTurntable();
      label = intro.label;
      shared = !intro.outfit;
      camera = fillShots(intro.camera ?? []);
      slow = intro.slow ?? [];
      cast = [...(intro.dancers?.skins ?? [])];
      deps.dancers.setSettings({ ...WHOLE_DANCE, ...(intro.dancers ?? { count: 0 }) });
      // Before the steps: with Snap to beat on, a new tempo stretches the steps that are there.
      deps.scenery.set({ music: intro.music, backdrop: intro.backdrop });
      deps.routine.set(toRoutineSteps(intro.steps));
    } finally {
      opening = false;
    }
  }

  /** The lead's outfit when there is something to save or export; otherwise says what is missing. */
  function readyTarget(): NonNullable<IntroStudioSnapshot['target']> | null {
    const to = target();
    if (to) return hasMove() ? to : null;
    message = 'Pick a dancer first.';
    slice.notify();
    return null;
  }
  function hasMove(): boolean {
    if (hasBlend(deps.routine.get())) return true;
    message = 'Add a move first.';
    slice.notify();
    return false;
  }

  /** Save what is on stage and open the result; the message says where it went. */
  async function store(id: string, outfit: string | undefined, name: string): Promise<DailyIntro> {
    const saved = await deps.api.saveIntro({ ...onStage(name), id, label: name, ...(outfit ? { outfit } : {}) });
    await loadLists();
    openId = saved.id;
    label = saved.label;
    shared = !saved.outfit;
    cast = [...(saved.dancers?.skins ?? [])];
    dirty = false;
    return saved;
  }

  /** What is on stage, as an intro is saved. */
  function onStage(fallbackLabel: string): Pick<DailyIntro, 'label' | 'steps' | 'camera' | 'slow' | 'dancers' | 'music' | 'backdrop'> {
    const settings = deps.dancers.getSettings();
    const skins = Array.from({ length: settings.count }, (_, i) => cast[i] ?? deps.dancers.skins()[i]);
    if (skins.some((s) => !s || !outfitNameOf(s))) throw new Error('the backup dancers are still loading');
    return {
      label: label.trim() || fallbackLabel,
      steps: toSavedSteps(deps.routine.get()),
      ...(camera.length ? { camera } : {}),
      ...(slow.length ? { slow: [...slow] } : {}),
      ...(settings.count > 0 ? { dancers: { ...settings, skins: skins as string[] } } : {}),
      ...deps.scenery.get(),
    };
  }

  const fileNameFor = (name: string) => name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'intro';

  return {
    subscribe: (listener: () => void): Unsubscribe => slice.subscribe(listener),
    getSnapshot: (): IntroStudioSnapshot => {
      const to = target();
      return {
      intros,
      outfits,
      fromFiles,
      librarySkins: deps.getLibrarySkins(),
      openId,
      label,
      skinPath,
      camera,
      slow,
      useCamera,
      dancers: deps.dancers.getSettings(),
      cast,
      shared,
      replaces: !shared && to?.existing && to.existing.id !== openId ? to.existing : null,
      target: to,
      clip,
      dirty,
      busy,
      message,
      length: totalDuration(deps.routine.get()),
      stageSerial,
      };
    },
    /** The name of the outfit or skin at this path. */
    skinLabel: (path: string | null): string | null => {
      const outfit = path && outfitNameOf(path);
      return outfit ? labelOf(outfit) : null;
    },
    getCast: (): readonly (string | null)[] => cast,

    load(): Promise<boolean> {
      return run('loading', 'Loading intros…', async () => {
        await loadLists();
        return '';
      });
    },

    /** Put an intro on stage: its steps, camera and dancers, and its outfit if it has one. */
    open(id: string): Promise<boolean> {
      const intro = intros.find((i) => i.id === id);
      if (!intro) return Promise.resolve(false);
      return run('loading', `Opening ${intro.label}…`, async () => {
        const named = [...outfits, ...fromFiles].some((o) => o.name === intro.outfit);
        const library = deps.getLibrarySkins().find((s) => intro.outfit && outfitNameOf(s.path) === intro.outfit);
        await stage(intro, intro.outfit && named ? outfitSkinPath(intro.outfit) : library?.path);
        openId = id;
        dirty = false;
        return '';
      });
    },

    /** Start with no steps, or from a ready-made introduction, for any outfit, on whoever is on stage now. */
    startNew(styleId?: string): Promise<boolean> {
      const style = INTRO_STYLES.find((s) => s.id === styleId);
      return run('loading', 'Starting a new intro…', async () => {
        const { steps, camera, slow, music, backdrop } = style ?? { steps: [] };
        const dancers = style?.dancers && { ...style.dancers, skins: [] };
        await stage({ label: copyLabel(style?.label ?? 'New intro', intros.map((i) => i.label)), steps, camera, slow, music, backdrop, dancers }, undefined);
        openId = null;
        clip = null;
        dirty = false;
        return '';
      });
    },

    /**
     * Put an intro from an .intro file on stage. It is not saved here until Save is pressed. An
     * animated PNG or a file from another tool has no steps, so it is shown as a finished clip.
     */
    openFile(file: Blob): Promise<boolean> {
      return run('loading', 'Opening the file…', async () => {
        const opened = await deps.api.openIntroFile(file);
        await loadLists();
        if ('clip' in opened) {
          clip = { ...opened.clip, file, preview: await deps.api.animateClip(file) };
          return target() ? '' : 'Pick the dancer this animation is for.';
        }
        clip = null;
        await stage(opened.intro, opened.skinPath);
        openId = null;
        dirty = true;
        return `${opened.intro.label} is open. Save it to keep it here.`;
      });
    },

    closeClip(): void {
      clip = null;
      message = '';
      slice.notify();
    },
    /** Give the opened clip to the lead's outfit in the game. */
    installClip(): Promise<boolean> {
      const to = target();
      const opened = clip;
      if (!to?.inDailyDress || !opened) return Promise.resolve(false);
      return run('saving', `Putting it in the game for ${to.label}…`, async () => {
        await deps.api.installClip(opened.file, to.outfit, to.label);
        await loadLists();
        clip = null;
        return `${to.label} has this animation now. In the game, type /dailyintro reload, then /dailyintro play.`;
      });
    },
    /** Download the opened clip as an .intro file for the lead's outfit. */
    saveClipFile(): Promise<boolean> {
      const to = target();
      const path = skinPath;
      const opened = clip;
      if (!to || !path || !opened) return Promise.resolve(false);
      return run('exporting', 'Making the file…', async () => {
        const fileName = `${fileNameFor(to.label)}.intro`;
        deps.download(fileName, await deps.api.packClip(opened.file, path, to.label));
        return `${fileName} is in your downloads. It holds the skin too, so check you may share it.`;
      });
    },

    /** Record what is on stage, saved or not, into a file to keep or share. */
    exportFile(as: 'intro' | 'apng' = 'intro'): Promise<boolean> {
      const to = readyTarget();
      const path = skinPath;
      if (!to || !path) return Promise.resolve(false);
      return run('exporting', `Making the file for ${to.label}… this takes a little while.`, async () => {
        const file = await deps.api.exportIntroFile({ ...onStage(to.label), skinPath: path, armModel, outfitLabel: to.label }, as);
        const fileName = `${fileNameFor(to.label)}.${as === 'apng' ? 'png' : 'intro'}`;
        deps.download(fileName, file);
        return as === 'apng'
          ? `${fileName} is in your downloads. It plays in any web browser, but its steps can't be edited.`
          : `${fileName} is in your downloads. It holds the skins too, so check you may share them.`;
      });
    },

    /** Keep everything as it is and put another skin on the lead. */
    wear(path: string): Promise<boolean> {
      return run('loading', 'Changing outfit…', async () => {
        const before = target()?.label;
        await dressLead(path);
        const now = target()?.label;
        // An intro for any outfit stays the same whoever shows it.
        if (shared) return '';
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
    setShared(on: boolean): void {
      if (on === shared || (!on && !target())) return slice.notify();
      shared = on;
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

    /** Camera moves for playing the routine, or null to leave the view alone. */
    playbackCamera(): RoutinePlayOptions['camera'] {
      if (!useCamera || (openId === null && camera.length === 0)) return null;
      deps.stopTurntable();
      return { keys: camera, center: center() };
    },

    setSlow(next: readonly SlowMoment[]): void {
      slow = next;
      edited();
    },
    /** Put earlier camera moves and dancers' skins back (undo), or move shots on the timeline. */
    setShotsAndCast(next: { camera: readonly IntroCameraKey[]; cast: readonly (string | null)[] }): void {
      camera = fillShots(next.camera);
      cast = [...next.cast];
      edited();
    },
    /** Add the current view as a shot at `at`, or at the start of the selected step (or of the intro). */
    addShot(at?: number, given?: Shot): void {
      const shot = given ?? deps.studio.viewAsShot(center());
      if (!shot) return;
      const t = at ?? stepStart(deps.routine.get(), deps.routine.selected() ?? 0);
      const there = camera.find((k) => k.t === t);
      camera = [...camera.filter((k) => k !== there), { ...there, t, ...shot }].sort((a, b) => a.t - b.t);
      edited();
    },
    /** Show what a shot looks like without adding it. */
    previewShot(shot: Shot): void {
      deps.stopTurntable();
      deps.studio.lookThrough([{ t: 0, ...shot }], 0, center());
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
      camera = camera.map((k, i) => (i === index ? { ...k, ...shot, yaw } : k));
      edited();
    },
    /** Save what is on stage: over the open intro, as a new one, or as the lead's outfit's own. */
    save(): Promise<boolean> {
      if (shared) {
        if (!hasMove()) return Promise.resolve(false);
        return run('saving', 'Saving…', async () => {
          const open = openIntro();
          const name = label.trim() || copyLabel('New intro', intros.map((i) => i.label));
          const id = open && !open.outfit ? open.id : newIntroId(name, intros.map((i) => i.id));
          await store(id, undefined, name);
          return `Saved ${label}. It works with any outfit.`;
        });
      }
      const to = readyTarget();
      if (!to) return Promise.resolve(false);
      return run('saving', 'Saving…', async () => {
        await store(to.existing?.id ?? newIntroId(to.label, intros.map((i) => i.id)), to.outfit, label.trim() || to.label);
        return to.inDailyDress ? `Saved for ${to.label}. Record it to see it in the game.` : `Saved for ${to.label}.`;
      });
    },

    /** Save what is on stage as another intro for any outfit, and leave the open one as it was saved. */
    saveCopy(): Promise<boolean> {
      if (!hasMove()) return Promise.resolve(false);
      return run('saving', 'Saving a copy…', async () => {
        const name = copyLabel(label.trim() || 'New intro', intros.map((i) => i.label));
        await store(newIntroId(name, intros.map((i) => i.id)), undefined, name);
        return `${label} is a new intro for any outfit. Change its name or who it is for, then Save.`;
      });
    },

    /** Take the open intro out of the saved ones. It stays on stage, so it can be saved again. */
    remove(): Promise<boolean> {
      const open = openIntro();
      if (!open) return Promise.resolve(false);
      return run('saving', `Deleting ${open.label}…`, async () => {
        await deps.api.deleteIntro(open.id);
        await loadLists();
        openId = null;
        dirty = true;
        return `${open.label} is deleted. It is still on stage: Save brings it back.`;
      });
    },

    /** Record the outfit's saved intro into the game. */
    record(): Promise<boolean> {
      const to = target();
      if (shared || !to?.existing || !to.inDailyDress || dirty) return Promise.resolve(false);
      return run('recording', `Recording ${to.label}… this takes a little while.`, async () => {
        await deps.api.recordIntro(to.outfit);
        return `${to.label} is recorded. In the game, type /dailyintro reload, then /dailyintro play.`;
      });
    },
  };
}

export type IntroStudioController = ReturnType<typeof createIntroStudioController>;

/**
 * "Intros" section of the dance studio (`#/studio`, dev server only): open a Daily Intro, put it
 * on another outfit, frame its camera shots, cast its backup dancers, then save and record it, or
 * open and export it as an .intro file. An animated PNG can be made from it, or given to an outfit.
 * The steps are edited in the Routine section. Everything it shows comes from
 * controllers/introStudioController.ts.
 */
import type { DailyIntro, IntroCameraKey, IntroClip, IntroOutfit } from '../domain/dailyIntro';
import { outfitSkinPath } from '../domain/dailyIntro';
import type { GroupDanceSettings } from '../domain/groupDance';
import { createCollapsibleSection, mountStudioSection } from './collapsibleSection';

/** What the panel needs from the controller (described by shape: ui can't import controllers). */
export type StudioIntrosApi = {
  getSnapshot: () => {
    intros: readonly DailyIntro[];
    outfits: readonly IntroOutfit[];
    fromFiles: readonly IntroOutfit[];
    librarySkins: readonly { path: string; label: string }[];
    openId: string | null;
    label: string;
    skinPath: string | null;
    camera: readonly IntroCameraKey[];
    useCamera: boolean;
    dancers: GroupDanceSettings;
    cast: readonly (string | null)[];
    target: { outfit: string; label: string; inDailyDress: boolean; hasClip: boolean; existing: DailyIntro | null } | null;
    clip: (IntroClip & { preview: Blob }) | null;
    dirty: boolean;
    busy: string | null;
    message: string;
    length: number;
  };
  subscribe: (listener: () => void) => () => void;
  open: (id: string) => Promise<boolean>;
  openFile: (file: Blob) => Promise<boolean>;
  exportFile: (as?: 'intro' | 'apng') => Promise<boolean>;
  closeClip: () => void;
  installClip: () => Promise<boolean>;
  saveClipFile: () => Promise<boolean>;
  wear: (path: string) => Promise<boolean>;
  setLabel: (label: string) => void;
  setUseCamera: (on: boolean) => void;
  setCast: (place: number, path: string | null) => void;
  play: () => void;
  addShot: () => void;
  lookAtShot: (index: number) => void;
  setShotFromView: (index: number) => void;
  setShotTime: (index: number, t: number) => void;
  removeShot: (index: number) => void;
  save: () => Promise<boolean>;
  record: () => Promise<boolean>;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

function button(text: string, title: string, onClick: () => void, className = 'studio-btn'): HTMLButtonElement {
  const b = el('button', className, text);
  b.type = 'button';
  b.title = title;
  if (className.includes('icon')) b.setAttribute('aria-label', title);
  b.addEventListener('click', onClick);
  return b;
}

function group(label: string, options: readonly HTMLOptionElement[]): HTMLOptGroupElement {
  const g = el('optgroup');
  g.label = label;
  g.append(...options);
  return g;
}

export function createStudioIntrosPanel(deps: { mount: HTMLElement | null; intros: StudioIntrosApi }) {
  const { intros } = deps;
  const section = createCollapsibleSection({
    id: 'intros',
    title: 'Intros',
    className: 'studio-intros',
    domId: 'studio-intros',
    summary: () => {
      const s = intros.getSnapshot();
      const open = s.intros.find((i) => i.id === s.openId);
      if (!open) return s.label ? `${s.label} (not saved)` : `${s.intros.length} saved`;
      return `${open.label}${s.dirty ? ' (changed)' : ''}`;
    },
  });

  function field(label: string, control: HTMLElement): HTMLElement {
    const row = el('label', 'studio-row studio-intros-field');
    row.append(el('span', 'studio-dancers-label', label), control);
    return row;
  }
  const select = (id: string) => {
    const s = el('select', 'studio-select');
    s.id = id;
    return s;
  };

  const openSel = select('studio-intro-open');
  openSel.addEventListener('change', () => openSel.value && void intros.open(openSel.value));
  const skinSel = select('studio-intro-skin');
  skinSel.addEventListener('change', () => skinSel.value && void intros.wear(skinSel.value));
  const nameInput = el('input', 'studio-input');
  nameInput.id = 'studio-intro-name';
  nameInput.maxLength = 80;
  nameInput.addEventListener('change', () => intros.setLabel(nameInput.value));

  const castSels = ['Backup 1', 'Backup 2'].map((label, place) => {
    const sel = select(`studio-intro-cast-${place + 1}`);
    sel.addEventListener('change', () => intros.setCast(place, sel.value || null));
    return { sel, row: field(label, sel) };
  });

  const cameraBox = el('input');
  cameraBox.type = 'checkbox';
  cameraBox.id = 'studio-intro-camera';
  cameraBox.addEventListener('change', () => intros.setUseCamera(cameraBox.checked));
  const cameraLabel = el('label', 'studio-check');
  cameraLabel.append(cameraBox, document.createTextNode(' Play camera shots'));
  const addShot = button('Add shot', 'Add the view you have now as a shot, at the start of the selected step', () => intros.addShot());
  addShot.id = 'studio-intro-add-shot';
  const cameraRow = el('div', 'studio-row');
  cameraRow.append(cameraLabel, addShot);
  const shotList = el('ol', 'studio-steps studio-shots');
  shotList.id = 'studio-intro-shots';

  const playBtn = button('▶ Play intro', 'Play it as it will be recorded', () => intros.play());
  playBtn.id = 'studio-intro-play';
  const saveBtn = button('Save', '', () => onSave());
  saveBtn.id = 'studio-intro-save';
  const recordBtn = button('Record for game', '', () => void intros.record());
  recordBtn.id = 'studio-intro-record';
  const filePicker = el('input');
  filePicker.type = 'file';
  filePicker.accept = '.intro,.png,.apng';
  filePicker.id = 'studio-intro-file';
  filePicker.hidden = true;
  filePicker.addEventListener('change', () => {
    const file = filePicker.files?.[0];
    // Cleared so picking the same file again still counts as a change.
    filePicker.value = '';
    if (file) void intros.openFile(file);
  });
  const openFileBtn = button('Open file…', 'Open an .intro file or an animated PNG from this computer', () => filePicker.click());
  openFileBtn.id = 'studio-intro-open-file';
  const exportBtn = button('Export file', 'Make an .intro file to keep or share', () => void intros.exportFile());
  exportBtn.id = 'studio-intro-export';
  const animateBtn = button('Export animated PNG', 'Make a picture that moves, to show anywhere or change in another tool', () => void intros.exportFile('apng'));
  animateBtn.id = 'studio-intro-export-png';
  const actions = el('div', 'studio-row studio-intros-actions');
  actions.append(playBtn, saveBtn, recordBtn, openFileBtn, exportBtn, animateBtn, filePicker);

  const clipBox = el('div', 'studio-clip-box');
  clipBox.id = 'studio-intro-clip';
  clipBox.setAttribute('role', 'group');
  clipBox.setAttribute('aria-label', 'Opened animation');
  const clipPicture = el('img', 'studio-clip-picture');
  const clipText = el('p', 'studio-hint');
  const installBtn = button('Put in game', '', () => onInstall());
  installBtn.id = 'studio-clip-install';
  const packBtn = button('Save .intro file', 'Make an .intro file with this animation and the dancer’s skin', () => void intros.saveClipFile());
  packBtn.id = 'studio-clip-pack';
  const closeClipBtn = button('Close', 'Put this animation away', () => intros.closeClip());
  closeClipBtn.id = 'studio-clip-close';
  const clipActions = el('div', 'studio-row studio-intros-actions');
  clipActions.append(installBtn, packBtn, closeClipBtn);
  clipBox.append(clipPicture, clipText, clipActions);
  const hint = el('p', 'studio-hint');
  hint.setAttribute('role', 'status');

  section.body.append(
    field('Open', openSel),
    field('Dancer', skinSel),
    field('Name', nameInput),
    ...castSels.map((c) => c.row),
    cameraRow,
    shotList,
    actions,
    clipBox,
    hint
  );
  mountStudioSection(deps.mount, section.root);

  /** Saving over another outfit's own intro asks once more; any change takes the question back. */
  let confirming = false;
  function onSave(): void {
    const { target, openId } = intros.getSnapshot();
    if (target?.existing && target.existing.id !== openId && !confirming) {
      confirming = true;
      render();
      return;
    }
    confirming = false;
    void intros.save();
  }

  /** Taking the place of a clip in the game asks once more, like saving over an intro. */
  let confirmingInstall = false;
  function onInstall(): void {
    if (intros.getSnapshot().target?.hasClip && !confirmingInstall) {
      confirmingInstall = true;
      render();
      return;
    }
    confirmingInstall = false;
    void intros.installClip();
  }

  let shownPreview: Blob | null = null;
  function renderClip(s: ReturnType<StudioIntrosApi['getSnapshot']>): void {
    const { clip, target } = s;
    clipBox.hidden = !clip;
    if ((clip?.preview ?? null) !== shownPreview) {
      if (shownPreview) URL.revokeObjectURL(clipPicture.src);
      shownPreview = clip?.preview ?? null;
      if (shownPreview) clipPicture.src = URL.createObjectURL(shownPreview);
      else clipPicture.removeAttribute('src');
    }
    if (!clip) return;
    clipPicture.alt = clip.label || 'The opened animation';
    const seconds = Math.round((clip.frameCount / clip.fps) * 10) / 10;
    clipText.textContent = `${clip.label ? `${clip.label}: ` : ''}${seconds}s, ${clip.width} x ${clip.height}, ${clip.fps} frames a second. It has no steps to edit, but the game can play it.`;
    const busy = s.busy !== null;
    installBtn.disabled = busy || !target?.inDailyDress;
    installBtn.textContent = !target ? 'Put in game' : confirmingInstall ? `Replace ${target.label}’s clip?` : `Put in game for ${target.label}`;
    installBtn.title = !target ? 'Pick a dancer first' : target.inDailyDress ? 'The clip it has now is kept aside' : 'Add this skin to Daily Dress first';
    packBtn.disabled = busy || !target;
    closeClipBtn.disabled = busy;
  }

  let listedFor = '';
  function renderLists(): void {
    const s = intros.getSnapshot();
    const key = JSON.stringify([s.intros.map((i) => [i.id, i.label, i.outfit]), s.outfits, s.fromFiles, s.librarySkins.length]);
    if (key === listedFor) return;
    listedFor = key;
    const introOption = (i: DailyIntro) => new Option(i.label, i.id);
    openSel.replaceChildren(
      new Option('Open an intro…', ''),
      group('Made for an outfit', s.intros.filter((i) => i.outfit).map(introOption)),
      group('For any outfit', s.intros.filter((i) => !i.outfit).map(introOption))
    );
    const fileSkins = s.fromFiles.map((o) => [o.label, outfitSkinPath(o.name)] as const);
    const skins = () => [
      group('Daily Dress', s.outfits.map((o) => new Option(o.label, outfitSkinPath(o.name)))),
      ...(fileSkins.length ? [group('From files', fileSkins.map(([label, path]) => new Option(label, path)))] : []),
      group('Library', s.librarySkins.map((o) => new Option(o.label, o.path))),
    ];
    skinSel.replaceChildren(new Option('Pick a skin…', ''), ...skins());
    for (const { sel } of castSels) sel.replaceChildren(new Option('Anyone', ''), ...skins());
  }

  function renderShots(camera: readonly IntroCameraKey[], length: number): void {
    shotList.hidden = camera.length === 0;
    shotList.replaceChildren(
      ...camera.map((key, i) => {
        const li = el('li', 'studio-step');
        const time = el('input', 'studio-input studio-input--num');
        time.type = 'number';
        time.min = '0';
        time.step = '0.1';
        time.value = String(key.t);
        time.title = `Shot ${i + 1} time (seconds)`;
        time.setAttribute('aria-label', time.title);
        time.addEventListener('change', () => intros.setShotTime(i, Number(time.value || NaN)));
        const look = button(`Shot ${i + 1}${key.t > length ? ' (after the end)' : ''}`, 'Look through this shot', () => intros.lookAtShot(i), 'studio-step-name');
        li.append(
          look,
          time,
          button('Use view', 'Change this shot to the view you have now', () => intros.setShotFromView(i)),
          button('✕', `Remove shot ${i + 1}`, () => intros.removeShot(i), 'studio-btn studio-btn--icon')
        );
        return li;
      })
    );
  }

  function render(): void {
    const s = intros.getSnapshot();
    renderLists();
    openSel.value = s.openId ?? '';
    skinSel.value = s.skinPath ?? '';
    if (document.activeElement !== nameInput) nameInput.value = s.label;
    nameInput.placeholder = s.target?.label ?? 'Name';
    castSels.forEach(({ sel, row }, i) => {
      row.hidden = i >= s.dancers.count;
      sel.value = s.cast[i] ?? '';
    });
    cameraBox.checked = s.useCamera;
    renderShots(s.camera, s.length);

    const busy = s.busy !== null;
    for (const control of [openSel, skinSel, saveBtn, playBtn, openFileBtn, exportBtn, animateBtn]) control.disabled = busy;
    playBtn.disabled ||= s.length === 0;
    saveBtn.disabled ||= !s.target || s.length === 0;
    exportBtn.disabled ||= !s.target || s.length === 0;
    animateBtn.disabled = exportBtn.disabled;
    renderClip(s);
    saveBtn.textContent = !s.target ? 'Save' : confirming ? `Replace ${s.target.label}’s intro?` : `Save for ${s.target.label}`;
    recordBtn.disabled = busy || s.dirty || !s.target?.existing || !s.target.inDailyDress;
    recordBtn.title =
      s.target && !s.target.inDailyDress
        ? 'Add this skin to Daily Dress first'
        : s.dirty || !s.target?.existing
          ? 'Save it first'
          : 'Record this intro into the game';
    hint.textContent =
      s.message ||
      (s.openId ? 'Change its steps in Routine and its group in Dancers. Move the camera, then Add shot or Use view.' : 'Open an intro to change it, or give it to another outfit.');
    section.refresh();
  }

  intros.subscribe(() => {
    confirming = false;
    confirmingInstall = false;
    render();
  });
  render();
  return { render };
}

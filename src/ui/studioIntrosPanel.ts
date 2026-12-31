/**
 * "Intros" section of the dance studio (`#/studio`, dev server only): open a Daily Intro, put it
 * on another outfit, frame its camera shots, cast its backup dancers, then save and record it.
 * The steps are edited in the Routine section. Everything it shows comes from
 * controllers/introStudioController.ts.
 */
import type { DailyIntro, IntroCameraKey, IntroOutfit } from '../domain/dailyIntro';
import { outfitSkinPath } from '../domain/dailyIntro';
import type { GroupDanceSettings } from '../domain/groupDance';
import { createCollapsibleSection, mountStudioSection } from './collapsibleSection';

/** What the panel needs from the controller (described by shape: ui can't import controllers). */
export type StudioIntrosApi = {
  getSnapshot: () => {
    intros: readonly DailyIntro[];
    outfits: readonly IntroOutfit[];
    librarySkins: readonly { path: string; label: string }[];
    openId: string | null;
    label: string;
    skinPath: string | null;
    camera: readonly IntroCameraKey[];
    useCamera: boolean;
    dancers: GroupDanceSettings;
    cast: readonly (string | null)[];
    target: { outfit: string; label: string; inDailyDress: boolean; existing: DailyIntro | null } | null;
    dirty: boolean;
    busy: string | null;
    message: string;
    length: number;
  };
  subscribe: (listener: () => void) => () => void;
  open: (id: string) => Promise<boolean>;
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
      return open ? `${open.label}${s.dirty ? ' (changed)' : ''}` : `${s.intros.length} saved`;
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
  const actions = el('div', 'studio-row studio-intros-actions');
  actions.append(playBtn, saveBtn, recordBtn);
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

  let listedFor = '';
  function renderLists(): void {
    const s = intros.getSnapshot();
    const key = JSON.stringify([s.intros.map((i) => [i.id, i.label, i.outfit]), s.outfits, s.librarySkins.length]);
    if (key === listedFor) return;
    listedFor = key;
    const introOption = (i: DailyIntro) => new Option(i.label, i.id);
    openSel.replaceChildren(
      new Option('Open an intro…', ''),
      group('Made for an outfit', s.intros.filter((i) => i.outfit).map(introOption)),
      group('For any outfit', s.intros.filter((i) => !i.outfit).map(introOption))
    );
    const skins = () => [
      group('Daily Dress', s.outfits.map((o) => new Option(o.label, outfitSkinPath(o.name)))),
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
    for (const control of [openSel, skinSel, saveBtn, playBtn]) control.disabled = busy;
    playBtn.disabled ||= s.length === 0;
    saveBtn.disabled ||= !s.target || s.length === 0;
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
    render();
  });
  render();
  return { render };
}

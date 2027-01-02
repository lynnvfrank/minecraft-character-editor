/**
 * "Intros" section of the dance studio (`#/studio`, dev server only): start or open a Daily Intro,
 * name it, choose who it is for, save it or a copy, frame its camera shots, cast its backup dancers, record it, or
 * open and export it as an .intro file. An animated PNG can be made from it, or given to an outfit.
 * The steps are edited in the Moves section. Everything it shows comes from
 * controllers/introStudioController.ts.
 */
import type { DailyIntro, IntroCameraKey, IntroClip, IntroOutfit } from '../domain/dailyIntro';
import { outfitSkinPath } from '../domain/dailyIntro';
import { INTRO_STYLES } from '../domain/introStyles';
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
    shared: boolean;
    replaces: DailyIntro | null;
    target: { outfit: string; label: string; inDailyDress: boolean; hasClip: boolean; existing: DailyIntro | null } | null;
    clip: (IntroClip & { preview: Blob }) | null;
    dirty: boolean;
    busy: string | null;
    message: string;
    length: number;
  };
  subscribe: (listener: () => void) => () => void;
  open: (id: string) => Promise<boolean>;
  startNew: (styleId?: string) => Promise<boolean>;
  openFile: (file: Blob) => Promise<boolean>;
  exportFile: (as?: 'intro' | 'apng') => Promise<boolean>;
  closeClip: () => void;
  installClip: () => Promise<boolean>;
  saveClipFile: () => Promise<boolean>;
  wear: (path: string) => Promise<boolean>;
  setLabel: (label: string) => void;
  setShared: (on: boolean) => void;
  setCast: (place: number, path: string | null) => void;
  save: () => Promise<boolean>;
  saveCopy: () => Promise<boolean>;
  remove: () => Promise<boolean>;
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

export function createStudioIntrosPanel(deps: { mount: HTMLElement | null; castMount: HTMLElement | null; intros: StudioIntrosApi; play: () => void }) {
  const { intros } = deps;
  const section = createCollapsibleSection({
    id: 'intros',
    title: 'Your intro',
    className: 'studio-intros',
    domId: 'studio-intros',
    summary: () => {
      const s = intros.getSnapshot();
      const open = s.intros.find((i) => i.id === s.openId);
      if (!open) return s.dirty || s.length ? `${s.label || 'New intro'} (not saved)` : `${s.intros.length} saved`;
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
  openSel.addEventListener('change', () => {
    const id = openSel.value;
    openSel.value = intros.getSnapshot().openId ?? '';
    if (id) leave(() => void intros.open(id));
  });
  const newBtn = button('＋ New intro', 'Start empty, or from a ready-made introduction', () => showStyles(styleBox.hidden));
  newBtn.id = 'studio-intro-new';
  const styleBox = el('div', 'studio-intro-styles');
  styleBox.id = 'studio-intro-styles';
  styleBox.setAttribute('role', 'group');
  styleBox.setAttribute('aria-label', 'Start from');
  function showStyles(show: boolean): void {
    styleBox.hidden = !show;
    newBtn.setAttribute('aria-expanded', String(show));
  }
  const styleBtn = (icon: string, label: string, hint: string, go: () => Promise<unknown>) => {
    const b = button('', hint, () => {
      leave(() => {
        showStyles(false);
        void go();
      });
    }, 'studio-btn studio-intro-style');
    b.append(el('span', 'studio-intro-style-icon', icon), el('strong', '', label), el('span', 'studio-intro-style-hint', hint));
    return b;
  };
  styleBox.append(
    styleBtn('＋', 'Empty', 'No moves yet: make it all yourself', () => intros.startNew().then((ok) => ok && nameInput.select())),
    ...INTRO_STYLES.map((s) => styleBtn(s.icon, s.label, s.hint, () => intros.startNew(s.id).then((ok) => ok && deps.play())))
  );
  showStyles(false);
  const forSel = select('studio-intro-for');
  forSel.addEventListener('change', () => intros.setShared(forSel.value === 'any'));
  const skinSel = select('studio-intro-skin');
  skinSel.addEventListener('change', () => skinSel.value && void intros.wear(skinSel.value));
  const nameInput = el('input', 'studio-input');
  nameInput.id = 'studio-intro-name';
  nameInput.maxLength = 80;
  nameInput.addEventListener('input', () => intros.setLabel(nameInput.value));

  const castSels = ['Backup 1', 'Backup 2'].map((label, place) => {
    const sel = select(`studio-intro-cast-${place + 1}`);
    sel.addEventListener('change', () => intros.setCast(place, sel.value || null));
    return { sel, row: field(label, sel) };
  });

  const saveBtn = button('Save', '', () => onSave());
  saveBtn.id = 'studio-intro-save';
  saveBtn.classList.add('studio-btn--save');
  const copyBtn = button('Save a copy', 'Keep this as another intro and leave the one you opened as it was', () => void intros.saveCopy());
  copyBtn.id = 'studio-intro-copy';
  const deleteBtn = button('Delete', 'Take this intro out of the saved ones', () => {
    const s = intros.getSnapshot();
    const open = s.intros.find((i) => i.id === s.openId);
    if (open) ask(`Delete ${open.label}?`, 'Delete', () => void intros.remove());
  });
  deleteBtn.id = 'studio-intro-delete';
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
    if (file) leave(() => void intros.openFile(file));
  });
  const openFileBtn = button('Open file…', 'Open an .intro file or an animated PNG from this computer', () => filePicker.click());
  openFileBtn.id = 'studio-intro-open-file';
  const exportBtn = button('Export file', 'Make an .intro file to keep or share', () => void intros.exportFile());
  exportBtn.id = 'studio-intro-export';
  const animateBtn = button('Export animated PNG', 'Make a picture that moves, to show anywhere or change in another tool', () => void intros.exportFile('apng'));
  animateBtn.id = 'studio-intro-export-png';
  const row = (...controls: HTMLElement[]) => {
    const r = el('div', 'studio-row studio-intros-actions');
    r.append(...controls);
    return r;
  };
  const files = el('details', 'studio-more');
  files.append(el('summary', '', 'Files and sharing'), row(openFileBtn, exportBtn, animateBtn, filePicker));

  const askBox = el('div', 'studio-intros-ask');
  askBox.id = 'studio-intro-ask';
  askBox.setAttribute('role', 'alertdialog');
  askBox.hidden = true;
  /** One question at a time; changing anything takes it back. */
  function ask(question: string, yes: string, go: () => void): void {
    const text = el('p', 'studio-intros-question', question);
    askBox.setAttribute('aria-label', question);
    const no = button('Keep editing', 'Change nothing', () => (askBox.hidden = true));
    askBox.replaceChildren(
      text,
      row(
        button(yes, question, () => {
          askBox.hidden = true;
          go();
        }),
        no
      )
    );
    askBox.hidden = false;
    no.focus();
    askBox.scrollIntoView({ block: 'nearest' });
  }
  /** Put something else on stage, asking first when there are changes that would be lost. */
  function leave(go: () => void): void {
    const s = intros.getSnapshot();
    if (!s.dirty || s.length === 0) return go();
    ask(`${s.label || 'This intro'} has changes you haven’t saved.`, 'Lose them', go);
  }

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
    row(newBtn),
    styleBox,
    field('Open', openSel),
    field('Name', nameInput),
    field('Dancer', skinSel),
    field('For', forSel),
    row(saveBtn, copyBtn, deleteBtn),
    askBox,
    hint,
    row(recordBtn),
    files,
    clipBox
  );
  mountStudioSection(deps.mount, section.root);
  // Who the backup dancers are goes with the rest about them.
  deps.castMount?.firstElementChild?.after(...castSels.map((c) => c.row));

  function onSave(): void {
    const { replaces, target } = intros.getSnapshot();
    if (replaces) ask(`${target?.label} already has an intro, ${replaces.label}.`, 'Replace it', () => void intros.save());
    else void intros.save();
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
    skinSel.replaceChildren(new Option('Who you see now', ''), ...skins());
    for (const { sel } of castSels) sel.replaceChildren(new Option('Anyone', ''), ...skins());
  }

  function render(): void {
    const s = intros.getSnapshot();
    renderLists();
    openSel.value = s.openId ?? '';
    skinSel.value = s.skinPath ?? '';
    if (document.activeElement !== nameInput) nameInput.value = s.label;
    nameInput.placeholder = s.shared ? 'Give it a name' : (s.target?.label ?? 'Name');
    forSel.replaceChildren(new Option('Any outfit', 'any'), new Option(s.target ? `Only ${s.target.label}` : 'Only one outfit (pick a dancer first)', 'one'));
    forSel.options[1]!.disabled = !s.target;
    forSel.value = s.shared ? 'any' : 'one';
    castSels.forEach(({ sel, row }, i) => {
      row.hidden = i >= s.dancers.count;
      sel.value = s.cast[i] ?? '';
    });

    const busy = s.busy !== null;
    for (const control of [newBtn, ...styleBox.querySelectorAll('button'), openSel, skinSel, forSel, saveBtn, copyBtn, deleteBtn, openFileBtn, exportBtn, animateBtn]) control.disabled = busy;
    const open = s.intros.find((i) => i.id === s.openId);
    saveBtn.disabled ||= s.length === 0;
    saveBtn.textContent = open && !s.dirty ? 'Saved' : 'Save';
    saveBtn.title = s.length === 0 ? 'Add a move first' : s.shared ? 'Save it for any outfit' : `Save it for ${s.target?.label}`;
    copyBtn.disabled ||= !open || s.length === 0;
    deleteBtn.disabled ||= !open;
    exportBtn.disabled ||= !s.target || s.length === 0;
    animateBtn.disabled = exportBtn.disabled;
    renderClip(s);
    recordBtn.disabled = busy || s.shared || s.dirty || !s.target?.existing || !s.target.inDailyDress;
    recordBtn.title = s.shared
      ? 'The game plays an intro for one outfit: choose it under For, then Save'
      : s.target && !s.target.inDailyDress
        ? 'Add this skin to Daily Dress first'
        : s.dirty || !s.target?.existing
          ? 'Save it first'
          : 'Record this intro into the game';
    hint.textContent = s.message;
    section.refresh();
  }

  intros.subscribe(() => {
    askBox.hidden = true;
    confirmingInstall = false;
    render();
  });
  render();
  return { render };
}

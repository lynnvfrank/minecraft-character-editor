/**
 * Skin check (#/skins/NAME): go through the wardrobe skins one at a time in the 2D or 3D tab,
 * fix the parts that were guessed for each, and mark it checked. Fixes are saved with the skin
 * when moving on, so each wardrobe item ports onto a Me correctly.
 */
import { createEl } from './dom';
import { getPartsCheck, onPartsCheckChanged } from './skinPartsSection';
import { fetchLibraryTagStatus, type LibraryTagStatus } from './skinTagStore';
import { creatorModeSlice, creatorSkinLoadSlice } from '../state/creatorSlices';
import type { DisposableScope } from './lifecycle';
import { isSkinCheckHash, librarySkinName, skinCheckHash, skinNameFromHash } from '../domain/skinCheckRoute';

export interface SkinCheckDeps {
  getSkinPath: () => string | null;
  loadSkinFromPath: (path: string) => Promise<void>;
  /** Open the Wardrobe wearing this skin as the outfit (the worn Me's locked parts on top). */
  tryOnMe: (path: string) => void;
}

interface SkinEntry {
  path: string;
  label: string;
}

export function isSkinCheckRoute(): boolean {
  return isSkinCheckHash(location.hash);
}

/** The next skin after `from` (wrapping) that isn't checked; null when all are. */
export function nextUnchecked(skins: readonly { path: string }[], status: LibraryTagStatus, from: number): number | null {
  for (let step = 1; step <= skins.length; step++) {
    const i = (from + step) % skins.length;
    if (!status[skins[i]!.path]?.checked) return i;
  }
  return null;
}

export function buildSkinCheckPanel(scope: DisposableScope, deps: SkinCheckDeps): void {
  const count = createEl('span', { className: 'creator-skin-check-count' });
  const name = createEl('div', { className: 'creator-skin-check-name' });
  const prevBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: 'Previous skin (Page Up)', 'aria-label': 'Previous skin' }, '‹');
  const nextBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: 'Next skin (Page Down)', 'aria-label': 'Next skin' }, '›');
  const checkBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn creator-skin-check-mark', 'aria-pressed': 'false' }, 'Mark checked');
  const todoBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: 'Go to the next skin nobody has checked yet' }, 'Next to check');
  const tryBtn = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: 'See this outfit on your worn Me in the Wardrobe' }, 'Try on me');
  const progress = createEl('p', { className: 'creator-style-hint creator-skin-check-progress' });
  const panel = createEl('div', { id: 'creator-skin-check-panel', className: 'creator-skin-check-panel', role: 'region', 'aria-label': 'Skin check', hidden: '' },
    createEl('div', { className: 'creator-layers-panel-title creator-panel-title' }, 'Skin check ', count),
    name,
    createEl('div', { className: 'creator-skin-check-row' }, prevBtn, checkBtn, nextBtn),
    createEl('div', { className: 'creator-skin-check-row' }, todoBtn, tryBtn),
    progress,
  );
  // Sits at the top of the Parts panel (shown in the 2D and 3D tabs), above the parts it checks.
  const partsPanel = document.getElementById('creator-parts-2d-panel');
  if (partsPanel) partsPanel.prepend(panel);
  else document.body.appendChild(panel);
  scope.track(() => panel.remove());

  let skins: SkinEntry[] = [];
  let status: LibraryTagStatus = {};
  let index = -1;
  let busy = false;

  const currentPath = () => (index >= 0 ? skins[index]?.path ?? null : null);
  const shown = () => isSkinCheckRoute() && (document.body.dataset.editMode === '2d' || document.body.dataset.editMode === '3d');

  const render = () => {
    panel.hidden = !isSkinCheckRoute();
    document.body.dataset.skinCheck = isSkinCheckRoute() ? 'on' : '';
    const path = currentPath();
    const entry = index >= 0 ? skins[index] : null;
    count.textContent = entry ? `${index + 1} of ${skins.length}` : '';
    name.textContent = entry?.label ?? (skins.length ? 'Opening…' : 'Loading the wardrobe…');
    name.title = path ?? '';
    const check = getPartsCheck();
    const ready = !!path && check?.skinPath === path;
    const checked = ready ? check!.checked : !!(path && status[path]?.checked);
    checkBtn.textContent = checked ? 'Checked ✓' : 'Mark checked';
    checkBtn.setAttribute('aria-pressed', String(checked));
    checkBtn.classList.toggle('creator-skin-check-done', checked);
    checkBtn.title = checked ? 'Someone checked these parts. Click to unmark.' : 'All parts look right: save them and mark this skin checked';
    checkBtn.disabled = !ready || busy;
    for (const b of [prevBtn, nextBtn, todoBtn]) b.disabled = busy || skins.length < 2;
    tryBtn.disabled = !path || busy;
    const done = skins.filter((s) => status[s.path]?.checked).length;
    progress.textContent = skins.length ? `${done} of ${skins.length} skins checked${ready && check!.hasEdits ? ' · your fixes save when you move on' : ''}` : '';
  };

  const open = async (i: number) => {
    const entry = skins[i];
    if (!entry || busy) return;
    busy = true;
    render();
    try {
      await getPartsCheck()?.saveIfEdited();
      index = i;
      const hash = skinCheckHash(entry.path);
      if (location.hash !== hash) history.replaceState(history.state, '', `${location.pathname}${location.search}${hash}`);
      if (deps.getSkinPath() !== entry.path) await deps.loadSkinFromPath(entry.path);
    } finally {
      busy = false;
      render();
    }
  };

  const step = (by: number) => {
    if (skins.length) void open((index + by + skins.length) % skins.length);
  };

  /** Open the skin the URL names, or the first one left to check. */
  const openFromHash = () => {
    const wanted = skinNameFromHash(location.hash);
    if (wanted == null || !skins.length) return render();
    const named = wanted ? skins.findIndex((s) => librarySkinName(s.path) === wanted) : -1;
    const i = named >= 0 ? named : nextUnchecked(skins, status, -1) ?? 0;
    if (i === index && deps.getSkinPath() === skins[i]!.path) return render();
    void open(i);
  };

  prevBtn.addEventListener('click', () => step(-1));
  nextBtn.addEventListener('click', () => step(1));
  todoBtn.addEventListener('click', () => {
    const i = nextUnchecked(skins, status, index);
    if (i != null) void open(i);
  });
  checkBtn.addEventListener('click', () => {
    const check = getPartsCheck();
    if (!check) return;
    busy = true;
    render();
    void check.setChecked(!check.checked).finally(() => {
      busy = false;
      render();
    });
  });
  tryBtn.addEventListener('click', () => {
    const path = currentPath();
    if (!path) return;
    void getPartsCheck()?.saveIfEdited().then(() => deps.tryOnMe(path));
  });

  scope.listen(document, 'keydown', (e) => {
    if (!shown() || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.key === 'PageDown') { e.preventDefault(); step(1); }
    if (e.key === 'PageUp') { e.preventDefault(); step(-1); }
  });
  scope.listen(window, 'hashchange', openFromHash);
  scope.track(creatorModeSlice.subscribe(render));
  scope.track(onPartsCheckChanged(() => {
    const check = getPartsCheck();
    if (check?.skinPath && librarySkinName(check.skinPath) != null) {
      status = { ...status, [check.skinPath]: { edited: status[check.skinPath]?.edited ?? false, checked: check.checked } };
    }
    render();
  }));
  // Picking a wardrobe skin some other way while checking: follow it.
  scope.track(creatorSkinLoadSlice.subscribe((detail) => {
    const path = detail.path;
    if (!isSkinCheckRoute() || busy || !path) return;
    const i = skins.findIndex((s) => s.path === path);
    if (i < 0 || i === index) return;
    index = i;
    history.replaceState(history.state, '', `${location.pathname}${location.search}${skinCheckHash(path)}`);
    render();
  }));

  render();
  void (async () => {
    try {
      const res = await fetch('/wardrobe/skins/index.json');
      const data = await res.json();
      skins = Array.isArray(data) ? data.filter((s): s is SkinEntry => s && typeof s.path === 'string' && librarySkinName(s.path) != null) : [];
    } catch {
      skins = [];
    }
    status = await fetchLibraryTagStatus();
    openFromHash();
  })();
}

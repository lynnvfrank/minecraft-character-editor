/**
 * Creator.Armor panel: dress the character in armor, trims, an elytra and a shield.
 *
 * One card per slot (accordion, like the Me tab). Each card's switch puts the piece on or takes
 * it off without forgetting the choice; the top card hides all armor at once. The outfit is saved
 * (armor/catalog.ts) and drawn on the 3D character by armor/armorModel.ts.
 */
import {
  ARMOR_BASE_URL,
  ARMOR_SLOTS,
  DYE_COLORS,
  DYE_IDS,
  ELYTRA,
  SLOT_PIECE,
  armorLoadoutSlice,
  displayName,
  getArmorLoadout,
  loadArmorManifest,
  previewArmorLoadout,
  updateArmorLoadout,
  type ArmorLoadout,
  type ArmorSlot,
  type AvailableManifest,
  type DyeId,
  type PieceLook,
} from '../armor/catalog';
import { creatorModeSlice } from '../state/creatorSlices';
import { EDIT_MODE_ARMOR } from './api';
import { createEl } from './dom';

export type ArmorSection = ArmorSlot | 'shield' | 'all';

const SLOT_TITLES: Record<ArmorSlot, string> = { head: 'Helmet', chest: 'Chestplate', legs: 'Leggings', feet: 'Boots' };

let openSection: ArmorSection | null = null;
const focusListeners = new Set<(section: ArmorSection | null) => void>();

/** The open card while the Armor tab is showing (the camera frames it), else null. */
export function getArmorFocus(): ArmorSection | null {
  return document.body.dataset.editMode === EDIT_MODE_ARMOR ? openSection : null;
}

export function onArmorFocusChanged(listener: (section: ArmorSection | null) => void): () => void {
  focusListeners.add(listener);
  return () => focusListeners.delete(listener);
}

function emitFocus(): void {
  const s = getArmorFocus();
  focusListeners.forEach((fn) => fn(s));
}

function icon(path: string | null | undefined, label: string): HTMLElement {
  if (!path) return createEl('span', { className: 'creator-armor-icon creator-armor-icon-empty', 'aria-hidden': 'true' });
  return createEl('img', { className: 'creator-armor-icon', src: ARMOR_BASE_URL + path, alt: '', title: label, draggable: 'false' });
}

type PickOption<T extends string> = { value: T; name: string; content: Node };

/**
 * A labeled row of pick buttons. The label shows the chosen name; hovering (or tabbing to) a
 * button shows its name there and tries it on the character until the pointer leaves, and a
 * click keeps it. `apply` makes the change on whichever outfit it is given.
 */
function pickField<T extends string>(
  title: string,
  options: PickOption<T>[],
  selected: T | null,
  apply: (l: ArmorLoadout, value: T) => void
): HTMLElement {
  const chosen = options.find((o) => o.value === selected)?.name ?? '';
  const valueEl = createEl('span', { className: 'creator-armor-field-value' }, chosen);
  const show = (name: string, previewing: boolean) => {
    valueEl.textContent = name;
    valueEl.classList.toggle('previewing', previewing);
  };
  const grid = createEl('div', { className: 'creator-armor-grid', role: 'radiogroup', 'aria-label': title });
  for (const opt of options) {
    const btn = createEl('button', {
      type: 'button',
      className: 'creator-armor-pick',
      role: 'radio',
      title: opt.name,
      'aria-label': opt.name,
      'aria-checked': String(opt.value === selected),
    }, opt.content);
    const tryOn = () => {
      show(opt.name, opt.value !== selected);
      previewArmorLoadout((l) => apply(l, opt.value));
    };
    btn.addEventListener('pointerenter', tryOn);
    btn.addEventListener('focus', tryOn);
    btn.addEventListener('click', () => updateArmorLoadout((l) => apply(l, opt.value)));
    grid.appendChild(btn);
  }
  const restore = () => {
    show(chosen, false);
    previewArmorLoadout(null);
  };
  grid.addEventListener('pointerleave', restore);
  grid.addEventListener('focusout', (e) => {
    if (!grid.contains(e.relatedTarget as Node | null)) restore();
  });
  return createEl('div', { className: 'creator-armor-field' },
    createEl('div', { className: 'creator-armor-field-label' }, title, valueEl),
    grid
  );
}

function dyeSwatch(hex: string): HTMLElement {
  const s = createEl('span', { className: 'creator-armor-dye', 'aria-hidden': 'true' });
  s.style.backgroundColor = hex;
  return s;
}

function noneMark(): HTMLElement {
  return createEl('span', { className: 'creator-armor-none', 'aria-hidden': 'true' }, '∅');
}

function labeled(title: string, ...body: Node[]): HTMLElement {
  return createEl('div', { className: 'creator-armor-field' },
    createEl('div', { className: 'creator-armor-field-label' }, title),
    ...body
  );
}

function checkRow(label: string, checked: boolean, onChange: (on: boolean) => void): HTMLElement {
  const box = createEl('input', { type: 'checkbox' });
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  return createEl('label', { className: 'creator-armor-check' }, box, label);
}

export function buildArmorPanel(): void {
  const host = document.getElementById('creator-upper-left-panels');
  if (!host) return;
  document.getElementById('creator-armor-panel')?.remove();
  const panel = createEl('div', { id: 'creator-armor-panel', className: 'creator-armor-panel creator-mode-panel-hidden', 'aria-label': 'Armor' });
  host.appendChild(panel);

  creatorModeSlice.subscribe((detail) => {
    if (detail.mode === EDIT_MODE_ARMOR || detail.previousMode === EDIT_MODE_ARMOR) emitFocus();
  });

  void loadArmorManifest().then((manifest) => {
    if (!manifest.available) {
      panel.appendChild(
        createEl('section', { className: 'creator-style-card' },
          createEl('span', { className: 'creator-layers-panel-title creator-panel-title' }, 'Armor'),
          createEl('p', { className: 'creator-style-intro' },
            'Armor uses the textures from your own Minecraft (1.21.2 or newer). Install it, or set MC_JAR to its .jar, then run npm run dev again.'
          )
        )
      );
      return;
    }
    const render = () => renderPanel(panel, manifest);
    render();
    armorLoadoutSlice.subscribe(render);
  });
}

function renderPanel(panel: HTMLElement, manifest: AvailableManifest): void {
  const loadout = getArmorLoadout();
  const scroll = panel.scrollTop;
  panel.replaceChildren();

  const card = (key: ArmorSection, title: string, worn: HTMLInputElement | null, headerIcon: HTMLElement | null, ...body: Node[]) => {
    const header = createEl('div', { className: 'creator-style-card-header', role: 'button', tabindex: '0', 'aria-expanded': String(openSection === key) },
      ...(worn ? [worn] : []),
      createEl('span', { className: 'creator-layers-panel-title creator-panel-title creator-style-card-title' }, title),
      ...(headerIcon ? [headerIcon] : []),
      createEl('span', { className: 'creator-style-card-caret', 'aria-hidden': 'true' }, '▸')
    );
    const el = createEl('section', { className: `creator-style-card${openSection === key ? ' open' : ''}`, 'data-section': key, 'aria-label': title },
      header,
      createEl('div', { className: 'creator-style-card-body' }, ...body)
    );
    worn?.addEventListener('click', (e) => e.stopPropagation());
    const toggleOpen = () => {
      openSection = openSection === key ? null : key;
      renderPanel(panel, manifest);
      emitFocus();
    };
    header.addEventListener('click', toggleOpen);
    header.addEventListener('keydown', (e) => {
      if (e.target !== header) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleOpen();
      }
    });
    return el;
  };

  const wornSwitch = (label: string, on: boolean, set: (on: boolean) => void) => {
    const box = createEl('input', { type: 'checkbox', 'aria-label': label, title: on ? 'Take it off' : 'Put it on' });
    box.checked = on;
    box.addEventListener('change', () => updateArmorLoadout(() => set(box.checked)));
    return box;
  };

  const fullSetMaterials = manifest.materials.filter((m) => m.pieces.length === 4);
  const allOn = ARMOR_SLOTS.every((s) => loadout[s].on);
  panel.appendChild(
    card('all', 'Armor', wornSwitch('Show armor', loadout.show, (on) => (loadout.show = on)), null,
      createEl('p', { className: 'creator-style-intro' }, 'Try on armor the way it looks in game. The switch hides all of it; each piece has its own switch too.'),
      pickField('Full set', fullSetMaterials.map((m) => ({ value: m.id, name: displayName(m.id), content: icon(m.icons.chestplate, displayName(m.id)) })),
        ARMOR_SLOTS.every((s) => loadout[s].material === loadout.head.material) ? loadout.head.material : null,
        (l, id) => {
          l.show = true;
          for (const s of ARMOR_SLOTS) {
            l[s].material = id;
            l[s].on = true;
          }
        }
      ),
      createEl('div', { className: 'creator-armor-actions' },
        actionButton(allOn ? 'Take all off' : 'Put all on', () => updateArmorLoadout((l) => {
          for (const s of ARMOR_SLOTS) l[s].on = !allOn;
          if (!allOn) l.show = true;
        })),
        actionButton('Same trim everywhere', () => updateArmorLoadout((l) => {
          const source = ARMOR_SLOTS.map((s) => l[s].trim).find((t) => t) ?? null;
          for (const s of ARMOR_SLOTS) if (l[s].material !== ELYTRA) l[s].trim = source ? { ...source } : null;
        }), 'Copy the first trim you picked onto every piece')
      ),
      createEl('p', { className: 'creator-style-hint' }, `Textures from your Minecraft ${manifest.source.replace(/\.jar$/, '')}.`)
    )
  );

  for (const slot of ARMOR_SLOTS) panel.appendChild(slotCard(slot));
  panel.appendChild(shieldCard());
  panel.scrollTop = scroll;

  function slotCard(slot: ArmorSlot): HTMLElement {
    const look = loadout[slot];
    const piece = SLOT_PIECE[slot];
    const isElytra = slot === 'chest' && look.material === ELYTRA;
    const materials = manifest.materials.filter((m) => m.pieces.includes(piece));
    const options: PickOption<string>[] = materials.map((m) => ({ value: m.id, name: displayName(m.id), content: icon(m.icons[piece], displayName(m.id)) }));
    if (slot === 'chest' && manifest.elytra) options.push({ value: ELYTRA, name: 'Elytra', content: icon(manifest.elytra.icon, 'Elytra') });
    const current = isElytra ? manifest.elytra?.icon : materials.find((m) => m.id === look.material)?.icons[piece];
    /** Change this piece (and make sure it is worn and shown) on outfit `l`. */
    const change = (l: ArmorLoadout, edit: (p: PieceLook) => void) => {
      edit(l[slot]);
      l[slot].on = true;
      l.show = true;
    };
    const set = (edit: (p: PieceLook) => void) => updateArmorLoadout((l) => change(l, edit));

    const body: Node[] = [
      pickField(slot === 'chest' ? 'Chestplate or elytra' : SLOT_TITLES[slot], options, look.material, (l, id) => change(l, (p) => (p.material = id))),
    ];
    const mat = manifest.materials.find((m) => m.id === look.material);
    const dyeLayer = mat?.humanoid.find((l) => l.dye);
    if (dyeLayer) {
      const color = createEl('input', { type: 'color', title: 'Leather color' });
      color.value = look.dye ?? dyeLayer.dye!;
      color.addEventListener('change', () => set((p) => (p.dye = color.value)));
      const reset = actionButton('Undyed', () => set((p) => (p.dye = null)));
      body.push(labeled('Dye', createEl('div', { className: 'creator-style-row' }, color, reset)));
    }
    if (!isElytra) body.push(trimFields(look, change));
    body.push(checkRow('Enchanted (glint)', look.glint, (on) => set((p) => (p.glint = on))));

    const title = isElytra ? 'Elytra' : SLOT_TITLES[slot];
    return card(slot, title, wornSwitch(`Wear ${title.toLowerCase()}`, look.on, (on) => (loadout[slot].on = on)), icon(current, title), ...body);
  }

  function trimFields(look: PieceLook, change: (l: ArmorLoadout, edit: (p: PieceLook) => void) => void): HTMLElement {
    const patterns: PickOption<string>[] = [{ value: '', name: 'No trim', content: noneMark() }].concat(
      manifest.trimPatterns.map((p) => ({ value: p.id, name: displayName(p.id), content: icon(p.icon, displayName(p.id)) }))
    );
    const fields = createEl('div', { className: 'creator-armor-fieldset' },
      pickField('Trim', patterns, look.trim?.pattern ?? '', (l, id) => change(l, (p) => {
        p.trim = id ? { pattern: id, material: p.trim?.material ?? manifest.trimMaterials[0]?.id ?? 'iron' } : null;
      }))
    );
    if (look.trim) {
      fields.appendChild(
        pickField('Trim color', manifest.trimMaterials.map((m) => ({ value: m.id, name: displayName(m.id), content: icon(m.icon, displayName(m.id)) })),
          look.trim.material,
          (l, id) => change(l, (p) => { if (p.trim) p.trim.material = id; })
        )
      );
    }
    return fields;
  }

  function shieldCard(): HTMLElement {
    const s = loadout.shield;
    const change = (l: ArmorLoadout, edit: (sh: ArmorLoadout['shield']) => void) => {
      edit(l.shield);
      l.shield.on = true;
      l.show = true;
    };
    const set = (edit: (sh: ArmorLoadout['shield']) => void) => updateArmorLoadout((l) => change(l, edit));
    const dyeOptions = (none: string | null): PickOption<DyeId | ''>[] => [
      ...(none ? [{ value: '' as const, name: none, content: noneMark() }] : []),
      ...DYE_IDS.map((d) => ({ value: d, name: displayName(d), content: dyeSwatch(DYE_COLORS[d]) })),
    ];
    const body: Node[] = [
      pickField('Banner', dyeOptions('Plain wood'), s.base ?? '', (l, d) => change(l, (sh) => (sh.base = d || null))),
    ];
    if (s.base) {
      const select = createEl('select', { className: 'creator-armor-select', 'aria-label': 'Banner pattern' },
        createEl('option', { value: '' }, 'No pattern'),
        ...manifest.shieldPatterns.map((p) => createEl('option', { value: p }, displayName(p)))
      );
      select.value = s.pattern ?? '';
      select.addEventListener('change', () => set((sh) => (sh.pattern = select.value || null)));
      body.push(labeled('Pattern', select));
      if (s.pattern) {
        body.push(pickField('Pattern color', dyeOptions(null), s.patternColor, (l, d) => change(l, (sh) => (sh.patternColor = d as DyeId))));
      }
    }
    body.push(checkRow('Enchanted (glint)', s.glint, (on) => set((sh) => (sh.glint = on))));
    return card('shield', 'Shield', wornSwitch('Hold shield', s.on, (on) => (loadout.shield.on = on)), null, ...body);
  }
}

function actionButton(label: string, onClick: () => void, title?: string): HTMLButtonElement {
  const b = createEl('button', { type: 'button', className: 'creator-tools-panel-btn', title: title ?? label }, label);
  b.addEventListener('click', onClick);
  return b;
}

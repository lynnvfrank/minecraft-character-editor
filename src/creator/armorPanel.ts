/**
 * Creator.Armor panels, laid out like the Wardrobe. "Wear armor" puts the selected character's
 * armor on (off until asked for, per character). Below it the left panel lists the slots (whole set,
 * helmet, chestplate, leggings, boots, shield), each with a switch that puts the piece on or takes
 * it off without forgetting the choice. The right column shows the choices for the selected slot,
 * one box each (type, dye, trim, trim color, glint). The outfit is saved (armor/catalog.ts) and
 * drawn on the 3D character by armor/armorModel.ts.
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
  getArmorLook,
  loadArmorManifest,
  previewArmorLoadout,
  previewArmorLook,
  setArmorLook,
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

let selectedSection: ArmorSection = 'all';
const focusListeners = new Set<(section: ArmorSection | null) => void>();

/** The selected slot while the Armor tab is showing (the camera frames it), else null. */
export function getArmorFocus(): ArmorSection | null {
  return document.body.dataset.editMode === EDIT_MODE_ARMOR ? selectedSection : null;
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

/** A right-column box, styled like the Wardrobe's library panels. */
function box(title: string | (string | Node)[], ...body: Node[]): HTMLElement {
  return createEl('div', { className: 'creator-armor-box' },
    createEl('div', { className: 'creator-wardrobe-library-header creator-armor-box-header' }, ...(typeof title === 'string' ? [title] : title)),
    ...body
  );
}

type PickOption<T extends string> = { value: T; name: string; content: Node };

/** What trying on (null: stop trying) and keeping a choice do. */
type PickActions<T extends string> = { preview: (value: T | null) => void; keep: (value: T) => void };

function onLoadout<T extends string>(apply: (l: ArmorLoadout, value: T) => void): PickActions<T> {
  return {
    preview: (value) => previewArmorLoadout(value === null ? null : (l) => apply(l, value)),
    keep: (value) => updateArmorLoadout((l) => apply(l, value)),
  };
}

/**
 * A box of pick buttons. The header shows the chosen name; hovering (or tabbing to) a button
 * shows its name there and tries it on the character until the pointer leaves, and a click keeps
 * it. `actions` is how to change the outfit it is given, or what to do for a choice that isn't part of one.
 */
function pickBox<T extends string>(
  title: string,
  options: PickOption<T>[],
  selected: T | null,
  actions: ((l: ArmorLoadout, value: T) => void) | PickActions<T>
): HTMLElement {
  const { preview, keep } = typeof actions === 'function' ? onLoadout(actions) : actions;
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
      preview(opt.value);
    };
    btn.addEventListener('pointerenter', tryOn);
    btn.addEventListener('focus', tryOn);
    btn.addEventListener('click', () => keep(opt.value));
    grid.appendChild(btn);
  }
  const restore = () => {
    show(chosen, false);
    preview(null);
  };
  grid.addEventListener('pointerleave', restore);
  grid.addEventListener('focusout', (e) => {
    if (!grid.contains(e.relatedTarget as Node | null)) restore();
  });
  return box([title, valueEl], grid);
}

function dyeSwatch(hex: string): HTMLElement {
  const s = createEl('span', { className: 'creator-armor-dye', 'aria-hidden': 'true' });
  s.style.backgroundColor = hex;
  return s;
}

function noneMark(): HTMLElement {
  return createEl('span', { className: 'creator-armor-none', 'aria-hidden': 'true' }, '∅');
}

function checkRow(label: string, checked: boolean, onChange: (on: boolean) => void): HTMLElement {
  const input = createEl('input', { type: 'checkbox' });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return createEl('label', { className: 'creator-armor-check' }, input, label);
}

export function buildArmorPanel(): void {
  const host = document.getElementById('creator-upper-left-panels');
  const rightHost = document.getElementById('creator-upper-right-panels-root')?.parentElement;
  if (!host || !rightHost) return;
  document.getElementById('creator-armor-panel')?.remove();
  document.getElementById('creator-armor-choices')?.remove();
  const panel = createEl('div', { id: 'creator-armor-panel', className: 'creator-wardrobe-parts-panel creator-wardrobe-parts-panel-tree creator-armor-panel creator-mode-panel-hidden', 'aria-label': 'Armor' });
  const choices = createEl('div', { id: 'creator-armor-choices', className: 'creator-armor-choices creator-mode-panel-hidden', 'aria-label': 'Armor choices' });
  host.appendChild(panel);
  rightHost.appendChild(choices);

  creatorModeSlice.subscribe((detail) => {
    if (detail.mode === EDIT_MODE_ARMOR || detail.previousMode === EDIT_MODE_ARMOR) emitFocus();
  });

  void loadArmorManifest().then((manifest) => {
    if (!manifest.available) {
      panel.append(
        createEl('div', { className: 'creator-wardrobe-library-header' }, 'Armor'),
        createEl('p', { className: 'creator-style-intro' },
          'Armor uses the textures from your own Minecraft (1.21.2 or newer). Install it, or set MC_JAR to its .jar, then run npm run dev again.'
        )
      );
      return;
    }
    const render = () => {
      renderSlots(panel, manifest, render);
      renderChoices(choices, manifest);
    };
    render();
    armorLoadoutSlice.subscribe(render);
  });
}

function currentIcon(manifest: AvailableManifest, loadout: ArmorLoadout, section: ArmorSection): string | null {
  if (section === 'all' || section === 'shield') return null;
  const look = loadout[section];
  if (section === 'chest' && look.material === ELYTRA) return manifest.elytra?.icon ?? null;
  return manifest.materials.find((m) => m.id === look.material)?.icons[SLOT_PIECE[section]] ?? null;
}

/**
 * Left panel: the slot list, laid out like the Wardrobe tree. "Full outfit" holds the four armor
 * slots (indented); the shield sits beside it. Each row's checkbox, inside the row, puts that piece
 * on or takes it off; clicking anywhere else on the row selects it.
 */
function renderSlots(panel: HTMLElement, manifest: AvailableManifest, rerender: () => void): void {
  const loadout = getArmorLoadout();
  panel.replaceChildren();

  const row = (section: ArmorSection, title: string, depth: number, on: boolean, setOn: ((l: ArmorLoadout, on: boolean) => void) | null, wornLabel: string) => {
    const worn = createEl('input', { type: 'checkbox', className: 'creator-armor-worn', 'aria-label': wornLabel, title: on ? 'Take it off' : 'Put it on' });
    worn.checked = on;
    worn.addEventListener('click', (e) => e.stopPropagation());
    worn.addEventListener('keydown', (e) => e.stopPropagation());
    worn.addEventListener('change', () => updateArmorLoadout((l) => setOn?.(l, worn.checked)));
    const selected = selectedSection === section;
    const iconPath = currentIcon(manifest, loadout, section);
    const pill = createEl('div', {
      className: `creator-wardrobe-parts-btn creator-armor-slot${selected ? ' active' : ''}${on && loadout.show ? '' : ' off'}`,
      role: 'button',
      tabindex: '0',
      title,
      'aria-pressed': String(selected),
    },
      ...(setOn ? [worn] : []),
      createEl('span', { className: 'creator-wardrobe-layer-label' }, title),
      ...(iconPath ? [createEl('span', { className: 'creator-wardrobe-layer-icons', 'aria-hidden': 'true' }, icon(iconPath, title))] : [])
    );
    const select = () => {
      if (selectedSection === section) return;
      selectedSection = section;
      rerender();
      emitFocus();
    };
    pill.addEventListener('click', select);
    pill.addEventListener('keydown', (e) => {
      if (e.target !== pill || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      select();
    });
    const r = createEl('div', { className: 'creator-wardrobe-layer-row' },
      createEl('span', { className: 'creator-wardrobe-layer-caret creator-wardrobe-layer-caret-placeholder', 'aria-hidden': 'true' }, ' '),
      pill
    );
    r.style.setProperty('--depth', String(depth));
    return r;
  };

  const wearRow = checkRow('Wear armor', loadout.show, (on) => updateArmorLoadout((l) => (l.show = on)));
  wearRow.classList.add('creator-armor-wear');
  wearRow.title = 'Put armor on this character, here and in the village';

  panel.append(
    createEl('div', { className: 'creator-layers-panel-title creator-panel-title' }, 'Armor'),
    wearRow,
    createEl('div', { className: 'creator-wardrobe-parts-tree', role: 'tree', 'aria-label': 'Armor pieces' },
      row('all', 'Full outfit', 0, true, null, ''),
      createEl('div', { className: 'creator-wardrobe-layer-children' },
        ...ARMOR_SLOTS.map((slot) => {
          const title = slot === 'chest' && loadout.chest.material === ELYTRA ? 'Elytra' : SLOT_TITLES[slot];
          return row(slot, title, 1, loadout[slot].on, (l, on) => {
            l[slot].on = on;
            if (on) l.show = true;
          }, `Wear ${title.toLowerCase()}`);
        })
      ),
      row('shield', 'Shield', 0, loadout.shield.on, (l, on) => {
        l.shield.on = on;
        if (on) l.show = true;
      }, 'Hold shield')
    )
  );
}

/** Right column: one box per choice for the selected slot. */
function renderChoices(choices: HTMLElement, manifest: AvailableManifest): void {
  const loadout = getArmorLoadout();
  const scroll = choices.scrollTop;
  const boxes = selectedSection === 'all' ? wholeSetBoxes() : selectedSection === 'shield' ? shieldBoxes() : slotBoxes(selectedSection);
  choices.replaceChildren(...boxes);
  choices.scrollTop = scroll;

  function wholeSetBoxes(): HTMLElement[] {
    const fullSetMaterials = manifest.materials.filter((m) => m.pieces.length === 4);
    return [
      ...styleBoxes(),
      pickBox('Full set', fullSetMaterials.map((m) => ({ value: m.id, name: displayName(m.id), content: icon(m.icons.chestplate, displayName(m.id)) })),
        ARMOR_SLOTS.every((s) => loadout[s].material === loadout.head.material) ? loadout.head.material : null,
        (l, id) => {
          l.show = true;
          for (const s of ARMOR_SLOTS) {
            l[s].material = id;
            l[s].on = true;
          }
        }
      ),
      ...wholeSetTrimBoxes(),
      box('Textures', createEl('p', { className: 'creator-style-hint' }, `From your Minecraft ${manifest.source.replace(/\.jar$/, '')}${manifest.iconPacks?.length ? `; icons from ${manifest.iconPacks.join(', ')}` : ''}.`)),
    ];
  }

  /** Armor style: the game's own textures or a resource pack's, for everyone. No box without packs. */
  function styleBoxes(): HTMLElement[] {
    const looks = manifest.looks ?? [];
    if (!looks.length) return [];
    const lookOf = (id: string) => looks.find((l) => l.id === id) ?? null;
    const gameIcon = manifest.materials.find((m) => m.id === 'iron')?.icons.chestplate;
    return [
      pickBox('Armor style',
        [
          { value: '', name: 'Minecraft', content: icon(gameIcon, 'Minecraft') },
          ...looks.map((l) => ({ value: l.id, name: l.name, content: icon(l.icon, l.name) })),
        ],
        getArmorLook()?.id ?? '',
        { preview: (id) => previewArmorLook(id === null ? undefined : lookOf(id)), keep: (id) => setArmorLook(lookOf(id)) }
      ),
    ];
  }

  /**
   * Trim and trim color for every armor piece at once (not an elytra). The header names the
   * shared choice when all pieces agree, and is blank when they differ.
   */
  function wholeSetTrimBoxes(): HTMLElement[] {
    const pieces = ARMOR_SLOTS.filter((s) => loadout[s].material !== ELYTRA);
    const same = <T,>(get: (p: PieceLook) => T) => {
      const values = pieces.map((s) => get(loadout[s]));
      return values.every((v) => v === values[0]) ? values[0] : undefined;
    };
    const sharedPattern = same((p) => p.trim?.pattern ?? '');
    const sharedColor = same((p) => p.trim?.material ?? null);
    const fallbackColor = pieces.map((s) => loadout[s].trim?.material).find(Boolean) ?? manifest.trimMaterials[0]?.id ?? 'iron';
    const everyPiece = (l: ArmorLoadout, edit: (p: PieceLook) => void) => {
      l.show = true;
      for (const s of ARMOR_SLOTS) {
        if (l[s].material === ELYTRA) continue;
        edit(l[s]);
        l[s].on = true;
      }
    };
    const patterns: PickOption<string>[] = [{ value: '', name: 'No trim', content: noneMark() }].concat(
      manifest.trimPatterns.map((p) => ({ value: p.id, name: displayName(p.id), content: icon(p.icon, displayName(p.id)) }))
    );
    const boxes = [
      pickBox('Trim on every piece', patterns, sharedPattern ?? null, (l, id) => everyPiece(l, (p) => {
        p.trim = id ? { pattern: id, material: sharedColor ?? fallbackColor } : null;
      })),
    ];
    if (pieces.some((s) => loadout[s].trim)) {
      boxes.push(
        pickBox('Trim color on every piece', manifest.trimMaterials.map((m) => ({ value: m.id, name: displayName(m.id), content: icon(m.icon, displayName(m.id)) })),
          sharedColor ?? null,
          (l, id) => everyPiece(l, (p) => { if (p.trim) p.trim.material = id; })
        )
      );
    }
    return boxes;
  }

  function slotBoxes(slot: ArmorSlot): HTMLElement[] {
    const look = loadout[slot];
    const piece = SLOT_PIECE[slot];
    const isElytra = slot === 'chest' && look.material === ELYTRA;
    const materials = manifest.materials.filter((m) => m.pieces.includes(piece));
    const options: PickOption<string>[] = materials.map((m) => ({ value: m.id, name: displayName(m.id), content: icon(m.icons[piece], displayName(m.id)) }));
    if (slot === 'chest' && manifest.elytra) options.push({ value: ELYTRA, name: 'Elytra', content: icon(manifest.elytra.icon, 'Elytra') });
    /** Change this piece (and make sure it is worn and shown) on outfit `l`. */
    const change = (l: ArmorLoadout, edit: (p: PieceLook) => void) => {
      edit(l[slot]);
      l[slot].on = true;
      l.show = true;
    };
    const set = (edit: (p: PieceLook) => void) => updateArmorLoadout((l) => change(l, edit));

    const boxes = [
      pickBox(slot === 'chest' ? 'Chestplate or elytra' : SLOT_TITLES[slot], options, look.material, (l, id) => change(l, (p) => (p.material = id))),
    ];
    const dyeLayer = manifest.materials.find((m) => m.id === look.material)?.humanoid.find((l) => l.dye);
    if (dyeLayer) {
      /** One dye on undyed leather gives exactly that dye's color in the game. */
      const dyes: PickOption<DyeId | ''>[] = [
        { value: '', name: 'Undyed', content: noneMark() },
        ...DYE_IDS.map((d) => ({ value: d, name: displayName(d), content: dyeSwatch(DYE_COLORS[d]) })),
      ];
      const worn = look.dye?.toLowerCase();
      const dyeId = worn ? (DYE_IDS.find((d) => DYE_COLORS[d] === worn) ?? null) : '';
      const dyeBox = pickBox('Dye', dyes, dyeId, (l, d) => change(l, (p) => (p.dye = d ? DYE_COLORS[d] : null)));
      const color = createEl('input', { type: 'color', title: 'Mix your own color' });
      color.value = look.dye ?? dyeLayer.dye!;
      color.addEventListener('change', () => set((p) => (p.dye = color.value)));
      dyeBox.appendChild(createEl('label', { className: 'creator-armor-check creator-armor-custom-dye' }, color, dyeId === null ? 'Custom color (chosen)' : 'Custom color'));
      boxes.push(dyeBox);
    }
    if (!isElytra) {
      const patterns: PickOption<string>[] = [{ value: '', name: 'No trim', content: noneMark() }].concat(
        manifest.trimPatterns.map((p) => ({ value: p.id, name: displayName(p.id), content: icon(p.icon, displayName(p.id)) }))
      );
      boxes.push(pickBox('Trim', patterns, look.trim?.pattern ?? '', (l, id) => change(l, (p) => {
        p.trim = id ? { pattern: id, material: p.trim?.material ?? manifest.trimMaterials[0]?.id ?? 'iron' } : null;
      })));
      if (look.trim) {
        boxes.push(
          pickBox('Trim color', manifest.trimMaterials.map((m) => ({ value: m.id, name: displayName(m.id), content: icon(m.icon, displayName(m.id)) })),
            look.trim.material,
            (l, id) => change(l, (p) => { if (p.trim) p.trim.material = id; })
          )
        );
      }
    }
    boxes.push(box('Glint', checkRow('Enchanted', look.glint, (on) => set((p) => (p.glint = on)))));
    return boxes;
  }

  function shieldBoxes(): HTMLElement[] {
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
    const boxes = [
      pickBox('Banner', dyeOptions('Plain wood'), s.base ?? '', (l, d) => change(l, (sh) => (sh.base = d || null))),
    ];
    if (s.base) {
      const select = createEl('select', { className: 'creator-armor-select', 'aria-label': 'Banner pattern' },
        createEl('option', { value: '' }, 'No pattern'),
        ...manifest.shieldPatterns.map((p) => createEl('option', { value: p }, displayName(p)))
      );
      select.value = s.pattern ?? '';
      select.addEventListener('change', () => set((sh) => (sh.pattern = select.value || null)));
      boxes.push(box('Pattern', select));
      if (s.pattern) {
        boxes.push(pickBox('Pattern color', dyeOptions(null), s.patternColor, (l, d) => change(l, (sh) => (sh.patternColor = d as DyeId))));
      }
    }
    boxes.push(box('Glint', checkRow('Enchanted', s.glint, (on) => set((sh) => (sh.glint = on)))));
    return boxes;
  }
}

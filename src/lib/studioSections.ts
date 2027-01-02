/**
 * Dance studio panel sections (pure): their top-down order, which ones start open, and the
 * validation of the saved open/closed choices. state/studioSections.ts persists the choices and
 * ui/collapsibleSection.ts draws the headers.
 *
 * The left panel is for putting a dance together: the intro being made and the moves to drag onto
 * the timeline. The right panel shows only what is chosen on the timeline (see FOCUS_SECTIONS).
 */
export const STUDIO_SECTION_ORDER = [
  'intros',
  'clips',
  'saved',
  'routine',
  'shots',
  'cameraMoves',
  'slow',
  'dancers',
  'beat',
  'backdrop',
  'capture',
] as const;
export type StudioSectionId = (typeof STUDIO_SECTION_ORDER)[number];

const LEFT_PANEL: readonly StudioSectionId[] = ['intros', 'clips', 'saved'];

/** Which of the two studio panels a section is in. */
export function studioSectionSide(id: StudioSectionId): 'left' | 'right' {
  return LEFT_PANEL.includes(id) ? 'left' : 'right';
}

/** What is chosen on the timeline. */
export type StudioFocus = 'move' | 'camera' | 'slow' | 'dancers' | 'music' | 'backdrop';

/** The right panel's sections for what is chosen; the first one is what it is about. */
export const FOCUS_SECTIONS: Readonly<Record<StudioFocus | 'none', readonly [StudioSectionId, ...StudioSectionId[]]>> = {
  move: ['routine'],
  camera: ['shots', 'cameraMoves'],
  slow: ['slow'],
  dancers: ['dancers'],
  music: ['beat'],
  backdrop: ['backdrop'],
  none: ['capture'],
};

export type StudioSectionsOpen = Readonly<Record<StudioSectionId, boolean>>;

/** What the panels are about is open; extras wait behind one-line summaries. */
export const DEFAULT_STUDIO_SECTIONS_OPEN: StudioSectionsOpen = {
  intros: true,
  clips: true,
  saved: false,
  routine: true,
  shots: true,
  cameraMoves: false,
  slow: true,
  dancers: true,
  beat: true,
  backdrop: true,
  capture: true,
};

export function isStudioSectionId(value: unknown): value is StudioSectionId {
  return typeof value === 'string' && (STUDIO_SECTION_ORDER as readonly string[]).includes(value);
}

/** Place of a section in the panel (0 = first). */
export function studioSectionIndex(id: StudioSectionId): number {
  return STUDIO_SECTION_ORDER.indexOf(id);
}

/** Coerce anything into a full open/closed record; unknown keys are dropped, junk values fall back to `base`. */
export function normalizeStudioSections(
  value: unknown,
  base: StudioSectionsOpen = DEFAULT_STUDIO_SECTIONS_OPEN
): StudioSectionsOpen {
  const v = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const out = { ...base };
  for (const id of STUDIO_SECTION_ORDER) {
    if (typeof v[id] === 'boolean') out[id] = v[id] as boolean;
  }
  return out;
}

/** Choices from untrusted JSON (localStorage); the defaults when nothing usable is stored. */
export function parseStudioSections(json: string | null): StudioSectionsOpen {
  if (!json) return { ...DEFAULT_STUDIO_SECTIONS_OPEN };
  try {
    return normalizeStudioSections(JSON.parse(json));
  } catch {
    return { ...DEFAULT_STUDIO_SECTIONS_OPEN };
  }
}

/** Open or close one section. Returns the same object when nothing changes. */
export function setStudioSection(state: StudioSectionsOpen, id: StudioSectionId, open: boolean): StudioSectionsOpen {
  if (!isStudioSectionId(id) || state[id] === open) return state;
  return { ...state, [id]: open };
}

export function toggleStudioSection(state: StudioSectionsOpen, id: StudioSectionId): StudioSectionsOpen {
  if (!isStudioSectionId(id)) return state;
  return { ...state, [id]: !state[id] };
}

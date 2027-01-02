# Application modes (views, scenes, routes)

This document is the **canonical vocabulary** for how the app is partitioned into *modes*. Use it when reading user language (“home”, “world view”, “Creator.2D”) and when tracing code (`AppRoute`, `EditMode`, hash URLs).

**Audience:** humans and coding agents working in this repo.

---

## How to read user language

The same idea is often called **view**, **mode**, **scene**, or **world** (especially “world view” for the main 3D playground). Map informal speech to the names below:

| User / doc phrasing | Canonical mode | Code / URL |
|---------------------|----------------|------------|
| Home, home view, home mode, world view, main scene, “the viewer” | **Home** | `route: 'viewer'`, `#/` or `#/home` |
| Creator, creator view, character design, design mode | **Creator** | `route: 'creator'`, `#/creator` or `#/creator/<submode>` |
| Creator wardrobe, wardrobe tab | **Creator.Wardrobe** | `editMode: 'wardrobe'`, `#/creator/wardrobe` |
| Creator 3D, paint on model, 3D edit | **Creator.3D** | `editMode: '3d'`, `#/creator/3d` |
| Creator 2D, pixel editor, 2D canvas | **Creator.2D** | `editMode: '2d'`, `#/creator/2d` |
| Preview (nav label) | **Preview** | `route: 'preview'`, `#/preview` |
| Dance studio, studio | **Studio** | `route: 'studio'`, `#/studio` |

**Dot notation:** `Creator.Wardrobe`, `Creator.3D`, and `Creator.2D` mean “Creator route with that **edit mode**.” They are not separate top-level routes in code—only Creator has these submodes.

---

## Top-level routes (`AppRoute`)

The shell is driven by **hash routing** (`hashchange` → `applyRoute()` in `src/main.ts` → `router.apply()` in `src/controllers/router.ts`). `document.body.dataset.route` mirrors the active route.

### Home (`viewer`)

| | |
|--|--|
| **Canonical name** | Home |
| **Aliases** | Viewer (nav label), home mode, home view, world view, main 3D view |
| **Hash** | `#/`, `#/home` (trailing slash normalized away) |
| **`body` attribute** | `data-route="viewer"` |
| **Primary trigger** | `location.hash` set to viewer hash; nav link “Viewer”; returning from Creator after exit animation |
| **Enters from** | Creator and Studio (mode menu), Preview (`#/`) |
| **Exits to** | Creator (mode menu → camera move → `#/creator/...`), Studio (mode menu), Preview (`#/preview`) |
| **Behavior notes** | Full-width `#app` in `creator-view-wrapper`; animation manager + character AI can run; skin/animation selectors in controls bar |
| **Core code** | `src/controllers/router.ts` (viewer branch), `src/main.ts` (`resumeHomeMode`, character load, startup), `src/controllers/animationLoop.ts` |
| **World code** | Worlds made from schematics (`worlds/`, built by `npm run worlds`): `src/lib/schematic/`, `src/services/worlds.ts`, `src/controllers/blockWorldController.ts`, `src/viewer/schematicWorld.ts`, `src/ui/worldPanel.ts`; plain ground where none are built. Residents (who lives there): `src/domain/residents.ts`, `src/state/residentsStore.ts`, `src/ui/residentsPanel.ts`, applied by `src/controllers/crowdController.ts`. Resident life (wandering, greetings, plaza gatherings, night routine): `src/animation/crowd.ts`, `src/animation/crowdSocial.ts`, `src/animation/wander.ts`; saved combos danced by residents: `src/animation/crowdCombo.ts`, `src/controllers/crowdComboPlayer.ts`. Day and night: `src/lib/dayNight.ts`, `src/state/timeOfDay.ts`, `src/controllers/dayNightController.ts`, `src/ui/timeOfDayPanel.ts` |
| **Styles** | `src/styles/` — `body[data-route="viewer"]` (layout, floating home hidden, lower-left panels); `_residents.scss`, `_time-of-day.scss` |
| **Resources** | `/wardrobe/skins/index.json`, `/animations/index.json`, `/sequences/index.json`, `RunningboyRig.fbx`, skin PNGs |

```mermaid
flowchart LR
  subgraph enter_home [Enter Home]
    A[Hash #/ or #/home]
    B[Exit Creator to #/]
    C[Leave Preview to #/]
  end
  H[Home viewer]
  enter_home --> H
```

---

### Creator (`creator`)

| | |
|--|--|
| **Canonical name** | Creator |
| **Aliases** | Creator mode, character creator, design mode, creator view |
| **Hash** | `#/creator`, `#/creator/wardrobe`, `#/creator/3d`, `#/creator/2d` |
| **`body` attributes** | `data-route="creator"`, `data-edit-mode="<wardrobe|3d|2d>"` |
| **Primary trigger** | After “Design” flow completes, `location.hash` becomes `#/creator/<currentEditMode>`; direct navigation to creator hash; `setEditMode` updates hash via `history.replaceState` while already on creator |
| **Enters from** | Home and Studio (mode menu), Preview (nav to creator hash) |
| **Exits to** | Home or Studio (`exitCreator`: optional `data-creator-exiting` on body, delay, then `#/`) |
| **Behavior notes** | `initCreator()` on first entry to route; shortcuts unregistered when leaving; leaving forces `navigate` tool and normalizes layer state for non-edit |
| **Core code** | `src/controllers/router.ts` (creator branch), `src/controllers/transitions/creatorTransitionHandler.ts` (Design/Home transitions), `src/main.ts` (`updateCreator3DViewPlacement`), `src/controllers/creatorPreview.ts` (2D canvas → 3D texture sync); `src/creator.ts` (`setEditMode`, `getEditMode`, skin canvas, wardrobe); `src/creator/*.ts` (panels, brush, block editor) |
| **Styles** | `src/styles/` — `body[data-route="creator"]`, `[data-edit-mode="..."]` for canvas visibility/layout |
| **Resources** | Same model/skins as Home; wardrobe UI uses `public/wardrobe/skins/` and wardrobe parts indices as built by repo scripts |

```mermaid
flowchart LR
  subgraph enter_creator [Enter Creator]
    D[Mode menu + camera transition]
    E[Nav / hash to #/creator/...]
  end
  C[Creator]
  enter_creator --> C
  C -->|Mode menu| H[Home]
```

---

### Preview (`preview`)

| | |
|--|--|
| **Canonical name** | Preview |
| **Aliases** | Preview route, preview mode (informal) |
| **Hash** | `#/preview` |
| **`body` attribute** | `data-route="preview"` |
| **Primary trigger** | Nav to `#/preview`; programmatic preview state for thumbnails / tooling |
| **Enters from** | Home, Creator (hash change) |
| **Exits to** | Home (`#/`), Creator (`#/creator/...`) |
| **Behavior notes** | Character locked to idle; creator shortcuts off; optional preview panels; FOV / camera preset driven by preview config |
| **Core code** | `src/controllers/router.ts` (preview branch), `src/controllers/previewRouteRuntime.ts` (skin sync, `window.__previewCapture`), `src/controllers/previewCamera.ts` (presets, debug panel), `src/viewer/thumbnailCapture.ts` (3D thumbnails) |
| **Styles** | `src/styles/` — `body[data-route="preview"]` (shared with viewer for some chrome hiding) |
| **Resources** | Preview base skins, composed skin paths as configured for capture |

---

### Studio (`studio`)

| Field | Value |
|-------|--------|
| **Aliases** | Dance studio |
| **Hash** | `#/studio` |
| **`body` attribute** | `data-route="studio"` |
| **Primary trigger** | **Studio** button under Design on the home view; **Home**, bottom left as on the other screens, goes back to `#/` |
| **Layout** | Left panel: the intro, a library with tabs (**Moves**, **Camera**, **Music**, **Dancers**; `src/ui/studioLibrary.ts`, `studioExtras.ts`) and **My combos**. Bottom: the timeline, with a track each for moves, camera and backdrop, and for backup dancers and music once they are added. Library items are dragged onto it (`src/lib/studioDrag.ts`). Right panel: only what is chosen on the timeline (`src/ui/studioInspector.ts`, `FOCUS_SECTIONS` in `src/lib/studioSections.ts`); with nothing chosen, photo and video |
| **Behavior notes** | Its own stage: the block village and the crowd are hidden (and the crowd doesn't spawn), the idle AI doesn't run, and play commands from the bus/socket are ignored. The primary character's `AnimationMixer` is driven directly from a mix of per-clip weights; with nothing in the mix it idles. A dance is a list of steps, each one move, a mix of up to eight, or a pause. Dropping a move on the middle of a step mixes the two (`dropPlace`, `mixSteps` in `src/animation/studioTimeline.ts`); nearer an end it goes beside it. **Save combo** stores the dance as one sequence of `blend`/`pause` steps that the Move panel replays under **My combos**. Backup dancers can fade in and out during a dance (`dancerPresence` in `src/domain/groupDance.ts`), also in recordings. An intro keeps its music and backdrop (`src/state/introScenery.ts`), and opening one without them gives a silent stage with the usual sky; the volume stays the user's own. They show and play in the studio only: a recording for the game is a silent cutout. Backup dancers, the backdrop and the turntable exist on this route only. |
| **Core code** | Mix and routine: `src/controllers/studioController.ts` (applies the mix; updated from `onWorldUpdate`), `src/animation/studioMix.ts` (pure weight math), `src/animation/studioRoutine.ts` (pure routine edits, timing and preview weights), `src/ui/studioPanel.ts`, `src/state/savedSequences.ts` (localStorage), `blend` steps in `src/animation/manager.ts` |
| **Stage code** | Capture: `src/ui/studioCapturePanel.ts`, `src/ui/canvasRecorder.ts`, `src/viewer/stagePhoto.ts`, `src/lib/captureFiles.ts`. Dancers: `src/domain/groupDance.ts`, `src/state/groupDanceStore.ts`, `src/controllers/studioDancersController.ts`, `src/ui/studioDancersPanel.ts`. Backdrop, turntable and framings: `src/lib/studioBackdrop.ts`, `src/state/studioBackdrop.ts`, `src/viewer/studioBackdrop.ts`, `src/lib/turntable.ts`, `src/controllers/studioStageController.ts`, `src/ui/studioStagePanel.ts`. Beat (synthesized music, snap to beat, bounce, record with sound): `src/lib/beatClock.ts`, `src/lib/beatGrooves.ts`, `src/lib/beatSettings.ts`, `src/state/studioBeatStore.ts`, `src/services/beatEngine.ts`, `src/controllers/studioBeatController.ts`, `src/ui/studioBeatPanel.ts`, `src/animation/routineBeat.ts`. Collapsible sections: `src/ui/collapsibleSection.ts`, `src/lib/studioSections.ts`, `src/state/studioSections.ts` |
| **Styles** | `src/styles/_studio.scss` (panel, sections), `_studio-capture.scss`, `_studio-beat.scss`, `_studio-dancers.scss`, `_studio-stage.scss`; `body[data-route="studio"]` shares the viewer layout rules in `_routes.scss` |

---

## Creator submodes (`EditMode`)

Submodes share **`route: creator`** and differ by `state.editMode` in `src/state/creatorState.ts`, mirrored on `document.body.dataset.editMode`. Changes notify `creatorModeSlice` ([`src/state/creatorSlices.ts`](../../src/state/creatorSlices.ts)); see [MODELS-AND-SUBSCRIBERS.md](./MODELS-AND-SUBSCRIBERS.md).

### Creator.Wardrobe (`wardrobe`)

| | |
|--|--|
| **Canonical name** | Creator.Wardrobe |
| **Aliases** | Wardrobe mode, wardrobe tab, outfit / parts picking |
| **Hash** | `#/creator/wardrobe` (default if segment missing or invalid: `#/creator` → wardrobe) |
| **`body`** | `data-route="creator"` `data-edit-mode="wardrobe"` |
| **Primary trigger** | Wardrobe mode button in editor tools; hash with `/wardrobe`; initial creator default |
| **Enters from** | Creator.3D, Creator.2D (mode buttons or URL) |
| **Exits to** | Creator.3D, Creator.2D |
| **Behavior notes** | On entry: `resetWardrobeSelections`, `captureWardrobeBaseFromCurrentCanvas`, `renderWardrobeLibraries`, default layer `fullOutfit`. Idle animation **plays** (not frozen)—see `applyCreatorCharacterPose`. 3D view lives in **main** area (`updateCreator3DViewPlacement`: `3d` or `wardrobe` → `#app` in wrapper). |
| **Core code** | `src/creator.ts` (`setEditMode` wardrobe branch); `src/creator/wardrobePartsPanel.ts`, `wardrobeLibraryPanels.ts` |
| **Styles** | Wardrobe panel classes (`creator-wardrobe-*`); canvas area rules for `data-edit-mode="wardrobe"` |
| **Resources** | `public/wardrobe/skins/index.json`, generated wardrobe parts under `public/wardrobe/` (see `scripts/generate-wardrobe-parts.ts`) |

---

### Creator.3D (`3d`)

| | |
|--|--|
| **Canonical name** | Creator.3D |
| **Aliases** | 3D edit mode, paint on model |
| **Hash** | `#/creator/3d` |
| **`body`** | `data-edit-mode="3d"` |
| **Primary trigger** | 3D mode button; hash; keyboard shortcut `3` (first mode button on mode panel) |
| **Enters from** | Creator.Wardrobe, Creator.2D |
| **Exits to** | Creator.Wardrobe, Creator.2D, Home |
| **Behavior notes** | Idle pose **frozen at frame 0** for stable painting (`lockCharacterFrozenForPainting`). Layer visibility/lock affect brush and mesh visibility. 3D view in **main** area. Orbit controls adjusted for creator (`updateOrbitControlsForEditMode`). |
| **Core code** | `src/creator.ts`, `src/creator/blockyEditor.ts`, `src/creator/brush.ts`, `src/viewer/controls.ts` (subscribes to edit mode), `src/viewer/skinApplication.ts` (`applyCreatorLayerVisibility`), `src/controllers/creatorPreview.ts` (texture sync) |
| **Styles** | `body[data-route="creator"][data-edit-mode="3d"] .creator-canvas-area` |
| **Resources** | Working skin texture from creator canvas; mesh part map in `src/skin/meshPartMapping.ts` |

---

### Creator.2D (`2d`)

| | |
|--|--|
| **Canonical name** | Creator.2D |
| **Aliases** | 2D mode, pixel editor, flat canvas editing |
| **Hash** | `#/creator/2d` |
| **`body`** | `data-edit-mode="2d"` |
| **Primary trigger** | 2D mode button; hash; keyboard shortcut `2` |
| **Enters from** | Creator.Wardrobe, Creator.3D |
| **Exits to** | Creator.Wardrobe, Creator.3D, Home |
| **Behavior notes** | Same frozen idle as 3D for painting reference. **`#app` (Three.js) moves into `#creator-3d-preview-slot`** — small preview; large area is 2D canvas / blocky grid. |
| **Core code** | `src/creator.ts`, `src/creator/blockyEditor.ts`, `src/main.ts` (`updateCreator3DViewPlacement`) |
| **Styles** | `body[data-route="creator"][data-edit-mode="2d"]` rules for `.creator-canvas-area`, `.creator-blocky-grid` |
| **Resources** | 64×64 layout from `src/skin/layout.ts`, `src/skin/coordinates.ts` |

---

## Transition flow

The **mode menu** (`src/ui/modeMenu.ts`), bottom left on every screen, names the current mode and flips up Home, Design and Studio. Its choice goes to `goTo(mode)` of the **creator transition handler** (`src/controllers/transitions/creatorTransitionHandler.ts`); to and from the studio there is no camera move, only the hash:

1. **Design, from Home** → `enterCreator()` → waits for clip, stops animation manager, applies pose, animates camera, sets `location.hash` → `hashchange` → `syncModeMachineFromHash` → machine sends `GO_CREATOR` → entry runs `applyRoute`
2. **Home or Studio, from Design** → `exitCreator(hash)` → normalizes layers, sets tool, delay, sets `location.hash` → `hashchange` → machine sends `GO_HOME` → entry runs `applyRoute`

The handler encapsulates `creatorTransitionInFlight` so the menu button waits during transitions. `applyRoute` remains the callback for applying UI and behavior; the machine continues to receive events via hash sync.

```mermaid
flowchart LR
  Menu[Mode menu] -->|goTo| TH[creatorTransitionHandler]
  TH -->|enterCreator| Hash1[location.hash = #/creator/...]
  TH -->|exitCreator| Hash2[location.hash = #/]
  Hash1 --> HC[hashchange]
  Hash2 --> HC
  HC --> Sync[syncModeMachineFromHash]
  Sync --> MM[appModeMachine]
  MM -->|GO_CREATOR / GO_HOME| Apply[applyRoute]
```

---

## Combined transition diagram

```mermaid
flowchart TB
  Home[Home viewer]
  Preview[Preview]
  CW[Creator.Wardrobe]
  C3[Creator.3D]
  C2[Creator.2D]

  Home <-->|hash / nav| Preview
  Home -->|Design + transition| CW
  Preview -->|#/creator/...| CW

  CW <--> C3
  CW <--> C2
  C3 <--> C2

  CW -->|Mode menu| Home
  C3 -->|Mode menu| Home
  C2 -->|Mode menu| Home
```

---

## Implementation cheat sheet

| Concern | Where |
|--------|--------|
| Parse hash → route + creator submode | `parseHashToRouteInfo()` in `src/controllers/modes/appModeMachine.ts` |
| Apply route to DOM + scene | `createRouter().apply()` in `src/controllers/router.ts` |
| Set creator submode + event | `setEditMode()` in `src/creator.ts` |
| Submode constants / types | `EDIT_MODE_*`, `EditMode` in `src/creator/api.ts` |
| Creator state default (`editMode`) | `createCreatorState()` in `src/state/creatorState.ts` |
| URL sync when submode changes | `syncCreatorModeUrl()` in `src/creator.ts` (only when `data-route="creator"`) |
| Mode change notification | `creatorModeSlice.notify` in `src/state/creatorSlices.ts` |
| Mode toggle UI | `src/creator/editorToolsPanel.ts` (Wardrobe / 3D / 2D buttons, keys 1–3) |
| Layout: where the WebGL canvas lives | `updateCreator3DViewPlacement()` in `src/main.ts` |
| Design/Home transitions | `createCreatorTransitionHandler()` in `src/controllers/transitions/creatorTransitionHandler.ts` |

---

## Related documentation

- Cursor rule (short alias map): `.cursor/rules/app-modes.mdc`

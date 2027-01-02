# Intro clip format, version 1

One file that any tool can write and the Daily Intro mod can play, without holding the whole
animation in memory. The recorder (`scripts/introFile.mjs`) writes it and the mod
(`IntroFile.java`, `FrameStream.java`) plays it.

## Why it replaced clip folders

A clip used to be a folder: `sheet.png` (every frame on one picture), `skin.png` and `clip.json`.
The mod unpacked the whole sheet and uploaded it as one texture.

| Measured on the 16 recorded clips | |
|---|---|
| On disk | 4.1 to 6.7 MB each, 89 MB in all |
| Unpacked, for as long as a clip plays | 112 to 121 MB (width x height x 4 bytes) |
| Largest sheet | 5600 x 5400 pixels |

The same frames of one clip (Sorbet, 112 frames), tried other ways. "Disk" is trimmed separate
PNGs, estimated from every fourth frame; "256 colours" is the same with a reduced palette.

| Frame height | Disk | 256 colours | All frames unpacked | One frame unpacked |
|---|---|---|---|---|
| 600 (now) | 3.7 MB | 1.1 MB | 108 MB | 0.96 MB |
| 450 | 4.8 MB | 1.2 MB | 60 MB | 0.54 MB |
| 300 | 3.1 MB | 0.8 MB | 27 MB | 0.24 MB |

- File compression does not change memory: a picture is unpacked before it is drawn. JPEG would
  also lose the transparent background.
- Smaller frames barely shrink a full-colour file, because smooth resizing adds new colours.
- 256 colours cuts the file by about 70%, with a slight colour shift in skin tones.
- Unpacking one frame took about 2 ms (in Python); a frame lasts 62 ms at 16 frames a second.

## How it plays

The mod unpacks frames one at a time, up to four ahead, into one frame-sized texture. Measured in the
game on 2026-12-31, three plays of each clip (a solo clip and one with two backup dancers):

| | Sheet, old player | `.intro`, new player | Old folder, new player |
|---|---|---|---|
| Memory added while playing | 221 to 431 MB | 3 to 23 MB | 115 to 159 MB |
| Time from asking to showing | 178 to 263 ms | 34 to 67 ms | 134 to 201 ms |
| Longest pause between drawn frames | 43 to 123 ms | 29 to 43 ms | 35 to 44 ms |

With no clip playing the longest pause was 26 to 43 ms. Run it again with
`./gradlew runClientGameTest` in `minecraft-mod`; it plays what is in `build/test-clips`.

## The file

A clip is a zip named `<name>.intro`:

```
intro.json        what it is and how to play it
frames/0000.png   one PNG per frame, transparent, all the same size
skin.png          optional: the outfit it belongs to
dancers/0.png     optional: skins of the backup dancers, numbered from 0
source.json       optional: the editable version, for the tool that made it
```

```json
{
  "format": "intro-clip/1",
  "label": "Sorbet",
  "width": 400, "height": 600,
  "fps": 16,
  "frameCount": 112,
  "credits": [{ "role": "skin", "name": "", "url": "" }],
  "generator": "Blockygotchi",
  "source": { "type": "blockygotchi-intro/1", "file": "source.json" }
}
```

Rules:

- Required: `format`, `width`, `height`, `fps`, `frameCount` and the frames. The rest is optional.
- Players ignore fields they do not know, and refuse a major version they do not know.
- Players choose a frame by elapsed time, so a slow computer skips frames and stays in time.
- Frames are 8-bit PNGs of exactly `width` x `height`, numbered from `0000` without gaps.
- The mod accepts up to 2048 pixels a side, 1800 frames, 60 frames a second and 256 MB of packed
  frames, a skin up to 512 pixels a side and 1 MB, and names up to 80 characters. It checks sizes
  before unpacking and writes nothing to disk.
- `source.json` belongs to the tool that made it. Other tools carry it along unread.
- A clip without `skin.png` plays by name (`/dailyintro play`) but not on waking up.
- The mod still plays old clip folders. When a file and a folder have the same name, the file wins.

## Sizes

One size for now. Unpacking a frame at a time removes most of the reason for several. If small
computers still struggle, add `"sizes"` with a 300-high set. The mod would choose by how tall the
intro is on that screen, in real pixels, which it already works out. That is steadier than guessing
from the frame rate.

## Existing standards

| Format | Use here |
|---|---|
| Animated PNG (part of the W3C PNG standard) | Goes in and out of the Studio, so any tool can make or preview a clip. Not the playing format: the game only reads still PNGs, and it has no place for our label, credits and source. |
| PNG sequence | What `frames/` already is. Most animation and video tools can write one. |
| Sprite sheet with JSON (Aseprite, TexturePacker) | Could be imported. Playing from a sheet is what costs the memory today. |
| glTF | Exchanging the 3D characters and moves between editors. A separate job from the finished clip. |
| Emotecraft and Blockbench animation JSON | Moves the player's real character in the world. Tiny and works with any skin, but has no camera or framing. Worth a separate look. |

## Making one without the Studio

Write the zip above. For an agent working on
this computer, the editor's dev server already has:

- `GET /api/daily-intros`: every editable intro, and the outfits.
- `POST /api/daily-intros`: save one (checked before it is written). With an `outfit` it takes that
  outfit's place; without one it is for any outfit and is saved by its `id`.
- `POST /api/daily-intros/delete` with `{"id": "<id>"}`: take a saved one out.
- `POST /api/daily-intros/record` with `{"outfit": "<name>"}`: record it.
- `POST /api/daily-intros/export` with an intro plus `skinPath`, `armModel` and `outfitLabel`: get
  its `.intro` file back, or an animated PNG with `"as": "apng"`.

These take a file as the request body, an `.intro` (`application/x-intro`) or an animated PNG
(`image/apng`):

- `POST /api/daily-intros/open`: its steps, camera, dancers and skin paths, or only
  `{"clip": {label, width, height, fps, frameCount}}` when it has no steps to edit.
- `POST /api/daily-intros/animate`: the same clip as an animated PNG.
- `POST /api/daily-intros/pack?skin=<skin path>&label=<name>`: an `.intro` file for that skin.
- `POST /api/daily-intros/install?outfit=<name>`: put it in the game's clips folder for that outfit.

## Opening and exporting in the Studio

The Studio's Intros section (dev server only) has both:

- **Export file** records what is on stage, saved or not, and downloads it with every skin inside.
- **Open file** brings back the steps, camera, dancers, skins, music and backdrop. A skin this computer already has is
  recognised by its bytes; others are kept in `.local/intro-skins`, which git ignores. Nothing joins
  the saved intros until Save is pressed.
- Only files whose source is `blockygotchi-intro/1` can be edited. Other clips open as a finished
  animation, as described next.

## Animated PNGs

- **Export animated PNG** records what is on stage into a picture that moves in any browser. It holds
  the finished frames and the name, not the steps or the skins.
- **Open file** takes an animated PNG from any tool: every colour kind, partial frames and hidden
  first pictures. It is shown in the panel. **Put in game** gives it to the lead dancer's outfit with
  that outfit's skin, and **Save .intro file** downloads the same thing.
- The clip it takes the place of in the game moves to `config/daily-intro/clips-replaced`, which
  keeps one older clip per outfit.
- Recording all outfits leaves clips from other tools alone. **Record for game** on that outfit does
  replace one, and keeps it in `clips-replaced`.
- Frames may last different times in an animated PNG, but an `.intro` has one speed. The slowest
  speed that fits every frame is used, up to 60 a second; frames that last longer are repeated.
- The same limits as the mod: 2048 pixels a side and 1800 frames.

## Ready-made introductions

**New intro** starts empty or from one of `src/domain/introStyles.ts`: whole intros with moves, camera,
slow motion, music and dancers. Starting one copies it; it is an ordinary intro from then on. Leave
0.3 seconds at the end of a move that should not start over, because it keeps going while the next
one fades in.

## The timeline

Along the bottom of the Studio: steps, camera shots and backup dancers on one ruler. What it shows
at any time comes from `src/animation/routineMoment.ts`, which the recorder also uses for dancers
with a delay.

- Drag the ruler to look at a moment. Space plays on from there; the arrow keys move one frame.
- Drag a step to move it, or its right edge to change its length. S cuts it at the playhead.
- Drag a camera shot to change its time. Shots and edges snap to each other; hold Alt to stop that.
- Each shot has a feel (`ease`): how the camera gets there from the shot before. With `through` it
  slows down there and goes on without stopping; it shows as a circle, and a straight cut as a bar.
- **Slow down** slows the dance around the playhead (`slow` in the intro: `at` and `length` in
  seconds, and `speed`, where 1 is normal). The timeline keeps real time, so the camera and music go
  on; moves get longer with it, so they still finish (`src/animation/slowMotion.ts`).
- Drop a move on the middle of another to mix them; near an end it goes beside it.
- Drag either end of the backup dancers to set when they fade in and out (`enterSec` and `leaveSec`
  in the intro's `dancers`, in seconds; left out, they are there from the start or to the end).
- Click anything, or the name of a track, to change it in the right panel.
- Ctrl+Z undoes any change to steps, shots or dancers, also ones made in the panel.

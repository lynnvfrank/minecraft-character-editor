# Worlds

Places the characters can walk around in, chosen from the picker at the bottom of the home view.

- `*.json`: a stage made from schematics. The fields are explained in `src/domain/stage/recipe.ts`.
- `*.schem`, `*.litematic`: a build or a piece of a world saved from the game. Put the file here and it becomes a world as it is.

Then run `npm run worlds` (or `npm run worlds -- harbor` for one of them) and reload the page.

The schematics and block pictures come from Schematic Stamp, in the folder next to this project or at `$SCHEMATIC_STAMP`.
Worlds are written to `public/worlds/`, each stage also as a `.schem` for the game. That folder and the schematics put here
stay out of git and out of shared builds: many of the builds were bought, and the pictures are the game's.

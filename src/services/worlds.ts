/** The worlds built from schematics on this computer (scripts/build-worlds.ts). There may be none. */
import type { LoadedWorld, PackedWorld } from '../lib/schematic/packed';

export type WorldName = { id: string; name: string };

const AT = '/worlds/';

export async function listWorlds(): Promise<WorldName[]> {
  try {
    const answer = await fetch(`${AT}index.json`, { cache: 'no-cache' });
    // The dev server answers with the app's page when there is no such file.
    if (!answer.ok || !answer.headers.get('content-type')?.includes('json')) return [];
    return (await answer.json()) as WorldName[];
  } catch {
    return [];
  }
}

async function file(id: string, name: string): Promise<Response> {
  const answer = await fetch(`${AT}${encodeURIComponent(id)}/${name}`, { cache: 'no-cache' });
  if (!answer.ok) throw new Error(`World ${id}: no ${name}`);
  return answer;
}

export async function loadWorld(id: string): Promise<LoadedWorld> {
  const world = (await (await file(id, 'world.json')).json()) as PackedWorld;
  const [buffer, ...atlas] = await Promise.all([
    file(id, 'world.bin').then((answer) => answer.arrayBuffer()),
    ...world.atlas.map(async (name) => createImageBitmap(await (await file(id, name)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })),
  ]);
  return { world, buffer, atlas };
}

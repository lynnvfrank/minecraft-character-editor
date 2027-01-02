/** The dev server's Daily Intro endpoints (server/dailyIntrosApi.js). */
import type { DailyIntro, IntroExport, IntroLists, OpenedFile } from '../domain/dailyIntro';

const URL = '/api/daily-intros';

async function readReply<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? `The editor's server answered ${res.status}`);
  return body;
}

const post = (path: string, body: unknown) =>
  fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function fetchIntros(): Promise<IntroLists> {
  return readReply(await fetch(URL));
}

export async function saveIntro(intro: DailyIntro): Promise<DailyIntro> {
  return (await readReply<{ intro: DailyIntro }>(await post(URL, intro))).intro;
}

export async function deleteIntro(id: string): Promise<void> {
  await readReply(await post(`${URL}/delete`, { id }));
}

/** Record an outfit's saved intro into the game's clips folder; resolves when the clip is written. */
export async function recordIntro(outfit: string): Promise<void> {
  await readReply(await post(`${URL}/record`, { outfit }));
}

/** The server tells .intro files and animated PNGs apart by their contents. */
const sendFile = (path: string, file: Blob) =>
  fetch(`${URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-intro' }, body: file });

async function readFile(res: Response): Promise<Blob> {
  if (!res.ok) await readReply(res);
  return res.blob();
}

/** Take an .intro file or animated PNG apart; skins that are new here are kept by the server. */
export async function openIntroFile(file: Blob): Promise<OpenedFile> {
  return readReply(await sendFile('/open', file));
}

/** Record an intro, saved or not, into an .intro file or an animated PNG. */
export async function exportIntroFile(intro: IntroExport, as: 'intro' | 'apng' = 'intro'): Promise<Blob> {
  return readFile(await post(`${URL}/export`, { ...intro, as }));
}

/** A clip as an animated PNG, which the browser can show. */
export async function animateClip(file: Blob): Promise<Blob> {
  return readFile(await sendFile('/animate', file));
}

/** A clip as an .intro file for the outfit with this skin. */
export async function packClip(file: Blob, skinPath: string, label: string): Promise<Blob> {
  return readFile(await sendFile(`/pack?${new URLSearchParams({ skin: skinPath, label })}`, file));
}

/** Put a clip in the game's clips folder for an outfit. The one that was there is kept aside. */
export async function installClip(file: Blob, outfit: string, label: string): Promise<void> {
  await readReply(await sendFile(`/install?${new URLSearchParams({ outfit, label })}`, file));
}

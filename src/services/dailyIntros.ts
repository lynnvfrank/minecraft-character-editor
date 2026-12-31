/** The dev server's Daily Intro endpoints (server/dailyIntrosApi.js). */
import type { DailyIntro, IntroExport, IntroLists, OpenedIntro } from '../domain/dailyIntro';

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

/** Record an outfit's saved intro into the game's clips folder; resolves when the clip is written. */
export async function recordIntro(outfit: string): Promise<void> {
  await readReply(await post(`${URL}/record`, { outfit }));
}

/** Take an .intro file apart; skins that are new here are kept by the server. */
export async function openIntroFile(file: Blob): Promise<OpenedIntro> {
  return readReply(await fetch(`${URL}/open`, { method: 'POST', headers: { 'Content-Type': 'application/x-intro' }, body: file }));
}

/** Record an intro, saved or not, into an .intro file. */
export async function exportIntroFile(intro: IntroExport): Promise<Blob> {
  const res = await post(`${URL}/export`, intro);
  if (!res.ok) await readReply(res);
  return res.blob();
}

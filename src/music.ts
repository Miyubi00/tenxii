import { store } from "./state";

const LS_OFF = "sk_music_off";
/** Volume musik latar sengaja kecil supaya tidak mengejutkan. */
const VOLUME = 0.22;

let el: HTMLAudioElement | null = null;
let fade: number | undefined;

/** Siswa bisa mematikan musik latar; pilihannya disimpan di perangkat ini. */
export function musicMuted(): boolean {
  return store.get(LS_OFF) === "1";
}

export function setMusicMuted(muted: boolean): void {
  if (muted) store.set(LS_OFF, "1");
  else store.del(LS_OFF);
}

export function stopMusic(): void {
  if (fade !== undefined) {
    window.clearInterval(fade);
    fade = undefined;
  }
  if (!el) return;
  el.pause();
  el.removeAttribute("src");
  el.load();
  el = null;
}

/** Putar musik, volume naik pelan dari 0. Mengembalikan false kalau browser memblokir. */
export async function playMusic(url: string): Promise<boolean> {
  stopMusic();
  const a = new Audio();
  a.src = url;
  a.loop = true;
  a.preload = "auto";
  a.volume = 0;
  el = a;
  try {
    await a.play();
  } catch {
    stopMusic();
    return false;
  }
  let v = 0;
  fade = window.setInterval(() => {
    if (el !== a) return;
    v = Math.min(VOLUME, v + 0.02);
    a.volume = v;
    if (v >= VOLUME && fade !== undefined) {
      window.clearInterval(fade);
      fade = undefined;
    }
  }, 100);
  return true;
}

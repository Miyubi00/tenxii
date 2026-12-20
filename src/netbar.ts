import { kickPoll } from "./dom";
import { icon } from "./icons";
import { isOnline, onNet } from "./net";

/**
 * Pil kecil di atas layar yang memberi tahu koneksi putus / tersambung lagi.
 * Muncul agak tertunda supaya gangguan sepersekian detik tidak berkedip.
 */
export function initNetBar(): void {
  const label = document.createElement("span");
  const bar = document.createElement("div");
  bar.id = "netbar";
  bar.setAttribute("role", "status");
  bar.setAttribute("aria-live", "polite");
  bar.append(icon("wifiOff"), label);
  document.body.append(bar);

  let showTimer: number | undefined;
  let hideTimer: number | undefined;
  let wasOffline = false;

  const offline = (): void => {
    window.clearTimeout(hideTimer);
    window.clearTimeout(showTimer);
    showTimer = window.setTimeout(() => {
      if (isOnline()) return;
      wasOffline = true;
      bar.className = "show bad";
      label.textContent = "Tidak ada koneksi";
    }, 700);
  };
  const online = (): void => {
    window.clearTimeout(showTimer);
    if (!wasOffline) return;
    wasOffline = false;
    kickPoll();
    bar.className = "show good";
    label.textContent = "Tersambung lagi";
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => (bar.className = ""), 2200);
  };

  onNet((ok) => (ok ? online() : offline()));
  if (!isOnline()) offline();
}

import process from "node:process";

import {
  type GlobalHotkeyHandlers,
  registerGlobalHotkeys,
  unregisterGlobalHotkeys,
} from "../../immersive/native/hotkeys.ts";

export type MediaKeyAction = "playpause" | "next" | "previous";

export function isWindowsMediaKeysSupported(
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "win32";
}

export function mapMediaHotkeyId(id: number): MediaKeyAction | null {
  switch (id) {
    case 1:
      return "playpause";
    case 2:
      return "next";
    case 3:
      return "previous";
    default:
      return null;
  }
}

export function startWindowsMediaKeys(handlers: GlobalHotkeyHandlers): boolean {
  if (!isWindowsMediaKeysSupported()) {
    return false;
  }
  return registerGlobalHotkeys(handlers);
}

export async function stopWindowsMediaKeys(): Promise<void> {
  await unregisterGlobalHotkeys();
}

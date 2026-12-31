import type { RadioStation } from "../../types/radio-station.types.ts";

let currentStreamStation: RadioStation | null = null;

export function setCurrentStreamStation(station: RadioStation | null): void {
  currentStreamStation = station;
}

export function getCurrentStreamStation(): RadioStation | null {
  return currentStreamStation;
}

import type { RadioStation } from "../../types/radio-station.types.ts";
import { getLiveRecordingService } from "./live-recording.service.ts";

export async function toggleStationRecording(
  station: RadioStation | null,
): Promise<string> {
  const service = getLiveRecordingService();
  if (service.isRecording()) {
    const result = await service.stop();
    if (result?.filePath) {
      return `Saved recording: ${result.filePath}`;
    }
    if (result?.status === "error") {
      return result.error ?? "Recording failed.";
    }
    return "Recording stopped.";
  }

  if (!station) {
    return "Select or play a live stream or radio station before recording.";
  }

  const session = await service.start({
    name: station.name,
    url: station.streamUrl,
    sourceTag: station.id,
  });
  return `Recording ${session.name}…`;
}

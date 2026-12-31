import type { RadioStation } from "../../types/radio-station.types.ts";
import { extractYoutubeVideoId } from "../../utils/local-track.ts";
import { getDownloadService } from "./download.service.ts";

export function recordingTargetFromStation(station: RadioStation): {
  url: string;
  title: string;
  id: string;
} {
  return {
    url: station.streamUrl,
    title: station.name,
    id: station.id,
  };
}

export function recordingTargetFromUrl(input: string): {
  url: string;
  title: string;
  id: string;
} {
  const trimmed = input.trim();
  const videoId = extractYoutubeVideoId(trimmed);
  if (videoId && !trimmed.includes("://")) {
    return {
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: videoId,
      id: videoId,
    };
  }

  return {
    url: trimmed,
    title: videoId ?? trimmed,
    id: videoId ?? trimmed,
  };
}

export async function toggleCurrentStreamRecording(
  station: RadioStation | null,
): Promise<string> {
  const service = getDownloadService();
  if (service.isRecording()) {
    const result = await service.stopRecording("user");
    if (result?.outputPath) {
      return `Saved recording: ${result.outputPath}`;
    }
    return result?.error ?? "Recording stopped.";
  }

  if (!station) {
    return "Play a live stream or radio station before recording.";
  }

  await service.startRecording(recordingTargetFromStation(station));
  return `Recording ${station.name}… Press Shift+D to stop.`;
}

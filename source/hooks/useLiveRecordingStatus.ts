import { useEffect, useState } from "react";

import {
  getLiveRecordingService,
  type RecordingInfo,
} from "../services/recording/live-recording.service.ts";

export function useLiveRecordingStatus(): {
  active: RecordingInfo | null;
  elapsedSeconds: number;
} {
  const [active, setActive] = useState<RecordingInfo | null>(() =>
    getLiveRecordingService().getActiveRecording(),
  );
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tick = (): void => {
      setActive(getLiveRecordingService().getActiveRecording());
      setNow(Date.now());
    };
    tick();
    const interval = setInterval(tick, 500);
    return () => {
      clearInterval(interval);
    };
  }, []);

  const startedMs = active ? Date.parse(active.startedAt) : Number.NaN;
  const elapsedSeconds =
    active && Number.isFinite(startedMs)
      ? Math.max(0, Math.floor((now - startedMs) / 1000))
      : 0;

  return { active, elapsedSeconds };
}

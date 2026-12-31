import { useEffect, useState } from "react";

import {
  getDownloadService,
  type RecordingStatus,
} from "../services/download/download.service.ts";

const IDLE_STATUS: RecordingStatus = {
  isRecording: false,
  startedAt: null,
  title: null,
  sourceId: null,
  url: null,
  outputPath: null,
  maxMinutes: 0,
};

export function useRecordingStatus(): RecordingStatus & {
  elapsedSeconds: number;
} {
  const [status, setStatus] = useState<RecordingStatus>(() =>
    getDownloadService().getRecordingStatus(),
  );
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tick = (): void => {
      setStatus(getDownloadService().getRecordingStatus());
      setNow(Date.now());
    };
    tick();
    const interval = setInterval(tick, 500);
    return () => {
      clearInterval(interval);
    };
  }, []);

  const elapsedSeconds =
    status.isRecording && status.startedAt
      ? Math.max(0, Math.floor((now - status.startedAt) / 1000))
      : 0;

  return { ...(status.isRecording ? status : IDLE_STATUS), elapsedSeconds };
}

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  getRadioStationHistory,
  recordRadioStationPlay,
  resetRadioStationHistoryForTests,
  setRadioStationHistoryPathForTests,
} from "../source/services/radio-stations/radio-station-history.service.ts";
import { getStationById } from "../source/services/radio-stations/radio-stations.service.ts";

test("web radio history payload uses unique recent stations", () => {
  const dir = mkdtempSync(join(tmpdir(), "ymc-web-radio-hist-"));
  setRadioStationHistoryPathForTests(join(dir, "hist.json"));
  resetRadioStationHistoryForTests();

  const a = getStationById("swr3");
  const b = getStationById("rockland-kl");
  expect(a).toBeTruthy();
  expect(b).toBeTruthy();

  recordRadioStationPlay(a);
  recordRadioStationPlay(b);
  recordRadioStationPlay(a);

  const stations = [...getRadioStationHistory()];
  expect(stations.map(station => station.id)).toEqual(["swr3", "rockland-kl"]);

  rmSync(dir, { recursive: true, force: true });
  setRadioStationHistoryPathForTests(null);
  resetRadioStationHistoryForTests();
});

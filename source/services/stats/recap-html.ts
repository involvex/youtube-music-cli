import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { HistoryEntry } from "../../types/history.types.ts";
import type { RadioStationHistoryEntry } from "../../types/radio-station.types.ts";
import type { ListeningReport } from "../../types/stats.types.ts";
import { CONFIG_DIR } from "../../utils/constants.ts";
import {
  buildListeningReport,
  filterHistoryByYear,
  filterRadioByYear,
  listHistoryYears,
} from "./listening-report.ts";

export const RECAP_DEFAULT_PATH = path.join(CONFIG_DIR, "recap.html");
const REPO_URL = "https://github.com/involvex/youtube-music-cli";

export type RecapDeck = {
  id: string;
  label: string;
  report: ListeningReport;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatListeningTime(minutes: number): string {
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function trackLabel(report: ListeningReport, index: number): string {
  const item = report.topTracks[index];
  if (!item) {
    return "Nothing yet";
  }
  const artist = item.track.artists?.map(a => a.name).join(", ") || "Unknown";
  return `${item.track.title} — ${artist}`;
}

function buildSlides(deck: RecapDeck): string {
  const { report, label } = deck;
  const slides: Array<{ kicker: string; title: string; body: string }> = [];

  slides.push({
    kicker: label,
    title: "Your listening recap",
    body: [
      `<p class="stat">${escapeHtml(report.totalPlays.toLocaleString())} plays</p>`,
      `<p class="sub">${escapeHtml(formatListeningTime(report.totalListeningMinutes))} · ${escapeHtml(String(report.uniqueTracks))} tracks · ${escapeHtml(String(report.uniqueArtists))} artists</p>`,
      report.highlight
        ? `<p class="note">${escapeHtml(report.highlight)}</p>`
        : "",
    ].join(""),
  });

  if (report.topTracks[0]) {
    slides.push({
      kicker: "Top song",
      title: escapeHtml(trackLabel(report, 0)),
      body: `<p class="stat">${escapeHtml(String(report.topTracks[0].playCount))} plays</p>`,
    });
  }

  if (report.topTracks.length > 0) {
    slides.push({
      kicker: "Top 5 songs",
      title: "On repeat",
      body: `<ol class="list">${report.topTracks
        .slice(0, 5)
        .map(
          (item, index) =>
            `<li><span>${escapeHtml(trackLabel(report, index))}</span><em>${escapeHtml(String(item.playCount))}</em></li>`,
        )
        .join("")}</ol>`,
    });
  }

  if (report.topArtists[0]) {
    slides.push({
      kicker: "Top artist",
      title: escapeHtml(report.topArtists[0].name),
      body: `<p class="stat">${escapeHtml(String(report.topArtists[0].playCount))} plays</p>`,
    });
  }

  if (report.topArtists.length > 0) {
    slides.push({
      kicker: "Top 5 artists",
      title: "Your rotation",
      body: `<ol class="list">${report.topArtists
        .slice(0, 5)
        .map(
          item =>
            `<li><span>${escapeHtml(item.name)}</span><em>${escapeHtml(String(item.playCount))}</em></li>`,
        )
        .join("")}</ol>`,
    });
  }

  if (report.topGenres.length > 0) {
    const max = report.topGenres[0]?.playCount || 1;
    slides.push({
      kicker: "Genres",
      title: "What you leaned into",
      body: `<div class="bars">${report.topGenres
        .slice(0, 5)
        .map(item => {
          const width = Math.max(8, Math.round((item.playCount / max) * 100));
          return `<div class="bar"><span>${escapeHtml(item.name)}</span><i style="width:${width}%"></i><em>${escapeHtml(String(item.playCount))}</em></div>`;
        })
        .join("")}</div>`,
    });
  }

  if (report.topRadioStations.length > 0) {
    slides.push({
      kicker: "Radio",
      title: "Channels you tuned in",
      body: `<ol class="list">${report.topRadioStations
        .slice(0, 5)
        .map(item => {
          const genre = item.station.genre
            ? ` · ${escapeHtml(item.station.genre)}`
            : "";
          return `<li><span>${escapeHtml(item.station.name)}${genre}</span><em>${escapeHtml(String(item.tuneIns))}</em></li>`;
        })
        .join("")}</ol>`,
    });
  }

  if (report.topLiveStreams.length > 0) {
    slides.push({
      kicker: "Live",
      title: "Streams you kept open",
      body: `<ol class="list">${report.topLiveStreams
        .slice(0, 5)
        .map(item => {
          const genre = item.station.genre
            ? ` · ${escapeHtml(item.station.genre)}`
            : "";
          return `<li><span>${escapeHtml(item.station.name)}${genre}</span><em>${escapeHtml(String(item.tuneIns))}</em></li>`;
        })
        .join("")}</ol>`,
    });
  }

  slides.push({
    kicker: "Rhythm",
    title: "How the days stacked up",
    body: [
      report.peakMonth
        ? `<p class="sub">Peak month · <strong>${escapeHtml(report.peakMonth.label)}</strong> (${escapeHtml(String(report.peakMonth.playCount))} plays)</p>`
        : "",
      report.busiestWeekday
        ? `<p class="sub">Busiest day · <strong>${escapeHtml(report.busiestWeekday.label)}</strong></p>`
        : "",
      `<p class="sub">Current streak · <strong>${escapeHtml(String(report.currentStreak))}d</strong> · Longest · <strong>${escapeHtml(String(report.longestStreak))}d</strong></p>`,
    ].join(""),
  });

  slides.push({
    kicker: "youtube-music-cli",
    title: "Keep listening",
    body: `<p class="sub">Get your own recap with <code>ymc recap</code></p><p class="note"><a href="${REPO_URL}">${REPO_URL}</a></p>`,
  });

  return slides
    .map(
      (slide, index) => `
<section class="slide" data-slide="${index}">
  <p class="kicker">${slide.kicker}</p>
  <h1>${slide.title}</h1>
  <div class="body">${slide.body}</div>
</section>`,
    )
    .join("\n");
}

export function buildRecapDecks(options: {
  entries: HistoryEntry[];
  radioEntries?: readonly RadioStationHistoryEntry[];
  genreByArtist?: Map<string, string | null>;
}): RecapDeck[] {
  const { entries, radioEntries = [], genreByArtist = new Map() } = options;

  const years = listHistoryYears(entries);
  const decks: RecapDeck[] = years.map(year => ({
    id: String(year),
    label: String(year),
    report: buildListeningReport({
      entries: filterHistoryByYear(entries, year),
      radioEntries: filterRadioByYear(radioEntries, year),
      genreByArtist,
    }),
  }));

  decks.push({
    id: "all",
    label: "All time",
    report: buildListeningReport({
      entries,
      radioEntries,
      genreByArtist,
    }),
  });

  return decks;
}

export function renderRecapHtml(options: {
  decks: RecapDeck[];
  initialDeckId?: string;
}): string {
  const { decks, initialDeckId } = options;
  const initial =
    decks.find(deck => deck.id === initialDeckId)?.id ??
    decks.find(deck => deck.id !== "all")?.id ??
    decks[0]?.id ??
    "all";

  const chips = decks
    .map(
      deck =>
        `<button type="button" class="chip${deck.id === initial ? " active" : ""}" data-deck="${escapeHtml(deck.id)}">${escapeHtml(deck.label)}</button>`,
    )
    .join("");

  const decksHtml = decks
    .map(deck => {
      const hidden = deck.id === initial ? "" : " hidden";
      return `<div class="deck${hidden}" data-deck-panel="${escapeHtml(deck.id)}">${buildSlides(deck)}</div>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>youtube-music-cli recap</title>
<style>
  :root {
    --bg: #0b0d10;
    --fg: #f4efe6;
    --muted: #9aa3ad;
    --accent: #e8a54b;
    --panel: #14181e;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    height: 100%;
    background: radial-gradient(1200px 700px at 20% -10%, #1c2430 0%, var(--bg) 55%);
    color: var(--fg);
    font-family: "Segoe UI", "Helvetica Neue", sans-serif;
  }
  body {
    display: flex;
    flex-direction: column;
    min-height: 100%;
  }
  .top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    padding: 1rem 1.25rem;
  }
  .brand {
    letter-spacing: 0.08em;
    text-transform: uppercase;
    font-size: 0.75rem;
    color: var(--muted);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .chip {
    border: 1px solid #2a313b;
    background: transparent;
    color: var(--fg);
    border-radius: 999px;
    padding: 0.35rem 0.8rem;
    cursor: pointer;
  }
  .chip.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #111;
    font-weight: 600;
  }
  .stage {
    flex: 1;
    display: grid;
    place-items: center;
    padding: 1rem 1.25rem 4rem;
  }
  .deck { width: min(920px, 100%); }
  .deck[hidden] { display: none; }
  .slide {
    display: none;
    min-height: 62vh;
    padding: 2.5rem;
    border-radius: 1.5rem;
    background: linear-gradient(160deg, rgba(232,165,75,0.08), transparent 40%), var(--panel);
    border: 1px solid #222933;
    box-shadow: 0 30px 80px rgba(0,0,0,0.35);
  }
  .slide.active { display: block; }
  .kicker {
    color: var(--accent);
    text-transform: uppercase;
    letter-spacing: 0.14em;
    font-size: 0.8rem;
    margin: 0 0 1rem;
  }
  h1 {
    font-size: clamp(2rem, 5vw, 3.4rem);
    line-height: 1.1;
    margin: 0 0 1.5rem;
    font-weight: 700;
  }
  .stat {
    font-size: clamp(2.2rem, 6vw, 4rem);
    margin: 0;
    font-weight: 700;
  }
  .sub, .note {
    color: var(--muted);
    font-size: 1.1rem;
    line-height: 1.5;
  }
  .note a { color: var(--accent); }
  .list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.85rem;
  }
  .list li {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    padding-bottom: 0.75rem;
    border-bottom: 1px solid #242b34;
    font-size: 1.15rem;
  }
  .list em, .bars em {
    color: var(--accent);
    font-style: normal;
    font-variant-numeric: tabular-nums;
  }
  .bars { display: grid; gap: 0.9rem; }
  .bar {
    display: grid;
    grid-template-columns: 8rem 1fr 3rem;
    gap: 0.75rem;
    align-items: center;
  }
  .bar i {
    display: block;
    height: 0.65rem;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent), #f0c988);
  }
  .nav {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0.9rem 1.25rem;
    background: rgba(11,13,16,0.85);
    backdrop-filter: blur(10px);
    border-top: 1px solid #1d232c;
  }
  .nav button {
    background: #1a2028;
    color: var(--fg);
    border: 1px solid #2a313b;
    border-radius: 0.75rem;
    padding: 0.65rem 1rem;
    cursor: pointer;
  }
  .progress {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  code {
    color: var(--accent);
  }
</style>
</head>
<body>
  <div class="top">
    <div class="brand">youtube-music-cli · recap</div>
    <div class="chips" id="chips">${chips}</div>
  </div>
  <main class="stage" id="stage">
    ${decksHtml}
  </main>
  <div class="nav">
    <button type="button" id="prev">← Prev</button>
    <div class="progress" id="progress">1 / 1</div>
    <button type="button" id="next">Next →</button>
  </div>
<script>
(() => {
  let deckId = ${JSON.stringify(initial)};
  let index = 0;

  const chips = [...document.querySelectorAll(".chip")];
  const decks = [...document.querySelectorAll(".deck")];

  function activeDeck() {
    return document.querySelector('.deck[data-deck-panel="' + deckId + '"]');
  }

  function slides() {
    return [...(activeDeck()?.querySelectorAll(".slide") || [])];
  }

  function render() {
    for (const deck of decks) {
      deck.hidden = deck.dataset.deckPanel !== deckId;
    }
    for (const chip of chips) {
      chip.classList.toggle("active", chip.dataset.deck === deckId);
    }
    const list = slides();
    list.forEach((slide, i) => slide.classList.toggle("active", i === index));
    document.getElementById("progress").textContent =
      (list.length === 0 ? 0 : index + 1) + " / " + list.length;
  }

  function go(delta) {
    const list = slides();
    if (list.length === 0) return;
    index = (index + delta + list.length) % list.length;
    render();
  }

  for (const chip of chips) {
    chip.addEventListener("click", () => {
      deckId = chip.dataset.deck;
      index = 0;
      render();
    });
  }

  document.getElementById("prev").addEventListener("click", () => go(-1));
  document.getElementById("next").addEventListener("click", () => go(1));
  document.getElementById("stage").addEventListener("click", () => go(1));
  window.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === " ") {
      event.preventDefault();
      go(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(-1);
    }
  });

  render();
})();
</script>
</body>
</html>
`;
}

export async function writeRecapHtmlFile(
  html: string,
  filePath: string = RECAP_DEFAULT_PATH,
): Promise<string> {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  if (!existsSync(dir)) {
    await mkdir(dir, { recursive: true });
  }
  await writeFile(resolved, html, "utf8");
  return resolved;
}

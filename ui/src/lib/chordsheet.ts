// Chord grid to print (Phase 9, "Griglia degli accordi"): one page per song with the chords
// bar by bar (as shown in the app: shifted key, simplified if chosen) and the guitar diagrams
// of the chords used. Pure HTML builder (tested in chordsheet.test.ts); Electron turns the
// page into a PDF (app/main.ts, "isola:save-pdf").
import { NO_CHORD, type BarTile, type ChordSegment } from "./chords";

export interface SheetBar {
  /** Bar number; 0 = pickup before the first full bar. */
  bar: number;
  chords: string[];
  /** Same chords as the bar before: printed as "%". */
  repeat: boolean;
}

export interface SheetSong {
  title: string;
  artist: string;
  /** Lines under the title: key, tempo, meter, changes. */
  info: string[];
  bars: SheetBar[];
  /** One tile per chord (no beats): the grid has no bar numbers. */
  noBeats: boolean;
  diagrams: Array<{ name: string; svg: string }>;
}

export const BARS_PER_ROW = 4;

/** Bars with chord names; a bar equal to the one before is a repeat ("%"). */
export function sheetBars(tiles: BarTile[], name: (c: ChordSegment) => string): SheetBar[] {
  const out: SheetBar[] = [];
  let prev = "";
  for (const t of tiles) {
    const chords = t.chords.map(name);
    const sig = chords.join(" ");
    out.push({ bar: t.bar, chords, repeat: out.length > 0 && sig === prev });
    prev = sig;
  }
  return out;
}

/** Chord names in order of first appearance (no "N.C."), for the diagrams. */
export function usedChords(bars: SheetBar[]): string[] {
  const seen = new Set<string>();
  for (const b of bars) for (const c of b.chords) if (c !== NO_CHORD) seen.add(c);
  return [...seen];
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function grid(song: SheetSong): string {
  const cells = song.bars.map((b) => {
    const num = song.noBeats ? "" : `<span class="num">${b.bar === 0 ? "levare" : b.bar}</span>`;
    const body = b.repeat
      ? `<span class="rep">%</span>`
      : b.chords.map((c) => `<span class="ch">${esc(c)}</span>`).join("");
    return `<td class="${b.chords.length > 2 ? "many" : ""}">${num}${body}</td>`;
  });
  const rows: string[] = [];
  for (let i = 0; i < cells.length; i += BARS_PER_ROW) {
    const row = cells.slice(i, i + BARS_PER_ROW);
    while (row.length < BARS_PER_ROW) row.push(`<td class="empty"></td>`);
    rows.push(`<tr>${row.join("")}</tr>`);
  }
  return `<table class="grid">${rows.join("")}</table>`;
}

function page(song: SheetSong): string {
  const head = song.artist
    ? `${esc(song.title)} <span class="artist">· ${esc(song.artist)}</span>`
    : esc(song.title);
  const info = song.info.length ? `<div class="info">${song.info.map(esc).join(" · ")}</div>` : "";
  const body = song.bars.length
    ? grid(song)
    : `<p class="none">Nessun accordo: analizza gli accordi del brano nell'editor.</p>`;
  const diagrams = song.diagrams.length
    ? `<div class="diagrams">${song.diagrams
        .map((d) => `<figure><figcaption>${esc(d.name)}</figcaption>${d.svg}</figure>`)
        .join("")}</div>`
    : "";
  return `<section class="page"><h1>${head}</h1>${info}${body}${diagrams}</section>`;
}

const CSS = `
@page { size: A4; margin: 14mm 12mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; color: #15202b; margin: 0; }
.page { break-after: page; }
.page:last-child { break-after: auto; }
h1 { font-size: 20pt; margin: 0 0 2mm; }
.artist { font-weight: 400; color: #556; }
.info { font-size: 10pt; color: #445; margin-bottom: 5mm; }
.grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
.grid td { border: 1px solid #9aa7b4; height: 15mm; padding: 1mm 2mm; vertical-align: middle;
  position: relative; text-align: center; }
.grid td.empty { border: none; }
.num { position: absolute; top: 0.6mm; left: 1.2mm; font-size: 6.5pt; color: #8090a0; }
.ch { font-size: 14pt; font-weight: 700; margin: 0 1.6mm; white-space: nowrap; }
.many .ch { font-size: 11pt; margin: 0 0.8mm; }
.rep { font-size: 14pt; color: #8090a0; }
.none { color: #667; font-style: italic; }
.diagrams { display: flex; flex-wrap: wrap; gap: 3mm 5mm; margin-top: 7mm; break-inside: avoid; }
figure { margin: 0; display: flex; flex-direction: column; align-items: center; break-inside: avoid; }
figcaption { font-weight: 700; font-size: 10pt; margin-bottom: 0.5mm; }
.text-fog-100 { color: #15202b; }
.fill-fog-400 { fill: #556; }
.fill-lagoon { fill: #15202b; }
.fill-sea-900 { fill: #fff; }
`;

/** The whole printable document (one page per song). */
export function chordSheetHtml(title: string, songs: SheetSong[]): string {
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${songs
    .map(page)
    .join("")}</body></html>`;
}

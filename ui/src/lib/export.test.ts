import { describe, expect, it } from "vitest";
import type { SongMeta } from "./api";
import {
  actionLabel,
  exportSeconds,
  exportSong,
  isSilent,
  savedSource,
  songTracks,
  type SongSource,
} from "./export";
import { DEFAULT_METRONOME, KIND_ACCENT, KIND_SUB, beatGrid, type Analysis } from "./metronome";
import { CLICK_INDEX, STEMS, UNITY_FADER, faderToGain } from "./stems";

const song: SongMeta = {
  id: "s1",
  title: "Prova",
  artist: "Isola",
  duration: 10,
  created: "",
  status: "pronto",
  stems: ["vocals", "drums", "bass", "guitar", "other"],
  stem_levels_db: { vocals: -20, drums: -20, bass: -20, guitar: -20, other: -70 },
  has_cover: false,
};

/** 120 BPM from 0.5 s, 4/4. */
const analysis: Analysis = {
  schema_version: 1,
  models: {},
  beats: {
    times: Array.from({ length: 19 }, (_, i) => 0.5 + i * 0.5),
    downbeats: [0.5, 2.5, 4.5, 6.5, 8.5],
    bpm: 120,
    beats_per_bar: 4,
  },
  key: { tonic: 0, mode: "major", label: "C", confidence: 1, a4_hz: 435, tuning_cents: -20 },
};

function source(patch: Partial<SongSource> = {}): SongSource {
  return {
    song,
    tracks: songTracks(song, true),
    master: UNITY_FADER,
    tempo: 1,
    semitones: 0,
    tuningHz: 440,
    songTuningHz: 440,
    grid: beatGrid(analysis.beats!, true, song.duration),
    metronome: DEFAULT_METRONOME,
    loop: null,
    ...patch,
  };
}

const none = { metronome: false, countIn: false, onlyLoop: false };

describe("export request of a song", () => {
  it("sends the audible stems with their gains, as heard", () => {
    const tracks = songTracks(song, true);
    tracks[0] = { ...tracks[0]!, muted: true }; // vocals off
    tracks[2] = { ...tracks[2]!, fader: 0.4, pan: 0.5 }; // bass quieter, to the right
    const s = exportSong(source({ tracks, master: 1 }), none);
    expect(Object.keys(s.tracks)).toEqual(["drums", "bass", "guitar"]); // "other" is empty
    expect(s.tracks.drums).toEqual({ left: 1, right: 1 });
    const g = faderToGain(0.4);
    expect(s.tracks.bass!.left).toBeCloseTo(g * 0.5);
    expect(s.tracks.bass!.right).toBeCloseTo(g);
    expect(s.master).toBeCloseTo(faderToGain(1));
    expect(s.click).toBeNull();
    expect(s.count_in).toBeNull();
    expect(s.start).toBe(0);
    expect(s.end).toBeNull();
  });

  it("solo keeps only the soloed stems", () => {
    const tracks = songTracks(song, true);
    tracks[1] = { ...tracks[1]!, solo: true };
    expect(Object.keys(exportSong(source({ tracks }), none).tracks)).toEqual(["drums"]);
  });

  it("tempo, key and tuning: total shift for the stretch, user values for the name", () => {
    const s = exportSong(
      source({ tempo: 0.8, semitones: 2, tuningHz: 432, songTuningHz: 440 }),
      none,
    );
    expect(s.rate).toBe(0.8);
    expect(s.pitch).toBe(2);
    expect(s.semitones).toBeCloseTo(2 + 12 * Math.log2(432 / 440));
    expect(s.tuning_hz).toBe(432);
    // the song's own A4 is not a change
    expect(exportSong(source({ tuningHz: 435, songTuningHz: 435 }), none).tuning_hz).toBeNull();
  });

  it("metronome even when its track is off, with its volume, balance and settings", () => {
    const tracks = songTracks(song, true);
    tracks[CLICK_INDEX] = { ...tracks[CLICK_INDEX]!, muted: true, fader: 0.6, pan: -0.5 };
    const metronome = { ...DEFAULT_METRONOME, subdivision: 2 as const, sound: "beep" as const };
    const s = exportSong(source({ tracks, metronome }), { ...none, metronome: true });
    const g = faderToGain(0.6);
    expect(s.click!.left).toBeCloseTo(g);
    expect(s.click!.right).toBeCloseTo(g * 0.5);
    expect(s.click!.times.slice(0, 3)).toEqual([0.5, 0.75, 1]);
    expect(s.click!.kinds[0]).toBe(KIND_ACCENT);
    expect(s.click!.kinds[1]).toBe(KIND_SUB);
    expect(s.sound).toBe("beep");
    expect(isSilent(s)).toBe(false);
  });

  it("count-in on the song's pulse from the start of the region", () => {
    const loop = { start: 2.25, end: 6.5 };
    const s = exportSong(source({ loop }), { metronome: false, countIn: true, onlyLoop: true });
    expect(s.start).toBe(2.25);
    expect(s.end).toBe(6.5);
    expect(s.count_in).toMatchObject({ beats: 4, interval: 0.5 });
    expect(s.count_in!.offset).toBeCloseTo(0.25); // next beat at 2.5
    expect(s.count_in!.gain).toBeCloseTo(faderToGain(UNITY_FADER));
    // the loop is ignored unless asked
    expect(exportSong(source({ loop }), none).start).toBe(0);
  });

  it("no metronome or count-in without beats", () => {
    const s = exportSong(source({ grid: null }), { ...none, metronome: true, countIn: true });
    expect(s.click).toBeNull();
    expect(s.count_in).toBeNull();
  });

  it("everything muted is silent", () => {
    const tracks = songTracks(song, true).map((t) => ({ ...t, muted: true }));
    expect(isSilent(exportSong(source({ tracks }), none))).toBe(true);
  });
});

describe("songs that are not open (playlist, Home menu)", () => {
  it("saved mixer, original tempo, the song's own A4, playlist semitones", () => {
    const mixer = {
      master: 0.7,
      tracks: { vocals: { fader: 0.8, pan: 0, muted: true, solo: false } },
    };
    const src = savedSource(song, analysis, mixer, -2);
    expect(src.tempo).toBe(1);
    expect(src.tuningHz).toBe(435);
    expect(src.songTuningHz).toBe(435);
    const s = exportSong(src, { ...none, metronome: true });
    expect(s.pitch).toBe(-2);
    expect(s.semitones).toBeCloseTo(-2);
    expect(s.tuning_hz).toBeNull();
    expect(s.master).toBeCloseTo(faderToGain(0.7));
    expect(Object.keys(s.tracks)).toEqual(["drums", "bass", "guitar"]);
    expect(s.click!.times.length).toBeGreaterThan(0);
  });

  it("no analysis: default mixer, no metronome", () => {
    const src = savedSource(song, null, null);
    expect(src.grid).toBeNull();
    expect(src.tracks[CLICK_INDEX]!.empty).toBe(true);
    const s = exportSong(src, { ...none, metronome: true });
    expect(Object.keys(s.tracks)).toHaveLength(STEMS.length - 1);
    expect(s.click).toBeNull();
  });
});

describe("labels and lengths", () => {
  it("length with tempo and region", () => {
    const s = exportSong(source({ tempo: 0.5, loop: { start: 2, end: 6 } }), {
      ...none,
      onlyLoop: true,
    });
    expect(exportSeconds(s, 10)).toBe(8);
    expect(exportSeconds(exportSong(source(), none), 10)).toBe(10);
  });

  it("button labels", () => {
    expect(actionLabel("mix", false)).toBe("Esporta il mix");
    expect(actionLabel("tracce", false)).toBe("Esporta le tracce");
    expect(actionLabel("accordi", true)).toBe("Crea il PDF della playlist");
    expect(actionLabel("mix", true)).toBe("Esporta la playlist");
  });
});

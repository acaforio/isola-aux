import { describe, expect, it } from "vitest";
import type { SongMeta } from "./api";
import {
  defaultSettings,
  missingAudible,
  nextPlayable,
  nextPosition,
  playOrder,
  prevPlayable,
  shouldPrepare,
  shuffled,
  stemsToLoad,
  withDefaults,
} from "./playlist";
import { CLICK_INDEX, TRACKS, type TrackState } from "./stems";

/** Deterministic pseudo-random source. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

describe("play order", () => {
  const ids = ["a", "b", "c", "d", "e"];
  it("in order without shuffle", () => {
    expect(playOrder(ids, false, "c")).toEqual(ids);
  });
  it("shuffle keeps every song once, the chosen one first", () => {
    const o = playOrder(ids, true, "c", seeded(7));
    expect(o[0]).toBe("c");
    expect([...o].sort()).toEqual(ids);
    expect(shuffled(ids, seeded(3))).not.toEqual(ids);
    expect([...shuffled(ids, seeded(3))].sort()).toEqual(ids);
  });
});

describe("next and previous", () => {
  it("repeat modes", () => {
    expect(nextPosition(3, 1, "no", true)).toBe(2);
    expect(nextPosition(3, 2, "no", true)).toBeNull();
    expect(nextPosition(3, 2, "tutta", true)).toBe(0);
    expect(nextPosition(3, 1, "brano", true)).toBe(1);
    // "next" pressed by the user goes on even when repeating the song
    expect(nextPosition(3, 2, "brano", false)).toBe(0);
    expect(nextPosition(0, 0, "tutta", true)).toBeNull();
  });

  it("skips songs that cannot be played", () => {
    const order = ["a", "b", "c", "d"];
    const ok = (id: string) => id !== "b" && id !== "c";
    expect(nextPlayable(order, 0, "no", true, ok)).toBe(3);
    expect(nextPlayable(order, 3, "no", true, ok)).toBeNull();
    expect(nextPlayable(order, 3, "tutta", true, ok)).toBe(0);
    expect(nextPlayable(order, 0, "tutta", true, () => false)).toBeNull();
    expect(prevPlayable(order, 3, "no", ok)).toBe(0);
    expect(prevPlayable(order, 0, "no", ok)).toBeNull();
    expect(prevPlayable(order, 0, "tutta", ok)).toBe(3);
    // repeating a song that was deleted meanwhile: stop
    expect(nextPlayable(order, 1, "brano", true, ok)).toBeNull();
  });
});

describe("preparing the next song", () => {
  it("20 s before the end, at once for short songs", () => {
    expect(shouldPrepare(100, 130)).toBe(false);
    expect(shouldPrepare(110, 130)).toBe(true);
    expect(shouldPrepare(0, 15)).toBe(true);
  });
});

describe("tracks of a playlist song", () => {
  const song: SongMeta = {
    id: "x",
    title: "x",
    artist: "",
    duration: 60,
    created: "",
    status: "pronto",
    stems: ["vocals", "drums", "bass", "guitar", "other"],
    stem_levels_db: { other: -80 },
    has_cover: false,
  };

  it("muted and empty stems are not downloaded", () => {
    const s = defaultSettings();
    s.mixer.tracks.vocals = { ...s.mixer.tracks.vocals!, muted: true };
    expect(stemsToLoad(song, s.mixer)).toEqual(["drums", "bass", "guitar"]);
  });

  it("an unmuted track that was not loaded needs a reload", () => {
    const tracks: TrackState[] = TRACKS.map((t) => ({
      id: t.id,
      fader: 0.8,
      pan: 0,
      muted: false,
      solo: false,
      empty: t.id === "other",
    }));
    const loaded = [-1, 0, 1, 2, -1, -2];
    tracks[0] = { ...tracks[0]!, muted: true };
    tracks[CLICK_INDEX] = { ...tracks[CLICK_INDEX]!, muted: false };
    expect(missingAudible(tracks, loaded)).toBe(false);
    tracks[0] = { ...tracks[0]!, muted: false };
    expect(missingAudible(tracks, loaded)).toBe(true);
    // another track in solo: the missing one would stay silent anyway
    tracks[1] = { ...tracks[1]!, solo: true };
    expect(missingAudible(tracks, loaded)).toBe(false);
  });

  it("settings: defaults fill what an older file lacks", () => {
    const d = defaultSettings();
    expect(d.mixer.tracks.click!.muted).toBe(true); // metronome off
    const s = withDefaults({ repeat: "tutta", mixer: { master: 0.5, tracks: {} } });
    expect(s.repeat).toBe("tutta");
    expect(s.lyrics).toBe(true);
    expect(s.mixer.master).toBe(0.5);
    expect(Object.keys(s.mixer.tracks).sort()).toEqual(TRACKS.map((t) => t.id).sort());
  });
});

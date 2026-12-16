import { describe, expect, it } from "vitest";
import type { Job, Playlist, SongMeta } from "./api";
import {
  applyMixer,
  countIn,
  matchesQuery,
  mixerOf,
  playlistsOf,
  regenerating,
  sameMixer,
  visibleSongs,
} from "./library";
import { CLICK_INDEX, TRACKS, UNITY_FADER, type TrackState } from "./stems";

const song = (id: string, title: string, artist = ""): SongMeta => ({
  id,
  title,
  artist,
  duration: 100,
  created: "",
  status: "pronto",
  stems: [],
  has_cover: false,
});

const songs = [
  song("a", "Onda Lunga", "Marea di Prova"),
  song("b", "Perché no", "Lucio Battisti"),
  song("c", "Darlington County", "Bruce Springsteen"),
];
const playlists: Playlist[] = [
  { id: "p1", name: "Grunge", created: "", songs: ["c", "a", "sparito"] },
  { id: "p2", name: "Italiani", created: "", songs: ["b", "a"] },
];

describe("search", () => {
  it("matches every word in title or artist, ignoring case and accents", () => {
    expect(matchesQuery(songs[1]!, "perche")).toBe(true);
    expect(matchesQuery(songs[1]!, "BATTISTI no")).toBe(true);
    expect(matchesQuery(songs[0]!, "marea county")).toBe(false);
    expect(matchesQuery(songs[0]!, "   ")).toBe(true);
  });
});

describe("playlist views", () => {
  it("all songs, then search", () => {
    expect(visibleSongs(songs, playlists, { kind: "tutti" }, "").map((s) => s.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(visibleSongs(songs, playlists, { kind: "tutti" }, "bruce").map((s) => s.id)).toEqual([
      "c",
    ]);
  });

  it("a playlist keeps its order and skips deleted songs", () => {
    const v = visibleSongs(songs, playlists, { kind: "playlist", id: "p1" }, "");
    expect(v.map((s) => s.id)).toEqual(["c", "a"]);
    expect(visibleSongs(songs, playlists, { kind: "playlist", id: "zzz" }, "")).toEqual([]);
    expect(countIn(playlists[0]!, songs)).toBe(2);
  });

  it("songs in no playlist (the root)", () => {
    const extra = [...songs, song("d", "Nuovo")];
    expect(visibleSongs(extra, playlists, { kind: "senza" }, "").map((s) => s.id)).toEqual(["d"]);
  });

  it("a song can be in several playlists", () => {
    expect(playlistsOf("a", playlists).map((p) => p.name)).toEqual(["Grunge", "Italiani"]);
    expect(playlistsOf("d", playlists)).toEqual([]);
  });
});

describe("busy songs", () => {
  const job = (kind: Job["kind"], state: Job["state"], song_id = "a"): Job => ({
    id: `${kind}${state}`,
    source: "",
    kind,
    state,
    step: "",
    progress: 0,
    song_id,
    error: null,
  });
  it("only an active regeneration of that song", () => {
    expect(regenerating("a", [job("rigenera", "in_corso")])).toBeTruthy();
    expect(regenerating("a", [job("rigenera", "completato")])).toBeUndefined();
    expect(regenerating("a", [job("analisi", "in_corso")])).toBeUndefined();
    expect(regenerating("b", [job("rigenera", "in_coda")])).toBeUndefined();
  });
});

describe("per-song mixer", () => {
  const fresh = (): TrackState[] =>
    TRACKS.map((t) => ({
      id: t.id,
      fader: UNITY_FADER,
      pan: 0,
      muted: t.id === "click",
      solo: false,
      empty: t.id === "click" || t.id === "other",
    }));

  it("round trip, the metronome reopens off with its volume", () => {
    const tracks = fresh();
    tracks[0] = { ...tracks[0]!, fader: 0.3, pan: -0.5, solo: true };
    tracks[1] = { ...tracks[1]!, muted: true };
    tracks[CLICK_INDEX] = { ...tracks[CLICK_INDEX]!, fader: 0.5, muted: false };
    const saved = mixerOf(tracks, 0.6);
    expect(saved.master).toBe(0.6);
    expect(saved.tracks.click).toEqual({ fader: 0.5, pan: 0, muted: true, solo: false });

    const back = applyMixer(fresh(), saved);
    expect(back[0]).toMatchObject({ fader: 0.3, pan: -0.5, solo: true, muted: false });
    expect(back[1]!.muted).toBe(true);
    expect(back[CLICK_INDEX]).toMatchObject({ fader: 0.5, muted: true });
    // whether a track is empty comes from the song, not from the saved mixer
    expect(back.map((t) => t.empty)).toEqual(fresh().map((t) => t.empty));
  });

  it("nothing saved: fresh tracks; comparison", () => {
    expect(applyMixer(fresh(), null)).toEqual(fresh());
    const a = mixerOf(fresh(), 0.8);
    expect(sameMixer(a, mixerOf(fresh(), 0.8))).toBe(true);
    expect(sameMixer(a, mixerOf(fresh(), 0.7))).toBe(false);
    const moved = fresh();
    moved[2] = { ...moved[2]!, pan: 0.1 };
    expect(sameMixer(a, mixerOf(moved, 0.8))).toBe(false);
  });
});

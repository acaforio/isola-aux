"""Local HTTP API used by the UI (Electron renderer). Binds to 127.0.0.1 only."""

from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel

from . import __version__, extensions
from . import library as lib
from . import models as models_mod
from .jobs import JobManager, Runner
from .paths import Paths, get_paths, use_model_cache
from .pipeline import beats
from .pipeline import chords as chords_mod
from .pipeline import export as export_mod
from .pipeline import lyrics as lyrics_mod
from .pipeline.chord_names import chord_label, parse_sheet
from .processing import analyze as analyze_song
from .processing import process_source, regenerate
from .project import read_project, save_mixer
from .song import STEMS, read_meta, write_meta

log = logging.getLogger(__name__)

ALLOWED_FILES = {"original.flac", "cover.jpg", "peaks.json"} | {f"stems/{s}.flac" for s in STEMS}


class ImportRequest(BaseModel):
    source: str


class TextRequest(BaseModel):
    text: str


class Segment(BaseModel):
    start: float
    end: float
    root: int | None = None
    quality: str | None = None
    bass: int | None = None


class ChordsRequest(BaseModel):
    segments: list[Segment]


class MetaRequest(BaseModel):
    title: str | None = None
    artist: str | None = None


class LyricsRequest(BaseModel):
    artist: str | None = None
    title: str | None = None
    # False: skip LRCLIB and transcribe the voice
    use_lrclib: bool = True


class OffsetRequest(BaseModel):
    offset: float


class PlaylistRequest(BaseModel):
    name: str


class RegenerateRequest(BaseModel):
    # also beats and chords (with the chord method used before)
    analysis: bool = True
    # also the lyrics (LRCLIB, else the voice)
    lyrics: bool = False


class MixerRequest(BaseModel):
    master: float
    tracks: dict[str, dict]


class PlayerRequest(BaseModel):
    mixer: MixerRequest
    lyrics: bool = True
    shuffle: bool = False
    repeat: str = "no"
    semitones: int = 0


class GainModel(BaseModel):
    left: float
    right: float


class ClickModel(BaseModel):
    times: list[float]
    kinds: list[int]
    left: float
    right: float


class CountInModel(BaseModel):
    beats: int
    interval: float
    offset: float
    gain: float


class ExportSongModel(BaseModel):
    song_id: str
    tracks: dict[str, GainModel]
    master: float = 1.0
    rate: float = 1.0
    semitones: float = 0.0
    pitch: int = 0
    tuning_hz: float | None = None
    start: float = 0.0
    end: float | None = None
    click: ClickModel | None = None
    count_in: CountInModel | None = None
    sound: str = "woodblock"


class ExportRequest(BaseModel):
    songs: list[ExportSongModel]
    folder: str
    mode: str = "mix"
    format: str = "mp3"
    sample_rate: int = 44100
    # set for a playlist export: own folder, numbered files
    playlist: str | None = None


def export_spec(req: ExportRequest) -> export_mod.ExportSpec:
    songs = [
        export_mod.SongSpec(
            song_id=s.song_id,
            tracks={k: export_mod.Gain(g.left, g.right) for k, g in s.tracks.items()},
            master=s.master,
            rate=s.rate,
            semitones=s.semitones,
            pitch=s.pitch,
            tuning_hz=s.tuning_hz,
            start=max(0.0, s.start),
            end=s.end,
            click=export_mod.ClickSpec(**s.click.model_dump()) if s.click else None,
            count_in=export_mod.CountInSpec(**s.count_in.model_dump()) if s.count_in else None,
            sound=s.sound,
        )
        for s in req.songs
    ]
    return export_mod.ExportSpec(
        songs=songs,
        folder=Path(req.folder.strip().strip('"')),
        mode=req.mode,
        fmt=req.format,
        sample_rate=req.sample_rate,
        playlist=req.playlist,
    )


def _export_runner(spec: export_mod.ExportSpec) -> Runner:
    def run(_source, p: Paths, progress, _on_song) -> dict:
        out = export_mod.run(spec, p.songs, p.temp, progress)
        return {"output": str(out)}

    return run


def _regenerate_runner(song_id: str, req: RegenerateRequest) -> Runner:
    def run(_source, p: Paths, progress, _on_song) -> str:
        done = regenerate(p.song(song_id), p, progress, req.analysis, req.lyrics)
        failed = [
            n
            for n, k in (("battute", "beats"), ("accordi", "chords"), ("testo", "lyrics"))
            if not done[k]
        ]
        if failed:
            raise RuntimeError(f"stem rifatti, ma non riuscito: {', '.join(failed)} (vedi logs)")
        return song_id

    return run


def _analysis_runner(
    song_id: str,
    only_missing: bool = False,
    do_beats: bool = True,
    do_chords: bool = True,
    method: str = chords_mod.DEFAULT_METHOD,
) -> Runner:
    def run(_source, p: Paths, progress, _on_song) -> str:
        use_model_cache(p)
        done = analyze_song(
            p.song(song_id),
            p,
            progress,
            only_missing=only_missing,
            do_beats=do_beats,
            do_chords=do_chords,
            method=method,
        )
        failed = [n for n, k in (("battute", "beats"), ("accordi", "chords")) if not done[k]]
        if failed:
            raise RuntimeError(f"analisi non riuscita: {' e '.join(failed)} (vedi logs)")
        return song_id

    return run


def _models_runner(_source, p: Paths, progress, _on_song) -> dict:
    models_mod.ensure_all(progress, p)
    return {}


def _import_runner(song_id: str, kind: str, text: str) -> Runner:
    """Chords from a pasted song sheet ("testo") or a timed .lab file ("lab")."""

    def run(_source, p: Paths, progress, _on_song) -> str:
        folder = p.song(song_id)
        progress.step("accordi", 0.0, 1.0)
        if kind == "testo":
            chords_mod.import_sheet(folder, text, progress)
        else:
            chords_mod.import_lab(folder, text)
        return song_id

    return run


def _lyrics_runner(song_id: str, req: LyricsRequest | None, text: str | None) -> Runner:
    """Lyrics: searched (LRCLIB, else the voice) or pasted by the user (``text``)."""

    def run(_source, p: Paths, progress, _on_song) -> str:
        use_model_cache(p)
        folder = p.song(song_id)
        progress.step("testo", 0.0, 1.0)
        if text is not None:
            lyrics_mod.import_lyrics(folder, p.whisper, text, progress)
        else:
            r = req or LyricsRequest()
            lyrics_mod.find_lyrics(
                folder, p.whisper, progress, r.artist, r.title, use_lrclib=r.use_lrclib
            )
        return song_id

    return run


def create_app(
    paths: Paths | None = None,
    runner: Runner | None = None,
    analysis_runner=_analysis_runner,
    import_runner=_import_runner,
    lyrics_runner=_lyrics_runner,
    regenerate_runner=_regenerate_runner,
) -> FastAPI:
    paths = (paths or get_paths()).ensure()
    runner = runner or (
        lambda source, p, progress, on_song: process_source(
            source, p, progress, on_song_created=on_song
        )
    )
    manager = JobManager(paths, runner)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        manager.shutdown()

    app = FastAPI(title="Isola Aux backend", version=__version__, lifespan=lifespan)
    app.state.jobs = manager
    app.add_middleware(
        CORSMiddleware,
        # dev server (localhost), packaged Electron UI (app://isola), file:// pages
        allow_origin_regex=r"^(http://(localhost|127\.0\.0\.1)(:\d+)?|app://isola|file://.*|null)$",
        expose_headers=["X-Sample-Rate", "X-Frames", "X-Channels"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def song_folder(song_id: str) -> Path:
        try:
            folder = paths.song(song_id)
        except ValueError as exc:
            raise HTTPException(400, "id non valido") from exc
        if not (folder / "meta.json").is_file():
            raise HTTPException(404, "brano non trovato")
        return folder

    extensions.setup(app)  # routes of the extensions, when present

    @app.get("/api/health")
    def health() -> dict:
        return {
            "ok": True,
            "version": __version__,
            "data": str(paths.data),
            "features": extensions.features(),
        }

    @app.post("/api/import")
    def start_import(req: ImportRequest) -> dict:
        if not req.source.strip():
            raise HTTPException(400, "sorgente vuota")
        return manager.submit(req.source).public()

    @app.get("/api/jobs")
    def jobs() -> list[dict]:
        return manager.list()

    @app.get("/api/jobs/{job_id}")
    def job(job_id: str) -> dict:
        j = manager.get(job_id)
        if not j:
            raise HTTPException(404, "job non trovato")
        return j.public()

    @app.post("/api/jobs/{job_id}/cancel")
    def cancel(job_id: str) -> dict:
        if not manager.cancel(job_id):
            raise HTTPException(409, "job non annullabile")
        return {"ok": True}

    @app.get("/api/events")
    def events() -> StreamingResponse:
        """Server-Sent Events: the full job list on every change (and every 15 s)."""

        def stream():
            version = -1
            while True:
                version = manager.wait_change(version, timeout=15.0)
                yield f"data: {json.dumps(manager.list())}\n\n"

        return StreamingResponse(stream(), media_type="text/event-stream")

    def models_job() -> dict | None:
        for j in reversed(manager.list()):
            if j["kind"] == "modelli" and j["state"] in ("in_coda", "in_corso"):
                return j
        return None

    @app.get("/api/models")
    def models_status() -> dict:
        """The AI models: which are on disk, bytes still to download, the running job."""
        items = models_mod.status(paths)
        return {
            "models": items,
            "missing_bytes": sum(m["size"] for m in items if not m["present"]),
            "free_bytes": models_mod.free_space(paths),
            "job": models_job(),
        }

    @app.post("/api/models/download")
    def models_download() -> dict:
        """Downloads every missing model in one job (the running one if there is one)."""
        running = models_job()
        if running:
            return running
        if not models_mod.missing(paths):
            raise HTTPException(409, "modelli già presenti")
        return manager.submit("Modelli AI", _models_runner, kind="modelli").public()

    @app.get("/api/songs")
    def songs() -> list[dict]:
        out = []
        for meta_file in sorted(paths.songs.glob("*/meta.json")):
            try:
                out.append(read_meta(meta_file.parent))
            except (OSError, ValueError):
                continue
        return sorted(out, key=lambda m: m.get("created", ""), reverse=True)

    @app.get("/api/songs/{song_id}")
    def song(song_id: str) -> dict:
        return read_meta(song_folder(song_id))

    @app.patch("/api/songs/{song_id}")
    def song_edit(song_id: str, req: MetaRequest) -> dict:
        """Title and artist written by the user (used for the lyrics search)."""
        folder = song_folder(song_id)
        meta = read_meta(folder)
        if req.title is not None and req.title.strip():
            meta["title"] = req.title.strip()
        if req.artist is not None:
            meta["artist"] = req.artist.strip()
        write_meta(folder, meta)
        return meta

    @app.delete("/api/songs/{song_id}")
    def song_delete(song_id: str) -> dict:
        """Delete the song and its whole folder (original, stems, analysis, cover...),
        after cancelling its jobs; take it out of every playlist."""
        folder = song_folder(song_id)
        if not manager.cancel_song(song_id):
            raise HTTPException(409, "il brano è ancora in elaborazione: riprova tra poco")
        try:
            lib.remove_folder(folder)
        except OSError as e:
            raise HTTPException(409, f"cartella del brano in uso, riprova: {e}") from e
        lib.forget_song(paths.library_file, song_id)
        log.info("brano eliminato dall'utente: %s", song_id)
        return {"ok": True}

    @app.post("/api/songs/{song_id}/regenerate")
    def song_regenerate(song_id: str, req: RegenerateRequest) -> dict:
        """Start the song again from its original audio (stems, then the analysis asked).
        Jobs already running on the song are cancelled first."""
        meta = read_meta(song_folder(song_id))
        running = manager.active("rigenera", song_id)
        if running:
            return running.public()
        if not manager.cancel_song(song_id):
            raise HTTPException(409, "il brano è ancora in elaborazione: riprova tra poco")
        job = manager.submit(
            meta.get("title") or song_id,
            runner=regenerate_runner(song_id, req),
            kind="rigenera",
            song_id=song_id,
        )
        log.info("rigenerazione chiesta dall'utente: %s (%s)", song_id, req.model_dump())
        return job.public()

    @app.get("/api/songs/{song_id}/project")
    def song_project(song_id: str) -> dict:
        """The song's own settings (mixer); ``mixer`` is null until first saved."""
        return read_project(song_folder(song_id))

    @app.put("/api/songs/{song_id}/project/mixer")
    def song_mixer(song_id: str, req: MixerRequest) -> dict:
        return save_mixer(song_folder(song_id), req.model_dump())

    @app.get("/api/library")
    def library() -> dict:
        """Playlists (songs come from /api/songs)."""
        return lib.read_library(paths.library_file)

    def _playlist_call(fn, *args):
        try:
            return fn(paths.library_file, *args)
        except KeyError as e:
            raise HTTPException(404, "playlist non trovata") from e
        except lib.LibraryError as e:
            raise HTTPException(400, str(e)) from e

    @app.post("/api/playlists")
    def playlist_create(req: PlaylistRequest) -> dict:
        return _playlist_call(lib.create_playlist, req.name)

    @app.patch("/api/playlists/{playlist_id}")
    def playlist_rename(playlist_id: str, req: PlaylistRequest) -> dict:
        return _playlist_call(lib.rename_playlist, playlist_id, req.name)

    @app.delete("/api/playlists/{playlist_id}")
    def playlist_delete(playlist_id: str) -> dict:
        """Only the playlist goes: its songs stay in the library."""
        _playlist_call(lib.delete_playlist, playlist_id)
        return {"ok": True}

    @app.put("/api/playlists/{playlist_id}/player")
    def playlist_player(playlist_id: str, req: PlayerRequest) -> dict:
        """Settings of the playlist playback (mixer, lyrics, shuffle, repeat, key)."""
        return _playlist_call(lib.set_player, playlist_id, req.model_dump())

    @app.put("/api/playlists/{playlist_id}/songs/{song_id}")
    def playlist_add(playlist_id: str, song_id: str) -> dict:
        song_folder(song_id)
        return _playlist_call(lib.set_membership, playlist_id, song_id, True)

    @app.delete("/api/playlists/{playlist_id}/songs/{song_id}")
    def playlist_remove(playlist_id: str, song_id: str) -> dict:
        return _playlist_call(lib.set_membership, playlist_id, song_id, False)

    @app.get("/api/export/defaults")
    def export_defaults() -> dict:
        return {"folder": str(paths.exports)}

    @app.post("/api/export")
    def export(req: ExportRequest) -> dict:
        spec = export_spec(req)
        for s in spec.songs:
            folder = song_folder(s.song_id)
            if not (folder / "stems").is_dir():
                raise HTTPException(409, "il brano non è ancora pronto")
        try:
            export_mod.validate(spec)
        except export_mod.ExportError as exc:
            raise HTTPException(400, str(exc)) from exc
        if spec.playlist is not None:
            source = f"Playlist «{spec.playlist}»"
            song_id = None
        else:
            song_id = spec.songs[0].song_id
            source = read_meta(paths.song(song_id)).get("title") or song_id
        return manager.submit(
            source, _export_runner(spec), kind="esporta", song_id=song_id
        ).public()

    @app.get("/api/songs/{song_id}/analysis", response_model=None)
    def song_analysis(song_id: str) -> dict | Response:
        """The song's analysis.json; 204 (no content) while it has not been computed.
        ``missing`` lists the sections to compute (absent, or from an older algorithm)."""
        folder = song_folder(song_id)
        data = beats.current_analysis(folder)
        if data is None:
            return Response(status_code=204)
        missing = [] if (data.get("beats") or {}).get("times") else ["beats"]
        if chords_mod.needs_chords(folder):
            missing += ["chords", "key"]
        return {**data, "missing": missing}

    @app.post("/api/songs/{song_id}/analyze")
    def analyze(
        song_id: str,
        missing_only: bool = False,
        beats: bool = True,
        chords: bool = True,
        method: str = chords_mod.DEFAULT_METHOD,
    ) -> dict:
        """(Re)run the analysis of a song in the background: beats and/or chords (with
        ``method``). ``missing_only``: only what the song lacks. Idempotent while queued."""
        if method not in chords_mod.METHODS:
            raise HTTPException(400, "metodo di analisi sconosciuto")
        meta = read_meta(song_folder(song_id))
        running = manager.active("analisi", song_id)
        if running:
            return running.public()
        job = manager.submit(
            meta.get("title") or song_id,
            runner=analysis_runner(song_id, missing_only, beats, chords, method),
            kind="analisi",
            song_id=song_id,
        )
        return job.public()

    @app.post("/api/chords/parse")
    def parse_text(req: TextRequest) -> dict:
        """Preview of the chords found in a pasted song sheet."""
        found = parse_sheet(req.text)
        return {"chords": [chord_label(r, q, False, b) for r, q, b in found]}

    def _submit_import(song_id: str, kind: str, text: str) -> dict:
        meta = read_meta(song_folder(song_id))
        if not text.strip():
            raise HTTPException(400, "testo vuoto")
        if kind == "testo" and not parse_sheet(text):
            raise HTTPException(400, "nel testo non ci sono accordi riconoscibili")
        job = manager.submit(
            meta.get("title") or song_id,
            runner=import_runner(song_id, kind, text),
            kind="analisi",
            song_id=song_id,
        )
        return job.public()

    @app.post("/api/songs/{song_id}/chords/text")
    def chords_from_text(song_id: str, req: TextRequest) -> dict:
        """Chords pasted from a song sheet, aligned to the audio in the background."""
        return _submit_import(song_id, "testo", req.text)

    @app.post("/api/songs/{song_id}/chords/lab")
    def chords_from_lab(song_id: str, req: TextRequest) -> dict:
        """A timed chord file (.lab: start end label), read in the background."""
        return _submit_import(song_id, "lab", req.text)

    @app.put("/api/songs/{song_id}/chords")
    def chords_edit(song_id: str, req: ChordsRequest) -> dict:
        """Manual corrections of the chords (the automatic ones are kept)."""
        try:
            return chords_mod.save_edits(
                song_folder(song_id), [s.model_dump() for s in req.segments]
            )
        except ValueError as e:
            raise HTTPException(400, str(e)) from e

    @app.delete("/api/songs/{song_id}/chords/edits")
    def chords_restore(song_id: str) -> dict:
        """Back to the automatic chords."""
        try:
            return chords_mod.restore_auto(song_folder(song_id))
        except ValueError as e:
            raise HTTPException(400, str(e)) from e

    def _submit_lyrics(song_id: str, req: LyricsRequest | None, text: str | None) -> dict:
        meta = read_meta(song_folder(song_id))
        running = manager.active("analisi", song_id)
        if running:
            raise HTTPException(409, "c'è già un'analisi in corso per questo brano")
        job = manager.submit(
            meta.get("title") or song_id,
            runner=lyrics_runner(song_id, req, text),
            kind="analisi",
            song_id=song_id,
        )
        return job.public()

    @app.post("/api/songs/{song_id}/lyrics/find")
    def lyrics_find(song_id: str, req: LyricsRequest) -> dict:
        """Search the lyrics (LRCLIB, else the voice) in the background."""
        return _submit_lyrics(song_id, req, None)

    @app.post("/api/songs/{song_id}/lyrics/text")
    def lyrics_text(song_id: str, req: TextRequest) -> dict:
        """Lyrics pasted by the user (plain or LRC), placed on the song in the background."""
        if not lyrics_mod.text_lines(req.text):
            raise HTTPException(400, "il testo è vuoto")
        return _submit_lyrics(song_id, None, req.text)

    @app.put("/api/songs/{song_id}/lyrics/offset")
    def lyrics_offset(song_id: str, req: OffsetRequest) -> dict:
        """Shift every line earlier (negative) or later (positive), seconds."""
        try:
            return lyrics_mod.set_offset(song_folder(song_id), req.offset)
        except ValueError as e:
            raise HTTPException(400, str(e)) from e

    @app.get("/api/songs/{song_id}/pcm/{track}")
    def song_pcm(song_id: str, track: str) -> Response:
        """Decoded audio as raw little-endian int16, planar (all left, then all right).

        The UI hands this buffer straight to the audio engine (one copy in memory,
        half the size of float32). FLAC stems are 16-bit, so this is lossless.
        """
        if track == "original":
            path = song_folder(song_id) / "original.flac"
        elif track in STEMS:
            path = song_folder(song_id) / "stems" / f"{track}.flac"
        else:
            raise HTTPException(404, "traccia sconosciuta")
        if not path.is_file():
            raise HTTPException(404, "traccia non ancora pronta")
        data, sr = sf.read(path, dtype="int16", always_2d=True)
        if data.shape[1] == 1:
            data = np.repeat(data, 2, axis=1)
        planar = np.ascontiguousarray(data[:, :2].T).astype("<i2", copy=False)
        return Response(
            planar.tobytes(),
            media_type="application/octet-stream",
            headers={
                "X-Sample-Rate": str(sr),
                "X-Frames": str(data.shape[0]),
                "X-Channels": "2",
            },
        )

    @app.get("/api/songs/{song_id}/files/{name:path}")
    def song_file(song_id: str, name: str) -> FileResponse:
        if name not in ALLOWED_FILES:
            raise HTTPException(404, "file non disponibile")
        path = song_folder(song_id) / name
        if not path.is_file():
            raise HTTPException(404, "file non ancora pronto")
        return FileResponse(path)

    return app

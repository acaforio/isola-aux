import pytest
import soundfile as sf
from conftest import run_ffmpeg
from isola_aux import disk
from isola_aux.pipeline import importa
from isola_aux.song import read_meta, title_from_filename


def test_import_wav_creates_song_folder(paths, wav_file):
    song_id = importa.import_file(wav_file, paths)
    folder = paths.song(song_id)
    meta = read_meta(folder)
    assert meta["status"] == "importato"
    assert meta["title"] == "Brano Prova"
    assert meta["artist"] == "Artista Prova"
    assert meta["source"]["type"] == "file"
    assert abs(meta["duration"] - 6.0) < 0.05
    info = sf.info(folder / "original.flac")
    assert info.samplerate == 44100 and info.channels == 2


def test_import_mp3_with_tags(paths, wav_file, tmp_path):
    mp3 = tmp_path / "x.mp3"
    run_ffmpeg(
        "-i", str(wav_file), "-metadata", "title=Onda Lunga",
        "-metadata", "artist=Marea Di Prova", str(mp3),
    )  # fmt: skip
    meta = read_meta(paths.song(importa.import_file(mp3, paths)))
    assert (meta["title"], meta["artist"]) == ("Onda Lunga", "Marea Di Prova")


def test_import_video_extracts_audio(paths, mp4_file):
    meta = read_meta(paths.song(importa.import_file(mp4_file, paths)))
    assert meta["source"]["type"] == "video"
    assert meta["duration"] > 5.5


def test_unsupported_and_missing_files(paths, tmp_path):
    txt = tmp_path / "nota.txt"
    txt.write_text("ciao")
    with pytest.raises(importa.ImportError_, match="non supportato"):
        importa.import_file(txt, paths)
    with pytest.raises(importa.ImportError_, match="non trovato"):
        importa.import_file(tmp_path / "manca.mp3", paths)


def test_video_without_audio_is_rejected_and_leaves_nothing(paths, tmp_path):
    mute = tmp_path / "muto.mp4"
    run_ffmpeg("-f", "lavfi", "-i", "color=c=black:s=64x64:d=1", "-c:v", "libx264", str(mute))
    with pytest.raises(importa.ImportError_, match="traccia audio"):
        importa.import_file(mute, paths)
    assert not any(paths.songs.iterdir())


def test_not_enough_space_refuses_the_import_and_leaves_nothing(paths, wav_file, monkeypatch):
    # 6 s song: ~4 MB + the 200 MB margin; with 100 MB free it is refused
    monkeypatch.setattr(disk, "free_bytes", lambda _where: 100 * 1048576)
    with pytest.raises(
        importa.ImportError_, match=r"Spazio insufficiente.*servono circa 19\d MB, liberi 100 MB"
    ):
        importa.import_file(wav_file, paths)
    assert not any(paths.songs.iterdir())
    # just enough: imported
    need = disk.song_bytes(6.0) + disk.SPACE_MARGIN
    monkeypatch.setattr(disk, "free_bytes", lambda _where: need + 1)
    assert importa.import_file(wav_file, paths)


def test_space_estimate_and_free_bytes(tmp_path):
    # a 5-minute song: real ones take 100-150 MB; the estimate stays above, below 1 MB/s
    five_min = disk.song_bytes(300) / 1048576
    assert 160 < five_min < 300
    assert disk.song_bytes(-1) == 0
    # a folder not created yet: the disk of its nearest existing parent
    missing = disk.free_bytes(tmp_path / "non" / "ancora")
    assert missing > 0 and abs(missing - disk.free_bytes(tmp_path)) < 50 * 1048576
    assert disk.mb(5 * 1048576) == "5 MB"


@pytest.mark.parametrize(
    "name,expected",
    [
        ("01 - Marea Di Prova - Onda Lunga (live).mp3", ("Onda Lunga (live)", "Marea Di Prova")),
        ("AcousticRock.mp3", ("AcousticRock", "")),
        ("Artista - Titolo.wav", ("Titolo", "Artista")),
    ],
)
def test_title_from_filename(tmp_path, name, expected):
    assert title_from_filename(tmp_path / name) == expected

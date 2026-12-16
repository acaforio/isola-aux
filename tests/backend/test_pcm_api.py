import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient
from isola_aux.api import create_app
from isola_aux.pipeline import importa


def test_pcm_endpoint_returns_planar_int16(paths, wav_file):
    song_id = importa.import_file(wav_file, paths)
    folder = paths.song(song_id)
    stems = folder / "stems"
    stems.mkdir()
    t = np.arange(4410) / 44100
    left = 0.5 * np.sin(2 * np.pi * 440 * t)
    right = -0.25 * np.ones_like(t)
    sf.write(stems / "bass.flac", np.stack([left, right], 1), 44100, subtype="PCM_16")

    client = TestClient(create_app(paths, runner=lambda *a: None))
    r = client.get(f"/api/songs/{song_id}/pcm/bass", headers={"Origin": "app://isola"})
    assert r.status_code == 200
    assert r.headers["x-frames"] == "4410" and r.headers["x-sample-rate"] == "44100"
    assert r.headers["access-control-allow-origin"] == "app://isola"
    assert "X-Frames" in r.headers["access-control-expose-headers"]
    pcm = np.frombuffer(r.content, dtype="<i2").reshape(2, 4410)
    np.testing.assert_allclose(pcm[0] / 32768, left, atol=2e-4)
    np.testing.assert_allclose(pcm[1] / 32768, right, atol=2e-4)

    original = client.get(f"/api/songs/{song_id}/pcm/original")
    assert original.status_code == 200 and len(original.content) > 0

    assert client.get(f"/api/songs/{song_id}/pcm/vocals").status_code == 404
    assert client.get(f"/api/songs/{song_id}/pcm/..%2Fmeta").status_code == 404
    assert client.get("/api/songs/inesistente/pcm/bass").status_code == 404

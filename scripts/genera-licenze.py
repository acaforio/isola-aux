"""Builds the list of third-party components shipped with Isola Aux, with their licenses.

- ui/src/assets/licenze.json: shown in the "About" window (committed; a test checks that it
  matches the installed dependencies, so run this script again after adding or upgrading one).
- with --testi FILE: a text file with the full license texts of the bundled UI libraries and
  the list of everything else (built by scripts/build-portable.ps1 into the package).

Sources: the app's Python dependencies ([project].dependencies of pyproject.toml, followed
through the installed packages, the dev group excluded: the same set uv exports for the
runtime), the "dependencies" of package.json (the only node modules bundled into the UI),
plus the programs and AI models that do not come from a package manager.
Usage: .venv/Scripts/python.exe scripts/genera-licenze.py [--testi dist/licenze/LICENZE-TERZI.txt]
"""

from __future__ import annotations

import argparse
import importlib.metadata as md
import json
import platform
import re
import sys
import tomllib
from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from isola_aux.paths import PROJECT_ROOT  # noqa: E402

ROOT = PROJECT_ROOT
JSON_OUT = ROOT / "ui" / "src" / "assets" / "licenze.json"

# SPDX identifiers accepted in the package. A dependency with anything else (or with unclear
# metadata) makes the test fail, so its license gets looked at before it ships.
KNOWN = {
    "MIT",
    "MIT-0",
    "0BSD",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "ISC",
    "Apache-2.0",
    "MPL-2.0",
    "PSF-2.0",
    "Unlicense",
    "Zlib",
    "CC0-1.0",
    "OFL-1.1",
    "LGPL-2.0-or-later",
    "LGPL-2.1-or-later",
    "LicenseRef-Intel",
    "LicenseRef-non-commerciale",  # AI model weights, see MODELS
}  # no GPL: the packages must stay free of GPL components (FFmpeg is our LGPL build)

# Packages whose metadata has no clean SPDX id, checked by hand on their LICENSE file.
OVERRIDES = {
    "colorama": "BSD-3-Clause",
    "demucs": "MIT",
    "flatbuffers": "Apache-2.0",
    "jinja2": "BSD-3-Clause",
    "julius": "MIT",
    "llvmlite": "BSD-2-Clause",
    "lv-chordia": "MIT",
    "mpmath": "BSD-3-Clause",
    "numba": "BSD-2-Clause",
    "omegaconf": "BSD-3-Clause",
    "onnxruntime": "MIT",
    "python-stretch": "MIT",
    "scipy": "BSD-3-Clause",
    "soundfile": "BSD-3-Clause",
    "submitit": "MIT",
    "sympy": "BSD-3-Clause",
    "tokenizers": "Apache-2.0",
    "torchaudio": "BSD-2-Clause",
    "treetable": "Unlicense",
}

CLASSIFIERS = {
    "MIT License": "MIT",
    "Apache Software License": "Apache-2.0",
    "ISC License (ISCL)": "ISC",
    "Mozilla Public License 2.0 (MPL 2.0)": "MPL-2.0",
}

# Not from a package manager: the programs inside the package and the AI models, which are
# downloaded on first use (lv-chordia's are inside its Python package).
# FFmpeg and the libraries inside it: built by scripts/build-ffmpeg.ps1 (versions there),
# sources attached to every release.
FFMPEG_NOTE = "dentro FFmpeg (compilato da noi, sorgenti allegati alla release)"
PROGRAMS = [
    {
        "name": "FFmpeg",
        "version": "9.1",
        "license": "LGPL-2.1-or-later",
        "url": "https://ffmpeg.org",
        "note": "programma separato, compilato da noi; sorgenti allegati alla release",
    },
    {
        "name": "LAME",
        "version": "3.100",
        "license": "LGPL-2.0-or-later",
        "url": "https://lame.sourceforge.io",
        "note": FFMPEG_NOTE,
    },
    {
        "name": "libogg",
        "version": "1.3.6",
        "license": "BSD-3-Clause",
        "url": "https://xiph.org/ogg/",
        "note": FFMPEG_NOTE,
    },
    {
        "name": "libvorbis",
        "version": "1.3.7",
        "license": "BSD-3-Clause",
        "url": "https://xiph.org/vorbis/",
        "note": FFMPEG_NOTE,
    },
    {
        "name": "zlib",
        "version": "1.4",
        "license": "Zlib",
        "url": "https://zlib.net",
        "note": FFMPEG_NOTE,
    },
    {
        "name": "libsndfile",
        "version": "1.2.2",
        "license": "LGPL-2.1-or-later",
        "url": "https://libsndfile.github.io/libsndfile/",
        "note": "compilata da noi, con i sorgenti allegati alla release",
    },
    {
        "name": "FLAC",
        "version": "1.5.0",
        "license": "BSD-3-Clause",
        "url": "https://xiph.org/flac/",
        "note": "dentro libsndfile (con libogg e libvorbis)",
    },
    {
        "name": "Opus",
        "version": "1.5.2",
        "license": "BSD-3-Clause",
        "url": "https://opus-codec.org",
        "note": "dentro libsndfile",
    },
    {
        "name": "Intel OpenMP e oneMKL",
        "license": "LicenseRef-Intel",
        "url": "https://www.intel.com/oneapi",
        "note": "dentro PyTorch e CTranslate2; testo in licenze/intel-openmp-mkl.txt",
    },
]
MODELS = [
    {
        # the code is MIT, the trained weights are not and their license is unclear: "only for
        # scientific purposes" (github.com/facebookresearch/demucs/issues/327, 2022), "likely
        # CC-NC-BY" for the 6-stem model (README of github.com/adefossez/demucs, 2026)
        "name": "Demucs htdemucs_6s",
        "license": "LicenseRef-non-commerciale",
        "url": "https://github.com/facebookresearch/demucs",
        "note": (
            "separazione degli stem (scaricato al primo uso dal server di Meta); solo il codice"
            " di Demucs è MIT, la licenza dei pesi non è chiara: probabilmente solo uso non"
            " commerciale"
        ),
    },
    {
        "name": "beat_this (final0)",
        "license": "MIT",
        "url": "https://github.com/CPJKU/beat_this",
        "note": "battute e BPM (scaricato al primo uso)",
    },
    {
        "name": "Whisper small (faster-whisper)",
        "license": "MIT",
        "url": "https://huggingface.co/Systran/faster-whisper-small",
        "note": "trascrizione dei testi (scaricato al primo uso)",
    },
    {
        "name": "lv-chordia",
        "license": "MIT",
        "url": "https://github.com/music-x-lab/ISMIR2019-Large-Vocabulary-Chord-Recognition",
        "note": "riconoscimento degli accordi (incluso nella sua libreria)",
    },
]


def _spdx(expr: str) -> str | None:
    """The expression if every id in it is known ("A AND B", "A OR B"), else None."""
    ids = re.split(r"\s+(?:AND|OR)\s+", expr.strip().strip("()"))
    return expr.strip() if ids and all(i in KNOWN for i in ids) else None


def python_license(dist: md.Distribution) -> str:
    name = canonicalize_name(dist.metadata["Name"])
    if name in OVERRIDES:
        return OVERRIDES[name]
    for field in ("License-Expression", "License"):
        value = dist.metadata.get(field) or ""
        if value and (found := _spdx(value)):
            return found
    for c in dist.metadata.get_all("Classifier") or []:
        if c.startswith("License ::") and (found := CLASSIFIERS.get(c.split("::")[-1].strip())):
            return found
    return "?"


def python_components() -> list[dict]:
    """The app's Python dependencies and everything they pull in (markers evaluated here)."""
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    shipped = list(pyproject["project"]["dependencies"])
    left_out = {canonicalize_name(n) for n in pyproject["tool"]["uv"]["exclude-dependencies"]}
    todo = [(Requirement(r), "") for r in shipped]
    found: dict[str, md.Distribution] = {}
    while todo:
        req, extra = todo.pop()
        if req.marker and not req.marker.evaluate({"extra": extra}):
            continue
        name = canonicalize_name(req.name)
        if name in left_out:
            continue
        extras_seen = name in found
        if not extras_seen:
            found[name] = md.distribution(req.name)
        dist = found[name]
        for raw in dist.requires or []:
            sub = Requirement(raw)
            if sub.marker is None or "extra" not in str(sub.marker):
                if not extras_seen:
                    todo.append((sub, ""))
            else:
                todo.extend((sub, e) for e in req.extras)
    return sorted(
        (
            {
                "name": d.metadata["Name"],
                "version": d.version.split("+")[0],
                "license": python_license(d),
            }
            for d in found.values()
        ),
        key=lambda c: c["name"].lower(),
    )


def node_components() -> list[dict]:
    """The node modules bundled into the UI: package.json "dependencies" and theirs."""
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    found: dict[str, dict] = {}
    todo = list(pkg["dependencies"])
    while todo:
        name = todo.pop()
        if name in found:
            continue
        meta = json.loads((ROOT / "node_modules" / name / "package.json").read_text("utf-8"))
        lic = meta.get("license") or "?"
        found[name] = {
            "name": name,
            "version": meta["version"],
            "license": _spdx(lic) or "?",
        }
        todo.extend(meta.get("dependencies") or {})
    return sorted(found.values(), key=lambda c: c["name"].lower())


def components() -> dict:
    electron = json.loads((ROOT / "node_modules" / "electron" / "package.json").read_text("utf-8"))
    programs = [
        {
            "name": "Electron",
            "version": electron["version"],
            "license": "MIT",
            "url": "https://www.electronjs.org",
            "note": "include Chromium: licenze in LICENSES.chromium.html",
        },
        {
            "name": "Python",
            "version": platform.python_version(),
            "license": "PSF-2.0",
            "url": "https://www.python.org",
            "note": "con pip e setuptools (MIT) della distribuzione",
        },
        *PROGRAMS,
    ]
    return {
        "generated_by": "scripts/genera-licenze.py",
        "groups": [
            {"title": "Programmi inclusi", "items": programs},
            {"title": "Modelli AI", "items": MODELS},
            {"title": "Interfaccia", "items": node_components()},
            {"title": "Motore di elaborazione (Python)", "items": python_components()},
        ],
    }


def _license_file(folder: Path) -> Path | None:
    files = sorted(p for p in folder.iterdir() if re.match(r"(licen[cs]e|copying)", p.name, re.I))
    return files[0] if files else None


def notices_text(data: dict) -> str:
    """Full license texts of the bundled UI libraries + the list of everything else."""
    out = [
        "Isola Aux - componenti di terzi / third-party components",
        "=" * 60,
        "",
        "Isola Aux e' distribuito con licenza Apache 2.0 (file LICENSE.txt e NOTICE.txt).",
        "Contiene i componenti seguenti, ciascuno con la propria licenza.",
        "Le licenze complete delle librerie Python sono nelle cartelle *.dist-info",
        "di resources\\runtime\\python\\Lib\\site-packages; quelle di Electron e Chromium",
        "nei file LICENSE.electron.txt e LICENSES.chromium.html; quelle di FFmpeg e delle",
        "sue librerie in resources\\runtime\\ffmpeg\\licenze; quelle di libsndfile in",
        "site-packages\\_soundfile_data; quella di Python in",
        "resources\\runtime\\python\\LICENSE.txt; altre in resources\\runtime\\licenze.",
        "",
        "I sorgenti dei componenti LGPL (FFmpeg, LAME, libsndfile, soxr) sono allegati a ogni",
        "release di Isola Aux. Queste librerie si possono sostituire con versioni modificate:",
        "sono file separati (ffmpeg.exe, ffprobe.exe, libsndfile_x64.dll, soxr_ext*.pyd).",
        "",
        "PyTorch e CTranslate2 contengono componenti Intel (OpenMP: libiomp5md.dll, e oneMKL),",
        "soggetti alla licenza in resources\\runtime\\licenze\\intel-openmp-mkl.txt: non e'",
        "permesso decodificarli, decompilarli o disassemblarli, e valgono le limitazioni di",
        "responsabilita' scritte in quella licenza.",
        "",
    ]
    for group in data["groups"]:
        out += [group["title"], "-" * len(group["title"])]
        for c in group["items"]:
            version = f" {c['version']}" if c.get("version") else ""
            url = f"  {c['url']}" if c.get("url") else ""
            out.append(f"- {c['name']}{version}: {c['license']}{url}")
        out.append("")
    out += ["", "Testi delle licenze delle librerie dell'interfaccia", "=" * 60, ""]
    for c in data["groups"][2]["items"]:
        folder = ROOT / "node_modules" / c["name"]
        lic = _license_file(folder)
        if lic is not None:
            text = lic.read_text(encoding="utf-8", errors="replace").strip()
        else:
            meta = json.loads((folder / "package.json").read_text("utf-8"))
            author = meta.get("author")
            author = author.get("name") if isinstance(author, dict) else author
            text = MIT_TEMPLATE.format(holder=author or c["name"]).strip()
        out += [f"--- {c['name']} {c['version']} ({c['license']}) ---", "", text, "", ""]
    return "\n".join(out)


MIT_TEMPLATE = """
MIT License

Copyright (c) {holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""


def render_json(data: dict) -> str:
    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--testi", type=Path, help="scrive anche il file con i testi")
    args = parser.parse_args()
    data = components()
    unknown = [c["name"] for g in data["groups"] for c in g["items"] if c["license"] == "?"]
    if unknown:
        sys.exit(f"Licenza non riconosciuta per: {', '.join(unknown)} (aggiungila in OVERRIDES)")
    JSON_OUT.write_text(render_json(data), encoding="utf-8", newline="\n")
    print(f"{sum(len(g['items']) for g in data['groups'])} componenti -> {JSON_OUT}")
    if args.testi:
        args.testi.parent.mkdir(parents=True, exist_ok=True)
        args.testi.write_text(notices_text(data), encoding="utf-8", newline="\r\n")
        print(f"testi -> {args.testi}")


if __name__ == "__main__":
    main()

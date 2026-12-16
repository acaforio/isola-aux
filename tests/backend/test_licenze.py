"""License files and the third-party list shown in the About window."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import tomllib

from isola_aux.paths import PROJECT_ROOT
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = PROJECT_ROOT


def _generator():
    spec = importlib.util.spec_from_file_location(
        "genera_licenze", ROOT / "scripts" / "genera-licenze.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


gen = _generator()


def test_license_is_the_official_apache_2_text():
    # md5 of https://www.apache.org/licenses/LICENSE-2.0.txt (line endings normalized)
    text = (ROOT / "LICENSE").read_bytes().replace(b"\r\n", b"\n")
    assert hashlib.md5(text).hexdigest() == "3b83ef96387f14655fc854ddc3c6bd57"


def test_notice_and_package_json_name_the_author_and_license():
    notice = (ROOT / "NOTICE").read_text(encoding="utf-8")
    assert "Alessandro Caforio" in notice
    assert "Apache License, Version 2.0" in notice
    assert "FFmpeg" in notice
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    assert pkg["license"] == "Apache-2.0"
    assert pkg["author"]["name"] == "Alessandro Caforio"


def test_committed_list_matches_the_installed_dependencies():
    committed = json.loads(gen.JSON_OUT.read_text(encoding="utf-8"))
    assert committed == gen.components(), (
        "ui/src/assets/licenze.json non è aggiornato: "
        ".venv/Scripts/python.exe scripts/genera-licenze.py"
    )


def test_every_component_has_a_known_license():
    for group in gen.components()["groups"]:
        for item in group["items"]:
            assert gen._spdx(item["license"]), (item["name"], item["license"])


def test_list_covers_the_direct_dependencies():
    data = gen.components()
    names = {canonicalize_name(c["name"]) for g in data["groups"] for c in g["items"]}
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    shipped = list(pyproject["project"]["dependencies"])
    for dep in shipped:
        assert canonicalize_name(Requirement(dep).name) in names, dep
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    for dep in pkg["dependencies"]:
        assert canonicalize_name(dep) in names, dep
    # dev-only tools never ship
    for dev in ("pytest", "ruff", "vite", "electron-builder"):
        assert dev not in names


def test_notices_text_has_every_ui_license_text():
    data = gen.components()
    text = gen.notices_text(data)
    for item in data["groups"][2]["items"]:
        assert f"--- {item['name']} {item['version']}" in text
    assert text.count("Permission is hereby granted") >= 5  # the MIT ones
    assert "intel-openmp-mkl.txt" in text
    assert "libsndfile" in text


def test_nothing_in_the_list_is_gpl():
    for group in gen.components()["groups"]:
        for item in group["items"]:
            assert not item["license"].startswith(("GPL", "AGPL")), item["name"]


def test_demucs_weights_are_not_declared_mit():
    demucs = next(m for m in gen.MODELS if "Demucs" in m["name"])
    assert demucs["license"] != "MIT"
    assert "NOT covered by the MIT license" in (ROOT / "NOTICE").read_text(encoding="utf-8")

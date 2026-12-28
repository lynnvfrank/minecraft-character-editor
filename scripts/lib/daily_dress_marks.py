"""Reads and writes Daily Dress marks using Daily Dress's own code. Run by share-skin-marks.ts.

read  STUDIO STATE_DIR  < ["skin.png", ...]          > {"skin.png": {pixels, auto, corrections}}
write STUDIO STATE_DIR  < {"skin.png": {"x,y": cat}}  > {"backup": path}
"""

import base64
import json
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path


def is_running():
    if sys.platform == "win32":
        command = ["powershell", "-NoProfile", "-Command",
                   "(Get-CimInstance Win32_Process -Filter \"Name like 'python%'\").CommandLine"]
    else:
        command = ["ps", "-Ao", "command"]
    return "daily_dress_qml.py" in subprocess.run(command, capture_output=True, text=True, check=True).stdout


def read(state, source, names):
    from PIL import Image
    from skin_styler_core import classify_skin_categories, normalize_skin, recommended_hair_tolerance

    result = {}
    for name in names:
        with Image.open(source / name) as image:
            texture, _ = normalize_skin(image)
        auto = classify_skin_categories(texture, recommended_hair_tolerance(texture))
        rows = [["x" if texture.getpixel((x, y))[3] >= 48 else "." for x in range(64)] for y in range(64)]
        for code, pixels in (("h", auto.hair), ("s", auto.skin), ("o", auto.outfit),
                             ("a", auto.accessory), ("e", auto.eyes)):
            for x, y in pixels:
                if rows[y][x] != ".":
                    rows[y][x] = code if rows[y][x] == "x" else "?"
        result[name] = {
            "pixels": base64.b64encode(texture.tobytes()).decode(),
            "auto": ["".join(row) for row in rows],
            "corrections": state.details(name)["corrections"],
        }
    return result


def write(state, studio, marks):
    if state.path.resolve().is_relative_to(studio.resolve()) and is_running():
        sys.exit("Daily Dress is open. Close it first, or it will overwrite the copied marks.")
    backup = None
    if state.path.exists():
        backup = state.path.with_name(f"{state.path.stem}.before-share-{datetime.now():%Y%m%d-%H%M%S}.json")
        shutil.copy2(state.path, backup)
    for name, corrections in marks.items():
        state.set_corrections(name, {tuple(map(int, key.split(","))): category
                                     for key, category in corrections.items()})
    return {"backup": str(backup) if backup else None}


def main():
    action, studio, state_directory = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
    sys.path.insert(0, str(studio / "tools"))
    from wardrobe_picker import PickerState

    source = studio / "starter-wardrobe" / "skins"
    state = PickerState(source, state_directory=state_directory)
    data = json.load(sys.stdin)
    json.dump(read(state, source, data) if action == "read" else write(state, studio, data), sys.stdout)


main()

"""
Sammel-Export von Animationen aus Unreal Engine 5 (z. B. Lyra) als FBX
für das 3D Scene Animation Tool.

So benutzen:
  1. In Unreal: Edit → Plugins → „Python Editor Script Plugin“ muss aktiv sein (ist es in UE5 meist).
  2. Unten die EINSTELLUNGEN anpassen (vor allem OUTPUT_DIR).
  3. Entweder Animationen im Content Browser markieren (MODE = "selected")
     oder einen Ordner angeben (MODE = "folder").
  4. Tools → Execute Python Script… → diese Datei wählen
     (oder im Output Log auf „Python“ umstellen und eingeben:  py "C:/Pfad/zu/ue_export_animations.py")

Ergebnis:
  OUTPUT_DIR/
    _Skelett/SKM_Manny.fbx         → im Tool: Startseite → „Referenz-Skelett laden“
    Animationen/<Ordner>/<Name>.fbx → im Tool: Startseite → „Animation importieren“ (mehrere Dateien auf einmal)
    manifest.json                   → Liste aller exportierten Dateien

Wichtig (Lizenz): Lyra-/Epic-Inhalte nur privat verwenden. Die exportierten Dateien gehören nicht in ein
öffentliches Repo. Im Tool landen sie nur in deinem privaten Daten-Repo.
"""

import json
import os

import unreal

# ------------------------------------------------------------------ EINSTELLUNGEN
OUTPUT_DIR = r"C:/AnimationTool_Export"

# "selected" = im Content Browser markierte Animationen, "folder" = alle Animationen in FOLDER
MODE = "selected"
FOLDER = "/Game/Characters/Heroes/Mannequin/Animations"

# Nur Animationen, deren Name eines dieser Wörter enthält (leer = alle), z. B. ["Rifle", "Pistol"]
NAME_FILTER = []

# Referenz-Skelett mit exportieren (Lyra-Standard). Leer lassen, wenn nicht gewünscht.
SKELETAL_MESH = "/Game/Characters/Heroes/Mannequin/Meshes/SKM_Manny"

# Vorschau-Mesh in jede Animations-FBX packen. Empfohlen (= True): Dann kennt das Tool
# die Ruhepose genau und kann auch ohne Referenz-Skelett sauber umrechnen.
INCLUDE_PREVIEW_MESH = True

# Höchstzahl pro Lauf (Schutz vor versehentlich riesigen Exporten)
MAX_FILES = 500
# ---------------------------------------------------------------------------------


def log(msg):
    unreal.log("[AnimationTool] " + str(msg))


def fbx_options(preview_mesh):
    opt = unreal.FbxExportOption()
    opt.set_editor_property("ascii", False)
    opt.set_editor_property("collision", False)
    opt.set_editor_property("level_of_detail", False)
    opt.set_editor_property("vertex_color", False)
    try:
        opt.set_editor_property("export_preview_mesh", bool(preview_mesh))
    except Exception:  # ältere Versionen
        pass
    try:
        opt.set_editor_property("export_morph_targets", False)
    except Exception:
        pass
    return opt


def export_asset(obj, filename, preview_mesh=False):
    os.makedirs(os.path.dirname(filename), exist_ok=True)
    task = unreal.AssetExportTask()
    task.set_editor_property("object", obj)
    task.set_editor_property("filename", filename)
    task.set_editor_property("automated", True)
    task.set_editor_property("prompt", False)
    task.set_editor_property("replace_identical", True)
    task.set_editor_property("options", fbx_options(preview_mesh))
    return unreal.Exporter.run_asset_export_task(task)


def class_name(asset_data):
    try:
        return str(asset_data.asset_class_path.asset_name)  # UE 5.1+
    except Exception:
        return str(asset_data.asset_class)


def collect_animations():
    anims = []
    if MODE == "selected":
        for obj in unreal.EditorUtilityLibrary.get_selected_assets():
            if isinstance(obj, unreal.AnimSequence):
                anims.append(obj)
        if not anims:
            log("Keine Animation markiert. Im Content Browser AnimSequences markieren oder MODE = 'folder' setzen.")
    else:
        reg = unreal.AssetRegistryHelpers.get_asset_registry()
        for ad in reg.get_assets_by_path(FOLDER, recursive=True):
            if class_name(ad) == "AnimSequence":
                anims.append(ad.get_asset())
    if NAME_FILTER:
        anims = [a for a in anims if any(w.lower() in a.get_name().lower() for w in NAME_FILTER)]
    return anims[:MAX_FILES]


def main():
    out_root = OUTPUT_DIR.replace("\\", "/").rstrip("/")
    manifest = {"skeleton": None, "animations": []}

    if SKELETAL_MESH:
        mesh = unreal.load_asset(SKELETAL_MESH)
        if mesh:
            path = f"{out_root}/_Skelett/{mesh.get_name()}.fbx"
            if export_asset(mesh, path):
                manifest["skeleton"] = path
                log(f"Skelett exportiert: {path}")
            else:
                log(f"Skelett-Export fehlgeschlagen: {SKELETAL_MESH}")
        else:
            log(f"Skeletal Mesh nicht gefunden: {SKELETAL_MESH} (Pfad in den Einstellungen anpassen)")

    anims = collect_animations()
    log(f"{len(anims)} Animation(en) werden exportiert …")
    with unreal.ScopedSlowTask(len(anims), "Exportiere Animationen …") as task:
        task.make_dialog(True)
        for i, anim in enumerate(anims):
            if task.should_cancel():
                log("Abgebrochen.")
                break
            task.enter_progress_frame(1, anim.get_name())
            pkg = anim.get_path_name().split(".")[0]           # /Game/…/A_Rifle_Fire
            rel = pkg.replace("/Game/", "", 1)
            if MODE == "folder" and pkg.startswith(FOLDER):
                rel = pkg[len(FOLDER):].lstrip("/")
            path = f"{out_root}/Animationen/{rel}.fbx"
            ok = export_asset(anim, path, INCLUDE_PREVIEW_MESH)
            manifest["animations"].append({"asset": pkg, "file": path, "ok": bool(ok)})
            if not ok:
                log(f"Fehlgeschlagen: {pkg}")

    os.makedirs(out_root, exist_ok=True)
    with open(f"{out_root}/manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
    ok = sum(1 for a in manifest["animations"] if a["ok"])
    log(f"Fertig: {ok}/{len(manifest['animations'])} Animationen nach {out_root}")


main()

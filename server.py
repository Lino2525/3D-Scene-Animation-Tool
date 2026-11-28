#!/usr/bin/env python3
"""
3D Scene Animation Tool – lokaler Server.

Startet einen kleinen Webserver, den PC und iPad im selben WLAN öffnen können.
Keine zusätzlichen Pakete nötig, nur Python 3.8+.

    python server.py            (Port 8000)
    python server.py --port 9000
"""
import argparse
import base64
import io
import json
import mimetypes
import os
import re
import shutil
import socket
import threading
import time
import uuid
import zipfile
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.join(ROOT, "app")
DATA_DIR = os.path.join(ROOT, "data")
PKG_DIR = os.path.join(DATA_DIR, "packages")
PROJECT_FILE = os.path.join(DATA_DIR, "project.json")

VIEWS = ["front", "back", "left", "right"]
VIEW_LABELS = {"front": "vorne", "back": "hinten", "left": "links", "right": "rechts"}
MAX_BODY = 64 * 1024 * 1024

LOCK = threading.Lock()
ID_RE = re.compile(r"^[a-f0-9]{8,32}$")

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("model/gltf-binary", ".glb")


# --------------------------------------------------------------------------- Daten

def default_project():
    return {"version": 1, "settings": {"fps": 24, "defaultFrames": 12}, "packages": []}


def load_project():
    if not os.path.exists(PROJECT_FILE):
        return default_project()
    with open(PROJECT_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    base = default_project()
    base.update(data)
    base["settings"] = {**default_project()["settings"], **data.get("settings", {})}
    return base


def save_project(project):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = PROJECT_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(project, f, ensure_ascii=False, indent=2)
    os.replace(tmp, PROJECT_FILE)


def find_pkg(project, pkg_id):
    for p in project["packages"]:
        if p["id"] == pkg_id:
            return p
    return None


def pkg_path(pkg_id, *parts):
    if not ID_RE.match(pkg_id):
        raise ValueError("ungültige id")
    return os.path.join(PKG_DIR, pkg_id, *parts)


def write_data_url(path, data_url):
    if not data_url:
        return
    m = re.match(r"^data:image/png;base64,(.*)$", data_url, re.S)
    if not m:
        raise ValueError("erwarte PNG data URL")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(base64.b64decode(m.group(1)))


def safe_name(name):
    name = re.sub(r"[^\w\- ]+", "", name or "", flags=re.UNICODE).strip()
    return re.sub(r"\s+", "_", name)[:40] or "Paket"


# --------------------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "SceneAnimTool/1.0"

    def log_message(self, fmt, *args):
        if "/api/" in (self.path or ""):
            super().log_message(fmt, *args)

    # -- helpers
    def send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, status, msg):
        self.send_json({"error": msg}, status)

    def read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise ValueError("Anfrage zu groß")
        raw = self.rfile.read(length) if length else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def send_file(self, path, cache=False):
        if not os.path.isfile(path):
            return self.send_error_json(404, "nicht gefunden")
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        with open(path, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "max-age=3600" if cache else "no-cache")
        self.end_headers()
        self.wfile.write(body)

    # -- routing
    def do_GET(self):
        url = urlparse(self.path)
        path = unquote(url.path)
        try:
            if path == "/api/project":
                with LOCK:
                    return self.send_json(load_project())
            if path == "/api/export.zip":
                return self.export_zip()
            if path.startswith("/data/"):
                return self.serve_under(DATA_DIR, path[len("/data/"):])
            if path in ("", "/"):
                path = "/index.html"
            return self.serve_under(APP_DIR, path.lstrip("/"),
                                    cache=path.startswith("/vendor/"))
        except Exception as e:  # noqa
            return self.send_error_json(500, str(e))

    def serve_under(self, base, rel, cache=False):
        full = os.path.realpath(os.path.join(base, rel))
        if not full.startswith(os.path.realpath(base) + os.sep):
            return self.send_error_json(403, "verboten")
        return self.send_file(full, cache)

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            if path == "/api/packages":
                return self.create_package(self.read_json())
            m = re.match(r"^/api/packages/([a-f0-9]+)/duplicate$", path)
            if m:
                return self.duplicate_package(m.group(1))
            return self.send_error_json(404, "unbekannt")
        except ValueError as e:
            return self.send_error_json(400, str(e))
        except Exception as e:  # noqa
            return self.send_error_json(500, str(e))

    def do_PUT(self):
        path = urlparse(self.path).path
        try:
            body = self.read_json()
            if path == "/api/order":
                return self.set_order(body)
            if path == "/api/settings":
                return self.set_settings(body)
            m = re.match(r"^/api/packages/([a-f0-9]+)/drawing$", path)
            if m:
                return self.set_drawing(m.group(1), body)
            m = re.match(r"^/api/packages/([a-f0-9]+)$", path)
            if m:
                return self.update_package(m.group(1), body)
            return self.send_error_json(404, "unbekannt")
        except ValueError as e:
            return self.send_error_json(400, str(e))
        except Exception as e:  # noqa
            return self.send_error_json(500, str(e))

    def do_DELETE(self):
        path = urlparse(self.path).path
        m = re.match(r"^/api/packages/([a-f0-9]+)$", path)
        if not m:
            return self.send_error_json(404, "unbekannt")
        pkg_id = m.group(1)
        with LOCK:
            project = load_project()
            project["packages"] = [p for p in project["packages"] if p["id"] != pkg_id]
            save_project(project)
            shutil.rmtree(pkg_path(pkg_id), ignore_errors=True)
        return self.send_json({"ok": True})

    # -- actions
    def create_package(self, body):
        pkg_id = uuid.uuid4().hex[:12]
        with LOCK:
            project = load_project()
            pkg = {
                "id": pkg_id,
                "name": body.get("name") or f"Paket {len(project['packages']) + 1}",
                "note": body.get("note", ""),
                "frames": int(body.get("frames") or project["settings"]["defaultFrames"]),
                "pose": body.get("pose"),
                "drawings": {v: False for v in VIEWS},
                "rev": int(time.time() * 1000),
                "created": time.time(),
            }
            for v in VIEWS:
                write_data_url(pkg_path(pkg_id, f"render_{v}.png"), (body.get("renders") or {}).get(v))
            after = body.get("after")
            idx = next((i for i, p in enumerate(project["packages"]) if p["id"] == after), None)
            if idx is None:
                project["packages"].append(pkg)
            else:
                project["packages"].insert(idx + 1, pkg)
            save_project(project)
        return self.send_json(pkg, 201)

    def update_package(self, pkg_id, body):
        with LOCK:
            project = load_project()
            pkg = find_pkg(project, pkg_id)
            if not pkg:
                return self.send_error_json(404, "Paket nicht gefunden")
            for key in ("name", "note", "pose"):
                if key in body:
                    pkg[key] = body[key]
            if "frames" in body:
                pkg["frames"] = max(1, int(body["frames"]))
            if body.get("renders"):
                for v in VIEWS:
                    write_data_url(pkg_path(pkg_id, f"render_{v}.png"), body["renders"].get(v))
                    # Komposit neu erzeugen lassen: alte Datei ist jetzt veraltet
                    comp = pkg_path(pkg_id, f"composite_{v}.png")
                    if os.path.exists(comp):
                        os.remove(comp)
                pkg["rev"] = int(time.time() * 1000)
            save_project(project)
        return self.send_json(pkg)

    def duplicate_package(self, pkg_id):
        with LOCK:
            project = load_project()
            src = find_pkg(project, pkg_id)
            if not src:
                return self.send_error_json(404, "Paket nicht gefunden")
            new_id = uuid.uuid4().hex[:12]
            pkg = json.loads(json.dumps(src))
            pkg.update({"id": new_id, "name": src["name"] + " Kopie",
                        "drawings": {v: False for v in VIEWS},
                        "rev": int(time.time() * 1000), "created": time.time()})
            os.makedirs(pkg_path(new_id), exist_ok=True)
            for v in VIEWS:
                s = pkg_path(pkg_id, f"render_{v}.png")
                if os.path.exists(s):
                    shutil.copy(s, pkg_path(new_id, f"render_{v}.png"))
            idx = project["packages"].index(src)
            project["packages"].insert(idx + 1, pkg)
            save_project(project)
        return self.send_json(pkg, 201)

    def set_drawing(self, pkg_id, body):
        view = body.get("view")
        if view not in VIEWS:
            raise ValueError("unbekannte Ansicht")
        with LOCK:
            project = load_project()
            pkg = find_pkg(project, pkg_id)
            if not pkg:
                return self.send_error_json(404, "Paket nicht gefunden")
            d_path = pkg_path(pkg_id, f"drawing_{view}.png")
            c_path = pkg_path(pkg_id, f"composite_{view}.png")
            if body.get("drawing"):
                write_data_url(d_path, body["drawing"])
                write_data_url(c_path, body.get("composite"))
                pkg.setdefault("drawings", {})[view] = True
            else:
                for p in (d_path, c_path):
                    if os.path.exists(p):
                        os.remove(p)
                pkg.setdefault("drawings", {})[view] = False
            pkg["drawRev"] = int(time.time() * 1000)
            save_project(project)
        return self.send_json(pkg)

    def set_order(self, body):
        ids = body.get("ids") or []
        with LOCK:
            project = load_project()
            by_id = {p["id"]: p for p in project["packages"]}
            ordered = [by_id[i] for i in ids if i in by_id]
            rest = [p for p in project["packages"] if p["id"] not in ids]
            project["packages"] = ordered + rest
            save_project(project)
        return self.send_json({"ok": True})

    def set_settings(self, body):
        with LOCK:
            project = load_project()
            project["settings"].update({k: v for k, v in body.items() if k in ("fps", "defaultFrames")})
            save_project(project)
        return self.send_json(project["settings"])

    def export_zip(self):
        with LOCK:
            project = load_project()
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("project.json", json.dumps(project, ensure_ascii=False, indent=2))
            z.writestr("LIESMICH.txt", (
                "Export aus dem 3D Scene Animation Tool\n\n"
                "Pro Paket ein Ordner (Reihenfolge = Nummer).\n"
                "  <ansicht>_render.png     saubere 3D-Ansicht\n"
                "  <ansicht>_zeichnung.png  nur deine Zeichnung (transparent)\n"
                "  <ansicht>_komplett.png   Render + Zeichnung\n\n"
                "project.json enthält die Posen (Knochen-Rotationen als Quaternionen).\n"
                "Die Animation für Blender/Unreal exportierst du im Editor über 'GLB exportieren'.\n"
            ))
            for i, pkg in enumerate(project["packages"], 1):
                folder = f"{i:02d}_{safe_name(pkg['name'])}"
                note = pkg.get("note") or ""
                z.writestr(f"{folder}/notiz.txt", f"{pkg['name']}\nDauer: {pkg.get('frames')} Frames\n\n{note}\n")
                for v in VIEWS:
                    label = VIEW_LABELS[v]
                    files = {
                        "render": pkg_path(pkg["id"], f"render_{v}.png"),
                        "zeichnung": pkg_path(pkg["id"], f"drawing_{v}.png"),
                        "komplett": pkg_path(pkg["id"], f"composite_{v}.png"),
                    }
                    if not os.path.exists(files["komplett"]):
                        files["komplett"] = files["render"]
                    for kind, src in files.items():
                        if os.path.exists(src):
                            z.write(src, f"{folder}/{label}_{kind}.png")
        body = buf.getvalue()
        self.send_response(200)
        self.send_header("Content-Type", "application/zip")
        self.send_header("Content-Disposition", 'attachment; filename="animation_export.zip"')
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def lan_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    return sorted(ip for ip in ips if not ip.startswith("127."))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--host", default="0.0.0.0")
    args = ap.parse_args()
    os.makedirs(PKG_DIR, exist_ok=True)
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print("\n  3D Scene Animation Tool läuft!\n")
    print(f"  Am PC:      http://localhost:{args.port}")
    for ip in lan_ips():
        print(f"  Am iPad:    http://{ip}:{args.port}")
    print("\n  (Beenden mit Strg+C)\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

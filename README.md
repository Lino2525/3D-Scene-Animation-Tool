# 3D-Scene-Animation-Tool

Animation planen ohne Screenshot-Chaos:

1. **Am PC posen**: Eine neutrale Gliederpuppe mit der Maus posen.
2. **Als Paket speichern**: Jede Pose wird automatisch aus 4 Ansichten gerendert (Vorne, Hinten, Links, Rechts).
3. **Am iPad zeichnen**: Mit dem Apple Pencil direkt über die Ansichten zeichnen (Bewegungsbögen, Pfeile, Notizen).
4. **Exportieren**:
   - **Storyboard / PDF**: alle Pakete in Reihenfolge, über den Browser drucken oder als PDF speichern.
   - **Bilder als ZIP**: pro Paket die sauberen Renders, die Zeichnungen (transparent) und die Kombination.
   - **GLB-Animation**: echtes Skelett + Animation (jedes Paket = ein Keyframe) für **Blender** und **Unreal Engine**.

Alles läuft lokal auf deinem PC. Das iPad greift im selben WLAN darauf zu. Es gibt keine Cloud und kein Konto.

## Starten

Voraussetzung: **Python 3.8 oder neuer** (unter Windows bei der Installation „Add Python to PATH“ anhaken). Weitere Pakete braucht es nicht.

- **Windows:** Doppelklick auf `start.bat`
- **Mac/Linux:** `./start.sh` (oder `python3 server.py`)

Im Fenster erscheinen zwei Adressen:

```
Am PC:      http://localhost:8000
Am iPad:    http://192.168.x.x:8000
```

Die zweite Adresse öffnest du auf dem iPad in Safari. Tipp: Teilen → „Zum Home-Bildschirm“, dann startet das Tool wie eine App.

> Fragt Windows beim ersten Start nach der Firewall, erlaube den Zugriff für **private Netzwerke**. Sonst erreicht das iPad den PC nicht.

## Pose-Editor (PC)

| Aktion | Bedienung |
|---|---|
| Körperteil wählen | Linksklick auf die Figur |
| Gelenk drehen | Ringe des Gizmos ziehen oder X/Y/Z-Regler rechts |
| Ganze Figur verschieben | „Bewegen“ (W). Wählt automatisch die Hüfte. |
| Drehen-Modus | E |
| Lokale/globale Achsen | Q |
| Kamera | Ziehen = drehen, Rechtsklick = verschieben, Mausrad = Zoom |
| Rückgängig / Wiederholen | Strg+Z / Strg+Y |
| Pose als neues Paket | N oder „+ Pose als neues Paket“ |
| Vorschau abspielen | Leertaste |

- **Pakete** liegen unten in der Leiste. Ein Klick lädt die Pose. „Pose übernehmen“ überschreibt das Paket mit der aktuellen Pose.
- **Frames** ist die Dauer bis zum nächsten Paket. Daraus entstehen das Timing der Vorschau und der GLB-Animation.
- **Spiegeln / L → R / R → L** spart viel Zeit bei symmetrischen Posen.

## Zeichnen (iPad)

- Oben Paket und Ansicht wählen. „Alle 4“ zeigt die Übersicht.
- Werkzeuge: Stift (druckempfindlich), Linie, Pfeil, Radierer, 6 Farben, Größe.
- **Nur Pencil**: Sobald der Pencil benutzt wurde, zeichnen Finger und Handballen nicht mehr.
- **Zwiebelhaut**: Das vorherige Paket scheint leicht durch, gut für Bewegungsabläufe.
- Gespeichert wird automatisch kurz nach jedem Strich. Neue Pakete vom PC erscheinen nach ein paar Sekunden von selbst.

## In Blender importieren

1. `Datei → Importieren → glTF 2.0 (.glb/.gltf)` und `animation.glb` wählen.
2. Du bekommst ein Armature mit Mixamo-Knochennamen (`Hips`, `Spine`, `LeftArm` …) und eine Action „Animation“. Jedes Paket ist ein Keyframe.
3. Die Szenen-FPS in Blender sollten zu den FPS im Tool passen (Standard 24).
4. Die Zeichnungen aus dem ZIP kannst du als Referenzbilder in die passende Ansicht laden (Numpad 1/3 bzw. Strg+1/3).

## In Unreal Engine 5 importieren

1. `animation.glb` in den Content Browser ziehen (glTF-Import über Interchange).
2. Es entstehen ein Skeletal Mesh, ein Skeleton und eine Animation Sequence.
3. Zum Übertragen auf deinen eigenen Charakter (z. B. UE5-Mannequin) nutzt du den **IK Retargeter**. Durch die Mixamo-Namen klappt die Zuordnung fast automatisch.

## Daten & Backup

Alles liegt im Ordner `data/` (wird nicht ins Git-Repo übernommen):

```
data/project.json                     Reihenfolge, Namen, Notizen, Posen (Quaternionen)
data/packages/<id>/render_front.png   saubere Ansicht
data/packages/<id>/drawing_front.png  Zeichnung (transparent)
data/packages/<id>/composite_front.png  Render + Zeichnung
```

Für ein Backup kopierst du einfach den Ordner `data/`.

## Technik

- Reines HTML/JavaScript mit [three.js](https://threejs.org) r170 (liegt unter `app/vendor/`, also auch ohne Internet nutzbar)
- `server.py`: kleiner Python-Server (nur Standardbibliothek) für Dateien und Speicherung
- Figur: ein `SkinnedMesh` mit 22 Knochen (Mixamo-Benennung), starr gewichtet

## Ideen für später

- IK: Hand oder Fuß ziehen, und Arm bzw. Bein folgen automatisch
- Posen-Bibliothek (Laufen, Sitzen, Springen …) als Startpunkte
- Mehrere Projekte / Szenen
- Zoom und Verschieben beim Zeichnen am iPad (zwei Finger)
- Blender-Add-on, das die Zeichnungen automatisch als Referenzbilder an die Keyframes hängt
- Eigene Figuren (GLB) laden

# 3D-Scene-Animation-Tool

Animation planen ohne Screenshot-Chaos, direkt im Browser, am PC und auf dem iPad:

1. **Szene anlegen**: z. B. „Kampfszene“. Szenen bleiben dauerhaft gespeichert, du kannst jederzeit weiterarbeiten.
2. **Posen**: Gliederpuppe mit der Maus posen, inklusive **einzelner Finger** und Hand-Vorlagen (Faust, Zeigen, Greifen …).
3. **Als Paket speichern**: Jede Pose wird automatisch aus 4 Ansichten gezeigt (Vorne, Hinten, Links, Rechts).
4. **Zeichnen**: am iPad mit dem Apple Pencil direkt über die Ansichten zeichnen.
5. **Exportieren**: Storyboard als PDF, alles als ZIP (Bilder + Zeichnungen + Backup) und **GLB-Animation** für Blender und Unreal.

## Online nutzen (GitHub Pages)

Das Tool ist eine reine Website. Es braucht keinen eigenen Server, der PC muss also nicht laufen.

**Einmalig einrichten:**

1. Dieses Repo auf **öffentlich** stellen: *Settings → General → Danger Zone → Change visibility → Public*. Öffentlich ist dann nur der Programmcode, deine Daten liegen woanders (siehe Schritt 3).
2. *Settings → Pages → Build and deployment → Source: „Deploy from a branch“ → Branch `main` / `(root)` → Save*.
   Nach ca. 1 Minute läuft das Tool unter **https://lino2525.github.io/3D-Scene-Animation-Tool/**
3. Ein **privates Daten-Repo** anlegen, z. B. `3D-Scene-Animation-Data`, und dabei **„Add a README file“** anhaken.
4. Einen **Fine-grained Token** erstellen: *Profilbild → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token*
   - Repository access: **Only select repositories** → nur das Daten-Repo
   - Permissions → Repository permissions → **Contents: Read and write**
5. Tool öffnen → **Einrichtung** → Nutzername, Daten-Repo und Token eintragen. Auf dem iPad genauso.

Danach sehen PC und iPad dieselben Szenen. Jede Änderung ist ein Commit im Daten-Repo, dadurch ist alles versioniert und gesichert.
Arbeiten beide Geräte gleichzeitig an einer Szene, werden die Änderungen automatisch zusammengeführt.

> Tipp fürs iPad: Seite in Safari öffnen → Teilen → „Zum Home-Bildschirm“. Dann startet das Tool wie eine App.

**Ohne GitHub ausprobieren:** In der Einrichtung „Nur auf diesem Gerät“ wählen. Dann wird im Browser gespeichert. Sichern geht über „Alles als ZIP“, und die ZIP lässt sich wieder importieren.

## Third Person / First Person

Beim Anlegen einer Szene wählst du die Perspektive:

- **Third Person**: ganze Figur, Ansichten Vorne, Hinten, Links, Rechts (wie bisher; alle älteren Szenen sind Third Person)
- **First Person**: nur Schultern, Ober-/Unterarme und Hände
  - **Freihand**: beide Hände schweben vor dem Körper
  - **Mit Waffe**: die Figur hält ein Gewehr (rechte Hand am Griff, linke am Handschutz). Die Waffe hängt an der rechten Hand und bewegt sich mit.
  - **🔭 Ego-Sicht** (Taste V) im Editor: Du schaust aus den Augen der Figur, auch beim Abspielen der Pakete. Das Sichtfeld beträgt horizontal 90° wie in Unreal.
  - Beim Zeichnen ersetzt **Ego** die Hinten-Ansicht: Vorne, Links, Rechts, Ego.
  - „Grundpose“ setzt die First-Person-Haltung zurück.

## Pose-Editor

| Aktion | Bedienung |
|---|---|
| Körperteil / Fingerglied wählen | Linksklick |
| Auf ein Teil heranzoomen (gut für Finger) | Doppelklick |
| Gelenk drehen | Ringe des Gizmos oder X/Y/Z-Regler |
| Ganze Figur verschieben | „Bewegen“ (W), wählt automatisch die Hüfte |
| Hände | Vorlage wählen oder Regler „Hand schließen“ |
| Lokale/globale Achsen | Q |
| Rückgängig / Wiederholen | Strg+Z / Strg+Y |
| Pose als neues Paket | N |
| Vorschau abspielen | Leertaste |

- Auf den Szenennamen oben klicken, um die Szene umzubenennen.
- **Frames** = Dauer bis zum nächsten Paket (Timing für Vorschau und GLB).
- **Spiegeln / L → R / R → L** gelten auch für die Finger.

## Zeichnen (iPad)

- Paket und Ansicht wählen. „Alle 4“ zeigt die Übersicht.
- Stift (druckempfindlich), Linie, Pfeil, Radierer, 6 Farben.
- **Nur Pencil**: Sobald der Pencil benutzt wurde, zeichnen Finger und Handballen nicht mehr.
- **Vom vorherigen Paket**: übernimmt die Zeichnung derselben Ansicht aus dem vorherigen Paket (z. B. Spirale am Arm, der sich nicht bewegt). Mit ↶ rückgängig.
- **Spiegeln**: gestrichelte Achse senkrecht (↔) oder waagerecht (↕). Was du auf einer Seite zeichnest, erscheint gespiegelt auf der anderen. Die Achse sitzt automatisch in der Körpermitte und lässt sich am blauen Griff verschieben (Doppeltipp = zurück).
- **Zwiebelhaut**: Das vorherige Paket scheint durch.
- Gespeichert wird automatisch ein paar Sekunden nach dem letzten Strich und beim Wechseln der Ansicht.

## Blender / Unreal

- **Blender:** `Datei → Importieren → glTF 2.0` → GLB wählen. Du bekommst ein Armature (Mixamo-Namen inkl. Finger) und eine Action. Jedes Paket ist ein Keyframe. Die Szenen-FPS sollten zum Tool passen.
- **Unreal Engine 5:** GLB in den Content Browser ziehen → Skeletal Mesh + Animation Sequence. Mit dem **IK Retargeter** überträgst du die Animation auf deinen Charakter.
- Die Zeichnungen aus der ZIP kannst du in Blender als Referenzbilder in die passende Ansicht legen.

## Alte Daten übernehmen

Die ZIP aus der ersten Version (mit lokalem Python-Server) lässt sich auf der Startseite über **„ZIP importieren“** als Szene übernehmen, inklusive Posen und Zeichnungen.

## Technik

- Reines HTML/JavaScript, [three.js](https://threejs.org) r170 liegt unter `app/vendor/`
- Speicher: GitHub Git-Data-API (atomare Commits, automatische Zusammenführung) oder IndexedDB
- Ablage im Daten-Repo: `scenes/<id>/scene.json` (Posen als Quaternionen) und `scenes/<id>/drawings/<paket>_<ansicht>.png`
- Die Ansichten werden aus der Pose gerendert und nicht gespeichert, deshalb bleiben die Daten klein.
- Figur: ein `SkinnedMesh` mit 52 Knochen (Mixamo-Benennung, 15 Fingerknochen pro Hand)
- Lokal testen: `python -m http.server` im Repo-Ordner, dann http://localhost:8000/app/

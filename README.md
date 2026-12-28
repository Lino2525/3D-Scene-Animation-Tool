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
  - jede Szene startet freihändig; Waffen kommen im Editor dazu (siehe „Waffen“)
  - **🔭 Ego-Sicht** (Taste V) im Editor: Du schaust aus den Augen der Figur, auch beim Abspielen der Pakete. Das Sichtfeld beträgt horizontal 90° wie in Unreal.
  - Beim Zeichnen ersetzt **Ego** die Hinten-Ansicht: Vorne, Links, Rechts, Ego.
  - „Grundpose“ setzt die First-Person-Haltung zurück.

## Waffen (Gewehr, Pistole, Messer)

Die Modelle kommen direkt aus dem Spiel (`DENSK_Waffe_Gewehr.glb`, `_Pistole.glb`, `_Messer.glb`, erzeugt mit `export_tool_weapons.py`). Du lädst sie **einmal** im Pose-Editor über *Waffe → „Dateien …“*. Sie liegen dann im privaten Daten-Speicher unter `weapons/` und nie im öffentlichen Code-Repo.

- **Waffe: keine / Gewehr / Pistole / Messer** (rechte Spalte). Die Wurzel `<Waffe>_GripR` hängt mit Identität an `hand_r`, wie im Spiel.
- **Waffennormalhaltung / Zielhaltung wie im Spiel**: 1:1 die Haltung aus dem laufenden Spiel, ohne Atmen und Schwanken (`extras.densk.game_holds` der Waffendatei, aufgenommen mit `run_tool_pose_capture.ps1`). Waffennormalhaltung = Waffe locker gehalten, ohne durch Kimme und Korn zu schauen; Zielen = rechte Maustaste. Arme, Finger und Waffe stehen relativ zum Auge wie im Spiel; die Hände sitzen exakt auf ihren Griffen. Ändert sich die Haltung im Spiel, einfach die Waffendateien neu erzeugen und neu laden.
- **Rechte Hand**: Griff (`GripR`), am Lauf (`GripBarrelR`), Wurfgriff (`GripR_Throw`) oder frei. **Linke Hand am Griff (`GripL`)** per Zwei-Knochen-IK in Position und Drehung. Beim Umgreifen bleibt die Waffe, wo sie ist, und die Hand greift um.
- **Waffe anklicken**: verschieben (W) oder drehen (E). Die tragende Hand und die Hände am Griff folgen. Die **farbigen Kugeln** geben die Ellbogen-Richtung vor (Pol-Punkte, ziehbar).
- **🔗 Connect** (erscheint, wenn eine Handfläche gewählt ist): Die Waffe hängt starr an dieser Hand, so wie sie gerade zueinander stehen. Drehst du Hand, Unterarm oder Oberarm, geht die Waffe mit. Das gilt immer nur für die gewählte Hand. Nochmal klicken löst die Verbindung, die Waffe bleibt dann stehen.
- Griffe und Connect werden **pro Paket** gespeichert. Beim Export kommt keine Waffe in die Datei, nur `extras.densk.weapon` und `left_hand` bzw. `right_hand` (ab welcher Zeit welcher Griffpunkt, z. B. `[[0.0,"GripL"],[0.4,"frei"]]`). Connect wird nicht exportiert.
- **Eigene Modelle ohne Griffpunkte (z. B. Axt):** Wähl unter Waffe „Axt (Datei laden …)“ und dann deine `.glb`. Die Datei landet ebenfalls privat unter `weapons/Axt.glb`. Das Modell steht zuerst frei an der rechten Hand. Richte die Axt aus (anklicken, W/E) und stell die Hand getrennt davon. Wenn es passt, wählst du die Handfläche (links oder rechts) und klickst **🔗 Connect**. Danach geht die Axt mit jeder Hand- und Armbewegung mit.
- Erreicht ein Arm seinen Griffpunkt nicht, zeigt das Tool an, wie viele cm fehlen.

## UE5-Skelett, Lyra-Animationen importieren

Die Figur nutzt das **UE5-Mannequin-Skelett** (`root`, `pelvis`, `spine_01–05`, `clavicle_l`, `upperarm_l`, …, inkl. Finger und Mittelhand).
Ältere Szenen werden beim Öffnen automatisch auf das neue Skelett umgerechnet. Die alte Version bleibt in der Git-Historie des Daten-Repos.

**Einmalig: Referenzdateien laden (für 1:1-Übernahme)**
Auf der Startseite stehen zwei Felder untereinander: **DENSK_FP_Koerper_UE5** und **DENSK_TP_Koerper_UE5**. Rot umrandet = noch keine Datei, grün = geladen. Feld anklicken und die gleichnamige `.glb` wählen (DENSK: `C:\DENSK\Animationen\Basis`). Mehr ist nicht nötig: Eine neue First-Person-Szene nutzt automatisch DENSK_FP_Koerper_UE5, eine Third-Person-Szene DENSK_TP_Koerper_UE5. Beide haben dasselbe UE5-Skelett; neue Szenen und Importe nutzen genau dieses Skelett. Bestehende Szenen mit einem anderen Skelett zeigen im Editor oben ein Banner **„Umstellen“**.

**Animationen importieren**
- Startseite → **„Animation importieren“** → eine oder mehrere `.fbx`/`.glb` wählen (Unreal/Lyra, Mixamo, eigene GLB-Exporte).
- **FBX von anderen UE5-Charakteren** (gleiche Knochennamen, andere Proportionen, z. B. Marketplace-Animationen): Die Animation läuft direkt auf deinem UE5-Körper. Die Gelenkrichtungen weichen höchstens etwa 2° ab, die Hände wegen anderer Armlängen ein paar cm.
- **First Person: „Kopf bleibt am Auge“** (Standard). Im Spiel sitzt der Kopf des First-Person-Körpers am Auge. Bewegt die Datei Becken, Rumpf und Kopf mit, wird jede Pose so verschoben, dass der Kopf an seinem Platz bleibt. Die Arme bewegen sich dann relativ zum Kopf wie im Original, wie bei einer Kamera am Kopf. Liegen die Hände tiefer als das Sichtfeld (z. B. Holz hacken), schaust du in der Ego-Sicht mit gedrückter Maustaste nach unten.
- Nach dem Import öffnet der Editor gleich Paket 1.
- Jede Animation wird eine Szene. Alle *N* Frames entsteht ein Paket, das du bearbeiten, bezeichnen oder ergänzen kannst.
- Passt das Skelett der Datei zum Projekt-Skelett, werden die Posen **1:1** übernommen. Sonst rechnet das Tool sie über eine gemeinsame T-Pose um (Retargeting, ähnlich dem IK Retargeter).
- Root-Motion wird ins Becken übernommen.

**Zurück nach Unreal:** „GLB exportieren“ liefert Skelett + Animation mit UE5-Knochennamen. Mit dem Referenz-Skelett entspricht die Ruhepose SKM_Manny. Sonst ordnet der IK Retargeter die Knochen dank gleicher Namen automatisch zu.

> Lizenz: Lyra-/Epic-Inhalte nur privat verwenden. Exportierte FBX-Dateien nie in dieses (öffentliche) Code-Repo legen. Im Tool landen sie nur im privaten Daten-Repo.

## DENSK: Referenzdatei, Ego-Sicht und Export für Unreal 5.8

**Referenzdateien:** die beiden Felder auf der Startseite (siehe oben).
- Das Skelett wird **exakt** übernommen: Namen, Hierarchie und lokale Ruhe-Transformationen (Translation und Rotation, A-Pose), ungerundet und nicht neu ausgerichtet (glTF: Meter, Y oben, Blick +Z, rechte Seite −X).
- Die Dateien werden im privaten Daten-Repo mitgespeichert (nie im öffentlichen Code-Repo). First-Person-Szenen zeigen die **echten Ich-Arme**, Third-Person-Szenen den **echten Körper** statt der Gliederpuppe.
- Gepostet wird über lokale Rotationen relativ zur Ruhepose. Translationen gibt es nur bei `pelvis`.

**Ego-Sicht = Spielkamera:** Auge = Kopfknochen der Ruhepose + (0, −0,026, −0,007) m, Blick geradeaus +Z.
Arme mit vertikal 43° bei 16:9 (= 70° horizontal), Welt mit 90° horizontal, Bild fest 16:9. „▭ Rahmen“ markiert den Bildausschnitt.
In der Ego-Sicht siehst du dich mit gedrückter linker Maustaste um, „↺ Sicht zurücksetzen“ stellt den Blick wieder geradeaus. Gespeicherte Ansichten und das Zeichnen nutzen immer den Blick geradeaus.

**„Für Unreal exportieren“** (Editor → Export):
- GLB nur mit Knochen-Hierarchie und Animationsspuren, ohne Mesh und Materialien
- Spuren nur für Knochen, die von der Ruhepose abweichen; LINEAR; Schlüssel im 30-fps-Raster; eine Animation pro Datei
- Bei Loop wird am Ende wieder die erste Pose gesetzt, bei Einmal wird die letzte Pose bis zum Ende gehalten
- `animations[0].extras.densk = { view, loop, purpose, camera: { eye_from_head_m, vfov_deg: 43.0, aspect: 1.7778 } }`
- Dateiname: `Kategorie_Aktion_Ansicht_Loop|Einmal.glb` (Umlaute werden umgeschrieben)

**Eigenen Export wieder laden:** „+ Neue Szene“ → „Startposen aus eigenem Export“ → die `.glb` wählen. Die neue Szene startet mit genau diesen Paketen (Posen, Frames, Kategorie/Aktion, Loop, Zweck; FP/TP aus der Datei). „Animation importieren“ erkennt eigene Exporte ebenfalls und macht aus jedem Keyframe ein Paket.

## Pose-Editor

| Aktion | Bedienung |
|---|---|
| Körperteil / Fingerglied wählen | Linksklick |
| Auf ein Teil heranzoomen (gut für Finger) | Doppelklick |
| Gelenk drehen | Ringe des Gizmos oder X/Y/Z-Regler |
| Hand/Fuß frei ziehen (Arm/Bein folgt, IK) | Hand oder Fuß wählen → „Bewegen“ (W) → Pfeile ziehen |
| Ganze Figur verschieben | Rumpf wählen → „Bewegen“ (W) verschiebt das Becken |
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
- Figur: ein `SkinnedMesh`, das aus der Skelett-Definition der Szene gebaut wird (UE5-Benennung; Standard oder aus FBX importiert)
- Import: three.js FBXLoader/GLTFLoader (`app/vendor/three/addons/loaders`)
- Lokal testen: `python -m http.server` im Repo-Ordner, dann http://localhost:8000/app/

# ioBroker.valheim

[English](README.md) · [Deutsch](README.de.md)

Überwacht einen dedizierten Valheim-Server in ioBroker. Im Admin-Reiter **Valheim** stehen Docker-Status, Spielbereitschaft, Spieler, erkannte Ereignisse und die letzten Docker-Logzeilen. Ausgewählte Ereignisse können über [Mumbot](https://github.com/Mumcord/mumbot) im Mumble-Chat erscheinen.

## Installation

Voraussetzungen sind Node.js ab 20, js-controller ab 6.0.11, Admin ab 8.3.11 und der Container `valheim` auf dem Linux-Host von ioBroker. Der Helfer nutzt `/usr/bin/docker` und den lokalen Docker-Socket. Die sudoers-Regel erwartet den Linux-Benutzer `iobroker`.

1. Aktiviere in ioBroker Admin den Expertenmodus und installiere den Adapter über die benutzerdefinierte GitHub-URL `https://github.com/EvilEls/ioBroker.valheim`. Lege bei Bedarf eine Instanz an.
2. Installiere den Helfer auf dem Docker-Host aus einem Checkout des Repositorys.

   ```sh
   git clone https://github.com/EvilEls/ioBroker.valheim.git
   cd ioBroker.valheim
   sudo install -d -m 0755 /usr/local/libexec
   sudo install -o root -g root -m 0755 host/iobroker-valheim-docker /usr/local/libexec/iobroker-valheim-docker
   sudo visudo -cf host/iobroker-valheim.sudoers &&
     sudo install -o root -g root -m 0440 host/iobroker-valheim.sudoers /etc/sudoers.d/iobroker-valheim
   sudo -u iobroker sudo -n /usr/local/libexec/iobroker-valheim-docker status
   ```

3. Öffne **Valheim** in der Admin-Seitenleiste. Die Reiter **Ereignisse**, **Docker-Logs** und **Spieler** sind durchsuchbar. In **Ereignisse** kannst du zusätzlich nach Kategorie filtern. Die Zeiten werden lokal angezeigt, beim Darüberfahren erscheint der UTC-Zeitstempel.

### Valheim über Admin neu starten

Wähle in der Karte **Spielserver** die Schaltfläche **Server neu starten** und bestätige den Neustart. Der Dialog zeigt an, wie viele Spieler der Adapter als online erkannt hat. Die Übersicht wartet auf einen neuen Containerstart und anschließend auf die Spielbereitschaft. Der Status steht auch in `valheim.0.info.restartStatus`.

Bei einer bestehenden Installation aktualisierst du den Checkout und installierst den Helfer und die sudoers-Regel wie in Schritt 2. Installiere den Adapter erneut über dieselbe GitHub-URL in Admin. Mit `sudo -u iobroker sudo -n -l /usr/local/libexec/iobroker-valheim-docker restart` prüfst du die Berechtigung, ohne einen Neustart auszulösen.

## Konfiguration

| Einstellung | Standard | Bedeutung |
|---|---|---|
| Log-Polling | 5 Sekunden | Abstand zwischen Docker-Abfragen. Einstellbar von 1 bis 300 Sekunden. |
| Zeilen in der Logansicht | 100 | 10 bis 250 Zeilen. Der optionale Textfilter wirkt sich nur auf die Vorschau aus. |
| Ziel-State für Ereignisse | `0_userdata.0.Valheim.lastEvent` | Vorhandener beschreibbarer String-State für das letzte Ereignis als JSON. |
| Ziel-State für Welt-Saves | `0_userdata.0.Valheim.lastSuccessfulSave` | Vorhandener beschreibbarer String-State für den letzten erfolgreichen Save als ISO-UTC-Zeitstempel. |

Leere Ziel-Felder deaktivieren die zusätzlichen Writes. Die adaptereigenen States werden weiterhin gepflegt. Pro Abfrage liest der Adapter bis zu 500 Docker-Logzeilen und überspringt Überschneidungen. Historische Zeilen können die Anzeige und aktive Sitzungen wiederherstellen.

Unter **Spieler** kannst du erkannte Steam-IDs und Charakternamen einsehen, importieren oder manuell zuordnen. Eine manuelle Namenszuordnung hat in Mumble-Meldungen Vorrang. Gleichzeitige Steam-Logins können dazu führen, dass ein Beitritt oder Abgang keiner ID eindeutig zugeordnet werden kann.

## Mumble

1. Starte [Mumbot im Webhook-Modus](https://github.com/Mumcord/mumbot/blob/main/docs/webhook.md) mit einem API-Schlüssel und Schreibrecht für die gewünschten Kanäle.
2. Trage die Mumbot-Basis-URL und den API-Schlüssel unter **Mumble** ein. Wähle einen Standardkanal oder gib eine Kanal-ID wie `1` oder `#1` ein.
3. Aktiviere **Automatisch in Mumble posten** und füge pro gewünschtem Ereignis eine Posting-Regel hinzu. Eine leere Kanal-ID in der Regel nutzt den Standardkanal. Verzögerung und Mindestabstand je Kanal sind einstellbar. Speichere die Einstellungen.

### Crossplay-Joincode im Chat

Der aktuelle Code erscheint unter **Docker-Logs** und als String in `valheim.0.info.joinCode`. In der Logvorschau wird er maskiert. Der Adapter kann nur Codes aus den Logzeilen erkennen, die Docker beim Abruf noch liefert. [Valheim-Crossplay-Anleitung](https://www.valheimgame.com/support/crossplay-faq/)

Lege für Chatmeldungen die aktivierte Posting-Regel **Crossplay-Joincode geändert** an. Wiederholte Zeilen mit demselben Code lösen keine weitere Meldung aus. Ein beim ersten Abruf gefundener Code ist der Ausgangswert, sofern in ioBroker kein anderer Code gespeichert war.

### Crossplay-Joincode in der Kanalbeschreibung

1. Konfiguriere in [ioBroker.mumble-server](https://github.com/EvilEls/ioBroker.mumble-server) den separaten Ice-Schreibschlüssel und aktiviere **Änderungen an Kanalbeschreibungen zulassen**. In Version 0.2.2 heißt die Option **Valheim darf Kanalbeschreibungen aktualisieren**.
2. Aktiviere in den Valheim-Instanzeinstellungen unter **Mumble** die Option **Joincode in der Kanalbeschreibung anzeigen**. Wähle eine laufende Mumble-Server-Instanz und den Zielkanal. Wenn das Kanalfeld leer bleibt, gilt die Standardkanal-ID aus den Valheim-Einstellungen.
3. Speichere. Der erste erkannte Code erscheint in der Kanalbeschreibung. Spätere Änderungen ersetzen dieselbe Zeile. **Sprache für Joincode-Meldungen** steuert die deutsche oder englische Beschriftung.

Der Mumble-Server-Adapter ergänzt den vorhandenen Text um eine Zeile wie **Mein Server Crossplay-Joincode:** `012345`. Solange der Schalter aktiv ist, erscheint der Code ausschließlich in der Kanalbeschreibung. Die übrigen Posting-Regeln laufen weiterhin über Mumbot. Die Beschreibung zeigt bei einem Serverstopp den zuletzt erkannten Code. Wenn du wieder auf Chatmeldungen umstellst, kannst du die gespeicherte Zeile in Mumble entfernen.

### Nachrichtenvorlagen

Unter **Nachrichtenvorlagen** kannst du die Vorlagen pro Ereignis bearbeiten. Leere Felder verwenden ihren Standardtext. Für Joincode-Meldungen stehen getrennte englische und deutsche Vorlagen bereit, Englisch ist voreingestellt. Der Testknopf verwendet die Testvorlage aus dem Formular und die gespeicherten Mumbot-Zugangsdaten.

| Vorlage | Platzhalter |
|---|---|
| Spielerereignisse | `{{player}}` |
| Raid und Zufallsereignis | `{{eventName}}`, `{{eventId}}` |
| Erfolgreicher Welt-Save | `{{durationMs}}`, sofern gemeldet |
| Serverversion | `{{version}}`, `{{networkVersion}}` |
| Crossplay-Joincode geändert | `{{joinCode}}` |

### Backup-Abschluss

Der Adapter erkennt den Beginn eines Backups und bekannte Fehler im Log. Für den erfolgreichen Abschluss kann der [Post-Backup-Hook des Valheim-Images](https://github.com/community-valheim-tools/valheim-server-docker#event-hooks) nach dem Backup die folgende Markierung ausgeben.

```yaml
POST_BACKUP_HOOK: 'test -e "@BACKUP_FILE@" && echo VALHEIM_IOBROKER_BACKUP_FINISHED'
```

## ioBroker-States und Ereignisse

Die **Valheim**-Übersicht zeigt die Spielversion aus dem Startlog und den aktuellen Stand von `lloesche/valheim-server:latest` auf Docker Hub. Die Spielversion wird separat über SteamCMD aktualisiert. Liegt die Versionszeile beim ersten Abruf bereits außerhalb des verfügbaren Logs, erscheint die Spielversion nach dem nächsten protokollierten Start.

Die Docker-Hub-Daten werden sechs Stunden zwischengespeichert. Die Übersicht zeigt, sofern verfügbar, den Build-Tag und ansonsten einen kurzen Digest. Bei einem Ausfall bleibt das letzte erfolgreiche Ergebnis sichtbar.

| Unter `valheim.0` | Inhalt |
|---|---|
| `info.*` | Docker-Verbindung, Container- und Spielstatus, letzter Abruf, letzter Neustart und Fehler. |
| `info.serverVersion`, `info.dockerImageLatest` | Erkannte Spielversion und Metadaten des Docker-Hub-Images als JSON. |
| `info.joinCode`, `info.lastJoinCodeDescriptionError` | Aktueller Crossplay-Code und letzter Fehler beim Aktualisieren der Kanalbeschreibung. |
| `events.lastEvent`, `events.recent` | Letztes Ereignis als JSON und Vorschau der Ereignisse. |
| `players.observed`, `players.overview` | Erkannte Steam-ID-Zuordnungen und Spielerübersicht. |
| `world.lastSuccessfulSave` | Zeitstempel des letzten erfolgreichen Welt-Saves. |

Zu den Ereignissen gehören Beitritt, Verlassen, Tod, Respawn, Raid, erfolgreiche und fehlgeschlagene Saves, das Laden einer alten Welt, Serverversion, Spielbereitschaft, Neustart und Backup-Status. Der Joincode bleibt über seinen eigenen State abrufbar.

## Fehler finden

- **Docker nicht erreichbar.** Prüfe, ob der Helfer als Benutzer `iobroker` ausgeführt werden kann.
- **Kanalbeschreibung fehlt.** Prüfe in den Valheim-Einstellungen unter **Mumble** den Fehlerstatus für die Joincode-Kanalbeschreibung. Kontrolliere Zielinstanz, Kanal und Ice-Schreibschlüssel.
- **Chatmeldung fehlt.** Prüfe den Mumbot-Verbindungstest, die Kanalberechtigung und die aktivierte Posting-Regel.

## Entwicklung

Mit `npm test` startest du die Tests. Der Adapter steht unter der [MIT-Lizenz](LICENSE).

# sicherissicher v0.1.0 (Node-Version)

> Erste Version des Projekts, das heute **uffjepasst** heißt. Die aktuelle Fassung
> (PHP-Website für normales Webhosting + Windows-Manager) liegt unter
> [herzlichenglueckwunsch/uffjepasst-public](https://github.com/herzlichenglueckwunsch/uffjepasst-public).
> Diese Version läuft auf einem eigenen Server (Node.js, nginx, systemd).

Anonymes Awareness-Meldetool als Progressive Web App. Zwei installierbare Apps
auf einem Server:

- **`/`** — öffentliche Meldeseite für Gäste, per QR-Code erreichbar, kein Login,
  keine Cookies, kein Tracking.
- **`/admin/`** — Backend für das Awareness-Team, passwortgeschützt, mit
  Notfall-Push und Live-Übersicht.

Ausführliche Begründung von Stack, Datenmodell und Verschlüsselung:
[`doku/00-stack-und-entscheidungen.md`](doku/00-stack-und-entscheidungen.md)
Einrichtung Schritt fuer Schritt: [`_betrieb/EINRICHTUNG.md`](_betrieb/EINRICHTUNG.md) · für Laien: [`_betrieb/ANLEITUNG-FUER-EINSTEIGER.md`](_betrieb/ANLEITUNG-FUER-EINSTEIGER.md)

---

## Schnellstart (lokal)

```bash
npm install
npm run keys            # Schlüssel erzeugen
cp .env.example .env    # und die Schlüssel eintragen
npm run icons           # PWA-Icons aus den SVGs erzeugen
npm run setup -- --user deinname
npm start
```

Dann `http://localhost:3000/` (Meldeseite) und `http://localhost:3000/admin/`.

## Befehle

| Befehl | Zweck |
|---|---|
| `npm start` | Server starten |
| `npm run dev` | Server mit Auto-Reload |
| `npm run keys` | Verschlüsselungs- und VAPID-Schlüssel erzeugen |
| `npm run icons` | PNG-Icons für beide PWAs aus den SVGs bauen |
| `npm run setup -- --user NAME` | Datenbank anlegen + erstes Owner-Konto |
| `npm run admin:add -- --user NAME` | weiteres Konto |
| `npm run admin:passwd -- --user NAME` | Passwort zurücksetzen |
| `npm run doctor` | Systemcheck: ist dieser Server startklar? |
| `npm run doctor:online` | zusätzlich SMTP, IMAP und Twilio testen (verschickt nichts) |
| `npm run selftest` | alle drei Testläufe: 65 + 36 + 62 Prüfungen |
| `npm run selftest:app` | 65 Prüfungen gegen eine Wegwerf-Datenbank (Server läuft mit) |
| `npm run selftest:relay` | 36 Prüfungen für E-Mail-Relay und Löschfrist (lokaler SMTP-Sink) |
| `npm run selftest:alarm` | 62 Prüfungen für Dienstplan, SMS und Web Push (lokale Mocks) |

## Was ohne Konfiguration trotzdem läuft

Fehlt ein Zugang, wird der zugehörige Kanal sauber abgeschaltet statt zu
krachen:

| fehlt | Folge |
|---|---|
| `SMTP_HOST` | Kontaktfeld verschwindet von der öffentlichen Seite, Antworten gehen nicht |
| `IMAP_HOST` | Antworten des Melders werden nicht abgeholt (ausgehend geht weiter) |
| `TWILIO_*` | kein SMS-Alarm, Push läuft weiter |
| `VAPID_*` | kein Push, SMS läuft weiter |

Im Backend unter **Einstellungen → Systemstatus** steht, was gerade an ist.

## Aufbau

```
server.js                 Einstieg, Security-Header, Routing, Statik
src/lib/
  config.js               .env einlesen + Startvoraussetzungen prüfen
  crypto.js               AES-256-GCM, scrypt, Tokens
  db.js                   SQLite-Schema + Einstellungen
  auth.js                 Sessions, Login, CSRF
  ratelimit.js            Rate-Limit ohne IP-Speicherung
  duty.js                 "wer ist jetzt im Dienst"
  uploads.js              EXIF entfernen, komprimieren, verschlüsseln
  retention.js            automatische Löschfrist
  audit.js                Audit-Log
  util.js                 Kleinkram
src/routes/
  public.js               Meldeformular + Notfall-Button
  admin.js                Login, Meldungen, Thread, Notizen, Export
  admin-team.js           Personen, Schichten, Alarm-Test
  admin-settings.js       Feature-Flags, Orte, Konten, Push, QR, Status
src/notify/
  alarm.js                Notfall: SMS + Push parallel
  sms.js                  Twilio
  push.js                 Web Push (VAPID)
  mailer.js               ausgehendes Relay
  imap.js                 eingehendes Relay (Polling)
public/app/               öffentliche PWA
public/admin/             Admin-PWA
scripts/                  Setup, Schlüssel, Icons, Selbsttest
data/                     SQLite + verschlüsselte Fotos (nicht ins Repo)
```

## Bekannte Grenzen

- Der Verschlüsselungsschlüssel liegt auf demselben Server wie die Datenbank.
  Das schützt gegen geklaute Backups, nicht gegen Root auf der laufenden
  Maschine. Siehe Doku.
- Das eingehende Relay pollt per IMAP (Standard 60 s). Antworten kommen also
  nicht in Echtzeit an.
- Die Relay-Logik ist gegen einen lokalen SMTP-Sink und selbst gebaute
  MIME-Mails getestet, aber noch nie gegen einen echten Mailserver gelaufen.
  Der IMAP-Abruf selbst (Verbindung, Suche, Löschen) ist ungetestet.
- Service Worker und Push lassen sich nur in einem echten Browser über HTTPS
  (oder `localhost`) testen, nicht in eingebetteten Vorschau-Ansichten.


## Lizenz

[GNU Affero General Public License v3.0](LICENSE) – nutzen, verändern und weitergeben erlaubt. Wer eine veränderte Fassung betreibt (auch nur als Website), muss deren Quelltext ebenfalls offenlegen.

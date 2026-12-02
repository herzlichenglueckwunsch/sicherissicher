# Versionen

Im ursprünglichen Projekt lagen Arbeitsstände in `02_versionen/`, fertige Pakete in `03_ready-to-upload/`; dieses Repo enthält das Paket v0.1.0.

---

## v0.1.0 — 2026-09-17

Erste vollständige Fassung. Alles aus dem Ursprungs-Prompt ist umgesetzt.

**Öffentliche Meldeseite (PWA, Scope `/`)**
- Meldeformular: Freitext (Pflicht), Ortsauswahl, Orts-Freitext, Zeitangabe,
  Personenbeschreibung, Foto-Upload, optionales Kontaktfeld
- Notfall-Button mit Zwischenbestätigung
- installierbar, offlinefähige App-Shell, neutrales Icon („Melden")
- keine Cookies, kein Tracking, keine externen Requests

**Admin-Backend (PWA, Scope `/admin/`)**
- Login (scrypt), Session-Cookie mit `Path=/admin`, CSRF-Schutz
- Live-Liste mit Badge, Filter nach Status/Ort/Verknüpfung/ungelesen
- Detailansicht: Status, Fotos, interne Notizen, Antwort-Thread
- manuelle Verknüpfung zu „Person"/„Ort" über Events hinweg
- Team- und Schichtverwaltung, manuelles An/Aus pro Person
- Alarm-Test, Push-Registrierung, Test-Push
- Feature-Flags und Texte der öffentlichen Seite, sofort live
- Orte, Löschfrist, QR-Code-Download, CSV-/JSON-Export, Audit-Log, Konten
- Onboarding-Screen, der die iOS-Push-Einschränkung vorab erklärt

**Notfall**
- SMS (Twilio REST) und Web Push (VAPID) parallel an alle im Dienst
- Fallback auf alle aktiven Personen, wenn niemand eingeteilt ist

**E-Mail-Relay**
- ausgehend über SMTP von `meldung-<alias>@relay.domain`
- eingehend per IMAP-Polling, Zuordnung über den Alias im Local-Part
- verarbeitete Mails werden im Postfach gelöscht (enthalten Klartext-Adresse)

**Sicherheit**
- AES-256-GCM auf Meldungstext, Personenbeschreibung, Zeitangabe,
  Kontaktadresse, Notizen, Thread, Telefonnummern, Push-Subscriptions, Fotos
- Schlüsselrotation über `APP_ENCRYPTION_KEY_OLD` vorbereitet
- Rate-Limit über rotierendes RAM-Salt statt gespeicherter IP
- Honeypot-Felder + signierter Formular-Token mit Mindest-Ausfüllzeit
- strikte CSP ohne Inline-Skripte, HSTS, `no-referrer`, kein Access-Log
- EXIF-Entfernung durch Neukodierung als WebP
- Audit-Log ohne IP und ohne User-Agent
- konfigurierbare automatische Löschfrist

**Geräte-Selbstcheck (Einstellungen)**
- prüft auf dem Gerät selbst: App-Modus vs. Browser-Tab, Service-Worker-Status,
  Manifest, Benachrichtigungs-Erlaubnis, Push-Abo (auch: kennt der Server es?),
  serverseitige Kanäle und ob für dieses Konto eine Telefonnummer als
  SMS-Rückfallebene hinterlegt ist
- jede Zeile grün / gelb / rot mit konkreter Handlungsanweisung

**Systemcheck `npm run doctor`**
- geht die komplette `.env` durch: Schlüssellängen, Platzhalter, URL-Form,
  `COOKIE_SECURE` gegen `http`, Port-/TLS-Kombinationen bei SMTP und IMAP,
  Twilio-SID- und Nummernformat, VAPID-Schlüsselform und `VAPID_SUBJECT`
- prüft Node-Version, native Module, Schreibrechte, freien Port
- prüft den Datenbestand: Owner-Konto da? Telefonnummern hinterlegt?
  Personen mit Konto verknüpft? Löschfrist gesetzt? SMS-Tageslimit gesetzt?
- `--online` testet zusätzlich SMTP-, IMAP- und Twilio-Anmeldung, ohne
  irgendetwas zu verschicken
- Exit-Code 1 bei echten Problemen, damit es sich skripten lässt

**SMS-Kostenschutz (Einstellungen → Kostenschutz SMS)**
- tägliches Limit für SMS-*Versuche*, unabhängig davon, wie oft der
  Notfall-Button gedrückt wurde — schützt das Twilio-Guthaben davor, an
  einem Abend leergeräumt zu werden
- betrifft ausschließlich SMS: Web Push hat kein Budget und geht bei jedem
  Alarm weiter raus, auch wenn das SMS-Limit erschöpft ist
- Standard 60/Tag (≈5,40€ worst case bei ~9 Cent/SMS), live im Backend
  änderbar, 0 = kein Limit
- setzt sich um Mitternacht (UTC) automatisch zurück, kein Cronjob nötig
- Systemstatus zeigt den Tagesverbrauch live; `doctor.js` warnt, wenn
  Twilio konfiguriert, das Limit aber auf 0 steht
- ergänzt den Twilio-seitigen Riegel (kein Auto-Recharge, festes Guthaben
  laden) — der eine schützt bulletproof über den ganzen Account, der
  andere sorgt dafür, dass an einem einzelnen Abend noch Budget für einen
  echten Notfall übrig bleibt, falls jemand den Button missbraucht

**Verbindungsprüfungen im Backend** (Einstellungen → Systemstatus)
- „E-Mail-Versand", „Postfach", „Twilio" prüfen die Gegenstelle, ohne etwas zu
  verschicken; „Jetzt abrufen" holt das Postfach sofort ab
- Fehlermeldungen kommen mit Tipp: App-Passwort nötig, falscher Port, Ordner
  existiert nicht, Trial-Account verschickt nur an verifizierte Nummern

**Werkzeuge**
- `npm run selftest`: 163 Prüfungen in drei Läufen (65 gegen den laufenden
  Server, 36 für Relay und Löschfrist, 62 für Dienstplan, SMS, Push und SMS-Kostenschutz), inkl.
  Klartextsuche in der rohen DB-Datei
- `npm run keys`, `npm run icons`, `npm run setup`, `admin:add`, `admin:passwd`
- `release.mjs` baut das Upload-Paket

### Beim Bauen gefunden und behoben
- `.card { display: flex }` überschrieb das `hidden`-Attribut — der
  Notfall-Dialog war beim Laden sichtbar. `[hidden] { display:none !important }`
  in beide Stylesheets.
- `app.get('/admin')` als Redirect auf `/admin/` traf sich ohne „strict routing"
  selbst → Endlosschleife. Redirect entfernt, eine Route deckt beides ab.
- **`navigator.serviceWorker.ready` löst nie auf**, wenn sich auf dem Gerät kein
  Service Worker registrieren lässt (privater Modus, blockierter Speicher,
  Browser-Policy). Die Push-Karte blieb dadurch stumm leer, statt das Problem zu
  melden — genau der Fall, der erst im Notfall auffällt. Jetzt mit harter Frist
  (`swReady()`) und klarer Meldung: „Service Worker startet hier nicht,
  verlasst euch auf diesem Gerät auf SMS."

### Fotos: nachgewiesen statt behauptet
Mit einem JPEG, in das nachweislich EXIF (Copyright, Artist, Model, GPS-Refs)
geschrieben wurde:
- das gespeicherte Bild ist gültiges WebP, aber `sharp.metadata()` findet
  **keinen EXIF-Block** mehr, und der Marker ist aus den Bytes verschwunden
- die Datei auf der Platte beginnt mit `SIS1`, enthält weder JPEG- noch
  WebP-Signatur und ist ohne Schlüssel nicht als Bild erkennbar
- Fotos sind ohne Login nicht abrufbar und werden mit `no-store` ausgeliefert
- mehr Bilder als erlaubt werden serverseitig gekappt (5 hochgeladen → 3
  gespeichert)

### E-Mail-Relay: gegen lokalen SMTP-Sink geprüft
`scripts/smtp-sink.js` ist ein winziger SMTP-Server, der alles annimmt und
nichts zustellt — damit lässt sich der Relay-Weg vollständig prüfen, ohne echte
Zugangsdaten und ohne dass eine Mail das Gerät verlässt:
- Umschlag-Absender, `From` und `Reply-To` sind die Alias-Adresse, nie die echte
- Empfänger ist die entschlüsselte Adresse, `X-Entity-Ref-ID` trägt den Alias
- eingehend über dieselbe `ingest()`-Funktion wie der IMAP-Poller: Zuordnung
  über `To` **und** über `Delivered-To`, Plus-Suffixe werden toleriert
- doppelt zugestellte Mails landen nur einmal im Thread (Message-ID)
- fremde und unbekannte Aliase werden nicht zugeordnet
- Zitat-Erkennung greift bei den üblichen Clients („On … wrote:", „Von:",
  Signaturtrenner `-- `)

### Löschfrist: geprüft
- Meldung älter als die Frist → Meldung, Thread, Notizen, Foto-Einträge **und
  die Fotodatei auf der Platte** sind weg
- frische Meldungen bleiben, `retention_days = 0` schaltet das Aufräumen ab

### Statisch geprüft (neu im Selbsttest)
- alle Dateien der Service-Worker-Shells sind erreichbar (eine tote Datei würde
  `cache.addAll` scheitern lassen und den Offline-Modus still kaputtmachen)
- alle Manifest-Icons existieren, `start_url` liegt im Scope, Content-Type stimmt
- `apple-touch-icon` auf allen drei Seiten vorhanden
- **keine einzige externe URL** in HTML/CSS/JS/Manifest — die Zusage „keine
  CDNs, keine Fremd-Fonts" wird nachgeprüft statt behauptet

### Notfallkette: gegen lokale Mocks geprüft
Twilio und der Push-Dienst werden im Selbsttest durch lokale Server ersetzt.
Damit ist alles nachgewiesen, was auf unserer Seite schiefgehen kann:
- **Dienstplan:** laufende Schicht, manuelles An/Aus, Rückkehr auf „Plan",
  deaktivierte Personen, Fallback wenn niemand eingeteilt ist
- **SMS:** richtige Nummer, Basic-Auth, korrekter Twilio-Endpunkt, Textlänge
  unter 320 Zeichen, `[TEST]`-Markierung, Personen ohne Nummer werden gezählt
- **Push:** die Nutzlast wird mit dem privaten Schlüssel eines nachgebauten
  „Browsers" wieder **entschlüsselt** (RFC 8291) und inhaltlich geprüft —
  Titel, Text, Deeplink und Notfall-Kennzeichen kommen unverändert an. Die
  VAPID-Signatur wird gegen den öffentlichen Schlüssel verifiziert.
- **Ausfälle:** abgelaufene Abos (410) werden entfernt, vorübergehende Fehler
  (500) nur gezählt; fällt Twilio aus, geht Push trotzdem raus — und der
  ausgefallene Kanal wird gemeldet statt verschwiegen

### Design
- beide Oberflächen auf ein gemeinsames Token-System umgestellt, hell und
  dunkel durchgezeichnet
- Selects mit eigenem Chevron, Datei-Auswahl im gleichen Stil statt rohem
  Browser-Knopf (Icons als Inline-SVG, kein externer Request)
- Notfall-Bereich farblich abgesetzt, Button mit Warnsymbol
- Meldungsliste mit farbigem Statusstreifen links statt nur Randfarbe,
  dreizeiliger Textabschnitt, klarere Status-Pills
- Danke-Ansicht mit Häkchen-Symbol, Kennung als abgesetzter Block
- `prefers-reduced-motion` respektiert, Fokusringe überall sichtbar

### Noch offen / nicht geprüft
- **Service Worker und Push sind weiterhin nicht in einem echten Browser
  verifiziert.** Nachgewiesen ist inzwischen immerhin, dass es nicht am Code
  liegt: in der eingebetteten Vorschau scheitert auch ein einzeiliger leerer
  Service Worker, während `fetch()` dieselbe Datei problemlos lädt — die
  Vorschau blockiert SW-Registrierung generell. Vor dem ersten Einsatz einmal
  in echtem Chrome **und** echtem Safari durchspielen; der Geräte-Selbstcheck
  in den Einstellungen sagt dort in Klartext, was fehlt.
- **Die Gegenstellen selbst** bleiben ungeprüft: ob Twilio die SMS zustellt,
  ob Google/Apple den Push ausliefern, ob ein echter Mailserver mit TLS und
  Auth sich so verhält wie der lokale Sink. Alles bis zur Netzwerkgrenze ist
  getestet, alles dahinter nicht — dafür gibt es `npm run doctor:online` und
  die Verbindungsprüfungen im Backend.
- Der **IMAP-Abruf** (Verbindung, `search`, Download, Löschen im Postfach) ist
  nur über `verifyConnection()` abgesichert; geprüft ist die Verarbeitung der
  Mails, die er liefert.
- Kein automatisches Backup, keine Mehrsprachigkeit, kein Rollen-Feinschliff
  über `admin`/`owner` hinaus.

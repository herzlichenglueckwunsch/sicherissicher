# sicherissicher aufsetzen — die Anleitung für Einsteiger

Du musst kein Programmierer sein. Du musst nur Befehle **abtippen oder
kopieren** und Ergebnisse **vergleichen** können. Alles, was ein Fachbegriff
ist, wird beim ersten Auftauchen erklärt.

---

## Das große Bild: vier Stufen

```
 STUFE A            STUFE B               STUFE C              STUFE D
 Auf dem eigenen    Auf einen gemieteten  SMS und E-Mail       Crew einrichten,
 Computer           Server im Internet    dazuschalten         QR-Codes aufhängen
 ausprobieren       stellen
 ─────────────      ──────────────────    ─────────────────    ─────────────────
 kostenlos          ~5 € pro Monat        ~1–10 € pro Monat    kostet nichts extra
 ~20 Minuten        ~1–2 Stunden          je ~30 Minuten       ~1 Stunde
```

**Meine klare Empfehlung: nicht alles auf einmal.** Geh die Stufen der Reihe
nach und höre nach jeder auf, wenn du sicher bist, dass sie klappt. Ein Fehler
ist in Stufe A in zwei Minuten gefunden — auf dem Server in Stufe B kostet
derselbe Fehler dich eine Stunde.

### Was ist getestet und was nicht? (ehrlich)

| Stufe | Stand |
|---|---|
| **A** (eigener Computer) | **Komplett durchgespielt** auf einem frischen Stand: Installation, Konto anlegen, starten, anmelden, alle 163 automatischen Tests grün. |
| **B** (Server) | Alle Einzelteile sind vorbereitet und geprüft. **Aber auf einem echten Server im Internet ist es noch nie gelaufen.** Erwarte, dass du einmal Hilfe brauchst — dafür gibt es den Systemcheck (unten). |
| **C** (SMS/Mail) | Die Anbindung ist gegen Nachbauten getestet, **nicht** gegen echtes Twilio oder einen echten Mailserver. Der erste echte Test ist deine erste echte SMS. |
| **Push aufs Handy** | Kann man **nur** auf einem echten Server mit https und einem echten Handy testen. Das ist der wichtigste Test überhaupt (siehe Stufe D). |

---

## Kleines Wörterbuch

| Wort | Bedeutung |
|---|---|
| **Terminal** | Ein Fenster, in das du Befehle tippst. Unter Windows: „Eingabeaufforderung" (`cmd`) oder „PowerShell". |
| **Node.js** | Das Programm, das sicherissicher ausführt. Wie ein Abspielgerät für diese Art Software. |
| **npm** | Kommt mit Node.js mit. Lädt die Bausteine herunter, die sicherissicher braucht. |
| **Server / VPS** | Ein Computer in einem Rechenzentrum, den du mietest und der Tag und Nacht läuft. Dein Heim-PC soll nicht dauerhaft laufen müssen. |
| **Domain** | Der Name der Seite, z. B. `melden.deinclub.de`. |
| **DNS** | Das „Telefonbuch" des Internets: sagt, welche Domain zu welchem Server gehört. |
| **https / Schloss-Symbol** | Verschlüsselte Verbindung. **Pflicht** — ohne https funktioniert Push auf dem Handy nicht. |
| **`.env`-Datei** | Die Einstellungsdatei mit allen Passwörtern und Schlüsseln. Bleibt geheim. |
| **Push** | Benachrichtigung, die direkt aufs Handy-Display kommt (wie bei WhatsApp). Kostenlos. |
| **SMS über Twilio** | Echte SMS an Handynummern. Kostet pro Nachricht Geld. |
| **PWA** | Eine Webseite, die man wie eine App auf den Startbildschirm legen kann. |

---

# STUFE A — Auf dem eigenen Computer ausprobieren

**Ziel:** Du siehst die Meldeseite und das Backend mit eigenen Augen, schickst
eine Testmeldung ab und liest sie im Backend. Kostet nichts, geht nichts kaputt,
und du lernst die Oberfläche kennen.

**Was hier NICHT geht:** SMS, E-Mail, Push aufs Handy. Das braucht Stufe B/C.

## A1 — Node.js installieren (einmalig)

1. Auf **nodejs.org** gehen.
2. Den großen grünen Knopf **„LTS"** herunterladen und installieren
   (immer „Weiter" klicken, nichts ändern).
3. Prüfen, dass es geklappt hat: Terminal öffnen und eintippen:

```
node -v
```

Es muss eine Zahl wie `v22.x.x` erscheinen. **Wichtig: mindestens `v20`.**

## A2 — Terminal im richtigen Ordner öffnen

1. Im Windows-Explorer den Ordner öffnen:
   `dein Projektordner (dieses Repo)`
2. Oben in die **Adressleiste** klicken (dort, wo der Pfad steht), den Text
   löschen, **`cmd`** tippen, Enter.

Es öffnet sich ein schwarzes Fenster, das schon im richtigen Ordner steht.

> **Warum `cmd` und nicht PowerShell?** PowerShell kann unter Windows mit der
> roten Meldung *„Die Ausführung von Skripts ist auf diesem System deaktiviert"*
> abbrechen. Das ist eine Windows-Sicherheitseinstellung, kein Fehler von
> sicherissicher. Die Eingabeaufforderung (`cmd`) hat das Problem nicht.

## A3 — Bausteine herunterladen

```
npm install
```

Dauert etwa 15 Sekunden bis eine Minute. Am Ende steht so etwas wie
`added 203 packages`. Gelbe Hinweise („npm notice", „deprecated") darfst du
**ignorieren**. Rot und „ERR!" wäre ein Problem.

## A4 — Einstellungsdatei anlegen

Erst die Vorlage kopieren:

```
copy .env.example .env
```

Dann Schlüssel erzeugen lassen:

```
npm run keys
```

Es erscheinen vier Zeilen zwischen Strichen, ungefähr so:

```
APP_ENCRYPTION_KEY=WUTfgc78dGKcAasa...
APP_HMAC_KEY=dG1P0p8sboCJyw+h9G2u...
VAPID_PUBLIC_KEY=BMub8TbQuGdMH4mx...
VAPID_PRIVATE_KEY=J3fA6hyPjHNnezWF...
```

**Diese vier Zeilen markieren und kopieren** (Maus ziehen, dann Rechtsklick).

Jetzt die Einstellungsdatei öffnen:

```
notepad .env
```

1. Mit **Strg + Ende** ganz ans Ende der Datei springen.
2. Eine Leerzeile lassen und die **vier kopierten Zeilen einfügen** (Strg + V).
3. **Darunter** diese fünf Zeilen eintippen oder einfügen:

```
NODE_ENV=development
PUBLIC_BASE_URL=http://localhost:3000
TRUST_PROXY=0
COOKIE_SECURE=0
VAPID_SUBJECT=mailto:deine-echte@mailadresse.de
```

4. **Strg + S** zum Speichern, Notepad schließen.

> **Warum ans Ende?** Weiter oben in der Datei stehen dieselben Namen schon,
> aber leer. Wenn derselbe Name mehrfach vorkommt, **gewinnt die letzte
> Zeile**. Das ist so gewollt und getestet.
>
> **Warum diese fünf Zeilen?** Die Vorlage ist für den echten Server
> eingestellt (verschlüsselte Verbindung erzwungen). Auf deinem eigenen
> Computer gibt es kein https, also müssen diese Werte anders stehen —
> sonst kannst du dich nicht anmelden.

### Kontrolle

```
npm run doctor
```

Das ist der **Systemcheck**: er liest deine `.env`, nennt jedes Problem **mit
Lösung** und sagt am Ende, ob alles startklar ist. Jetzt sollte da stehen:
`Keine Probleme … Startklar`. Gelbe `!`-Hinweise zu SMS, E-Mail und „Noch keine
Datenbank" sind **jetzt normal**.

## A5 — Dein Konto anlegen

```
npm run setup -- --user meinname
```

(`meinname` ersetzt du durch einen Namen deiner Wahl, nur Buchstaben und Zahlen.)

Es erscheint ein **Passwort**, ungefähr `vp9dp-vq8hr-cnwue-xzgpp`.

> **Das wird nur ein einziges Mal angezeigt.** Jetzt aufschreiben oder in einen
> Passwortmanager kopieren. Verloren? Kein Drama, mit
> `npm run admin:passwd -- --user meinname` bekommst du ein neues.

## A6 — Starten

```
npm start
```

Es erscheint ein kleiner Kasten mit „laeuft auf http://127.0.0.1:3000". **Dieses
Fenster muss offen bleiben**, solange du testest. Zum Beenden: `Strg + C`.

## A7 — Anschauen und ausprobieren

Im Browser öffnen:

| Adresse | Was du siehst |
|---|---|
| `http://localhost:3000/` | Die Meldeseite, so wie Gäste sie sehen |
| `http://localhost:3000/admin/` | Das Backend für das Team |

**Mach der Reihe nach diese Probe:**

1. [ ] **Meldeseite:** Text eintippen, Ort wählen, „Meldung absenden".
       → Es erscheint „Danke" und eine Kennung wie `M-7K3QX2`.
2. [ ] **Backend:** mit `meinname` und dem Passwort aus A5 anmelden.
       → Deine Meldung steht in der Liste. Anklicken.
3. [ ] In der Meldung: Status ändern, eine **interne Notiz** schreiben.
4. [ ] **Einstellungen:** Passwort ändern (das Backend erinnert dich daran).
5. [ ] **Einstellungen → Felder ein- und ausblenden:** Foto-Upload ausschalten,
       Meldeseite neu laden → das Foto-Feld ist weg. Wieder einschalten.
6. [ ] **Meldeseite → „Ich brauche JETZT Hilfe"** drücken und bestätigen.
       → Du bekommst die Meldung „Alarm wurde gespeichert, bitte sprich
       zusätzlich jemanden vom Team an". **Das ist hier richtig**: es gibt
       noch keine SMS und keine Push-Geräte. Im Backend steht der Notfall aber
       **rot ganz oben**.
7. [ ] **Team:** eine Person mit Telefonnummer anlegen (`+49170…`) und eine
       Schicht eintragen. Du siehst, wie sie „im Dienst" wird.
8. [ ] **Einstellungen → QR-Code:** wird angezeigt und lässt sich als PNG laden.

### Die automatischen Tests

In einem zweiten Terminal-Fenster (derselbe Ordner) — oder nach `Strg + C`
im ersten:

```
npm run selftest
```

Dauert ein bis zwei Minuten. Am Ende müssen drei Zeilen stehen:

```
65 bestanden, 0 fehlgeschlagen
36 bestanden, 0 fehlgeschlagen
62 bestanden, 0 fehlgeschlagen
```

Wenn das so ist, funktioniert alles Technische, was man **ohne** echte Server
und echte Dienste prüfen kann.

### Wenn etwas nicht klappt (Stufe A)

| Du siehst | Ursache |
|---|---|
| `node` wird nicht erkannt | Node.js nicht installiert, oder das Terminal wurde **vor** der Installation geöffnet. Terminal schließen, neu öffnen. |
| Beim Anmelden springt die Seite zurück | In der `.env` fehlt `COOKIE_SECURE=0` oder `PUBLIC_BASE_URL=http://localhost:3000`. A4 nochmal prüfen. |
| „Port 3000 ist belegt" | Auf deinem Computer läuft schon etwas anderes auf Port 3000. In der `.env` ans Ende `PORT=3010` schreiben, dann `http://localhost:3010/` öffnen. |
| Start bricht mit „Konfiguration unvollstaendig" ab | Die Meldung nennt dir genau, was fehlt. Meist Schlüssel vergessen → A4. |
| Irgendwas anderes | `npm run doctor` ausführen und der Meldung folgen. |

**Wenn Stufe A funktioniert, ist das Programm in Ordnung.** Alles Weitere ist
Infrastruktur drumherum.

---

# STUFE B — Auf einen Server im Internet stellen

**Ziel:** Die Meldeseite ist unter einer echten Adresse mit Schloss-Symbol
erreichbar, und die Crew kann das Backend als App aufs Handy legen.

**Warum überhaupt?** Gäste müssen den QR-Code scannen können, ohne dass dein
Heim-PC an ist. Und **Push aufs Handy funktioniert nur mit https.**

## B1 — Das brauchst du

| Was | Wo besorgen | Kosten (grob, bitte beim Anbieter prüfen) |
|---|---|---|
| **Ein kleiner Server (VPS)** | Hetzner, Netcup, IONOS … | ~3–5 € / Monat |
| **Eine Domain** | beim selben Anbieter oder woanders | ~1 € / Monat, falls du keine hast |
| **Ein Terminal-Programm** | schon da (siehe B3) | – |

**Beim Server auswählen:**
- Betriebssystem: **Ubuntu 24.04** (oder Debian 12)
- Größe: das kleinste Angebot reicht (1 CPU, 1–2 GB Arbeitsspeicher)
- Standort: **EU** (Deutschland/Finnland) — wegen der Daten dritter Personen
- Du bekommst: eine **IP-Adresse** (vier Zahlen mit Punkten) und ein
  **Passwort** oder einen **Schlüssel** für den Zugang

**Domain:** Eine Unteradresse deiner Domain reicht, z. B. `melden.deinclub.de`.
Kurz, tippbar und **unverfänglich** — diese Adresse steht auf dem QR-Code und
womöglich auf dem Display von jemandem, dem gerade jemand über die Schulter
schaut.

## B2 — Domain auf den Server zeigen lassen

Beim Domain-Anbieter in der **DNS-Verwaltung** einen Eintrag anlegen:

| Typ | Name | Wert |
|---|---|---|
| `A` | `melden` | *die IP-Adresse deines Servers* |

Dann **warten** (Minuten bis Stunden). Prüfen kannst du es im Terminal auf
deinem eigenen Computer:

```
nslookup melden.deinclub.de
```

Sobald dort deine Server-IP erscheint, weiter.

## B3 — Mit dem Server verbinden

Im Terminal auf deinem Computer (PowerShell geht hier):

```
ssh root@DEINE-SERVER-IP
```

Beim ersten Mal fragt es „Are you sure…?" → `yes` tippen. Dann das Passwort
eingeben (beim Tippen erscheint **nichts**, das ist normal).

**Ab jetzt tippst du Befehle auf dem Server**, nicht auf deinem Computer. Du
erkennst es daran, dass links `root@…` steht.

## B4 — Server vorbereiten (alles kopieren, nacheinander einfügen)

```
apt update && apt upgrade -y
apt install -y curl nginx certbot python3-certbot-nginx ufw
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable
useradd --system --home /opt/sicherissicher --shell /usr/sbin/nologin sis
```

Was das tut: Programme installieren (Webserver nginx, Zertifikats-Helfer
certbot, Node.js), die Firewall nur für Webseite und SSH öffnen, einen
eingeschränkten Benutzer für den Dienst anlegen.

Prüfen: `node -v` muss `v22…` zeigen.

## B5 — Das Programm hochladen

**Auf deinem Computer** (ein *neues* Terminal, nicht das mit dem Server):

```
cd <Ordner, in dem dieses Repo liegt>
scp -r v0.1.0 root@DEINE-SERVER-IP:/opt/sicherissicher
```

> **Wichtig:** Hochgeladen wird der Ordner **`03_ready-to-upload`**, nicht
> `02_versionen`. Der ist extra sauber: ohne deine lokalen Testdaten, ohne
> deine lokale `.env`, ohne Demo-Konto.

**Zurück im Server-Terminal:**

```
cd /opt/sicherissicher
npm ci --omit=dev
```

## B6 — Einstellungen auf dem Server

```
cp .env.example .env
npm run keys
nano .env
```

`nano` ist ein einfacher Texteditor im Terminal. Du bewegst dich mit den
Pfeiltasten. **Speichern:** `Strg + O`, Enter. **Beenden:** `Strg + X`.

Trage ein (die Schlüssel aus `npm run keys` einfügen):

| Zeile | Wert |
|---|---|
| `NODE_ENV` | `production` |
| `PUBLIC_BASE_URL` | `https://melden.deinclub.de` — **ohne** Schrägstrich am Ende |
| `TRUST_PROXY` | `1` |
| `COOKIE_SECURE` | `1` |
| `APP_ENCRYPTION_KEY` | aus `npm run keys` |
| `APP_HMAC_KEY` | aus `npm run keys` |
| `VAPID_PUBLIC_KEY` | aus `npm run keys` |
| `VAPID_PRIVATE_KEY` | aus `npm run keys` |
| `VAPID_SUBJECT` | `mailto:` + deine **echte** Mailadresse |

Alles andere (SMTP, IMAP, Twilio) **jetzt leer lassen**. Das ist Stufe C.

Dann die Datei schützen:

```
chmod 600 .env
```

> ### ⚠️ Der wichtigste Satz dieser ganzen Anleitung
> **`APP_ENCRYPTION_KEY` ist deine Datenbank.** Ohne diesen Schlüssel ist jede
> Meldung, jedes Foto und jede Telefonnummer **für immer unlesbar** — auch für
> dich, auch mit Backup. **Kopier ihn jetzt in deinen Passwortmanager**, bevor
> du weitermachst. Nicht per Chat verschicken.

### Kontrolle

```
node scripts/doctor.js
```

Muss **ohne rote ✗** durchlaufen. Das ist deine Versicherung gegen die vier
typischen Einrichtungsfehler (falscher Verschlüsselungs-Schalter, vergessene
Zeile, Platzhalter-Adresse, falsche Cookie-Einstellung).

## B7 — Konto anlegen und Dienst starten

```
npm run icons
npm run setup -- --user meinname
chown -R sis:sis /opt/sicherissicher
cp _betrieb/sicherissicher.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now sicherissicher
```

**Das Passwort aus der Ausgabe von `setup` aufschreiben.**

Prüfen:

```
curl localhost:3000/healthz
```

Es muss `ok` kommen. Falls nicht: `journalctl -u sicherissicher -n 30` zeigt
die letzten Meldungen des Dienstes.

## B8 — Webserver und Schloss-Symbol (https)

```
cp _betrieb/nginx-sicherissicher.conf /etc/nginx/sites-available/sicherissicher
nano /etc/nginx/sites-available/sicherissicher
```

In der Datei steht **zweimal** der Platzhalter `melden.deinedomain.de`
(jeweils hinter `server_name`). Beide durch deine echte Adresse ersetzen, also
z. B. `melden.deinclub.de`. **Die Zeile `access_log off;` nicht
löschen** — sie sorgt dafür, dass keine IP-Adressen mitgeschrieben werden. Ohne
sie wäre der Satz „Wir speichern keine IP-Adressen" auf der Meldeseite
gelogen.

```
ln -s /etc/nginx/sites-available/sicherissicher /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx
certbot --nginx -d melden.deinclub.de
```

Bei `certbot` einmal eine Mailadresse angeben und den Bedingungen zustimmen.
Er holt kostenlos ein Zertifikat und verlängert es künftig selbst.

### Kontrolle

- [ ] `https://melden.deinclub.de` zeigt die Meldeseite **mit Schloss**
- [ ] `https://melden.deinclub.de/admin/` zeigt den Login
- [ ] `http://…` (ohne s) springt automatisch auf `https://`
- [ ] Anmelden klappt

**Damit steht Stufe B.** Schick eine Testmeldung ab und lies sie im Backend.

---

# STUFE C — SMS und E-Mail dazuschalten (beides optional)

**Du kannst dieses Kapitel komplett überspringen.** Ohne SMS arbeitet der
Notfall-Alarm nur mit Push. Ohne E-Mail verschwindet das Kontaktfeld einfach
von der Meldeseite. Beides geht jederzeit später.

> **Mein Rat zu SMS:** nimm sie. Auf iPhones ist Push empfindlich (siehe
> Stufe D), und SMS ist der Kanal, der **immer** ankommt. Der Notfall-Button
> ist das eine Feature, bei dem „geht meistens" nicht reicht.

## C1 — SMS über Twilio

1. Konto auf **twilio.com** anlegen.
2. Eine **Telefonnummer mit SMS-Funktion** kaufen (~1 € / Monat).
3. In der Twilio-Konsole **zwei Dinge notieren**: *Account SID* (beginnt mit
   `AC`) und *Auth Token*.
4. In die `.env` auf dem Server eintragen:

```
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM_NUMBER=+49...
```

5. Dienst neu starten: `systemctl restart sicherissicher`

### ⚠️ Zwei Geld-Fallen — beide sofort abschalten

**Falle 1 — „Trial"-Konto.** Ein frisches Twilio-Konto kann SMS **nur an
Nummern schicken, die du vorher dort verifiziert hast**. Für den echten Einsatz
musst du Guthaben aufladen.

**Falle 2 — jemand missbraucht den Notfall-Button.** Jeder Besucher der
Meldeseite kann den Knopf drücken. Wenn sich jemand einen Spaß erlaubt, kostet
jede SMS echtes Geld. Dagegen gibt es **zwei unabhängige Schutzriegel — richte
beide ein:**

1. **Bei Twilio:** in der Konsole unter *Billing → Auto-Recharge* das
   automatische Aufladen **ausgeschaltet lassen**, und einmalig einen festen
   Betrag laden (z. B. 10 €). Dann kann Twilio **physisch nie mehr** ausgeben.
2. **In sicherissicher:** *Einstellungen → Kostenschutz SMS*. Das Standard-Limit
   steht auf **60 SMS pro Tag** (rund 5 € Höchstkosten pro Tag). Ist es
   erreicht, werden bis Mitternacht keine weiteren SMS verschickt —
   **Push läuft trotzdem immer weiter**.

### Kontrolle

**Einstellungen → Systemstatus → Twilio** drücken. Das prüft deine
Zugangsdaten, **ohne eine SMS zu verschicken**. Danach einmal
**Team → Test-Alarm** (verschickt echte SMS an alle, die gerade „im Dienst" sind).

## C2 — E-Mail-Antworten (nur wenn du das Kontaktfeld willst)

Das Prinzip: Wer eine Mailadresse angibt, bekommt Antworten von einer
**Weiterleitungsadresse** wie `meldung-k7f3x9q2@relay.deinclub.de`. Das Team
sieht die echte Adresse **nie**.

Dafür brauchst du:

- eine eigene (Unter-)Domain, z. B. `relay.deinclub.de`
- ein **Postfach**, das **alle** Mails an diese Domain auffängt (genannt
  **„Catch-All"**) — denn jede Meldung bekommt eine eigene Adresse
- die **SMTP**-Zugangsdaten (Mails senden) und **IMAP**-Zugangsdaten (Mails
  abholen) dieses Postfachs

Anbieter, bei denen Catch-All ohne Gefummel geht: **Mailbox.org, Uberspace,
All-Inkl, Netcup, Migadu.** Bei Gmail und Microsoft 365 ist es mühsam bis
unmöglich.

Die Zeilen für die `.env` (SMTP, IMAP, `RELAY_DOMAIN` …) und die häufigste
Falle — **der Schalter `SMTP_SECURE` hängt am Port** (465 → `1`, 587 → `0`) —
stehen vollständig in `EINRICHTUNG.md`, Teil 5.

### Kontrolle

```
node scripts/doctor.js --online
```

testet Anmeldung bei SMTP, IMAP und Twilio, **ohne etwas zu verschicken**.

> **Realistisch:** Das Mail-Relay ist der Teil, bei dem am ehesten etwas
> hakt, weil dort fremde Systeme mit ihren Eigenheiten ins Spiel kommen. Plane
> Zeit ein, oder lass das Kontaktfeld im ersten Event einfach ausgeschaltet.

---

# STUFE D — Crew und Event

## D1 — Die Handy-App einrichten (jede Person, vor ihrer ersten Schicht)

**Das ist der wichtigste Test des ganzen Projekts, weil nur er zeigt, ob
Push wirklich ankommt.**

1. Auf dem **Handy** `https://melden.deinclub.de/admin/` öffnen.
   - **iPhone: in Safari.** Chrome auf dem iPhone kann das nicht.
2. **Installieren:**
   - iPhone: Teilen-Symbol → **„Zum Home-Bildschirm"**
   - Android: Chrome-Menü → **„App installieren"**
3. **Die App vom Startbildschirm öffnen** — nicht aus dem Browser-Tab!
4. Anmelden, Passwort ändern.
5. **Einstellungen → „Push aktivieren"** → Erlaubnis geben.
6. **„Test-Push"** drücken. Die Benachrichtigung muss auf dem Handy erscheinen.
7. **Einstellungen → Selbstcheck** anschauen. Jede Zeile ist grün, gelb oder
   rot und sagt dir in Klartext, was zu tun ist.

> ### Die iPhone-Falle, an der die meisten scheitern
> Apple liefert Push **nur** an die **installierte** App (ab iOS 16.4), und
> **nur**, wenn sie vom Startbildschirm gestartet wurde. Im normalen
> Safari-Tab kommt **nie** etwas an — **ohne Fehlermeldung**. Das ist keine
> Macke von sicherissicher, sondern eine Apple-Regel. Deshalb macht jede
> Person die Schritte 1–7 **vor** der Schicht, nicht währenddessen.

## D2 — Team anlegen

Im Backend unter **Team**:

1. Pro Person: Name + Telefonnummer (**mit `+49…`**)
2. Wer Push bekommen soll, braucht ein **eigenes Konto** (*Einstellungen →
   Konten*, nur Owner) und wird bei der Person **verknüpft**
3. **Schichten** eintragen, oder Personen manuell auf „an" stellen
4. **Test-Alarm** auslösen → SMS **und** Push müssen bei allen ankommen

## D3 — Meldeseite einstellen

**Einstellungen → Felder ein- und ausblenden** (wirkt sofort):

- **Notfall-Button:** nur **an**, wenn jemand im Dienst ist. Ein Alarm, den
  niemand hört, ist schlimmer als kein Knopf.
- **Foto-Upload:** Bilder von Personen sind heikel. Aus, wenn ihr das nicht
  verwalten wollt.
- **Kontaktfeld:** nur an, wenn ihr auch wirklich antwortet.
- **Orte:** an eure Location anpassen.
- **Aufbewahrung:** Löschfrist setzen. 90 Tage sind ein vernünftiger Anfang.

## D4 — QR-Code aufhängen

*Einstellungen → QR-Code → „QR als PNG laden"*, ausdrucken. Gute Orte:
Toiletten (Innenseite der Kabinentür), Bar-Rückwand, Eingang, Raucherbereich.

**Vorher selbst scannen** und prüfen, dass sich die Meldeseite öffnet.

## D5 — Datensicherung

Zwei Dinge, an **zwei verschiedenen Orten**:

1. Den **`APP_ENCRYPTION_KEY`** → Passwortmanager (**nicht** zusammen mit der
   Datenbank ablegen, sonst hebelst du die Verschlüsselung aus).
2. Den Ordner **`/opt/sicherissicher/data`** → regelmäßig woanders hinkopieren.

Und **einmal üben, ein Backup zurückzuspielen.** Ein Backup, das nie getestet
wurde, ist nur eine Vermutung.

---

## Checkliste vor jedem Event

- [ ] Jedes Crew-Handy: **Einstellungen → Selbstcheck** alles grün
- [ ] **Test-Alarm** ausgelöst, jeder bestätigt: SMS **und** Push angekommen
- [ ] Schicht für den Abend eingetragen
- [ ] Twilio-Guthaben reicht
- [ ] QR-Codes hängen, nichts ist zugeklebt
- [ ] Notfall-Button an — **aber nur, wenn jemand im Dienst ist**

---

## Wenn du nicht weiterkommst

**Erste Anlaufstelle, immer:**

```
cd /opt/sicherissicher
node scripts/doctor.js --online
```

(Auf deinem eigenen Computer in Stufe A: `npm run doctor`.)

Er findet die häufigsten Fehler selbst und sagt dir, was zu ändern ist.

| Symptom | Meistens ist es… |
|---|---|
| Push kommt aufs iPhone nicht an | App nicht über „Zum Home-Bildschirm" installiert, oder aus dem Safari-Tab benutzt |
| Anmeldung geht nicht, Seite springt zurück | `COOKIE_SECURE=1`, aber die Adresse beginnt mit `http://` |
| Seite nicht erreichbar | DNS-Eintrag noch nicht angekommen, oder `certbot` noch nicht gelaufen |
| Dienst startet nicht | `journalctl -u sicherissicher -n 50` zeigt den Grund |
| SMS kommt nicht an | Twilio noch im Trial, oder Tageslimit erreicht (*Einstellungen → Kostenschutz SMS*) |
| Antwort-Mail landet im Spam | Für die Relay-Domain fehlen SPF/DKIM — macht normalerweise dein Mail-Anbieter |
| Keine Antworten im Backend | `IMAP_USER` vergessen, oder falscher Postfach-Ordner |

## Wo steht was Genaueres?

| Datei | Wofür |
|---|---|
| `_betrieb/EINRICHTUNG.md` | Dieselben Schritte, technischer, mit allen `.env`-Variablen als Tabelle |
| `_betrieb/SCHNELLREFERENZ.md` | Befehle zum Nachschlagen, wenn du es schon mal gemacht hast |
| `doku/01-bedienung-fuer-die-crew.md` | Zum Ausdrucken für die Crew: wie bedient man das Backend |
| `doku/00-stack-und-entscheidungen.md` | Warum es technisch so gebaut ist, Sicherheitskonzept |
| `VERSIONEN.md` | Was in welcher Version drin ist, was noch ungeprüft ist |

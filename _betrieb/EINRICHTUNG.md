# Einrichtung — Schritt für Schritt

Der komplette Weg von „nichts" bis „QR-Code hängt an der Wand". Gedacht zum
Abarbeiten von oben nach unten.

**Zeitbedarf:** ca. 1,5–2 Stunden, plus Wartezeit auf DNS.
**Vorkenntnisse:** du musst dich per SSH auf einen Server einloggen und Dateien
bearbeiten können. Mehr nicht — jeder Befehl steht hier.

Nach jedem Abschnitt steht **✅ Kontrolle** — erst weitergehen, wenn die stimmt.

---

## Übersicht: was wird woraus

```
        Gast scannt QR-Code
                 │
                 ▼
   melden.deinedomain.de  ──────►  nginx (TLS)  ──►  Node auf 127.0.0.1:3000
                                                          │
                                        ┌─────────────────┼─────────────────┐
                                        ▼                 ▼                 ▼
                                    SQLite +         Twilio            SMTP + IMAP
                                  Fotos (beides    (SMS-Alarm)      (E-Mail-Relay über
                                  verschlüsselt)                     relay.deinedomain.de)
```

Die drei äußeren Kästen sind **einzeln optional**. Fehlt einer, schaltet sich
die zugehörige Funktion sauber ab, der Rest läuft weiter.

---

## Teil 0 — Entscheidungen vorab

Drei Fragen, die den Rest bestimmen:

**1. Wie soll die Meldeseite heißen?**
Kurz, tippbar, unverfänglich. Der Name steht später unter dem QR-Code und
womöglich auf dem Sperrbildschirm von jemandem, dem gerade über die Schulter
geschaut wird.
→ gut: `melden.deinedomain.de`, `hilfe.deinclub.de`
→ schlecht: `uebergriffsmeldung.deinclub.de`

**2. Willst du das Kontaktfeld (Rückfragen per E-Mail)?**
- **Ja** → du brauchst zusätzlich eine Relay-Domain mit Catch-All-Postfach
  (Teil 1c). Rechne mit 30 Minuten extra.
- **Nein** → SMTP und IMAP einfach leer lassen. Das Feld verschwindet
  automatisch von der Meldeseite. Alles andere funktioniert.

**3. Willst du SMS-Alarm?**
- **Ja** → Twilio-Account (Teil 1d). Kostet echtes Geld pro SMS (~7–9 Cent in DE).
- **Nein** → der Notfall-Alarm hängt allein an Web Push. **Auf iPhones ist das
  riskant** (siehe Teil 9). Ich würde SMS nehmen.

> **Meine Empfehlung fürs erste Event:** alles drei ja. Der Aufwand ist einmalig,
> und der Notfall-Button ist das Feature, bei dem „geht meistens" nicht reicht.

---

## Teil 1 — Besorgen

### 1a. Server

Ein kleiner VPS reicht dick: **1 vCPU, 1 GB RAM, 10 GB Platte**, Debian 12 oder
Ubuntu 24.04. Kostet 3–5 €/Monat (Hetzner CX22, Netcup, IONOS …).

Warum in der EU hosten: Meldungen enthalten personenbezogene Daten Dritter.
Ein Anbieter mit Auftragsverarbeitungsvertrag (AVV) und EU-Standort erspart dir
die ganze Drittlandsdiskussion.

Du brauchst am Ende: **IP-Adresse** und **root-SSH-Zugang**.

### 1b. Domain für die Meldeseite

Eine Subdomain deiner bestehenden Domain reicht. Du brauchst Zugriff auf die
**DNS-Verwaltung**.

### 1c. Relay-Domain + Postfach *(nur wenn Kontaktfeld gewünscht)*

Du brauchst eine Domain oder Subdomain, deren **gesamte eingehende Post in ein
einziges Postfach** läuft (Catch-All). Denn die Antwortadressen sehen so aus:

```
meldung-k7f3x9q2m4p8w1n5@relay.deinedomain.de
meldung-a2c8v6b3n9m1q7x4@relay.deinedomain.de
```

Jede Meldung bekommt eine eigene. Einzelne Postfächer anzulegen wäre absurd.

**Der einfachste Weg** — bei einem Hoster mit Catch-All im Webinterface:

1. Subdomain `relay.deinedomain.de` anlegen.
2. Im Mail-Bereich ein Postfach anlegen, z.B. `catchall@relay.deinedomain.de`.
3. Catch-All aktivieren und auf dieses Postfach zeigen lassen.
4. SMTP- und IMAP-Zugangsdaten notieren.

Anbieter, bei denen das ohne Frickeln geht: **Mailbox.org, Uberspace, All-Inkl,
Netcup, Hetzner Konsoleh, Migadu.** Bei Gmail/Microsoft 365 ist Catch-All
mühsam bis unmöglich — dafür nicht geeignet.

> **Nicht dieselbe Domain wie die Meldeseite nehmen.** Technisch geht es, aber
> ein Catch-All auf der Hauptdomain fängt dir jeden Tippfehler-Spam ein.

**Was du brauchst:**

| | |
|---|---|
| SMTP-Server + Port | z.B. `smtp.deinhoster.de`, Port 587 |
| IMAP-Server + Port | z.B. `imap.deinhoster.de`, Port 993 |
| Benutzername | meist die volle Adresse |
| Passwort | **App-Passwort**, falls der Anbieter das anbietet |

### 1d. Twilio *(nur wenn SMS-Alarm gewünscht)*

1. Account auf [twilio.com](https://www.twilio.com) anlegen.
2. Eine Telefonnummer mit SMS-Fähigkeit kaufen (~1 €/Monat).
   Für Deutschland geht auch eine US-Nummer als Absender — prüfe vorher, ob
   deine Empfängernummern die annehmen.
3. Aus der Konsole notieren: **Account SID** (beginnt mit `AC…`) und
   **Auth Token**.

> **Trial-Falle:** Solange der Account im Trial ist, gehen SMS **nur an
> Nummern, die du vorher in Twilio verifiziert hast**, und jede SMS trägt einen
> Trial-Hinweis. Für einen echten Einsatz musst du den Account aufladen. Der
> Systemcheck warnt dich, wenn er einen Trial-Account sieht.

**Kostenschutz — zwei Riegel, beide einrichten:**

1. **Twilio-seitig, der bulletproof-Riegel:** In der Twilio-Konsole unter
   *Billing → Auto-Recharge* dafür sorgen, dass automatisches Nachladen
   **aus** bleibt, und stattdessen einmalig einen festen Betrag laden (z.B.
   10€). Ohne Auto-Recharge kann Twilio physisch nie mehr als das geladene
   Guthaben ausgeben — schlägt es fehl, meldet die App das sauber und Push
   funktioniert unabhängig davon weiter.
2. **In der App selbst, der Riegel, der während des Abends greift:**
   **Einstellungen → Kostenschutz SMS** — ein Tageslimit für SMS-Versuche
   (Standard: 60, entspricht bei ~9 Cent/SMS ca. 5,40€ Tages-Worst-Case).
   Schützt davor, dass ein wiederholt gedrückter Notfall-Button das ganze
   Guthaben schon um 22 Uhr verbraucht, bevor ein echter Notfall passiert.
   Push ist davon nie betroffen — nur SMS wird gedeckelt.

### ✅ Kontrolle Teil 1

- [ ] Server-IP und SSH-Zugang liegen vor
- [ ] Zugriff auf die DNS-Verwaltung
- [ ] *(optional)* Relay-Postfach angelegt, SMTP- und IMAP-Daten notiert
- [ ] *(optional)* Twilio-SID, Auth-Token und Absendernummer notiert

---

## Teil 2 — DNS

Beim Domain-Anbieter eintragen:

| Typ | Name | Wert | Zweck |
|---|---|---|---|
| `A` | `melden` | *deine Server-IP* | Meldeseite |
| `AAAA` | `melden` | *deine IPv6* | falls vorhanden |

Für die Relay-Domain macht das normalerweise dein **Mail-Hoster** (MX, SPF,
DKIM) — nicht selbst basteln. Falls du es doch selbst einträgst:

| Typ | Name | Wert |
|---|---|---|
| `MX` | `relay` | *Mailserver deines Hosters*, Prio 10 |
| `TXT` | `relay` | `v=spf1 include:<spf deines hosters> -all` |
| `TXT` | `_dmarc.relay` | `v=DMARC1; p=none; rua=mailto:du@deinedomain.de` |

> **SPF und DKIM sind kein Luxus.** Die Relay-Mails kommen von einer Adresse,
> die noch nie jemand gesehen hat, und enthalten einen Zufallsstring. Ohne
> korrekte Authentifizierung landen sie zuverlässig im Spam — und die meldende
> Person denkt, ihr ignoriert sie.

**Warten**, bis das greift. Prüfen:

```bash
dig +short melden.deinedomain.de
```

### ✅ Kontrolle Teil 2
- [ ] `dig` liefert deine Server-IP

---

## Teil 3 — Server vorbereiten

```bash
ssh root@DEINE-SERVER-IP
```

```bash
apt update && apt upgrade -y
apt install -y curl nginx certbot python3-certbot-nginx ufw
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
```

Firewall — nur SSH und Web:

```bash
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable
```

Eigener Benutzer für den Dienst (läuft nie als root):

```bash
useradd --system --home /opt/sicherissicher --shell /usr/sbin/nologin sis
```

### ✅ Kontrolle Teil 3

```bash
node -v      # v22.x oder neuer
nginx -v
ufw status   # active
```

---

## Teil 4 — Hochladen

**Von deinem Rechner aus**, aus dem Ordner `03_ready-to-upload/`:

```bash
scp -r v0.1.0 root@DEINE-SERVER-IP:/opt/sicherissicher
```

Zurück auf dem Server:

```bash
cd /opt/sicherissicher
npm ci --omit=dev
```

Das dauert ein bis zwei Minuten (`better-sqlite3` und `sharp` laden
vorkompilierte Binaries).

### ✅ Kontrolle Teil 4

```bash
node scripts/doctor.js
```

Erwartete Meldung an dieser Stelle: **`.env fehlt`**. Alles andere wäre
seltsam. Weiter zu Teil 5.

---

## Teil 5 — Konfiguration (.env)

```bash
cd /opt/sicherissicher
cp .env.example .env
npm run keys
```

`npm run keys` gibt vier Zeilen aus. **Die brauchst du gleich.**

```bash
nano .env
chmod 600 .env
```

### Was wo hingehört

**Pflicht — ohne das startet nichts:**

| Variable | Wert | Woher |
|---|---|---|
| `NODE_ENV` | `production` | fest |
| `PORT` | `3000` | fest |
| `HOST` | `127.0.0.1` | fest (nginx sitzt davor) |
| `PUBLIC_BASE_URL` | `https://melden.deinedomain.de` | **ohne Slash am Ende** |
| `TRUST_PROXY` | `1` | weil nginx davor sitzt |
| `COOKIE_SECURE` | `1` | fest |
| `APP_ENCRYPTION_KEY` | *aus `npm run keys`* | |
| `APP_HMAC_KEY` | *aus `npm run keys`* | |

**Push (dringend empfohlen):**

| Variable | Wert |
|---|---|
| `VAPID_PUBLIC_KEY` | *aus `npm run keys`* |
| `VAPID_PRIVATE_KEY` | *aus `npm run keys`* |
| `VAPID_SUBJECT` | `mailto:deine-echte@adresse.de` — **keine example.org**, Push-Dienste sperren sonst im Zweifel |

**E-Mail-Relay (optional):**

| Variable | Wert | Stolperfalle |
|---|---|---|
| `SMTP_HOST` | `smtp.deinhoster.de` | |
| `SMTP_PORT` | `587` oder `465` | |
| `SMTP_SECURE` | `0` bei 587, `1` bei 465 | **häufigster Fehler überhaupt** |
| `SMTP_USER` / `SMTP_PASS` | Postfach-Zugang | App-Passwort, falls möglich |
| `RELAY_DOMAIN` | `relay.deinedomain.de` | die Catch-All-Domain |
| `RELAY_LOCAL_PREFIX` | `meldung` | ergibt `meldung-<zufall>@…` |
| `RELAY_FROM_NAME` | `Awareness-Team` | sieht die meldende Person |
| `IMAP_HOST` | `imap.deinhoster.de` | |
| `IMAP_PORT` / `IMAP_SECURE` | `993` / `1` | |
| `IMAP_USER` / `IMAP_PASS` | dasselbe Postfach | |
| `IMAP_MAILBOX` | `INBOX` | |
| `IMAP_DELETE_AFTER_INGEST` | `1` | verarbeitete Mails löschen — sie enthalten die Klartext-Adresse |

**SMS (optional):**

| Variable | Wert |
|---|---|
| `TWILIO_ACCOUNT_SID` | `AC…` aus der Twilio-Konsole |
| `TWILIO_AUTH_TOKEN` | aus der Twilio-Konsole |
| `TWILIO_FROM_NUMBER` | deine gekaufte Nummer, `+49…` |

> ### Der Satz, den du dir merken solltest
> **`APP_ENCRYPTION_KEY` ist die Datenbank.** Ohne ihn ist keine einzige
> Meldung, kein Foto und keine Telefonnummer mehr lesbar — auch nicht für dich,
> auch nicht mit Backup. Kopier ihn **jetzt** in deinen Passwortmanager, bevor
> du weitermachst.

### ✅ Kontrolle Teil 5

```bash
node scripts/doctor.js
```

Der Systemcheck geht die ganze Konfiguration durch und nennt jedes Problem mit
Lösung. Typische Funde:

```
✗  Port 465 mit SMTP_SECURE=0
      Port 465 ist implizites TLS - SMTP_SECURE=1 setzen
✗  COOKIE_SECURE=1, aber PUBLIC_BASE_URL ist http
      Der Browser verwirft das Cookie - Login unmoeglich.
✗  IMAP_HOST ist gesetzt, IMAP_USER fehlt
      Der Abruf bleibt dadurch komplett aus.
```

- [ ] **Keine roten ✗ mehr.** Gelbe `!` sind Hinweise und dürfen bleiben.

Dann die Gegenstellen testen — das verschickt nichts und kostet nichts:

```bash
node scripts/doctor.js --online
```

- [ ] SMTP-Anmeldung erfolgreich *(falls konfiguriert)*
- [ ] IMAP-Anmeldung erfolgreich *(falls konfiguriert)*
- [ ] Twilio-Zugangsdaten gültig *(falls konfiguriert)*

---

## Teil 6 — Datenbank und erstes Konto

```bash
npm run icons
npm run setup -- --user deinname
```

Das Startpasswort wird **genau einmal** ausgegeben. Notieren.

```bash
chown -R sis:sis /opt/sicherissicher
```

### ✅ Kontrolle Teil 6
- [ ] Startpasswort notiert
- [ ] `ls -l data/` zeigt `sicherissicher.db`, Eigentümer `sis`

---

## Teil 7 — Als Dienst starten

```bash
cp /opt/sicherissicher/_betrieb/sicherissicher.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now sicherissicher
systemctl status sicherissicher
```

### ✅ Kontrolle Teil 7

```bash
curl -s localhost:3000/healthz     # -> ok
journalctl -u sicherissicher -n 20
```

Im Log siehst du, welche Kanäle aktiv sind:

```
Kanaele: Push an | SMS an | Mail raus an | Mail rein an
```

- [ ] `ok` kommt zurück
- [ ] Die Kanäle stehen auf `an`, die du eingerichtet hast

---

## Teil 8 — nginx und HTTPS

```bash
cp /opt/sicherissicher/_betrieb/nginx-sicherissicher.conf \
   /etc/nginx/sites-available/sicherissicher
nano /etc/nginx/sites-available/sicherissicher     # Domain eintragen (2 Stellen)
ln -s /etc/nginx/sites-available/sicherissicher /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
certbot --nginx -d melden.deinedomain.de
```

> **`access_log off` ist Absicht, nicht vergessen.** nginx würde sonst jede
> IP-Adresse mitschreiben — und die Zusage „keine IP-Adressen" auf der
> Meldeseite wäre schlicht gelogen. Lass die Zeile stehen.

### ✅ Kontrolle Teil 8
- [ ] `https://melden.deinedomain.de` zeigt die Meldeseite
- [ ] `https://melden.deinedomain.de/admin/` zeigt den Login
- [ ] Das Schloss im Browser ist zu
- [ ] `http://…` leitet automatisch auf `https://` um

---

## Teil 9 — Dein Gerät einrichten

Jetzt am Handy, nicht am Laptop.

1. `https://melden.deinedomain.de/admin/` öffnen
   — **iPhone: in Safari.** Chrome auf iOS kann es nicht.
2. **Installieren:**
   - iPhone: Teilen-Symbol → „Zum Home-Bildschirm"
   - Android: Chrome-Menü → „App installieren"
3. **Vom Home-Bildschirm starten**, nicht aus dem Tab.
4. Anmelden, Startpasswort ändern.
5. **Einstellungen → Push aktivieren** → Erlaubnis geben.
6. **Test-Push** drücken. Die Benachrichtigung muss ankommen.
7. **Selbstcheck** anschauen — acht Zeilen, alles grün?

> ### Die iOS-Sache, an der Teams scheitern
> Apple liefert Web Push **nur** in der installierten App aus (ab iOS 16.4) und
> **nur**, wenn sie vom Home-Bildschirm gestartet wurde. Im Safari-Tab kommt
> **nie** eine Push-Meldung an — keine Fehlermeldung, einfach nichts.
>
> Deshalb: jede Person aus der Crew macht Schritt 1–7 **vor** ihrer ersten
> Schicht. Der Selbstcheck sagt in Klartext, woran es hängt. Und deshalb ist
> SMS als zweiter Kanal keine Redundanz-Spielerei, sondern der Kanal, auf den
> ihr euch tatsächlich verlasst.

### ✅ Kontrolle Teil 9
- [ ] App liegt auf dem Home-Bildschirm
- [ ] Test-Push kam an
- [ ] Selbstcheck: alles grün

---

## Teil 10 — Team anlegen

Im Backend unter **Team**:

1. Für jede Person: Name + Telefonnummer (**international, `+49…`**).
2. Wer Push bekommen soll, braucht ein eigenes Admin-Konto
   (**Einstellungen → Konten**, nur Owner) und muss damit unter *Person*
   verknüpft werden.
3. Jede Person macht **Teil 9** auf ihrem eigenen Gerät.

Dann **Einstellungen → Systemstatus → Twilio** prüfen, und danach einmal
**Team → Test-Alarm**.

> Der Test-Alarm verschickt **echte SMS** an alle, die gerade im Dienst sind.
> Das kostet ein paar Cent und ist jeden davon wert. Er zählt auch gegen das
> Tageslimit aus Teil 1d — bei einem großen Team lieber nicht zehnmal
> hintereinander testen.

### ✅ Kontrolle Teil 10
- [ ] Jede Person hat eine Nummer
- [ ] Jede Person, die Push braucht, hat ein verknüpftes Konto
- [ ] Test-Alarm: SMS **und** Push kamen bei allen an
- [ ] **Einstellungen → Kostenschutz SMS**: Tageslimit gesetzt (nicht auf 0)

---

## Teil 11 — Meldeseite einrichten

**Einstellungen → Felder ein- und ausblenden** — die Häkchen wirken sofort:

| Feld | Überlegung |
|---|---|
| Notfall-Button | an, wenn jemand im Dienst ist. **Aus, wenn niemand da ist** — ein Alarm, den niemand hört, ist schlimmer als kein Knopf. |
| Foto-Upload | Bilder von Personen sind heikel. Aus, wenn ihr das nicht verwalten wollt. |
| Kontaktfeld | nur an, wenn ihr auch wirklich antwortet. |
| Ortsauswahl | Orte unter *Orte für das Dropdown* an eure Location anpassen. |

**Texte der Meldeseite** an eure Ansprache anpassen.

**Aufbewahrung:** Löschfrist setzen. 90 Tage sind ein vertretbarer Startwert —
lang genug, um Muster über mehrere Abende zu sehen, kurz genug, dass keine
Sammlung entsteht.

**QR-Code** herunterladen und ausdrucken. Aufhängen:

- Toiletten (alle), Innenseite der Kabinentür
- Bar-Rückwand
- Eingang / Garderobe
- Raucherbereich

Daneben ein Satz in eurer Sprache, z.B.:
*„Wenn dir hier jemand zu nahe kommt: scann den Code oder sprich uns an."*

### ✅ Kontrolle Teil 11
- [ ] QR-Code mit dem Handy gescannt → Meldeseite öffnet sich
- [ ] Eine Testmeldung abgeschickt → erscheint im Backend
- [ ] Testmeldung danach im Backend gelöscht

---

## Teil 12 — Backup

**Zwei Dinge, an zwei getrennten Orten:**

1. `APP_ENCRYPTION_KEY` → Passwortmanager. **Nicht** im selben Backup wie die
   Datenbank, sonst hebelst du die Verschlüsselung aus.
2. Der Ordner `data/` → regelmäßig woandershin.

```bash
systemctl stop sicherissicher
tar czf /root/sis-$(date +%F).tar.gz -C /opt/sicherissicher data
systemctl start sicherissicher
```

Als tägliche Cronjob-Zeile (`crontab -e`):

```
17 5 * * * systemctl stop sicherissicher && tar czf /root/backup/sis-$(date +\%F).tar.gz -C /opt/sicherissicher data && systemctl start sicherissicher && find /root/backup -name 'sis-*.tar.gz' -mtime +30 -delete
```

**Einmal einen Restore üben.** Ein Backup, das nie zurückgespielt wurde, ist
eine Vermutung.

---

## Vor jedem Event — die Kurzfassung

- [ ] Jedes Crew-Gerät: **Einstellungen → Selbstcheck**, alles grün
- [ ] **Team → Test-Alarm** einmal auslösen, alle bestätigen den Empfang
- [ ] Schicht für den Abend eintragen (oder Personen manuell auf „an")
- [ ] QR-Codes hängen und sind nicht zugeklebt
- [ ] Twilio-Guthaben reicht
- [ ] Notfall-Button an, wenn jemand im Dienst ist — sonst aus

---

## Wenn etwas klemmt

| Symptom | Ursache in 9 von 10 Fällen |
|---|---|
| Push kommt auf dem iPhone nicht an | App nicht über „Zum Home-Bildschirm" installiert, oder aus dem Safari-Tab benutzt |
| Login geht nicht, Seite springt zurück | `COOKIE_SECURE=1` bei `http`, oder `PUBLIC_BASE_URL` falsch |
| Antwort-Mail landet im Spam | SPF/DKIM für die Relay-Domain fehlen |
| Keine Antworten im Backend | `IMAP_USER` leer, oder falsches `IMAP_MAILBOX` |
| SMS kommt nicht an | Twilio noch im Trial, Empfängernummer nicht verifiziert |
| SMS kommt plötzlich bei niemandem mehr an, Push aber schon | Tageslimit erreicht (Einstellungen → Kostenschutz SMS zeigt „X / X") — Absicht, kein Fehler |
| „Bitte kurz warten und noch einmal senden" | Formular in unter 2,5 s abgeschickt — Spamschutz, kein Fehler |
| Dienst startet nicht | `journalctl -u sicherissicher -n 50` |

Erste Anlaufstelle immer:

```bash
cd /opt/sicherissicher && node scripts/doctor.js --online
```

---

## Update auf eine neue Version

```bash
systemctl stop sicherissicher
cp -a /opt/sicherissicher/data /root/data-vor-update-$(date +%F)
# neue Dateien drüberkopieren - .env und data/ NICHT überschreiben
cd /opt/sicherissicher
npm ci --omit=dev
npm run icons
node scripts/doctor.js
systemctl start sicherissicher
```

Fehlende Tabellen legt das Schema beim Start selbst an, bestehende Daten
bleiben.

## Schlüsselrotation

1. `npm run keys` — neuen Schlüssel erzeugen.
2. Alten Wert nach `APP_ENCRYPTION_KEY_OLD`, neuen nach `APP_ENCRYPTION_KEY`.
3. Neustart. Neues wird mit dem neuen Schlüssel geschrieben, Altes bleibt
   lesbar. Nach Ablauf der Löschfrist kann `APP_ENCRYPTION_KEY_OLD` weg.

# Stack & Entscheidungen

Kurzfassung der Technik hinter **sicherissicher** und warum es so und nicht anders
gebaut ist. Wer nur einrichten will: siehe `_betrieb/EINRICHTUNG.md`.

---

## Gewählter Stack

| Baustein | Wahl | Warum |
|---|---|---|
| Runtime | **Node.js 20+** (getestet auf 24) | Läuft auf jedem VPS, kein Container-Zwang |
| Server | **Express 4** | Klein, stabil, seit Jahren unverändert bedienbar |
| Datenbank | **SQLite** (better-sqlite3, WAL) | Eine Datei, ein Backup. Für die Datenmengen einer Partyreihe absurd überdimensioniert schnell |
| Frontend | **Vanilla JS + CSS, kein Build-Schritt** | Siehe unten |
| Verschlüsselung | **AES-256-GCM** (node:crypto) | Kein natives Modul, Standardverfahren, authentifiziert |
| Passwörter | **scrypt** (node:crypto) | Siehe unten |
| Push | **web-push** (VAPID) | Kostenlos, kein Firebase, kein Google-Account |
| SMS | **Twilio REST via fetch** | Kein SDK nötig, ein HTTP-Call |
| Mail raus | **nodemailer** | Standard |
| Mail rein | **imapflow + mailparser** | Funktioniert mit jedem Postfach, kein Mailserver-Setup |
| Bilder | **sharp** | Re-Encoding entfernt EXIF zuverlässig |

### Warum kein Next.js / React

Der Prompt hat Next.js vorgeschlagen. Dagegen sprachen drei Dinge:

1. **Zwei getrennte PWAs mit zwei Scopes.** Zwei Service Worker und zwei Manifeste
   sauber nebeneinander zu bekommen ist in Next.js Frickelei, in statischen
   Verzeichnissen (`/public/app/`, `/public/admin/`) trivial.
2. **Dauerlaufende Hintergrundprozesse.** Der IMAP-Poller und die Löschfrist
   brauchen einen Prozess, der einfach läuft. Das ist in einem klassischen
   Node-Server ein Fünfzeiler, im Next-Serverless-Denken ein Fremdkörper.
3. **„Ready to upload" soll wörtlich stimmen.** Ohne Build-Schritt ist der
   Quellcode gleich das Deployment. Es gibt keinen Zustand, in dem der Server
   etwas anderes ausliefert als das, was in den Dateien steht — bei einem
   Sicherheitswerkzeug ist das ein echter Vorteil, kein Purismus.

Preis dafür: das Admin-Dashboard ist handgeschriebenes DOM statt JSX. Bei diesem
Funktionsumfang (~800 Zeilen) ist das gut aushaltbar.

### Warum scrypt statt bcrypt/argon2

Der Prompt nennt bcrypt oder argon2. Beide sind native Module und brauchen im
Zweifel eine Compiler-Toolchain auf dem Server. `crypto.scryptSync` ist in Node
eingebaut, gehört zur selben Familie speicherharter KDFs und ist hier mit
N=2^16, r=8, p=1 (≈64 MB pro Hash) parametrisiert — deutlich härter als
bcrypt-Standardkosten. Wer trotzdem argon2 will: nur `hashPassword`/
`verifyPassword` in `src/lib/crypto.js` austauschen, das Hash-Format trägt
bereits ein Algorithmus-Präfix.

---

## Datenmodell

```
admins            Konten fürs Backend (username, scrypt-Hash, Rolle, aktiv)
 └─ sessions      Session-Token nur als SHA-256-Hash + CSRF-Secret

persons           Awareness-Crew (Name, Telefonnummer VERSCHLÜSSELT, Dienst-Override)
 └─ shifts        Schichten (person_id, von, bis)

locations         Orte fürs Dropdown der öffentlichen Seite

reports           Meldungen
 │   public_ref        sprechbare Kennung, z.B. M-7K3QX2
 │   kind              report | emergency
 │   status            new | in_progress | done | escalated
 │   message_enc       VERSCHLÜSSELT
 │   person_desc_enc   VERSCHLÜSSELT
 │   when_text_enc     VERSCHLÜSSELT
 │   contact_enc       VERSCHLÜSSELT  (E-Mail des Melders)
 │   contact_present   0/1 – das Einzige, was das UI davon sieht
 │   alias_id          Local-Part der Relay-Adresse
 ├─ report_photos      Dateiname des verschlüsselten Blobs + Maße
 ├─ report_messages    Thread mit der meldenden Person, body VERSCHLÜSSELT
 ├─ notes              interne Notizen, VERSCHLÜSSELT
 └─ report_entities ─ entities   manuelle Verknüpfung "Person"/"Location"

push_subscriptions  Subscription-JSON VERSCHLÜSSELT, Endpoint nur als Hash indiziert
settings            Feature-Flags, Texte, Löschfrist
audit_log           wer/wann/was — ohne IP, ohne User-Agent
```

Alles mit `_enc` im Namen enthält ausschließlich Ciphertext. Wer die DB-Datei
kopiert, hat ohne `APP_ENCRYPTION_KEY` genau: Zeitstempel, Status und Ortslabel.

---

## Verschlüsselungsansatz

**Verfahren:** AES-256-GCM, 12-Byte-IV pro Wert, 16-Byte-Auth-Tag.

**Format:** `v1.<iv b64>.<tag b64>.<ciphertext b64>`
Bei Fotos binär: `SIS1 | iv(12) | tag(16) | ciphertext`.

**AAD (Additional Authenticated Data):** jedes Feld bekommt seinen Kontext als
AAD mit, z.B. `reports.contact`. Dadurch lässt sich ein Ciphertext nicht aus
einem Feld in ein anderes kopieren — die Entschlüsselung schlägt fehl.

**Schlüssel:** `APP_ENCRYPTION_KEY` (32 Byte base64) aus der `.env`.
`APP_ENCRYPTION_KEY_OLD` wird beim Entschlüsseln als zweiter Kandidat probiert;
damit lässt sich ein Schlüssel rotieren, ohne alte Daten zu verlieren.

**Was bewusst NICHT passiert:** kein deterministischer Index über die
Kontaktadresse. Ein Blind Index würde es erlauben, Meldungen desselben Menschen
über Events hinweg zusammenzuführen. Genau das soll nicht möglich sein — auch
nicht für das Team.

**Grenze, die man kennen muss:** der Schlüssel liegt auf demselben Server wie die
Datenbank. Das schützt gegen geklaute Backups, gestohlene Platten und
versehentlich öffentliche Dumps. Es schützt nicht gegen jemanden, der Root auf
der laufenden Maschine hat. Echte Ende-zu-Ende-Verschlüsselung würde bedeuten,
dass das Awareness-Team im Browser entschlüsselt und einen Schlüssel verwaltet —
das wäre im Nachtbetrieb mit wechselnden Leuten die unsicherere Variante.

---

## PWA & Push

**Zwei Apps, zwei Scopes:**

| | öffentlich | Admin |
|---|---|---|
| Einstieg | `/` | `/admin/` |
| Manifest | `/manifest.webmanifest` | `/admin/manifest.webmanifest` |
| Service Worker | `/sw.js`, Scope `/` | `/admin/sw.js`, Scope `/admin/` |
| Icon | neutrale Sprechblase, App heißt „Melden" | Schild, App heißt „Awareness" |
| Name auf dem Homescreen | unverfänglich | intern |

Beide lassen sich unabhängig voneinander installieren und liegen als zwei
getrennte Symbole auf dem Homescreen.

**Push:** Web Push mit VAPID, ohne Firebase. Die Subscription wird pro
Admin-Konto gespeichert (verschlüsselt). Ein Notfall schickt Push an die Konten
der eingeteilten Personen; ist keiner verknüpft, an alle — ein Alarm soll nie ins
Leere laufen.

**iOS-Einschränkung (wichtig):** Safari liefert Web Push erst ab iOS 16.4 und
**nur**, wenn die Seite über „Zum Home-Bildschirm" installiert wurde und von dort
gestartet wird. Im normalen Safari-Tab kommt nie eine Push-Meldung an. Deshalb:

- der Login-Screen der Admin-PWA erklärt das als Onboarding-Schritt,
- er zeigt live an, ob man gerade installiert oder im Tab ist,
- es gibt einen „Test-Push"-Knopf in den Einstellungen,
- und darunter einen **Geräte-Selbstcheck**, der zeilenweise sagt, woran es
  hängt: Browser-Tab statt App, kein Service Worker, Benachrichtigungen
  blockiert, kein Push-Abo, keine Telefonnummer als Rückfallebene,
- und SMS läuft **parallel und unabhängig** — das ist der Kanal, auf den man sich
  verlässt, wenn Push schweigt.

**Offline:** der Admin-Service-Worker cached die App-Shell, aber **keine
API-Antworten**. Ein bereits geladener Stand bleibt sichtbar; Meldungsinhalte
landen nicht im Browser-Cache des Geräts. Der öffentliche SW cached nur die
Shell und fasst `/api/*` gar nicht an.

---

## Notfall-Kette

```
Notfall-Button gedrückt
      │
      ├─ Meldung wird angelegt (kind=emergency, status=escalated)
      │
      ├─ SMS  ──► Twilio ──► alle Personen, die JETZT im Dienst sind
      │           (Nummer entschlüsselt nur für den einen Request)
      │
      └─ Push ──► Web Push ──► Admin-PWAs der eingeteilten Konten
                  requireInteraction, eigenes Vibrationsmuster

"im Dienst" = manual_state 'on'
           | (manual_state NULL und eine Schicht deckt jetzt ab)
Ist niemand eingeteilt und EMERGENCY_FALLBACK_ALL=1: alle aktiven Personen.
```

Beide Kanäle laufen parallel (`Promise.all`), nicht nacheinander. Fällt einer
aus, ist der andere davon nicht betroffen.

---

## E-Mail-Relay

```
Melder gibt melder@example.org an
      │  verschlüsselt in reports.contact_enc
      │  alias_id = zufällige 20 Zeichen
      ▼
Admin schreibt Antwort im Backend
      │  Adresse wird NUR hier entschlüsselt, direkt an SMTP übergeben
      ▼
Mail geht raus:  From/Reply-To: meldung-<alias>@relay.example.org
      ▼
Melder antwortet auf diese Adresse
      ▼
Catch-All-Postfach  ──(IMAP-Polling, 60s)──►  Alias aus To/Delivered-To lesen
      ▼
Nachricht landet verschlüsselt im Thread der Meldung, Push ans Team
      ▼
Original-Mail wird im Postfach gelöscht (IMAP_DELETE_AFTER_INGEST=1),
denn sie enthält die Klartext-Adresse
```

Im Backend steht bei so einer Meldung nur: *„Kontakt: hinterlegt — Adresse
verschlüsselt, wird nicht angezeigt"* plus die Relay-Adresse. Der CSV/JSON-Export
enthält die Adresse ebenfalls nicht, nur `contactPresent: ja/nein`.

---

## Anonymität — was konkret umgesetzt ist

| Anforderung | Umsetzung |
|---|---|
| Keine IP-Adressen speichern | Kein Access-Log. Rate-Limiting arbeitet mit `HMAC(rotierendes RAM-Salt, IP)`; das Salt wird alle 30 Minuten neu gewürfelt und nie geschrieben. Danach ist aus keinem Bucket mehr eine IP ableitbar. |
| Kein Tracking, keine CDNs | Keine externen Requests, keine Fonts von Google, kein Analytics. Die CSP verbietet es zusätzlich hart. |
| Encryption at rest | AES-256-GCM auf allen sensiblen Feldern und auf den Fotodateien |
| Rate-Limit + Anti-Spam | Honeypot-Felder + HMAC-signierter Formular-Token (min. 2,5 s Ausfüllzeit) + Zeitfensterlimit |
| Cookies nur im Admin | Session-Cookie mit `Path=/admin`, `HttpOnly`, `SameSite=Strict`, `Secure`. Auf der öffentlichen Seite wird es nicht einmal mitgeschickt. |
| Löschfrist | konfigurierbar im Backend, stündlicher Job, löscht Text, Fotos, Notizen, Thread |
| Push-Subscriptions geschützt | Subscription-JSON verschlüsselt, Endpoint nur als SHA-256 indiziert |
| EXIF weg | Bilder werden neu als WebP kodiert — GPS, Gerät, Aufnahmezeit fallen dabei weg |
| Audit ohne Personenbezug | protokolliert Admin-Aktionen, nie IP, nie User-Agent, nie Melderdaten |

Nachgewiesen wird das vom Selbsttest (`npm run selftest`, 163 Prüfungen in drei
Läufen). Der durchsucht unter anderem die rohe DB-Datei nach dem Klartext,
prüft dass die Kontaktadresse in keiner Admin-Antwort und in keinem Export
vorkommt, lädt ein JPEG mit echten EXIF-Daten hoch und weist nach, dass im
ausgelieferten Bild kein EXIF-Block mehr steckt — und dass die Löschfrist die
Fotodatei tatsächlich von der Platte räumt.

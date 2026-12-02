# Schnellreferenz

Der ausfuehrliche Weg steht in **EINRICHTUNG.md**. Das hier ist die Kurzfassung
zum Nachschlagen, wenn du es schon einmal gemacht hast.

## Erstinstallation

```bash
scp -r 03_ready-to-upload/v0.1.0 root@server:/opt/sicherissicher
ssh root@server
cd /opt/sicherissicher
npm ci --omit=dev
cp .env.example .env && npm run keys && nano .env && chmod 600 .env
node scripts/doctor.js --online          # muss ohne rote Kreuze durchlaufen
npm run icons
npm run setup -- --user deinname         # Startpasswort notieren
useradd --system --home /opt/sicherissicher --shell /usr/sbin/nologin sis
chown -R sis:sis /opt/sicherissicher
cp _betrieb/sicherissicher.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now sicherissicher
cp _betrieb/nginx-sicherissicher.conf /etc/nginx/sites-available/sicherissicher
# Domain eintragen, verlinken:
ln -s /etc/nginx/sites-available/sicherissicher /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d melden.deinedomain.de
```

## Taeglich gebraucht

| Zweck | Befehl |
|---|---|
| Laeuft alles? | `node scripts/doctor.js --online` |
| Logs | `journalctl -u sicherissicher -f` |
| Neustart | `systemctl restart sicherissicher` |
| Weiteres Konto | `npm run admin:add -- --user name` |
| Passwort zuruecksetzen | `npm run admin:passwd -- --user name` |
| Selbsttests | `npm run selftest` |
| Backup | `systemctl stop sicherissicher && tar czf sis-$(date +%F).tar.gz data && systemctl start sicherissicher` |

## Die vier haeufigsten Konfigurationsfehler

1. `SMTP_SECURE=0` bei Port 465 (oder `=1` bei Port 587)
2. `COOKIE_SECURE=1`, aber `PUBLIC_BASE_URL` faengt mit `http://` an
3. `IMAP_HOST` gesetzt, `IMAP_USER` vergessen - der Abruf bleibt komplett aus
4. `VAPID_SUBJECT` auf `example.org` gelassen

`node scripts/doctor.js` findet alle vier.

## Kanaele: was faellt aus, wenn was fehlt

| fehlt | Folge |
|---|---|
| `VAPID_*` | kein Push. SMS laeuft weiter. |
| `TWILIO_*` | kein SMS-Alarm. Push laeuft weiter. |
| `SMTP_HOST` | Kontaktfeld verschwindet von der Meldeseite. |
| `IMAP_HOST`/`IMAP_USER` | Antworten werden nicht abgeholt (Versand geht weiter). |

Der Rest der Anwendung laeuft in jedem dieser Faelle normal weiter.

## Kostenschutz SMS

Zwei Riegel, unabhaengig voneinander:

- **Twilio-seitig:** Auto-Recharge in der Twilio-Konsole AUS lassen, festen
  Betrag laden (z.B. 10€). Twilio kann dann physisch nicht mehr ausgeben.
- **In der App:** Einstellungen -> Kostenschutz SMS, Tageslimit (Default 60
  SMS/Tag, ~5,40€ worst case). Zaehlt jeden Sendeversuch, setzt sich um
  Mitternacht UTC zurueck, betrifft nur SMS - Push geht immer weiter raus.
  `node scripts/doctor.js` warnt, wenn Twilio konfiguriert ist, das Limit
  aber auf 0 (unbegrenzt) steht.

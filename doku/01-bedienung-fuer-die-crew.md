# Bedienung für die Awareness-Crew

Kurz und zum Ausdrucken. Alles andere steht in der Technik-Doku.

---

## Einmalig einrichten — bitte vor der Schicht, nicht währenddessen

1. `https://melden.deinedomain.de/admin/` im Browser öffnen.
2. **Installieren:**
   - **iPhone/iPad:** in *Safari* öffnen → Teilen-Symbol → „Zum Home-Bildschirm"
   - **Android:** in *Chrome* öffnen → Menü → „App installieren"
3. Die App **vom Home-Bildschirm** starten, nicht aus dem Browser-Tab.
4. Anmelden, Passwort ändern.
5. Benachrichtigungen erlauben, wenn gefragt wird.
6. **Einstellungen → Test-Push** drücken. Kommt keine Meldung an, ist Push auf
   diesem Gerät nicht eingerichtet — dann zählt nur SMS.

> **Auf dem iPhone kommt Push ausschließlich in der installierten App an.** Im
> Safari-Tab kommt nie etwas. Das ist eine Einschränkung von Apple, kein Fehler.

7. **Einstellungen → Selbstcheck** anschauen. Da steht Zeile für Zeile, ob dieses
   Gerät einsatzbereit ist: App-Modus, Service Worker, Benachrichtigungen,
   Push-Abo, und ob für dich eine Telefonnummer als SMS-Rückfallebene hinterlegt
   ist. Alles grün = fertig. Ein rotes Kreuz heißt: im Notfall kommt bei dir
   möglicherweise nichts an.

**Das ist der eine Knopf, den ihr vor jeder Schicht drücken solltet.**

---

## Die vier Reiter

**Meldungen** — alles, was reinkommt. Notfälle stehen immer oben und sind rot.
Ungelesenes hat einen blauen Rahmen. Antippen öffnet die Detailansicht.

**Team** — wer ist im Dienst, Schichten eintragen, Personen anlegen, Test-Alarm.

**Einstellungen** — Push, Felder der öffentlichen Seite, Texte, Orte,
Löschfrist, QR-Code, Export, Konten.

**Log** — wer hat wann was gemacht.

---

## Eine Meldung bearbeiten

Oben die vier Status: **Neu → In Bearbeitung → Eskaliert / Erledigt.** Antippen
setzt ihn sofort.

Darunter:

- **Meldung** — der Text so, wie er geschrieben wurde.
- **Fotos** — Standortdaten wurden beim Hochladen entfernt. Antippen vergrößert.
- **Nachrichten mit der meldenden Person** — nur wenn eine Adresse hinterlegt
  wurde. Ihr seht die Adresse nie; die Antwort geht über eine
  Weiterleitungsadresse raus, und eine Antwort darauf landet wieder hier.
- **Interne Notizen** — sieht nur das Team. Nie die meldende Person.
- **Verknüpfungen** — hier ordnet ihr eine Meldung von Hand einer „Person" oder
  einem „Ort" zu, z.B. *„Typ mit Cap"*. Nur so werden Muster über mehrere Abende
  sichtbar. Es gibt bewusst **keine Automatik** — Fehlzuordnungen wären hier
  teuer.

---

## Notfall

Löst jemand den Notfall-Button aus, passiert gleichzeitig:

- **SMS** an alle, die gerade im Dienst sind
- **Push** an deren Admin-Apps, mit eigenem Vibrationsmuster

Die Meldung steht danach oben in der Liste, rot, Status „Eskaliert".

**Wer ist „im Dienst"?** Wer eine Schicht hat, die gerade läuft — oder wen ihr
im Reiter *Team* manuell auf **an** gestellt habt. **aus** nimmt jemanden raus,
**Plan** gibt die Entscheidung an den Schichtplan zurück.

Ist niemand eingeteilt, gehen SMS und Push an alle. Ein Alarm soll nie ins Leere
laufen.

---

## Felder der Meldeseite ändern

*Einstellungen → Öffentliche Seite: Felder ein- und ausblenden.* Die Häkchen
wirken sofort — wer die Seite danach neu lädt, sieht die neue Version. Kein
Neustart, kein Deploy.

Sinnvoll zum Beispiel: Foto-Upload aus, wenn ihr keine Bilder verwalten wollt.
Kontaktfeld aus, wenn ihr grundsätzlich nicht zurückschreibt.

---

## Was die App bewusst NICHT kann

- **Herausfinden, wer gemeldet hat.** Es gibt keine IP-Adressen, keine Cookies,
  kein Tracking auf der Meldeseite. Auch für euch nicht.
- **Die Kontaktadresse anzeigen.** Sie liegt verschlüsselt in der Datenbank, das
  Backend zeigt sie nirgends an und der Export enthält sie nicht.
- **Meldungen automatisch derselben Person zuordnen.** Nur von Hand.

Das ist so gewollt. Wenn jemand fragt, ob man „nur mal kurz nachsehen" kann, wer
das geschrieben hat: nein, und zwar technisch nicht.

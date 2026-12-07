![Logo](../../admin/openwb2.png)

# ioBroker.openwb2

## openwb2 Adapter für ioBroker

*This guide is also available [in English](../../README.md).*

Liest Ladepunkte, Zähler, Batterie, PV und Verbraucher von einem [openWB](https://openwb.de) 2
Wallbox-Controller live über MQTT aus und ermöglicht die Steuerung des Ladevorgangs über dessen
`simpleAPI`-HTTP-Schnittstelle - direkt aus ioBroker heraus.

> **Hinweis:** Dies ist ein unabhängiger, von der Community gepflegter Adapter. Er steht in keiner
> Verbindung zur openWB GmbH & Co. KG und wird nicht von ihr unterstützt. "openWB" ist eine Marke des
> jeweiligen Inhabers; das Adapter-Icon ist das offizielle openWB-Logo, mit Genehmigung von openWB
> verwendet.

### Lesen über MQTT, Schreiben über HTTP

Dieser Adapter liest Live-Daten aus openWBs MQTT-Broker (`openWB/simpleAPI/#`) und sendet
Steuerbefehle über dessen `simpleAPI`-HTTP-Schnittstelle (`simpleapi.php`). Beide müssen vom
ioBroker-Host aus erreichbar sein.

### Voraussetzungen

- openWB 2.3 oder neuer - `simpleAPI` ist auf diesen Versionen immer aktiv, nichts zu aktivieren.
- Der sichere Modus (HTTPS/MQTTS) und die unten als "neu in openWB/core#4182" markierten
  Felder/Schreibzugriffe benötigen ein openWB, auf dem dieser PR (die Python-`simpleAPI`) läuft.
  Einfaches, anonymes HTTP/MQTT funktioniert weiterhin mit der älteren PHP-`simpleAPI` - dieser
  Adapter spricht beide, ohne dass dafür etwas konfiguriert werden muss.

### Konfiguration

Die Admin-Oberfläche hat zwei Reiter:

- **Connection** - ein gemeinsames Feld **Host / IP address** für sowohl die HTTP- als auch die
  MQTT-Verbindung (in der Regel dasselbe Gerät), dazu ein einzelner Schalter **Secure
  (HTTPS/MQTTS)** - openWB bedient beide Protokolle immer auf ihrem Standardport für die gewählte
  Sicherheitsstufe (`https`/443 + `mqtts`/8883 bzw. `http`/80 + `mqtt`/1883), ein separater Port ist
  also nicht nötig. openWBs selbstsigniertes Zertifikat wird automatisch akzeptiert und bei der
  ersten Verbindung gepinnt - siehe "TLS-Zertifikat-Pinning" unten.
  **Username**/**Password** ist ein normales openWB-Benutzerkonto, das für HTTP und MQTT gleichermaßen
  gilt - beide leer lassen für anonymen Zugriff (Standard, solange openWBs eigene
  Benutzerverwaltung nicht aktiv ist). **Test connection** prüft beide Hälften und meldet sie
  getrennt. **Advanced** enthält den Request-Timeout.
- **Components** - die Tabelle zur Geräteerkennung. **Probe now** fügt neu gefundene Ladepunkte,
  Zähler, Batterien, PV-Module und Verbraucher als neue Zeilen hinzu, standardmäßig deaktiviert -
  Zeile ankreuzen und Speichern aktiviert sie und legt ihre Objekte an. Über die Spalte **Name**
  kann eine Zeile benannt werden (openWB meldet einen Namen über MQTT nur für Ladepunkte). Eine
  nicht mehr benötigte Zeile kann deaktiviert oder entfernt werden; eine nicht mehr beobachtete
  Zeile wird nur markiert, nicht gelöscht. Eine ID kann auch von Hand hinzugefügt werden.
  **New-device check interval** wiederholt die Erkennung im Hintergrund (standardmäßig aus).
  **Energy values shown as** schaltet jeden kumulativen Energiezähler instanzweit zwischen `Wh`
  (Standard) und `kWh` um.

### openWBs Benutzerverwaltung (Rollen)

Ist openWBs eigene Benutzerverwaltung aktiv, wird jeder MQTT-Lesezugriff und jeder HTTP-Schreibzugriff
anhand der Rolle des konfigurierten Benutzers geprüft. Ein abgelehntes MQTT-Topic bleibt einfach stumm
(openWBs Broker liefert dafür keinen Fehler), daher protokolliert der Adapter stattdessen eine Warnung,
wenn innerhalb von 15 Sekunden nach dem Verbinden gar nichts eintrifft, während die Benutzerverwaltung
aktiv ist - am wahrscheinlichsten deckt die Rolle des konfigurierten Benutzers diese Topics nicht ab,
oder es ist gar kein Benutzer konfiguriert (anonymer Zugriff sieht nichts, sobald die
Benutzerverwaltung aktiv ist). Ein abgelehnter HTTP-Schreibzugriff kommt mit einem expliziten Fehler
von openWB zurück (`HTTP 403: Permission denied`), der genauso protokolliert wird wie jeder andere
fehlgeschlagene Schreibzugriff.

### TLS-Zertifikat-Pinning

openWBs HTTPS/MQTTS-Zertifikat ist selbstsigniert (es gibt keine CA-signierte Alternative), daher
pinnt dieser Adapter es stattdessen: Das erste Zertifikat, das im sicheren Modus jemals gesehen wird,
wird gespeichert (`info.pinnedHttpsCertFingerprint` / `info.pinnedMqttsCertFingerprint`), und jede
spätere Verbindung muss genau dasselbe Zertifikat vorweisen. Eine Abweichung wird verweigert und
deutlich protokolliert - zu erwarten nach einer Neuinstallation oder Umbenennung von openWB, aber
auch genau das, wonach ein Netzwerkangreifer aussehen würde, der sich als openWB ausgibt. Um ein
absichtlich geändertes Zertifikat zu akzeptieren, den jeweiligen State oben löschen und die
Adapterinstanz neu starten.

### Objektstruktur

```
openwb2.0.info.connection                  boolean, true solange mit dem MQTT-Broker verbunden
openwb2.0.info.pinnedHttpsCertFingerprint  openWBs gepinnter HTTPS-Zertifikat-Fingerprint, siehe
                                             "TLS-Zertifikat-Pinning" oben; leer bis zur ersten
                                             sicheren Verbindung
openwb2.0.info.pinnedMqttsCertFingerprint  dasselbe, für die MQTTS-Verbindung
openwb2.0.chargepoint.<id>.<field>          nur lesbar: power, voltages/currents/powers je Phase,
                                             soc, state_str, plug_state, charge_state, rfid,
                                             configName, ...
openwb2.0.chargepoint.<id>.control.<field>  schreibbar: chargemode, chargepointLock, maxPriceEco,
                                             instantChargingCurrent/Limit/Amount/Soc,
                                             pvChargingLimit/Amount/Soc/MinCurrent/MinSoc, vehicle
openwb2.0.counter.<id>.<field>              nur lesbar, inkl. localPower (neu in openWB/core#4182)
openwb2.0.battery.<id>.<field>              nur lesbar, inkl. stateStr, maxChargePower,
                                             maxDischargePower (neu in openWB/core#4182)
openwb2.0.battery.<id>.control.batMode           schreibbar, enum: min_soc_bat_mode / ev_mode / bat_mode
openwb2.0.battery.<id>.control.batPowerReserve   schreibbar, Zahl, W
openwb2.0.pv.<id>.<field>                   nur lesbar
openwb2.0.consumer.<id>.<field>             nur lesbar, inkl. plugState, rfid, rfidTimestamp,
                                             setPower (neu in openWB/core#4182)
openwb2.0.consumer.<id>.control.chargeMode  schreibbar, enum: instant / pv / eco / stop / target - neu in
                                             openWB/core#4182, abgelehnt für Verbraucher, die openWB
                                             nicht steuert (usage type meter_only/self_controlled)
openwb2.0.pv.total.<field>                  nur lesbar: power, exported, monthlyExported, yearlyExported -
                                             systemweite Summe über alle aktivierten PV-Module
openwb2.0.chargepoint.total.<field>         nur lesbar: power, imported, exported - systemweite Summe über
                                             alle aktivierten Ladepunkte
openwb2.0.battery.total.<field>             nur lesbar: power, imported, exported, dailyImported,
                                             dailyExported - systemweite Summe über alle aktivierten
                                             Batterien, neu in openWB/core#4182
openwb2.0.consumer.total.<field>            nur lesbar: power, imported, exported, dailyImported -
                                             systemweite Summe über alle aktivierten Verbraucher, neu in
                                             openWB/core#4182
openwb2.0.counter.homeConsumption.<field>   nur lesbar: power, dailyConsumption, totalConsumption,
                                             excludedPower, disengageableSmarthomePower, invalidReadings -
                                             openWBs eigene geschätzte Hausverbrauchssumme (kein physischer
                                             Zähler); immer angelegt, bleibt null, wenn openWB dies nicht
                                             berechnet
```

Mit "neu in openWB/core#4182" markierte Felder/Kanäle sind anhand der eigenen Dokumentation dieses
PRs (dessen `COMPATIBILITY.md`) und dessen Quellcode umgesetzt, aber noch nicht gegen ein echtes,
aktualisiertes openWB-Gerät bestätigt - openWB/core#4182 war zum Zeitpunkt dieser Zeilen noch offen
und nicht gemerged.

Lesbare Werte und schreibbare Steuerungen liegen in getrennten Kanälen (`chargepoint.<id>.*`
gegenüber `chargepoint.<id>.control.*`). `batMode`/`batPowerReserve` liegen unter dem
`control`-Kanal jeder Batterie-Instanz, auch wenn die Einstellung global für alle Batterien gilt.

Energiezähler (`imported`/`exported` sowie deren `daily_`/`monthly_`/`yearly_`-Varianten) sind
standardmäßig in **Wh** - Umschaltung auf `kWh` im Components-Reiter.

Die meisten Ladepunkt-Steuerwerte zeigen außerdem den echten, vom Gerät bestätigten Wert, nicht nur
ein Echo dessen, was zuletzt geschrieben wurde.

### Bekannte Einschränkungen

- Die Komponentenerkennung fügt nur Zeilen hinzu, stets deaktiviert - sie aktiviert oder löscht nie
  etwas von selbst.
- `consumer.<id>.temperatures` (eine Liste variabler Länge von Sensoren, neu in openWB/core#4182)
  ist noch nicht umgesetzt - die Form auf dem Draht lässt sich nicht erraten und muss zuerst an
  einem echten Gerät verifiziert werden.

## Changelog

Siehe die englische [README.md](../../README.md#changelog) für den vollständigen Änderungsverlauf.

## Lizenz

MIT License

Copyright (c) 2026 SeaSpotter <seatowage@gmail.com>

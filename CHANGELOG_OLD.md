# Older changes

This holds changelog entries older than what's kept in the main [README.md](README.md). See there for
the current changelog.

## Changelog

### 0.2.1 (2026-10-02)

- (SeaSpotter) Clarified that `simpleAPI` is always active since openWB 2.3, and removed outdated
  IO-module mentions.
- (SeaSpotter) Added GitHub repository topics and a Dependabot configuration.

### 0.2.0 (2026-10-02)

- (SeaSpotter) Replaced the adapter icon with openWB's own official logo, used with permission.
- (SeaSpotter) Added an **Energy values shown as** setting (Wh/kWh display, Components tab).
- (SeaSpotter) Added several previously-missing chargepoint fields (actual charging
  current/power/voltage, max charge/discharge power, connected-vehicle range and SoC-reader fault
  fields) and made more control fields show their live, device-confirmed value.
- (SeaSpotter) Added `pv.total`/`chargepoint.total` system-wide sums and a `counter.homeConsumption`
  channel for openWB's estimated whole-house consumption.
- (SeaSpotter) Fixed `soc`/`socTimestamp` reading empty on real devices.
- (SeaSpotter) Translated every state and channel name into all 11 languages ioBroker supports.
- (SeaSpotter) **New-device check interval** now defaults to off.
- (SeaSpotter) Marked credential fields (`token`/`password`/`mqttPassword`) as protected in the
  admin UI.

### 0.1.0 (2026-09-22)

- (SeaSpotter) Reads now come from a live MQTT connection instead of HTTP polling - lower latency,
  reliable component discovery. Writes are unchanged (still HTTP).
- (SeaSpotter) Migrated the admin UI to `@iobroker/adapter-react-v5`/MUI 6, and merged the
  Connection/MQTT tabs into one.
- (SeaSpotter) Fixed a missing `"messagebox": true` that silently broke **Test connection** and
  **Probe now**.
- (SeaSpotter) Fixed the connection test timing out against real devices.
- (SeaSpotter) Fixed all cumulative energy fields being mislabeled as kWh - they're Wh on the wire.
- (SeaSpotter) Chargepoint control states now show their real, device-confirmed value instead of
  staying `null` until written. `batMode`/`batPowerReserve` moved under each battery's own control
  channel.
- (SeaSpotter) Newly discovered components are now added disabled, not enabled. Added a per-row
  Name column.
- (SeaSpotter) Added PV charging limit control, mirroring the existing instant-charging limit
  fields.

### 0.0.1 (2026-09-21)

- (SeaSpotter) initial release
## 0.3.9 (2026-11-02)

- (SeaSpotter) Fixed component rows reappearing right after being deleted (e.g. a removed counter)
  - the adapter's live MQTT connection tracked every component id it had ever seen, indefinitely,
  so "Probe now" and the background discovery check kept re-adding ids long after the underlying
  openWB component was gone. Stale ids now expire after 24h of silence, and the full set is reset
  on every (re)connect.

## 0.3.8 (2026-10-29)

- (SeaSpotter) Fixed `chargepoint.<id>.control.maxPriceEco` reading 100,000x too large - openWB
  now publishes it already in ct/kWh (openWB/core#4195); our adapter's own scaling, which used to
  compensate for openWB previously publishing the raw EUR/Wh value, would otherwise double-convert
  it.

## 0.3.7 (2026-10-23)

- (SeaSpotter) Fixed mistranslated admin UI strings across all 10 non-English languages -
  apparent artifacts of context-free, word-by-word auto-translation. Common patterns: `ID` read
  as an ID card (German "Ausweis", Dutch "Identiteitskaart", Spanish "Identificación", French
  "Identifiant", Russian "Идентификатор", and a garbled "EU IA" in Portuguese); `Advanced` read as
  "cutting-edge" instead of "further settings" (German, Russian, Ukrainian, Chinese);
  `Probe now`/`Probe failed` translated as a literal medical/space probe instead of "search"
  (Spanish, French, Italian, Dutch, Portuguese, Ukrainian); and a sentence about naming counters,
  batteries and PV inverters where "name" (the verb) was misread as part of a noun phrase
  ("name-counters") in Dutch, Russian, Ukrainian and Chinese. Also fixed several button labels
  using the wrong grammatical mood for their language's UI convention, wrong grammatical gender,
  and French's `Type` column header mistranslated as "Taper" ("to type on a keyboard").

## 0.3.6 (2026-10-23)

- (SeaSpotter) Added a minimum 10-second lower bound to the **New-device check interval**
  (Components tab) - a mistyped fractional value could previously poll the device far more often
  than intended.

## 0.3.5 (2026-10-02)

- (SeaSpotter) Added the required `ioBroker` keyword to `package.json`, and trimmed old changelog
  entries from `io-package.json` so the ioBroker repository builder doesn't truncate them.

## 0.3.4 (2026-10-02)

- (SeaSpotter) "Probe now" (Components tab) now works immediately on a host you've just typed in,
  without having to Save first - it previously only ever saw components the adapter's own
  persistent connection had already observed since its last restart.

## 0.3.3 (2026-10-02)

- (SeaSpotter) Fixed `chargepoint`/`counter`/`battery`/`pv` missing their parent folder object -
  each `<type>.<id>` channel was an orphan with no `<type>` object above it.
- (SeaSpotter) Fixed `batPowerReserve`/`instantChargingAmount`/`pvChargingAmount` using roles not in
  the ioBroker role catalogue (`level.power`/`level.energy` -> `level`).
- (SeaSpotter) Fixed `consumer.<id>.chargeState` reading empty - the real device publishes it as
  `get/state`, not `get/charge_state`. Removed `consumer.<id>.phasesInUse`, confirmed live against a
  real consumer module to have no live equivalent.
- (SeaSpotter) Added `consumer.<id>.linkedCounterId` (which counter this consumer's metering is
  sourced from) and `consumer.<id>.chargeMode`.

## 0.3.2 (2026-10-02)

- (SeaSpotter) Fixed the admin UI's "Test connection" MQTT probe leaking a bare, untracked timer.
- (SeaSpotter) Various packaging/CI fixes for ioBroker repository compliance (dependency versions,
  workflow ordering, Dependabot cooldown and automerge for patch/minor updates).

## 0.3.1 (2026-10-02)

- (SeaSpotter) Fixed `chargepoint.<id>.control`/`battery.<id>.control` channel names never
  updating on an existing installation.

## 0.3.0 (2026-10-02)

- (SeaSpotter) Migrated the admin UI to `@iobroker/gui-components` (React 19, MUI 9).

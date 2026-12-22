# The app: screens, flows and honest limits

The interface follows the familiar ride-hailing pattern (a map, a rounded sheet from below, large black buttons, tabs for Home, Activity and Account). Passenger and driver live in **one app**: one identity, one lock, and a switch between the two profiles.

Code layout: logic that decides things is in `src/app/` (plain JavaScript, tested without a screen); screens are in `src/ui/`; everything that touches the phone (storage, camera, biometrics, GPS) is behind `src/ui/services.js`, so screens render in tests with fakes.

## Boot order (nothing can be skipped)

1. **Release gate.** A build not in the signed registry sees only the block screen (development builds show a banner and continue).
2. **First run:** welcome, then create a 6 digit PIN (repeated digits and sequences are refused).
3. **Lock, on every open.** The phone's fingerprint or face is offered first when enabled, the PIN is always available. The lock screen shows **whose account this is** ("Cuenta de ANA GOMEZ"), so a person holding somebody else's phone knows it. 5 wrong PINs start a wait that doubles up to one hour, and even the right PIN is refused during the wait. Leaving the app for longer than the auto-lock time (15 s, 1, 5 or 15 min) locks it again. A trip in progress is never locked: SOS and the check-in must stay reachable.
4. **No valid passenger verification:** the verification flow is the only thing reachable.
5. **The app**, as passenger or driver.

Sensitive actions ask for the PIN again if the last unlock was more than 2 minutes ago: going on duty, and every change to payout details. **Going on duty also asks for a new face check** against the photo stored in the credential (random head turns, anti spoofing), so a borrowed phone or account cannot start driving.

## What "verify identity every time" does and does not prove

The unlock proves that the person holding the phone knows the PIN (or passes the phone's biometric check). It does **not** prove that this person is the one who was identity-verified: a relative's fingerprint enrolled on the phone, or a shared PIN, would pass. That is why identity is checked in three more places:

- **Verifications expire.** The statement the person signed with their own key lasts one year; the app warns 30 days before and, after expiry, sends the user back through verification (the data are filled in again from the stored credential and every check runs again).
- **Before every trip, both sides see each other's verified name and photo** and compare them with the person in front of them. The driver's name must match the vehicle documents. This is the check that catches impersonation, and it is done by the other human. When somebody reports a wrong person, car or plate, the next person offered a trip with that account is told first and decides.
- **Sensitive actions re-authenticate** (above).

The live face check runs on the phone against the photo on the DNI card when verifying, and again against the stored photo before going on duty (docs/KYC.md).

## Passenger verification (first)

Steps: what happens, your data (read from the DNI barcode, plus your CUIL), the automatic checks (CUIL, BCRA, DNI), your face (picture of the DNI, liveness challenge, comparison), done.

- Nobody verifies you: the credential is built **on the phone** and signed with **your own key**, only when every check passed for exactly these data and the live face matched. Nothing leaves the phone.
- The yearly renewal runs the same steps again, with the data filled in from the stored credential.
- The photo that goes into the credential is one of the frames that were matched against the DNI, shrunk to a few kilobytes (the credential travels with the photo).

## Driver verification (second)

Requires a verified passenger identity. **Vehicle type first** (car or motorbike), then make, model, plate, licence (professional class D for a car, class A for a motorbike), VTV and insurance dates, then the **licence photo and a live face check** against both the licence and the passenger identity, and it is saved on the phone. When a document expires the driver profile pauses and Account offers the renewal (docs/KYC.md, Drivers). The name on the documents must be the verified person: a mismatch blocks the flow before anything is saved (riders re-check it at pickup). Completing it enables the driver profile; turning it off removes everything a passenger may not have.

## Switching profiles

Account has a **Pasajero | Conductor** switch once both verifications exist. The switch rebuilds the network connection for the role (a passenger announces one area, a driver listens to nine) and the sections of Account change with it. It is disabled during a trip.

## Payments: who can collect

|                                                          | Passenger                                                  | Driver                                                |
| -------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------- |
| Account sections                                         | Identity, **Payment methods**, Contacts, Security, Network | Identity, **Vehicle**, **Payouts**, Security, Network |
| Preferred way to pay                                     | yes                                                        | not applicable                                        |
| Accepted payment methods, alias or CBU/CVU, prepayment % | **does not exist**                                         | yes, with PIN re-check                                |

This is enforced in four places, not only by hiding a screen: the section list comes from `capabilities()`; opening a section the profile does not have is refused by the navigator and again by the screen; `AppStorage.update()` rejects payout fields (`NOT_A_DRIVER`) unless driver verification is complete; and the protocol only shares an alias from the driver side (`sharePayTo`). All of it is covered by tests (`src/app/app.test.js`, `src/ui/app.render.test.js`).

The driver's alias or CBU is shown to the rider when a transfer is agreed and is **not** part of the shared trip record.

## Trip screens, by controller phase

Passenger: where to, **the price card** (vehicle car or motorbike, the reference price and where it comes from, "Poné tu precio" with -100 / +100 / typed amount inside limits, see [PRICING.md](PRICING.md)), searching, drivers who answered, each with the price it asks (the name, photo, vehicle and plate are shown so the passenger can compare them with what arrives), waiting for the fare, fare review, **pickup check** (the driver's verified photo and name, the plate to compare, the trip PIN to tell the driver, the plate typed in, and the gate's refusal reasons in plain words), trip in progress (SOS, alert contacts, share, end, payment status, 5 minute check-in), receipt.
Driver: on/off duty, turn by turn to the pickup and then to the drop-off when a road pack covers the area (see [ROUTING.md](ROUTING.md)), incoming requests (only the rider's area, never the exact pickup; vehicle, distance and the offer set against the index; only requests for the driver's own vehicle), offer at the rider's price or another one inside the limits, propose fare (the agreed price when there is one; a rider nobody the driver trusts vouched for must prepay, and cash is refused for them), pickup (the rider's verified photo and name, the rider's PIN), trip in progress (confirm or dispute payment), receipt.

The map is OpenStreetMap (a Leaflet page in a WebView, docs/ROUTING.md) with the pickup, the destination, the vehicle and the route. The rider sees the road distance and time before choosing and the arrival time during the trip; the driver gets turn by turn. Offers show the vehicle (type, make, model) and the plate.

The screens show controller state and call the controller. They decide nothing about safety.

## Development builds ("Ambiente de desarrollo")

A build that the release pipeline did not stamp is a **development build**, and it belongs to another network, called **"Ambiente de desarrollo"** (the real one is just "the network", it has no brand name):

- It has **no way to reach other phones or the real network** (`src/net/policy.js`): every connection is refused before anything else runs, and its registry and build proofs carry another network id (SAF-185).
- It still passes the **registry filter, as development**: a registry of its own, signed by a quorum of throwaway keys, lists its source hash, and the same guard and admission code decide (SAF-186).
- It runs on a simulated neighbourhood inside the phone: a bot driver when you are a passenger, a bot passenger when you are a driver. They run the real protocol, real encryption and the real controllers over an in-memory network. There is no switch to turn this on: it is the only network a development build has.
- Account shows a row with the name of the network, and a banner at the top says only "Ambiente de desarrollo".
- Buttons that only exist in development builds: use an invented person (skips the camera; the validation still runs, with a registry answer made up for that person), simulate a face that matches, try the face recognition on its own. None of them is in a release build.

## Known limits (not hidden)

- **The map is a placeholder.** A real map needs a tile source and every mainstream option is a company (and learns where people go). Options: MapLibre with OpenStreetMap tiles hosted by the community, or offline tile packs. Decision pending.
- **No address search.** A search box would send what you type to a company. Places are saved by name and coordinates, or the current position. A community geocoder is an open decision.
- **Document scanning** reads the PDF417 barcode only. The machine readable zone parser exists but is not in the screens, and the eDNI chip is not read.
- **The face models add about 20 MB to the app** (`assets/face/`) and take a few seconds to load the first time. Time per camera frame depends on the phone.
- **Nobody checks the drivers' papers** (docs/KYC.md): the driver declares them, riders look at the car, and wrong ones are reported.
- **Digital dollar payments:** the section shows "Próximamente". No wallet, no deployed contract.
- **Trips are stored as summaries only**, not full records (encrypted file storage pending, SAF-033).
- **No real relays yet,** so a production build finds no drivers.
- Tested in unit and render tests and by hand on one Android phone through Expo Go. Not yet tested on iOS, and not on real drivers or passengers.

## Open decisions for the community

1. Map provider and who hosts the tiles.
2. Geocoding: none, community hosted, or offline.
3. Verification validity (one year today; a shorter one for drivers?) and whether a fresh selfie should be required more often.
4. Whether biometrics may replace the PIN for the re-check before payout changes (today: PIN always).
5. Camera/OCR approach for the document.

## The log of the app

What the camera and the checks are doing (counts, sizes, angles, states; never names, numbers, text of a document or pictures) goes to `src/app/log.js`, not to the screens. A development build keeps the last 300 lines and writes them to `viajecito.log` in the app's own folder: `adb shell run-as org.viajecito.app cat files/viajecito.log`. A release build keeps and prints nothing.

## The logo

The logo is generated, not drawn: [`scripts/make-logo.py`](../scripts/make-logo.py) builds a 3D model of the front right corner of a car and writes the icon, the splash image, the favicon and the logo shown on the welcome screen into [`assets/icon/`](../assets/icon/). `app.json` points at those files. How it is built, how to change it and the rules learned on the way are in [`assets/icon/README.md`](../assets/icon/README.md). Regenerate with `npm run make:logo` (needs `numpy` and `pillow`); a new icon reaches a phone only with a new native build.

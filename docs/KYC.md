# KYC: everybody verified, by their own phone, identity shared only between the two people of a trip

Code: [`src/identity/`](../src/identity) (commitments, the signed statement, vault), [`src/app/kycFlow.js`](../src/app/kycFlow.js) (the two flows), [`src/p2p/session.js`](../src/p2p/session.js) (the exchange),
[`src/core/gate.js`](../src/core/gate.js) and [`payment.js`](../src/core/payment.js) (what blocks a trip). Tests: `src/identity/identity.test.js`, `src/p2p/kyc.test.js`, and **`src/e2e/e2e.test.js`, which walks the verification of two people and then a whole trip between them**.

## The rule

1. **Nobody uses the network unverified.** A node cannot even be constructed without a verified identity, and it stops working when that verification expires (it lasts one year, then the checks are repeated).
2. **Before anybody drives, each side has seen and checked the other's identity** (name and photo, and a proof they are an adult). The rider's start gate and the driver's acceptance both refuse otherwise.
3. **Only the two phones can read it.** It travels inside the trip's end-to-end encrypted session, never in the shared hash-chained record and never on any shared or replicated layer.

## Who verifies: nobody, and everybody

There are **no verifiers**: no person or organization checks documents on anyone's behalf, nobody is trusted to vouch for anybody, nobody can suspend an account, and there is no list of trusted verifiers to manage. Viajecito has no legal entity, so it could not run one anyway.

What replaces it, in two layers:

1. **The phone checks, and the person signs their own statement.** The official build (admitted by the signed release registry and, in production, proved by the phone's hardware attestation) runs the automatic checks below: the DNI barcode, the CUIL, the BCRA registry and a live face against the photo on the card. Only if all of them pass does it build the credential and sign a statement with the person's own key: _"the checks passed for the person who controls this key, and the identity committed in this root is theirs"_ (`attestIdentity`, `src/identity/attestation.js`). It carries no personal data and lasts a year. A counterpart accepts it only if it is signed by **the very key the trip is signed with**, for the very identity shown (`verifyIdentityBundle`).
2. **The people correct what a machine cannot.** An app cannot prove that the person holding the phone is the person on the card (a copied card and a look-alike, a borrowed phone), nor that a licence, a VTV or an insurance policy is genuine. So the person on the other side looks, at the curb: the photo and the name, the vehicle (type, make, model) and the plate. If the person, the car or the plate is not the one shown, they **report it** (`reportImpersonation`). Reports are signed, from a closed list, and weighed by independent reporters; when enough agree, the naming committee publishes a **warning for that identity key**, and **the next person who is offered a trip with that account is told, and decides**. If they accept, they are the ones who check, with the warning in front of them. Nobody is banned and no friend of the project decides anything: the warning is information, and the next person is the verifier (docs/REPUTATION.md).

What this does not give, plainly:

- **It is weaker than a person checking an original document.** A well made fake that fools the barcode, the registry lookup and the live face check (see "Attacks" below) gets through until somebody reports it.
- **Nobody checks the driver's papers.** The driver declares the licence class, the VTV and the insurance dates; the phone only checks that the dates are in the future and that the class and the plate fit the vehicle type.
- **A mistake costs somebody a trip first.** A report can only come after a trip that went wrong.

This is a decision of the maintainer (2026-12-22): "no verifier user can exist; the only way to verify someone is when an impersonation report comes in, and it is not done by someone of trust but by the next person who accepts the trip". The legal review (SAF-054, SAF-099) has to look at it.

## The credential

Eight fields (CUIL, document number, surname, given names, birth date, sex, the date they turn 18, the hash of the photo) under a salted Merkle commitment. The phone signs only the 32 byte **root** with the person's own key. The photo is the one taken in the live face check. The credential is encrypted at rest on the phone (`Vault`) and never uploaded.

### What the person does, and the automatic checks

The person does three things, all with the camera (`src/ui/screens/KycRider.jsx`, `src/ui/FaceStep.jsx` in mode `identity`), and types nothing:

1. **Allows the camera.** The first screen explains what will happen and asks for the permission; without it the verification cannot start. If the system will not ask again, the screen offers the phone's settings.
2. **Shows the document, front and back.** Live pictures only: the app has **no gallery access at all** (no image picker is installed) and no way to paste data, so an old photo, an edited file or a made-up barcode text cannot be offered. The face on the front is the reference; the barcode on the back (or on the front, on cards that carry it there, in which case the back is skipped) gives surname, given names, sex, document number and birth date.
3. **Shows their face, live:** the head turns to the four sides, the light test and the anti spoofing models (below), compared with the face on the document.

Then the phone validates by itself (`checkRiderIdentity`, `src/app/kycFlow.js`; `checkIdentityClaims`, `src/identity/claims.js`), with no screen of intermediate results:

| Check    | What is compared                                                                                                                                                                                                                                                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CUIL     | **derived, not typed**: built from the document number (all four person prefixes 20, 23, 24, 27 are tried, the one that agrees with the sex on the card first; `cuilCandidates`). The prefix is not trusted to agree with the sex, because ANSES records can be wrong; the registry decides. It must be valid, a person's, agree with the sex and carry the number |
| BCRA     | the BCRA Central de Deudores returns the registered name for that CUIL, and it is the name on the card (order and extra given names do not matter, a different person does). The first candidate CUIL that fits wins                                                                                                                                               |
| DNI card | number, sex, name and birth date: the data all come from the barcode, so this confirms they are one consistent read                                                                                                                                                                                                                                                |
| Face     | the live face against the photo on the card, with liveness and anti spoofing (below)                                                                                                                                                                                                                                                                               |

The person only sees plain words ("verificando tus datos", then the result or what went wrong): the screens never show CUIL, BCRA or DNI. If the validation fails the person can start over, or retry when the registry could not be reached. A renewal has to be the same person (same CUIL) as the stored identity.

The identity is only built when every check passed for exactly the data being used (`completeRiderKyc` refuses otherwise, and refuses a result that belongs to older data or a face that did not match).

What this does and does not prove, plainly:

- **The BCRA lookup is public.** Anybody can ask it for any CUIL and read the name, so it proves that a person with that CUIL and name exists, **not that the person holding the phone is that person**. The CUIL is derived from the DNI number and sex, so it is not a secret either.
- **It only covers people in the registry** (those with a credit relationship). A person with none gets "not found" and cannot pass this check. They cannot be verified this way yet.
- **The answer includes debts.** Only the name is read; the rest is discarded, never stored or logged. The BCRA (and anyone on the network path) learns which CUIL is being checked.
- **The DNI barcode is unsigned text.** Anybody can print a barcode with any content. Reading it by camera replaces typing, and the registry and the face are what check it; by itself it is nothing. The layout `trámite@apellido@nombre@sexo@número@ejemplar@nacimiento@emisión` was **confirmed on one real card** (a current-model DNI, barcode on the front, machine readable zone on the back, which `parseMrzTd1` also read with every check digit valid). Older issues and other card models are not confirmed; if a card does not read, the text can be pasted.
- **The face check is basic.** See "Face check" below. It is the check that ties the person to the document, and it is the weakest of the automatic ones. This is why a wrong person, car or plate is also corrected by the people (see "Who corrects a mistake").
- Passports are no longer accepted: there is no CUIL without a DNI.
- The CUIL contains the DNI number, so it is **never part of the default disclosure** to a trip counterpart (SAF-123).

### Face check (on the phone)

What it does, in order (`src/face/`, screen `src/ui/FaceStep.jsx`):

1. A picture of the **front of the ID card**. The face is located with **YuNet** (a small neural network that also returns 5 points: eyes, nose, mouth corners), the region is cut from the full resolution original, found again, and **aligned** (rotated and scaled so the eyes and mouth land where the recognition model expects them).
2. **SFace** (a neural network trained on millions of faces) turns the aligned face into **128 numbers**, its embedding. This is not eye distance or any hand made measure: such measures are fragile. Two pictures of the same person give embeddings that point in nearly the same direction; different people do not.
3. A **liveness challenge**: look ahead, then look to **all four sides, once each** (left, right, up and down), in an order that is drawn at random every time (24 orders), coming back to look ahead between them, while the camera takes pictures. A turn that does not happen within 9 seconds is asked again by itself, with an instruction of what to repeat (up to 3 times per turn on average, then the check starts over). **For now the two expressions are switched off** (`REQUIRE_GESTURES` in `src/face/models.js`, `false`): the check goes from the turns straight to the photo. When it is on, once the turns are done **two expressions are asked, one after the other, in a random order: close the eyes and smile** (the eyes by the eye model, the smile by the mouth corners moving apart against the neutral face; each only counts after the face was seen without it, and each is asked again by itself when it does not happen). Opening the mouth and grimaces need a landmark model that is not included. A live deepfake can also smile or blink: this raises the cost of an attack, it does not end it. Then the screen, at full brightness, changes colour 6 times (3 red, 3 blue, in random order, about one a second: never more than 3 flashes per second) and the face must follow the light; each colour needs at least 2 faces read. The 5 points give a simple geometric test: when a real head turns sideways, the nose tip moves sideways relative to the middle of the eyes, and when it tips, the nose moves towards the eyes (up) or the mouth (down); when a flat picture (for example the photo from a stolen ID) is held up and tilted, the nose stays put relative to the eyes.
4. **Anti spoofing** on those same frames: two small networks (MiniFASNet V2 and V1SE) look at the face and what surrounds it (the edge of a phone or a sheet, moire, glare, flat shading) and give the probability that it is a living face. The mean must reach **0.70** and no frame may fall under **0.40**. Without scores the answer is no.
5. The faces from the frames before and after the turn are compared with the card's face using **cosine similarity**. It must reach **0.40** on average (0.32 at the worst frame), and the person before and after the turn must be the same.
6. The profile photo (the one the counterpart sees) is taken after the turns, when the face has been **still and facing the camera for three pictures in a row** (`capturePortrait`), cut to head and shoulders, with the **background replaced by a flat colour** using two ovals placed from the detected face (`src/face/portrait.js`). That is a shape, not a segmentation model: hair outside the oval is cut and a background inside the ovals stays. If no steady picture is found in 14 seconds, the best frame facing the camera is used as it is.

Everything runs on the phone: the models are bundled and run in a WebView with no network access (WebAssembly, ONNX Runtime Web), the app checks the SHA-256 of each file against pinned values before it runs, and no picture or embedding leaves the device. They are not stored either.

Numbers, honestly (SFace, cosine, `src/face/models.js`):

- On 1008 public faces (LFW), threshold 0.40 accepted a wrong person 0.017% of the time and rejected the right one 2.1%. OpenCV's own suggested value is 0.363.
- An ID card photo against a live selfie is harder (small, printed, security patterns over the face, years apart). On the one pair measured (the author's own) the score was 0.56 using a full resolution crop and 0.37 using a small picture, which is why the face is cut from the original. **It has not been calibrated on ID cards**: collect consenting test data before trusting the rates in that case. The engine used on the phone (integer model on ONNX Runtime) differs slightly from OpenCV's; the pipeline was compared with OpenCV on real photos (alignment matches to 0.99, scores differ by about 0.02).

### Attacks, layers and what is left

No software on a phone can close these completely. The goal is that each attack costs more and that what remains is written down.

| Attack                                                                                            | What the app does                                                                                                                                                                                                                                                                                                                   | What is left                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A photo held up** (print, or the photo of a stolen ID)                                          | Random head turns (the nose does not move against the eyes on a flat picture), **depth computed from the turn** (below), and the anti spoofing models (edges, moire, glare, flat shading)                                                                                                                                           | A very good print on a curved surface                                                                                                                                                                    |
| **A recorded video**                                                                              | The **four sides in a random order** (24 orders for a recording to match, and the attacker cannot know which attempt counts), the screen **lights the face red and blue in random order** and the face must follow (a screen showing a video emits its own light and does not), the anti spoofing models look for the screen itself | A good video played on a good screen, until the light response is calibrated and made mandatory (see below)                                                                                              |
| **A mask that covers the face** (surgical, cloth, scarf, ski)                                     | Detected by a trained model (`faceattr`): 100% of drawn masks and 2.5% false alarms on clean faces; the person is asked to take it off                                                                                                                                                                                              |                                                                                                                                                                                                          |
| **Glasses and sunglasses**                                                                        | The same model: sunglasses 99.7% detected, eyeglasses flagged on 18% of clean public faces (about the share of people who wear them); the person is asked to take them off. Eyes closed is detected too                                                                                                                             | Detection of glasses on a real person has not been measured on this app's cameras, only on public photos with some glasses drawn on                                                                      |
| **Bad light** (dark, glare, backlit, washed out)                                                  | The check **does not start** and nothing continues until the light is good: it says what is wrong and to find a better light. The thresholds are parameters (`LIGHTING`, `REQUIRE_GOOD_LIGHT`)                                                                                                                                      |                                                                                                                                                                                                          |
| **A realistic 3D silicone mask**                                                                  | The depth measurement does **not** stop it (a mask has depth). The anti spoofing models and the light response help a little (skin and silicone reflect differently, not measured)                                                                                                                                                  | **Not stopped.** It needs depth or infrared sensing or a person looking. A good mask defeats these checks. The person on the other side looking at the face at the curb, and the reports, are the answer |
| **A live deepfake or puppet on a screen**                                                         | The light response (it does not follow our colours), the screen detection of the anti spoofing models, and the random turns the puppeteer has to perform in real time                                                                                                                                                               | A good real time swap on a good screen can pass until the light response is calibrated                                                                                                                   |
| **A deepfake injected into the camera feed** (virtual camera, hooked app, emulator, rooted phone) | **Hardware key attestation** (below): other phones admit this one only if the phone's secure hardware proves the app is the genuine one on a locked, verified device. Emulators and rooted phones are refused by heuristics in the check itself                                                                                     | Needs the native build; in Expo Go there is no attestation. Revocation lists are not consulted, and a phone with leaked attestation keys can still lie                                                   |
| **Somebody else uses my phone or account**                                                        | PIN or biometric on every open; PIN and **a new face check against the stored photo before going on duty**                                                                                                                                                                                                                          | A look-alike, or a coerced owner                                                                                                                                                                         |

**Depth without a depth sensor** (`src/face/depth.js`). Put the eyes at +-a and the nose tip at z in front of the eye plane and turn the head by t: the distance between the eyes shrinks as cos(t) and the nose tip moves sideways from the middle of the eyes by z sin(t). From the first we get t, from the second z, in units of the eye distance. A real head gives about 0.3 to 0.6; a flat picture turned the same way gives 0 (the nose stays centred). Tested on synthetic heads with the landmark noise of a real detector (0.44 against 0.0). It proves that what is in front of the camera **has relief**, not that the relief is a living face: a 3D mask passes it. It is reported on every check and blocks only when `REQUIRE_RELIEF` is switched on, because it has not been measured on real phones, and a flat picture is already stopped by the turn and the anti spoofing models.

**Calibrating the light response.** `src/face/reflectance.js` is measured and shown on every check but does **not block yet** (`REQUIRE_LIGHT_RESPONSE = false`): camera auto exposure and white balance partly cancel the effect and ambient light can drown it, and it has not been measured on a range of phones. A threshold nobody has calibrated would turn real people away. Calibrate it on consenting volunteers, then switch it on.

What this means for trust: the automatic checks lower the cost of fraud and catch the cheap attacks. They are **not** equal to a person checking a document in front of them. That is why they are not the only layer: the person on the other side looks at the photo and the car, and a mismatch is reported ("Who corrects a mistake").

The models' training data carries its own terms, separate from the model licenses (Apache 2.0 and MIT, see `assets/face/README.md`). Whether that is acceptable for a public release is a decision for the community.

### Scanning the document

- The barcode of the DNI (on the front of the current card, on the back of the previous one) is read with the camera (the image is not stored or sent, only the decoded text). The ICAO 9303 machine readable zone parser (`parseMrzTd1`) exists but is not wired into the screens. Reading Mi Argentina's signed QR and the eDNI chip (ICAO passive authentication) are the right next steps and are not built.
- **Extraction proves nothing.** Printed data is unsigned text anyone can forge. What ties a real person to a document is the face match **with liveness**, and what ties that person to the network is their own signed statement, made only after all the checks passed.

## The flow

1. The person reads the DNI barcode and enters the CUIL on their phone; the automatic checks run; then the live face check runs. The screen shows each result (`src/ui/screens/KycRider.jsx`).
2. If all passed, the app builds the credential **locally** and signs the statement with the person's key (`completeRiderKyc`). Nothing leaves the phone.
3. After a trip is accepted, both phones send an **identity bundle** (a selective disclosure plus the signed statement) over the encrypted session. Each side verifies it (`verifyIdentityBundle`) and writes `IDENTITY_OK` (a commitment and nothing else) in the shared record.
4. The trip can start only when both did.
5. Once a year the checks are repeated (`renew`), with the data filled in again from the stored credential.

### What each side learns

| Shown to the counterpart                                                                                                 | Never shown (unless the holder chooses) |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| Surname, given names, the verified photo, and the date they turn 18 (so an adult check works **without the birth date**) | Document number, birth date, sex        |

The commitment lets the holder reveal more later, field by field, to an arbiter or an authority, and the receiver can check each revealed field against the root. The project keeps no database of identities: what an authority can ask for it has to ask from the person.

## Drivers

A driver is first a verified passenger (everything above). The driver verification adds the vehicle, the licence and the documents' dates, and a licence photo with a new live face check. **There is no attestation of the papers**: the driver declares them, the credentials are signed by the driver key at every offer, and the rider sees them. The name on the documents is the verified person's own (taken from the identity, nobody types it); the vehicle details and the dates are typed because nothing can read them.

What the phone checks by itself:

| Check                           | What                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vehicle type                    | **chosen first**: car or motorbike. It decides the licence class and the plate formats below, and is signed in the credential so riders and the price index use it                                                                                                                                                                                                                                                                              |
| Make and model                  | typed after the type (2 to 24 characters each, kept in capitals); riders see them with the plate to recognise the vehicle                                                                                                                                                                                                                                                                                                                       |
| Licence class                   | car: a professional licence, class D. Motorbike: class A                                                                                                                                                                                                                                                                                                                                                                                        |
| Plate                           | a valid Argentine format for the type: car `AB123CD` or `ABC123`, motorbike `A123BCD` or `123ABC`                                                                                                                                                                                                                                                                                                                                               |
| Dates                           | licence, VTV and insurance not expired (a document is valid through its last day)                                                                                                                                                                                                                                                                                                                                                               |
| Name                            | the name given for the documents is the verified person's (`namesCompatible`); a mismatch stops the flow before anything is sent, and riders check it again at pickup                                                                                                                                                                                                                                                                           |
| **Licence photo and live face** | the front of the licence is photographed; the person then goes through the same live check as a passenger (head turns to the four sides, light response, anti spoofing, glasses and mask refusal) and their face must match **both** the photo on the licence **and** the photo of their verified passenger identity. A licence that is not theirs, or a different person than the one verified, is refused and the sealed request is not built |

What the phone **cannot** check: that the licence, the VTV certificate and the insurance policy are **genuine and current** (nothing here reads their printed data or any registry), that the plate belongs to that vehicle, and that the driver **owns or is authorised to drive it**. There is no public registry usable for these. What stands in for it is the rider looking at the car and the plate, the plate being part of the start gate, and the reports.

After the declaration, the papers keep running out. The driver's phone computes the state of each one (`src/app/driverStatus.js`):

- **30 days before** a licence, VTV or insurance expires, Account and the on-duty screen warn.
- **When one expires, or the yearly checks do**, the driver profile is paused: the app falls back to passenger, shows which document ran out, offers the renewal, and `goOnline` refuses (`DOCS_EXPIRED`). A rider's phone would have refused the car at pickup anyway; this fails earlier and says why.
- Renewing remembers the vehicle type, make, model, plate and class; the dates must be read again from the new documents.
- A driver profile made before this model (it had verifier attestations) is not read any more: it is declared again (profile version 3).
- **Going on duty always asks for the PIN and a new live face check** against the photo in the credential.

## Profile photo

The photo of the verification is the photo of the profile, everywhere the person is shown (the trip, the account, the lock screen). There is no other photo and no field to set one: it changes only when the person verifies again. So the face the other person compares at pickup is always the one that passed the live check against the ID.

## Why identity is not "encrypted on the network"

The request was to keep identity data encrypted on the network. I did not do that, deliberately: anything replicated across phones stays there **forever** and cannot be deleted, and ciphertext that is safe today may not be in ten years (an attacker can store it now and decrypt later), while a leaked key would expose
everybody at once. Instead the identity lives **only on the holder's device** (encrypted at rest, `Vault`) and **leaves it only inside the end-to-end encrypted session to the one counterpart of a trip**. The network carries nothing identifying: warnings name keys, not people. The result for the people involved is the same
(only rider and driver can read it) with no copy to steal.

## Checks that block a trip

- Counterpart's identity statement missing, expired, or signed by a **different key** (a copied statement is worthless: it is bound to the key and the root): `IDENTITY_NOT_VERIFIED`.
- Counterpart is a **minor** (the date they turn 18 is later than today): `COUNTERPART_NOT_ADULT`. This satisfies SAF-009.
- The verified driver's **name does not match the vehicle credentials** the rider relied on (`DRIVER_NAME_MISMATCH`): stops a genuine person driving somebody else's papers.
- The licence class does not fit the vehicle (D for a car, A for a motorbike) or the plate does not match the car: `LICENSE_NOT_PROFESSIONAL`, `PLATE_INVALID`, `PLATE_MISMATCH`.
- The driver also refuses a rider who fails the same checks, automatically, and says why (`START_REFUSED`).

## Who corrects a mistake

| Situation                                              | What happens                                                                                                                               |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| The person who arrives is not the one in the photo     | The other person does not board (the PIN and the plate are still required) and reports **the wrong person**                                |
| The car or the plate is not the one declared           | The plate does not match: the start gate blocks it, and the report is **the wrong vehicle**                                                |
| Enough independent reports about the same identity key | A signed **warning** is published for that key (docs/REPUTATION.md)                                                                        |
| The next person is offered a trip with that account    | They are told, must say they want to go on, and then they compare the photo and the car themselves                                         |
| A report was false                                     | A report is only a warning for other people: it blocks nobody by itself, and reporters who are always alone in their reports weigh nothing |

## Threats

| Threat                                        | What helps                                                                                       | Residual                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Forged document                               | The barcode, CUIL and registry must agree, and the live face must match the card                 | A good forgery passes until it is reported                         |
| Someone else's real document (identity theft) | Live face with liveness and anti spoofing, and the statement is bound to the holder's device key | A look-alike, or a 3D mask, is not stopped (see "Attacks")         |
| Stolen phone                                  | Keys in secure storage, PIN or biometric on every open, a new face check before going on duty    | A re-verification flow for a new phone is not built                |
| A modified app that skips the checks          | Only official builds are admitted, and in production the hardware proves the build               | A rooted phone or a hooked camera is refused, never fully excluded |
| A counterpart screenshots the photo or name   | Not preventable technically                                                                      | Only minimum fields are shared, never the number                   |
| Stalking or doxxing by a driver or rider      | Only name and photo are shared, only after acceptance                                            | Inherent to "both must know who the other is"                      |
| Replaying a bundle from another user          | Bound to the key and the root                                                                    | none found                                                         |

## Law (Argentina)

Law 25.326 governs the personal data. It does not mention biometric data, and sources disagree on whether regulations classify them as sensitive; several reform bills are pending and none is law. Treat faces as sensitive regardless
([overview](https://abogados.com.ar/sistemas-biometricos-en-argentina-hoy-status-juridico-y-tendencias/40151)). The project keeps **no database** and no company holds the data: it stays on the person's phone and is shown to one counterpart at a time, with the person's own app doing the checks. Whether that is enough, and what the consultation of the BCRA registry means for the person, is part of the legal review (SAF-054, SAF-099). Not legal advice.

## Built and not built

**Built and tested**: the CUIL, BCRA and DNI barcode checks, the live face check, the passenger and driver verification screens; the commitment with selective disclosure (every byte of a disclosure tampered); the statement signed by the holder, bound to key and root and expiring; bundle verification (key, root, expiry, adult, required fields); the encrypted vault; chunked end-to-end exchange; the gates on both sides; the record that holds only commitments; and an **end to end test in which two people verify themselves and take a trip** (`src/e2e`).

**Not built**: calibration of the anti spoofing threshold on more cameras; calibration of the face threshold on ID cards; confirmation of the PDF417 layout on older cards; ValidAR QR parsing; eDNI chip authentication; the re-verification flow for a new phone; the gossip of warnings between phones (stage 2 of docs/REPUTATION.md); file-based storage for the vault ciphertext.

## Decisions for the maintainers

1. **Default disclosure**: name, photo and "adult from". Add the document number? It makes identification easier and doxxing worse.
2. **How long the checks hold**: one year today.
3. **What happens to a person who is not in the BCRA registry**: today they cannot be verified. Other public sources, or another check, would have to be found.
4. **Whether the declared documents of a driver need a check that does not need a person** (a public registry of VTV or insurance, if one ever becomes usable).

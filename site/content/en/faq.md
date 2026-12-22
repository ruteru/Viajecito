# Frequently asked questions

Short answers, with the document that has the detail. Everything here describes the project as it is today: a pre-alpha.

- **The project**: [What is it?](#what-is-viajecito) · [Who owns it?](#who-owns-viajecito-and-does-it-cost-anything) · [Can I use it today?](#can-i-use-it-today) · [Is it legal?](#is-it-legal)
- **Safety**: [Something goes wrong](#what-happens-if-something-goes-wrong-during-a-trip) · [Who is the driver?](#how-do-i-know-the-driver-is-who-they-say-they-are) · [Who verifies identities?](#who-verifies-identities) · [Minors](#can-minors-use-it)
- **Privacy**: [What leaves my phone?](#what-data-leaves-my-phone) · [Location](#does-anyone-see-my-location) · [Camera and location](#why-does-it-ask-for-the-camera-and-my-location)
- **How it works**: [Without servers](#how-can-it-work-without-servers) · [Relays](#what-is-a-relay-and-who-runs-them) · [Internet](#does-it-need-internet) · [Price](#how-is-the-price-decided)
- **Payments**: [How do I pay?](#how-do-i-pay) · [Commission](#does-viajecito-take-a-commission) · [Not paying](#what-if-a-rider-does-not-pay) · [Prepaid model](#what-is-the-prepaid-payment-model)
- **Contributing**: [Help](#how-can-i-help) · [Get paid](#can-i-be-paid-for-contributing) · [Security problem](#i-found-a-security-problem)

## The project

### What is Viajecito?

A mobile app to ask for and offer rides, built first for Argentina (Spanish interface, Argentine plates and documents, emergency numbers 911, 144, 102 and 107). It has no
company behind it and no server that runs it: the phones of the riders and drivers do the work. Public safety comes before features, schedule and convenience.

### Who owns Viajecito, and does it cost anything?

Nobody owns it. The code is MIT licensed, there is no company or foundation, no token, no ads and no sale of data. Contributors do not earn money from the project and do not
own any part of it. Nobody takes a commission on a trip. See [Payments](docs/payments.html).

### Can I use it today?

No. It is **pre-alpha and not safe for public use**. There is no public build, and the app deliberately refuses to match real people until the release gates are met:
an independent security review, a closed pilot with real SOS drills, a legal review in Argentina, signed reproducible builds, and more
([the full list](docs/safety-requirements.html#release-gates)). A development build exists only for contributors and runs on simulated people inside the phone.

### Is it legal?

Not reviewed by a lawyer yet. Whether and how Argentine law (transport regulation, consumer protection, criminal law, data protection) applies to publishing software like this is a
release gate (SAF-054), and so is the legal review of the payment design (SAF-099). Until then it is not offered to the public.

## Safety

### What happens if something goes wrong during a trip?

- **SOS** calls 911 with one tap. It works offline and never depends on a server, an account or remote settings.
- **"Alert my contacts"** opens a prepared message to your trusted contacts (the phone asks you to tap send: Android and iOS do not let apps send SMS silently).
- The **trip monitor** notices a route deviation, a long stop, silence, or a missed check-in, and warns you and your contacts.
- Live trip details go only to **your own trusted contacts**, never to us. You cannot take a trip without at least one.

There is no support team to call: nobody runs a central service. Your contacts, the other person of the trip and the emergency services are the safety net.

### How do I know the driver is who they say they are?

Before anyone drives, each side sees the other's **name and photo**, taken from their verified identity. The app also asks you to compare the photo with the person in front of you, type the **plate** you see on the car
(it must match the one the driver declared), and give the driver your **trip PIN**. If anything does not match, the trip does not start. A wrong person, car or plate can be reported, and the next person offered a trip
with that account is told. See [Reputation](docs/reputation.html) and [Identity verification](docs/kyc.html).

### Who verifies identities?

Nobody. There are no verifiers. Your own phone does the checks (it reads your ID card with the camera, derives your CUIL, looks your number up in an official public registry, and compares your live face with the photo on the card),
and **you sign your own statement** with your own key. The counterpart's phone checks that signature cryptographically. What a machine cannot prove is corrected by people: a report of a wrong person is shown to the next person who is offered a trip with that account.
Read the honest list of attacks and what is left in [Identity verification](docs/kyc.html).

### Can minors use it?

The verified identity carries the date a person turns 18, so an adult check works without anyone seeing a birth date. A trip whose counterpart is a minor is blocked (SAF-009).

## Privacy

### What data leaves my phone?

Data is split into four classes, and the default is the most private one ([Data classification](docs/data-classification.html)):

| Class         | Who holds it             | Examples                                                                                                                                      |
| ------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Local**     | Only your phone          | Your verified identity (document data and photo, encrypted), your trusted contacts and their numbers, your trip PIN. Never leaves the device. |
| **Pair**      | The two phones of a trip | Names, plate, exact pickup and drop-off, live location, the signed trip record. End-to-end encrypted.                                         |
| **Transient** | Nobody, for minutes      | The ride request: a throw-away key and an area of about 5 km. Expires in 120 seconds.                                                         |
| **Public**    | Every phone              | Which app builds are official, and relay announcements. Signed and tiny.                                                                      |

Your document number and your birth date are never shared with the other person. They see your name, your photo and whether you are an adult.

### Does anyone see my location?

The other person of the trip sees your live location during the trip, end-to-end encrypted. Your trusted contacts see it if you share it. **Phones that relay a trip cannot read it.** A relay server sees only metadata:
your IP address, the area cells you join (about 5.5 km), when you talk and how big the messages are. That is why you connect through several independent relays at once. See [Network](docs/network.html).

### Why does it ask for the camera and my location?

The **camera** verifies your identity (the ID card and a live face check). The app has no gallery access at all, so an old or edited photo cannot be offered. Your **location** finds drivers near you and, during a trip, is shared with the other person and your contacts.

## How it works

### How can it work without servers?

Every phone is a node: it helps relay for others and keeps a tiny public dataset, while the private data of each trip lives only on the two phones involved. Because phones sit behind carrier networks and the system closes
background connections, phones meet through small always-on helpers called **relays**, which are replaceable and hold no power. See [Architecture](docs/architecture.html) and [Protocol](docs/protocol.html).

### What is a relay, and who runs them?

A relay is a server run by volunteers that passes bytes between phones. It sees only metadata, never content, and it cannot forge or change anything: everything private is encrypted between the two phones, and signatures
catch tampering. Anyone can run one; a phone connects to three at once, chosen so that no two share an operator. Details, and what a relay can and cannot do, in [Network](docs/network.html).

### Does it need internet?

Yes: to find people, to talk to them, and for map tiles. Routes are computed **on the phone** from OpenStreetMap road packs when it has them; otherwise it can ask an OpenStreetMap routing server (which then learns the start and the destination, and you can turn that off in Security).
SOS does not need internet beyond a normal phone call.

### How is the price decided?

There is no company setting fares. The app suggests an index from the distance and the local fuel price (open data of the state), and the rider offers a price ("Poné tu precio") within limits. The driver accepts, refuses or answers with another. Both sign the agreed fare before the trip. See [Pricing](docs/pricing.html).

## Payments

### How do I pay?

Today the design has three lanes: cash, bank transfer (alias, CBU or CVU) and, in the app, an ownerless escrow contract in a stablecoin. Whatever you choose, the fare is agreed and signed by both before the trip, and a payment counts only when the receiver confirms it.
See [Payments and disputes](docs/payments.html) and [In-app payments](docs/defi-payments.html).

### Does Viajecito take a commission?

No. Nobody in the project holds, moves or takes a cut of anybody's money. Holding other people's money would make the project a payment intermediary, which is regulated and exactly what "nobody owns it" rules out. The only cost the app can impose is a network fee, on the escrow lane.

### What if a rider does not pay?

Without custody there are no guarantees, only costs and choices. The fare is signed, payment is confirmed by the receiver, and each driver chooses how much risk to accept (for example, asking for a prepayment or a deposit before the trip). If someone does not pay, a ruling goes into their
reputation, where anybody about to take a trip with that account can see it. Nobody can suspend an account.

### What is the prepaid payment model?

The direction decided for the rider's payment, which the "Payment methods" screen already announces: the rider pays the agreed amount in pesos **before** the trip; that payment is backed by a stablecoin contract; and when the trip ends the driver is paid the same amount in pesos.
It is **not built yet** and depends on a legal review and an audit of the contract. What is open is written down in [In-app payments](docs/defi-payments.html#direction-decided-for-the-riders-payment-22-december-2026).

## Contributing

### How can I help?

Read `CONTRIBUTING.md` in the [repository]({{REPO}}). The short version: safety requirements come first, every behaviour change needs a test, and anything that touches safety needs a second reviewer. Spanish speakers who know the local context are especially welcome.

### Can I be paid for contributing?

No. The project is strictly non-commercial: nobody gets paid, nobody owns it, and no contributor license agreement is asked (you keep the copyright of your work and license it under MIT).

### I found a security problem

Do **not** open a public issue. Follow [`SECURITY.md`]({{REPO}}/blob/main/SECURITY.md).

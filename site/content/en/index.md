<div class="hero">

<img src="../assets/logo.png" alt="Viajecito logo" width="120" height="120">

# Viajecito

Serverless app for rides and travel, built for Argentina first. Public safety comes before everything else.

</div>

> **Pre-alpha. Not safe for public use.** There is no public build, and the app deliberately refuses to match real people until the
> [release gates](docs/safety-requirements.html#release-gates) are met. A development build only talks to simulated people inside the phone.

## What it is

An open-source mobile app (React Native and Expo, plain JavaScript) that lets riders and drivers find each other **without a company in the middle**.

<div class="cards">
<div class="card">

### Serverless

No operator-run backend, no central database, no account on someone's server. Every phone is a node; each trip's private data lives only on the two phones involved.

</div>
<div class="card">

### Nobody owns it

MIT licence. No company, no foundation, no token, no ads, no data sales. Contributors earn nothing from the project and own no part of it.

</div>
<div class="card">

### No commission

Nobody holds your money and nobody takes a cut. Pay the driver directly, or in the app through an ownerless escrow contract (network fees only).

</div>
<div class="card">

### Safety first

No ride starts unless every safety check passes. SOS works offline. Everybody is identity-verified, and each side sees who the other is before anyone drives.

</div>
</div>

## How it looks

Taken on a development build with made up people ("Cosme Fulanito" and "Carlos Demo") and a fixed position.

<ul class="shots">
<li><figure><img src="../assets/screenshots/home.png" alt="Home" width="200"><figcaption>Home</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/price.png" alt="Ask for a ride" width="200"><figcaption>Ask for a ride</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/drivers.png" alt="Available drivers" width="200"><figcaption>Available drivers</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/boarding.png" alt="Check before boarding" width="200"><figcaption>Check before boarding</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/blocked.png" alt="The safety check says no" width="200"><figcaption>The safety check says no</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/trip.png" alt="Trip in progress" width="200"><figcaption>Trip in progress</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/payments.png" alt="Payment methods" width="200"><figcaption>Payment methods</figcaption></figure></li>
<li><figure><img src="../assets/screenshots/contacts.png" alt="Trusted contacts" width="200"><figcaption>Trusted contacts</figcaption></figure></li>
</ul>

## Where to go next

- [Frequently asked questions](faq.html): what it is, how safety, privacy and payments work, and what is still missing.
- [Technical documentation](docs.html): architecture, protocol, network, identity, payments, releases.
- [Source code]({{REPO}}) and [how to contribute]({{REPO}}/blob/main/CONTRIBUTING.md). Found a vulnerability or a safety hole? Do not open a public issue: read [SECURITY.md]({{REPO}}/blob/main/SECURITY.md).

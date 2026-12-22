# Price index and offers

What a trip should cost, how a passenger and a driver agree on it, and where every number comes from. Code: `src/pricing/`, wired in `src/app/controller.js`, the protocol (`src/p2p/codec.js`) and the screens (`src/ui/PriceCard.jsx`).

There is no commission, no surge and no fee (PRJ-001): the whole fare goes to the driver. The index is a reference people can agree on, not an instruction.

## The index

```
price = distance x fuelCostPerKm x RATIO
```

- **distance**: the straight line between pickup and drop-off times 1.3 (a typical urban winding factor), with a minimum per vehicle and a cap of 150 km. There is no routing service on purpose: a routing company would learn every trip. The distance is the road distance when a route is known (docs/ROUTING.md), else the straight line times 1.3; it is rounded to a tenth of a km, which is what travels in the request, so the rider and the driver price the very same number.
- **fuelCostPerKm**: the local price of super petrol times the vehicle's consumption (car 0.095 L/km, motorbike 0.035 L/km). This makes the index follow fuel when it goes up.
- **RATIO**: how many times the fuel cost per km people pay per km. It covers the driver's time, the wear of the vehicle and the empty kilometres. It starts as a calibration constant (car 6.5, motorbike 9) and is replaced, as trips accumulate, by the median ratio of what **other users** really agreed in the region. The market weighs `n / (n + 16)`: 8 samples count a third, 40 count most of it. Because the ratio is relative to fuel, old samples stay comparable when prices change.

The starting constants are a first calibration to correct with real trips. They are not truths and the screen says so ("Estimado con el precio del combustible de tu zona" until there is market data).

### Fuel data

Source: the open dataset _Precios en surtidor, Res. 314/2016_ of the Secretaria de Energia (`datos.energia.gob.ar`). The app downloads the file (about 9 MB) at most once a week, keeps a 22 KB summary on the phone and works from it. Only that host is accepted. If it cannot be reached the phone keeps pricing with the last copy and the screen shows that the data is old; with no copy at all the request carries no price and the driver sets the fare as before.

What the data really looks like (checked on the December 2026 file): 36,599 rows but only about 17 percent were reported in the last 90 days, so prices are filtered by age. The local price is the median of:

1. daytime super prices of the last 90 days within 25 km (at least 5 stations);
2. otherwise the same in the nearest station's province;
3. otherwise the whole country;
4. otherwise the 20 latest reports, flagged as stale.

If at least 3 YPF stations are in the set, only YPF is used (YPF is the reference brand, as it sets the market). Prices outside 0.6x to 1.6x of the national median are dropped as typing errors.

## Offers ("Poné tu precio")

The rider sees the reference price and can move the offer with -100 and +100, or type an amount. The amount is always kept inside:

- minimum: the larger of 75 percent of the index and the **running cost** of the trip (fuel plus wear, nothing for the driver's time). Nobody is asked to drive at a loss;
- maximum: 160 percent of the index;
- steps and rounding of 100 pesos.

The same limits apply to the driver when they answer with a different amount. The driver sees the vehicle, the kilometres and the offer against the index (low, fair, high) before answering. The place stays a 5 km cell: nothing about the exact pickup is revealed by the price.

### In the protocol

- `REQUEST` carries `u8 vehicle (1 car, 2 moto)`, `u16 km in tenths`, `u16 offer in hundreds of pesos` (0 = no price), all under the rider's request signature. The request is 110 bytes.
- `CREDS` (the driver's signed offer) carries `u16 price in hundreds`, covered by the driver's long-term signature. The driver takes the rider's offer by default.
- The rider chooses between offers knowing each price. The chosen price becomes the **agreed price**: the driver's phone only proposes a fare equal to it, and the rider's phone refuses to accept a fare above it (a changed app cannot raise the price after the choice).

## Car and motorbike

The vehicle is the one the driver chose at the start of their verification, signed in their credential next to the make, model and plate. A motorbike driver only hears motorbike requests and the other way round. The licence class and the plate format must fit the type (car: class D, `AB123CD`; motorbike: class A, `A123BCD`).

Passenger motorbike services are not allowed everywhere in Argentina and have their own risks (helmet, no belt, exposure). The rider screen says so when Moto is chosen, and the legal review (SAF-054, SAF-175) must decide whether this variant ships.

## What other users agreed

`PriceSample`: day, region (a ~28 km square), vehicle, km, price and the fuel price seen, signed by **both** people of the trip, with no names, no places and no times of day. A `MarketBook` accepts a sample only if both signatures hold and are from different keys, it is not a duplicate, the implied ratio is plausible (1.5 to 30), the fuel price is within 25 percent of what the reader sees, and the key did not already contribute 3 times this week. The ratio is the weighted, trimmed (20 percent each side) median, with a fallback from region to country, and nothing is used until at least 8 different keys contributed.

Status: the data model, checks and the blending are done and tested. **Publication** of samples (creating them at the end of a trip and gossiping them with the public store) is not done yet and needs the same stage 2 as the reputation ledger. Until then every phone uses the starting ratio.

## Open decisions

- Which key signs a sample. It must not let anyone link trips to a profile or a person: a per-trip key is enough for the checks above, but then the weekly limit per key needs another way to count people (privacy review, SAF-044).
- Calibrating the ratios (and consumptions) with real trips and with the people who drive.
- Whether the limits (75 and 160 percent) are right once there is data.
- A better distance than the straight line times 1.3, without sending trips to a company (offline road graphs are large).
- Fuel for other products (GNC and diesel cars) and electric vehicles.

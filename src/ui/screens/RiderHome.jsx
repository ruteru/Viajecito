import { useEffect, useMemo, useState } from 'react';
import { Alert, View } from 'react-native';
import { space } from '../../app/theme';
import { Avatar, Banner, Button, Card, H2, Muted, Row, Sheet, Small, Spacer, T } from '../kit';
import { pesos, ui, rideError, vehicleText } from '../copy';
import PriceCard from '../PriceCard';
import MapSurface from '../MapSurface';
import { VEHICLE } from '../../pricing';
import { useApp } from '../context';

/** Map + bottom sheet, like every ride-hailing app: where to, then the drivers who answered. */
export default function RiderHome({ c, controller, position }) {
  const { nav, profile } = useApp();
  const [dest, setDest] = useState(null);
  const [msg, setMsg] = useState(null);
  const [vehicle, setVehicle] = useState(VEHICLE.CAR);
  const [offer, setOffer] = useState(null);
  const settings = profile.settings;

  // the reference price and the limits of an offer for this trip; recomputed when the fuel data arrives (the controller refreshes then)
  const quote = useMemo(
    () =>
      position && dest && controller
        ? controller.quote({ pickup: position, dropoff: dest, vehicle })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [position, dest, vehicle, controller, c.routeVersion],
  );
  useEffect(() => {
    setOffer(quote?.ok ? quote.estimate.price : null);
  }, [quote?.ok, quote?.estimate?.price]);

  const request = () => {
    if (!position || !controller) return setMsg(ui.home.noLocation);
    const r = controller.requestRide({
      pickup: position,
      dropoff: dest,
      vehicle,
      offerPesos: quote?.ok ? offer : undefined,
    });
    setMsg(r.ok ? null : rideError(r.error));
  };
  const choose = (o, acknowledge = false) => {
    const r = controller.chooseOffer(o.id, { acknowledge });
    if (!r.ok) setMsg(rideError(r.error));
  };
  // an account other people reported: the person is told, and must say they still want it
  const chooseFlagged = (o) =>
    Alert.alert(ui.alerts.confirmTitle, ui.alerts.confirmBody, [
      { text: ui.common.cancel, style: 'cancel' },
      { text: ui.alerts.chooseAnyway, onPress: () => choose(o, true) },
    ]);

  let sheet;
  if (c.phase === 'SEARCHING') {
    sheet = (
      <>
        <H2>{ui.home.searching}</H2>
        <Muted style={{ marginTop: 4 }}>{ui.home.searchingBody}</Muted>
        <Spacer />
        <Button
          kind="outline"
          label={ui.home.cancelSearch}
          testID="search-cancel"
          onPress={() => controller.cancelRequest()}
        />
      </>
    );
  } else if (c.phase === 'OFFERS') {
    sheet = (
      <>
        <H2>{ui.home.offers}</H2>
        <Muted style={{ marginTop: 4 }}>{ui.home.offersBody}</Muted>
        {c.offers.map((o, i) => {
          return (
            <Card key={o.id} style={{ marginTop: space.md }} testID={`offer-${i}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Avatar name={o.name} size={48} />
                <View style={{ flex: 1, marginLeft: space.md }}>
                  <T style={{ fontWeight: '700' }}>{o.name}</T>
                  <Small testID={`offer-vehicle-${i}`}>{vehicleText(o)}</Small>
                  <Small>{`${o.plate} · ${ui.home.accepts}: ${o.acceptedMethods.map((m) => ui.common.methods[m]).join(', ')}`}</Small>
                </View>
                {o.pricePesos ? (
                  <View style={{ alignItems: 'flex-end' }}>
                    <T style={{ fontWeight: '800', fontSize: 18 }} testID={`offer-price-${i}`}>
                      {pesos(o.pricePesos)}
                    </T>
                    {o.priceVsOffer ? (
                      <Small testID={`offer-diff-${i}`}>
                        {`${o.priceVsOffer > 0 ? '+' : '-'}${pesos(Math.abs(o.priceVsOffer))}`}
                      </Small>
                    ) : null}
                  </View>
                ) : null}
              </View>
              {o.alerts.map((a) => (
                <Banner
                  key={a.kind}
                  tone="danger"
                  title={ui.alerts.title}
                  testID={`offer-alert-${i}`}
                >
                  {`${ui.alerts[a.kind]} ${ui.alerts.count(a.count)}.`}
                </Banner>
              ))}
              <Button
                small
                label={o.alerts.length ? ui.alerts.chooseAnyway : ui.home.choose}
                testID={`offer-choose-${i}`}
                style={{ marginTop: space.md }}
                onPress={() => (o.alerts.length ? chooseFlagged(o) : choose(o))}
              />
            </Card>
          );
        })}
      </>
    );
  } else if (dest) {
    sheet = (
      <>
        <Row
          title={dest.label}
          subtitle={ui.home.dropoff}
          onPress={() => setDest(null)}
          testID="dest-change"
          last
        />
        {quote ? (
          <PriceCard
            quote={quote}
            vehicle={vehicle}
            onVehicle={setVehicle}
            offer={offer ?? quote.estimate?.price ?? 0}
            onOffer={setOffer}
          />
        ) : null}
        <Button
          label="Pedir viaje"
          testID="request-ride"
          onPress={request}
          style={{ marginTop: space.sm }}
        />
      </>
    );
  } else {
    sheet = (
      <>
        <Card testID="where-to" onPress={() => nav.push('destination', { onPick: setDest })}>
          <T style={{ fontSize: 20, fontWeight: '600' }}>{ui.home.where}</T>
        </Card>
        {settings.savedPlaces.slice(0, 3).map((p, i) => (
          <Row
            key={p.label + i}
            title={p.label}
            onPress={() => setDest(p)}
            testID={`quick-${i}`}
            last={i === 2}
          />
        ))}
        {!position ? (
          <Banner tone="warning" testID="no-location">
            {ui.home.noLocation}
          </Banner>
        ) : null}
      </>
    );
  }

  return (
    <View style={{ flex: 1 }} testID="rider-home">
      <MapSurface pickup={position} dropoff={dest} route={quote?.ok ? quote.routePoints : null} />
      <Sheet>
        {c.notice === 'NO_DRIVERS' ? (
          <Banner tone="info" testID="no-drivers">
            {ui.home.noDrivers}
          </Banner>
        ) : null}
        {msg ? (
          <Banner tone="danger" testID="home-msg">
            {msg}
          </Banner>
        ) : null}
        {sheet}
      </Sheet>
    </View>
  );
}

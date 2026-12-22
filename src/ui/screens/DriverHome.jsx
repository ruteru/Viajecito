import { useState } from 'react';
import { View } from 'react-native';
import { space } from '../../app/theme';
import { Banner, Button, Card, H2, Muted, Screen, Sheet, Small, T } from '../kit';
import MapSurface from '../MapSurface';
import { pesos, ui } from '../copy';
import { PriceStepper, JudgeNote } from '../PriceCard';
import { useApp } from '../context';

/** On/off duty and the requests that arrive. Going on duty asks for the PIN again: somebody else must not be able to start driving as you. */
export default function DriverHome({ c, controller, position }) {
  const { reauth, services, profile } = useApp();
  const [msg, setMsg] = useState(null);
  const [checking, setChecking] = useState(false);
  const [counter, setCounter] = useState({}); // request id -> the amount the driver is asking instead

  // going on duty: the PIN again, then the face again (against the photo in the credential), so a borrowed phone or account cannot start driving
  const goOnline = async () => {
    if (!(await reauth())) return;
    setChecking(true);
  };
  const onFace = (result) => {
    if (!result.ok) return; // the face step shows why and lets the person try again
    setChecking(false);
    const r = controller.goOnline();
    setMsg(r.ok ? null : (ui.driver.errors[r.error] ?? ui.rideErrors.default));
  };
  const offer = (id, pricePesos) => {
    const r = controller.offer(id, pricePesos ? { pricePesos } : {});
    if (!r.ok) setMsg(ui.driver.errors[r.error] ?? ui.rideErrors.default);
  };
  const on = c.phase !== 'OFFLINE';
  if (checking)
    return (
      <Screen title={ui.face.recheckTitle} onBack={() => setChecking(false)} testID="duty-face">
        <services.FaceStep enrolledPhoto={profile.kyc.credential.photo} onDone={onFace} />
      </Screen>
    );
  return (
    <View style={{ flex: 1 }} testID="driver-home">
      <MapSurface driver={position} />
      <Sheet>
        {profile.driverStatus?.soon.length ? (
          <Banner tone="warning" testID="duty-soon">
            {ui.account.driverSoon(profile.driverStatus.soon.map((k) => ui.docs[k]).join(', '))}
          </Banner>
        ) : null}
        {msg ? (
          <Banner tone="danger" testID="drv-msg">
            {msg}
          </Banner>
        ) : null}
        <H2 testID="duty-title">{on ? ui.driver.online : ui.driver.offline}</H2>
        <Muted style={{ marginTop: 4 }}>{on ? ui.driver.onlineBody : ui.driver.offlineBody}</Muted>
        {c.phase === 'OFFERED' ? (
          <Banner tone="info" testID="offered">
            {ui.driver.offered}
          </Banner>
        ) : null}
        {c.requests.map((r, i) => (
          <Card key={r.id} style={{ marginTop: space.md }} testID={`request-${i}`}>
            <T style={{ fontWeight: '700' }}>{ui.driver.request}</T>
            <Small>{ui.driver.requestArea}</Small>
            <Small testID={`request-trip-${i}`}>{ui.driver.requestTrip(r.vehicle, r.km)}</Small>
            {r.offerPesos ? (
              <>
                <T
                  style={{ fontWeight: '800', fontSize: 22, marginTop: space.sm }}
                  testID={`request-price-${i}`}
                >
                  {ui.driver.requestOffer(pesos(r.offerPesos))}
                </T>
                {r.indexPesos ? (
                  <Small testID={`request-index-${i}`}>
                    {ui.driver.requestIndex(pesos(r.indexPesos))}
                  </Small>
                ) : null}
                {r.judge ? (
                  <JudgeNote
                    amount={r.offerPesos}
                    base={r.indexPesos}
                    testID={`request-judge-${i}`}
                  />
                ) : null}
              </>
            ) : (
              <Small testID={`request-noprice-${i}`}>{ui.driver.requestNoOffer}</Small>
            )}
            {r.offerPesos && r.range ? (
              <View style={{ marginTop: space.md }}>
                <PriceStepper
                  testID={`request-step-${i}`}
                  value={counter[r.id] ?? r.offerPesos}
                  range={r.range}
                  onChange={(v) => setCounter((m) => ({ ...m, [r.id]: v }))}
                />
              </View>
            ) : null}
            <Button
              small
              label={
                r.offerPesos
                  ? ui.driver.takeOffer(pesos(counter[r.id] ?? r.offerPesos))
                  : ui.driver.offer
              }
              testID={`request-offer-${i}`}
              style={{ marginTop: space.md }}
              onPress={() => offer(r.id, counter[r.id])}
            />
          </Card>
        ))}
        <Button
          kind={on ? 'outline' : 'primary'}
          label={on ? ui.driver.goOffline : ui.driver.goOnline}
          testID="duty-toggle"
          style={{ marginTop: space.lg }}
          onPress={on ? () => controller.goOffline() : goOnline}
        />
      </Sheet>
    </View>
  );
}

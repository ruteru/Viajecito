/**
 * Everything that happens once a driver and a passenger are matched, for BOTH roles, one panel per controller phase.
 * The screen never decides anything about safety: it shows the controller state and calls the controller.
 */
import { useEffect, useState } from 'react';
import { Alert, Linking, Modal, Share, View } from 'react-native';
import { space } from '../../app/theme';
import { METHOD } from '../../core';
import { REPORT_KIND } from '../../reports';
import { EMERGENCY_PRIMARY } from '../../core/emergency';
import { es } from '../strings';
import { ui, pesos, rideError, vehicleText } from '../copy';
import NavBanner from '../NavBanner';
import MapSurface from '../MapSurface';
import { useApp } from '../context';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Field,
  H1,
  H2,
  Muted,
  PinPad,
  Screen,
  Sheet,
  Small,
  Spacer,
  T,
  Title,
} from '../kit';

const failureText = (code) => es.gateFailures[code] ?? String(code);
const refusalText = (n) => es.payment.refusal[n] ?? failureText(n);

/** Warnings the network published about the person on the other side, and the way to report an impersonation of them. */
function PeerAlerts({ c }) {
  const list = c.trip?.peerAlerts ?? [];
  if (!list.length) return null;
  return (
    <Banner tone="danger" title={ui.alerts.title} testID="peer-alerts">
      {`${ui.alerts.pickup}\n${list.map((a) => `${ui.alerts[a.kind]} ${ui.alerts.count(a.count)}.`).join('\n')}`}
    </Banner>
  );
}

function ReportButton({ controller }) {
  const [done, setDone] = useState(false);
  const send = (kind) => {
    if (controller.reportImpersonation(kind).ok) setDone(true);
  };
  const ask = () =>
    Alert.alert(ui.alerts.report, ui.alerts.reportNote, [
      { text: ui.alerts.reportPerson, onPress: () => send(REPORT_KIND.PERSON) },
      { text: ui.alerts.reportVehicle, onPress: () => send(REPORT_KIND.VEHICLE) },
      { text: ui.common.cancel, style: 'cancel' },
    ]);
  return done ? (
    <Muted testID="report-sent" style={{ marginTop: space.md }}>
      {ui.alerts.reported}
    </Muted>
  ) : (
    <Button kind="ghost" small label={ui.alerts.report} onPress={ask} testID="report-open" />
  );
}

/** One line a person can act on, for each thing the controller reports. */
export function alertText(a) {
  const list = (d) => (Array.isArray(d) ? d.map(failureText).join(' ') : null);
  switch (a.type) {
    case 'START_REFUSED':
      return typeof a.detail === 'number'
        ? refusalText(a.detail)
        : `${ui.trip.startRefused}. ${list(a.detail) ?? failureText(a.detail)}`;
    case 'GATE_BLOCKED':
      return list(a.detail) ?? failureText(a.detail);
    case 'IDENTITY_REJECTED':
      return `${es.kyc.counterpart} ${list(a.detail) ?? ''}`.trim();
    case 'UNSETTLED':
      return ui.trip.unsettled;
    case 'ALERT':
      return (
        {
          PEER_SOS: 'La otra persona pidió ayuda (SOS).',
          PEER_LOST: 'Se perdió la conexión con la otra persona.',
          CHECK_IN_MISSED: 'No se respondió el chequeo de seguridad.',
        }[a.detail] ?? 'Alerta de seguridad.'
      );
    case 'MONITOR':
      return (
        {
          ROUTE_DEVIATION: 'El viaje se salió de la ruta esperada.',
          STOPPED_TOO_LONG: 'El vehículo está detenido hace mucho.',
          NO_LOCATION_UPDATES: 'Dejamos de recibir la ubicación.',
          CHECK_IN_MISSED: 'No se respondió el chequeo de seguridad.',
        }[a.detail] ?? 'Algo no parece normal en el viaje.'
      );
    case 'REFUSED_BY_US':
      return 'No se pudo avanzar con ese conductor.';
    case 'BUILD_WARNING':
      return null; // shown by its own alert
    default:
      return null;
  }
}

export function Alerts({ alerts }) {
  const shown = [];
  for (const a of [...alerts].reverse()) {
    const t = alertText(a);
    if (t && !shown.includes(t)) shown.push(t);
    if (shown.length >= 2) break;
  }
  return shown.map((t) => (
    <Banner key={t} tone="danger" testID="trip-alert">
      {t}
    </Banner>
  ));
}

function Person({ person, caption, extra }) {
  if (!person) return <Muted>{es.kyc.counterpart}</Muted>;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Avatar photo={person.photo} name={person.name} size={64} />
      <View style={{ marginLeft: space.md, flex: 1 }}>
        <Small>{caption}</Small>
        <T style={{ fontWeight: '700', fontSize: 18 }} testID="person-name">
          {person.name}
        </T>
        {extra}
      </View>
      <Badge label={ui.common.verified} tone="success" />
    </View>
  );
}

const methodName = (m) => ui.common.methods[m] ?? '';

// ---- fare -------------------------------------------------------------------------------------------------------------

function WaitingFare({ c, controller }) {
  return (
    <Panel c={c} map>
      <Person person={c.trip.counterpart} caption={ui.trip.pickupWho} />
      <Spacer />
      <H2>{ui.trip.waitingFareTitle}</H2>
      <Muted>{ui.trip.waitingFareBody}</Muted>
      <Spacer />
      <Button
        kind="outline"
        label={ui.common.cancel}
        testID="trip-cancel"
        onPress={() => controller.end()}
      />
    </Panel>
  );
}

function FareReview({ c, controller }) {
  const [msg, setMsg] = useState(null);
  const f = c.trip.fare;
  const accept = () => {
    const r = controller.acceptFare();
    if (!r.ok) setMsg(rideError(r.error));
  };
  return (
    <Panel c={c} map>
      <Person person={c.trip.counterpart} caption={ui.trip.pickupWho} />
      <Spacer />
      <Small>{ui.trip.fareTitle}</Small>
      <T style={{ fontSize: 40, fontWeight: '800' }} testID="fare-amount">
        {pesos(f.amountPesos)}
      </T>
      <T>{ui.trip.farePay(methodName(f.method))}</T>
      <Small>{f.timing === 1 ? ui.trip.fareTimingPrepaid : ui.trip.fareTimingArrival}</Small>
      {f.depositPesos > 0 ? <Small>{ui.trip.fareDeposit(pesos(f.depositPesos))}</Small> : null}
      {f.method === METHOD.TRANSFER ? (
        <Card style={{ marginTop: space.md }}>
          <Small>{ui.trip.transferTo}</Small>
          <T selectable style={{ fontSize: 20, fontWeight: '700' }} testID="pay-to">
            {c.trip.payTo ?? '...'}
          </T>
          <Small>{ui.trip.transferNote}</Small>
        </Card>
      ) : null}
      {f.method === METHOD.STABLECOIN ? <Banner tone="warning">{ui.trip.needWallet}</Banner> : null}
      {msg ? <Banner tone="danger">{msg}</Banner> : null}
      <Spacer h={space.md} />
      <Button label={ui.trip.fareAccept} testID="fare-accept" onPress={accept} />
      <Button
        kind="outline"
        label={ui.trip.fareDecline}
        testID="fare-decline"
        style={{ marginTop: space.sm }}
        onPress={() => controller.end()}
      />
    </Panel>
  );
}

function FarePropose({ c, controller, settings }) {
  const agreed = c.trip.agreedPrice;
  const [amount, setAmount] = useState(agreed ? String(agreed) : '');
  const [method, setMethod] = useState(
    settings.acceptedMethods.includes(METHOD.CASH) ? METHOD.CASH : settings.acceptedMethods[0],
  );
  const [deposit, setDeposit] = useState('');
  const [msg, setMsg] = useState(null);
  const amountPesos = parseInt(amount, 10);
  const send = () => {
    const r = controller.proposeFare({
      amountPesos,
      method,
      depositPesos: parseInt(deposit, 10) || 0,
    });
    if (!r.ok) setMsg(ui.driver.errors[r.error] ?? rideError(r.error));
  };
  return (
    <Panel c={c} map>
      <Person person={c.trip.counterpart} caption={ui.driver.pickupWho} />
      <H2 style={{ marginTop: space.lg }}>{ui.driver.proposeTitle}</H2>
      {c.trip.needsPrepay ? (
        <Banner tone="warning" testID="prepay-note">
          {ui.driver.prepayRequired}
        </Banner>
      ) : null}
      {agreed ? (
        <Banner tone="info" testID="fare-agreed">
          {ui.driver.agreedFare(pesos(agreed))}
        </Banner>
      ) : null}
      <Field
        label={ui.driver.amount}
        value={amount}
        onChangeText={setAmount}
        keyboardType="number-pad"
        editable={!agreed}
        testID="fare-input"
      />
      <Small style={{ marginTop: space.md }}>{ui.driver.method}</Small>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
        {settings.acceptedMethods.map((m) => (
          <Button
            key={m}
            small
            kind={method === m ? 'primary' : 'outline'}
            label={methodName(m)}
            testID={`fare-method-${m}`}
            onPress={() => setMethod(m)}
            style={{ marginRight: 8, marginBottom: 8 }}
          />
        ))}
      </View>
      {method === METHOD.TRANSFER ? (
        <Field
          label={ui.driver.deposit}
          value={deposit}
          onChangeText={setDeposit}
          keyboardType="number-pad"
          testID="fare-deposit"
        />
      ) : null}
      {msg ? (
        <Banner tone="danger" testID="fare-error">
          {msg}
        </Banner>
      ) : null}
      <Spacer h={space.md} />
      <Button
        label={ui.driver.propose}
        testID="fare-send"
        disabled={!(amountPesos > 0)}
        onPress={send}
      />
    </Panel>
  );
}

// ---- pickup -------------------------------------------------------------------------------------------------------------

function RiderPickup({ c, controller }) {
  const [plate, setPlate] = useState('');
  const [failures, setFailures] = useState([]);
  const t = c.trip;
  const mismatch = t.nameMatches === false;
  const go = () => {
    const r = controller.confirmBoarding({ plate });
    setFailures(r.ok ? [] : (r.failures ?? ['INVALID_INPUT']));
  };
  return (
    <Screen
      testID="pickup-rider"
      title={ui.trip.pickupTitle}
      footer={
        <>
          <Button
            label={ui.trip.startTrip}
            testID="pickup-start"
            disabled={mismatch || !plate.trim() || c.phase === 'STARTING'}
            busy={c.phase === 'STARTING'}
            onPress={go}
          />
          <Button
            kind="outline"
            label={ui.common.cancel}
            testID="trip-cancel"
            onPress={() => controller.end()}
          />
        </>
      }
    >
      <Alerts alerts={c.alerts} />
      <PeerAlerts c={c} />
      <Person
        person={t.counterpart}
        caption={ui.trip.pickupWho}
        extra={
          t.vehicle ? (
            <>
              <Small testID="pickup-vehicle">{vehicleText(t.vehicle)}</Small>
              <Small>{`${ui.trip.pickupPlate}: ${t.vehicle.plate}`}</Small>
            </>
          ) : null
        }
      />
      <Muted style={{ marginTop: space.sm }}>{ui.trip.pickupCompare}</Muted>
      <ReportButton controller={controller} />
      {mismatch ? (
        <Banner tone="danger" testID="name-mismatch">
          {ui.trip.nameMismatch}
        </Banner>
      ) : null}
      {t.counterpart && t.counterpart.adult === false ? (
        <Banner tone="danger">{ui.trip.notAdult}</Banner>
      ) : null}
      <Card style={{ marginTop: space.lg, alignItems: 'center' }}>
        <Small>{ui.trip.pickupPin}</Small>
        <T style={{ fontSize: 48, fontWeight: '800', letterSpacing: 8 }} testID="trip-pin">
          {t.pin}
        </T>
        <Small style={{ textAlign: 'center' }}>{ui.trip.pickupPinBody}</Small>
      </Card>
      <Field
        label={ui.trip.pickupPlateInput}
        value={plate}
        onChangeText={setPlate}
        autoCapitalize="characters"
        testID="pickup-plate"
      />
      {failures.length ? (
        <Banner tone="danger" title={ui.trip.startRefused} testID="pickup-failures">
          {failures.map(failureText).join('\n')}
        </Banner>
      ) : null}
      {c.phase === 'STARTING' ? <Muted>{ui.trip.waitingStart}</Muted> : null}
      <PayStatus c={c} controller={controller} role="rider" />
    </Screen>
  );
}

function DriverPickup({ c, controller }) {
  const { demoInfo } = useApp();
  const [pin, setPin] = useState('');
  const [sent, setSent] = useState(false);
  const send = () => {
    controller.submitPin(pin);
    setSent(true);
  };
  const t = c.trip;
  return (
    <Screen
      testID="pickup-driver"
      title={ui.driver.pickupTitle}
      footer={
        <>
          <Button
            label={ui.driver.submitPin}
            testID="pin-send"
            disabled={pin.length !== 4 || sent}
            onPress={send}
          />
          <Button
            kind="outline"
            label={ui.common.cancel}
            testID="trip-cancel"
            onPress={() => controller.end()}
          />
        </>
      }
    >
      <NavBanner nav={c.nav} />
      <Alerts alerts={c.alerts} />
      <PeerAlerts c={c} />
      <Person person={t.counterpart} caption={ui.driver.pickupWho} />
      <Muted style={{ marginTop: space.sm }}>{es.kyc.counterpart}</Muted>
      <ReportButton controller={controller} />
      <H2 style={{ marginTop: space.lg }}>{ui.driver.riderPin}</H2>
      <Muted>{ui.driver.pickupBody}</Muted>
      {__DEV__ && demoInfo?.riderPin() ? (
        <Banner
          tone="info"
          testID="demo-pin"
        >{`DEMO: el PIN del pasajero de prueba es ${demoInfo.riderPin()}`}</Banner>
      ) : null}
      <PinPad length={4} value={pin} onChange={setPin} disabled={sent} testID="drvpin" />
      {sent ? <Muted style={{ textAlign: 'center' }}>{ui.trip.waitingStart}</Muted> : null}
      <PayStatus c={c} controller={controller} role="driver" />
    </Screen>
  );
}

// ---- payment status (both roles) ---------------------------------------------------------------------------------------

function PayStatus({ c, controller, role }) {
  const f = c.trip.fare;
  if (!f || !f.accepted) return null;
  const paid = c.trip.settlement === 'PAID';
  const label = es.payment.status[c.trip.settlement] ?? c.trip.settlement;
  return (
    <Card style={{ marginTop: space.lg }} testID="pay-status">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <T style={{ fontWeight: '700' }}>{`${pesos(f.amountPesos)} · ${methodName(f.method)}`}</T>
          <Small testID="pay-label">{label}</Small>
        </View>
        <Badge
          label={paid ? ui.trip.payDone : ui.trip.payLeft}
          tone={paid ? 'success' : 'warning'}
        />
      </View>
      {!paid && role === 'rider' ? (
        <Button
          kind="outline"
          small
          label={ui.trip.claim}
          testID="pay-claim"
          style={{ marginTop: space.md }}
          onPress={() => controller.claimPayment()}
        />
      ) : null}
      {!paid && role === 'driver' ? (
        <View style={{ marginTop: space.md, gap: space.sm }}>
          <Button
            small
            label={ui.trip.confirmPay}
            testID="pay-confirm"
            onPress={() => controller.confirmPayment()}
          />
          <Button
            small
            kind="outline"
            label={ui.trip.missingPay}
            testID="pay-missing"
            onPress={() => controller.reportMissingPayment()}
          />
        </View>
      ) : null}
    </Card>
  );
}

// ---- active trip --------------------------------------------------------------------------------------------------------

function Active({ c, controller, role, position, identityName }) {
  const t = c.trip;
  const emergency = EMERGENCY_PRIMARY.number;

  const callSos = () => {
    controller.sos(identityName);
    Linking.openURL(`tel:${emergency}`).catch(() => {});
  };
  const alertContacts = async () => {
    const msg = controller.sos(identityName).smsText;
    await Share.share({ message: msg });
  };
  const share = () => Share.share({ message: controller.shareText(identityName) });
  const end = () =>
    Alert.alert(ui.trip.confirmEnd, undefined, [
      { text: ui.common.cancel, style: 'cancel' },
      { text: ui.trip.end, style: 'destructive', onPress: () => controller.end() },
    ]);

  return (
    <View style={{ flex: 1 }} testID="trip-active">
      <MapSurface driver={position} route={c.routePoints} follow />
      <Sheet>
        <NavBanner nav={c.nav} />
        {role === 'rider' && c.eta ? (
          <T style={{ fontWeight: '700', marginBottom: space.sm }} testID="trip-eta">
            {c.eta.arrived ? ui.trip.etaArrived : ui.trip.eta(c.eta.remainingM, c.eta.remainingS)}
          </T>
        ) : null}
        <Alerts alerts={c.alerts} />
        <H2>{ui.trip.activeTitle}</H2>
        <Person
          person={t.counterpart}
          caption={role === 'rider' ? ui.trip.pickupWho : ui.driver.pickupWho}
          extra={
            role === 'rider' && t.vehicle ? (
              <Small>{`${vehicleText(t.vehicle)} · ${t.vehicle.plate}`}</Small>
            ) : null
          }
        />
        <PayStatus c={c} controller={controller} role={role} />
        <Button
          kind="danger"
          label={ui.trip.sos}
          testID="sos"
          style={{ marginTop: space.md }}
          onPress={callSos}
        />
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
          <Button
            kind="outline"
            small
            label={ui.trip.alertContacts}
            testID="alert-contacts"
            onPress={alertContacts}
            style={{ flex: 1 }}
          />
          <Button
            kind="outline"
            small
            label={ui.trip.share}
            testID="share"
            onPress={share}
            style={{ flex: 1 }}
          />
        </View>
        <Button
          kind="secondary"
          label={ui.trip.end}
          testID="trip-end"
          style={{ marginTop: space.sm }}
          onPress={end}
        />
      </Sheet>
      <Modal visible={c.checkInDue} transparent animationType="fade">
        <View
          style={{ flex: 1, backgroundColor: '#000a', justifyContent: 'center', padding: space.xl }}
        >
          <Card testID="checkin">
            <H1>{ui.trip.checkInTitle}</H1>
            <Muted style={{ marginTop: space.sm }}>{ui.trip.checkInBody}</Muted>
            <Spacer />
            <Button
              label={ui.trip.imOk}
              testID="checkin-ok"
              onPress={() => controller.answerCheckIn()}
            />
          </Card>
        </View>
      </Modal>
    </View>
  );
}

// ---- end ----------------------------------------------------------------------------------------------------------------

function Finished({ c, controller }) {
  const t = c.trip;
  const f = t.fare;
  return (
    <Screen
      testID="trip-finished"
      footer={
        <Button label={ui.trip.backHome} testID="trip-home" onPress={() => controller.reset()} />
      }
    >
      <Title style={{ marginTop: space.xl }}>{ui.trip.finishedTitle}</Title>
      <View style={{ marginTop: space.lg }}>
        <Person
          person={t.counterpart}
          caption={c.role === 'rider' ? ui.trip.pickupWho : ui.driver.pickupWho}
        />
      </View>
      {f ? (
        <Card style={{ marginTop: space.lg }}>
          <Small>{ui.trip.receiptTotal}</Small>
          <T style={{ fontSize: 34, fontWeight: '800' }} testID="receipt-total">
            {pesos(f.amountPesos)}
          </T>
          <T>{methodName(f.method)}</T>
          <Badge
            label={es.payment.status[t.settlement] ?? t.settlement}
            tone={t.settlement === 'PAID' ? 'success' : 'warning'}
          />
        </Card>
      ) : null}
      {t.incident ? (
        <Banner
          tone="danger"
          testID="receipt-incident"
        >{`${ui.trip.incident} ${t.settlement !== 'PAID' ? ui.trip.unsettled : ''}`}</Banner>
      ) : null}
      <ReportButton controller={controller} />
    </Screen>
  );
}

function Cancelled({ c, controller }) {
  return (
    <Screen
      testID="trip-cancelled"
      footer={
        <Button label={ui.trip.backHome} testID="trip-home" onPress={() => controller.reset()} />
      }
    >
      <Title style={{ marginTop: space.xl }}>{ui.trip.cancelledTitle}</Title>
      <Muted style={{ marginTop: space.sm }}>{ui.trip.cancelledBody}</Muted>
      <Alerts alerts={c.alerts} />
    </Screen>
  );
}

/** A map with a bottom sheet (map prop) for the early phases. */
function Panel({ c, map, children }) {
  return (
    <View style={{ flex: 1 }}>
      <MapSurface route={c.routePoints} />
      <Sheet>
        <NavBanner nav={c.nav} />
        <Alerts alerts={c.alerts} />
        {children}
      </Sheet>
    </View>
  );
}

/**
 * @param {{role:'rider'|'driver', c:object, controller:object, settings:object, position:object|null, identityName:string, services:object}} p
 * Renders the panel for the current phase. While ACTIVE it feeds the phone's position to the controller.
 */
export function TripFlow({ role, c, controller, settings, position, identityName, services }) {
  useEffect(() => {
    // the position is followed during the trip, and by the driver on the way to the pickup (for the turn by turn)
    const watching =
      c.phase === 'ACTIVE' || (role === 'driver' && ['PICKUP', 'STARTING'].includes(c.phase));
    if (!watching) return undefined;
    let stop = () => {};
    let live = true;
    services.location
      .watch((lat, lng) => controller.onPosition(lat, lng))
      .then((s) => {
        if (live) stop = s;
        else s();
      });
    return () => {
      live = false;
      stop();
    };
  }, [c.phase, role, controller, services]);

  switch (c.phase) {
    case 'WAITING_FARE':
      return <WaitingFare c={c} controller={controller} />;
    case 'REVIEW_FARE':
      return <FareReview c={c} controller={controller} />;
    case 'PROPOSE_FARE':
      return <FarePropose c={c} controller={controller} settings={settings} />;
    case 'WAITING_RIDER':
      return (
        <Panel c={c} map>
          <Person person={c.trip.counterpart} caption={ui.driver.pickupWho} />
          <Spacer />
          <H2>{ui.driver.waitingRider}</H2>
          <Spacer />
          <Button
            kind="outline"
            label={ui.common.cancel}
            testID="trip-cancel"
            onPress={() => controller.end()}
          />
        </Panel>
      );
    case 'PICKUP':
    case 'STARTING':
      return role === 'rider' ? (
        <RiderPickup c={c} controller={controller} />
      ) : (
        <DriverPickup c={c} controller={controller} />
      );
    case 'ACTIVE':
      return (
        <Active
          c={c}
          controller={controller}
          role={role}
          position={position}
          identityName={identityName}
        />
      );
    case 'FINISHED':
      return <Finished c={c} controller={controller} />;
    case 'CANCELLED':
      return <Cancelled c={c} controller={controller} />;
    default:
      return null;
  }
}

/** Phases in which the trip takes over the whole screen and the tab bar disappears. */
export const TRIP_PHASES = [
  'WAITING_FARE',
  'REVIEW_FARE',
  'PROPOSE_FARE',
  'WAITING_RIDER',
  'PICKUP',
  'STARTING',
  'ACTIVE',
  'FINISHED',
  'CANCELLED',
];

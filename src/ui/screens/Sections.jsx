/** The sections reachable from Account. Each checks `canOpenSection` itself as well as being hidden from the list: a passenger can never see payouts. */
import { useState } from 'react';
import { View } from 'react-native';
import { space } from '../../app/theme';
import { canOpenSection } from '../../app/capabilities';
import { PIN_LENGTH } from '../../app/auth';
import { daysToIso } from '../../p2p/codec';
import { METHOD } from '../../core';
import {
  Avatar,
  Banner,
  Button,
  Chip,
  Field,
  H2,
  Muted,
  PinPad,
  Row,
  Screen,
  Section,
  Small,
  T,
  Toggle,
} from '../kit';
import { ui } from '../copy';
import { useApp } from '../context';

const short = (hex) => `${hex.slice(0, 8)}...${hex.slice(-6)}`;

function Guard({ section, onBack, children }) {
  const { profile } = useApp();
  if (!canOpenSection(profile.caps, section))
    return (
      <Screen title="" onBack={onBack} testID="forbidden">
        <Muted>{ui.driver.notDriver}</Muted>
      </Screen>
    );
  return children;
}

export function Identity({ onBack }) {
  const { profile, nav } = useApp();
  const id = profile.identity;
  return (
    <Guard section="identity" onBack={onBack}>
      <Screen title={ui.identity.title} onBack={onBack} testID="identity">
        <View style={{ alignItems: 'center', marginTop: space.lg }}>
          <Avatar photo={id?.photo} name={id?.fullName} size={120} />
          <T style={{ fontSize: 22, fontWeight: '700', marginTop: space.md }}>{id?.fullName}</T>
        </View>
        <Section>
          <Row title={ui.identity.method} value={ui.identity.methodValue} />
          <Row title={ui.identity.until} value={id?.validUntilIso ?? ''} last />
        </Section>
        <Banner tone="info" testID="photo-note">
          {ui.identity.photoNote}
        </Banner>
        <Muted style={{ marginTop: space.lg }}>{ui.identity.shared}</Muted>
        <Button
          kind="outline"
          label={ui.identity.renew}
          testID="identity-renew"
          style={{ marginTop: space.lg }}
          onPress={() => nav.push('kycRenew')}
        />
      </Screen>
    </Guard>
  );
}

/** Passenger: how I pay. No collecting fields exist here. */
export function PaymentMethods({ onBack }) {
  const { profile, saveSettings } = useApp();
  // the preferred method is one that is paid before the trip: transfer today (card is not built yet). Cash cannot be it, so a cash
  // preference saved by an older version is shown as transfer too.
  const pref = METHOD.TRANSFER;
  const opt = [
    [METHOD.TRANSFER, ui.payMethods.transfer, ui.payMethods.transferHint, true],
    ['card', ui.payMethods.card, ui.payMethods.cardHint, false],
    [METHOD.CASH, ui.payMethods.cash, ui.payMethods.cashHint, false],
  ];
  return (
    <Guard section="paymentMethods" onBack={onBack}>
      <Screen title={ui.payMethods.title} onBack={onBack} testID="payment-methods">
        <Muted>{ui.payMethods.intro}</Muted>
        <Section>
          {opt.map(([m, title, hint, enabled], i) => (
            <Row
              key={m}
              testID={`pm-${m}`}
              title={title}
              subtitle={hint}
              value={m === 'card' ? ui.common.soon : pref === m ? ui.payMethods.preferred : ''}
              onPress={enabled ? () => saveSettings({ defaultPayMethod: m }) : undefined}
              last={i === opt.length - 1}
            />
          ))}
        </Section>
        <Banner tone="info" testID="pay-backed">
          {ui.payMethods.backed}
        </Banner>
        <Banner tone="info" testID="no-collect">
          {ui.payMethods.noCollect}
        </Banner>
      </Screen>
    </Guard>
  );
}

/** Driver only: what I accept, where I am paid, how much a rider nobody vouches for must pay first. Saving asks for the PIN again. */
export function Payouts({ onBack }) {
  const { profile, saveSettings, reauth } = useApp();
  const st = profile.settings;
  const [payTo, setPayTo] = useState(st.payTo);
  const [msg, setMsg] = useState(null);

  const toggle = async (m) => {
    const next = st.acceptedMethods.includes(m)
      ? st.acceptedMethods.filter((x) => x !== m)
      : [...st.acceptedMethods, m];
    if (!next.length) return setMsg(ui.payouts.lastOne);
    if (!(await reauth())) return;
    setMsg(null);
    await saveSettings({ acceptedMethods: next.sort() });
  };
  const savePayTo = async () => {
    if (!(await reauth())) return;
    const r = await saveSettings({ payTo: payTo.trim() });
    setMsg(r.ok ? ui.payouts.saved : ui.payouts.invalidPayTo);
  };
  const setPct = async (v) => {
    if (!(await reauth())) return;
    await saveSettings({ prepayPct: v });
  };
  return (
    <Guard section="payouts" onBack={onBack}>
      <Screen title={ui.payouts.title} onBack={onBack} testID="payouts">
        <Muted>{ui.payouts.intro}</Muted>
        <Section title={ui.payouts.accepted}>
          <Toggle
            title={ui.payMethods.cash}
            value={st.acceptedMethods.includes(METHOD.CASH)}
            onValueChange={() => toggle(METHOD.CASH)}
            testID="acc-1"
          />
          <Toggle
            title={ui.payMethods.transfer}
            value={st.acceptedMethods.includes(METHOD.TRANSFER)}
            onValueChange={() => toggle(METHOD.TRANSFER)}
            testID="acc-2"
          />
          <Toggle
            title={ui.payMethods.digital}
            subtitle={ui.payouts.digital}
            value={false}
            disabled
            onValueChange={() => {}}
            testID="acc-3"
          />
        </Section>
        <Field
          label={ui.payouts.payTo}
          hint={ui.payouts.payToHint}
          value={payTo}
          onChangeText={setPayTo}
          autoCapitalize="none"
          testID="payto"
        />
        <Button
          kind="outline"
          label={ui.common.save}
          onPress={savePayTo}
          style={{ marginTop: space.sm }}
          testID="payto-save"
        />
        <H2 style={{ marginTop: space.xl }}>{ui.payouts.prepay}</H2>
        <Muted>{ui.payouts.prepayHint}</Muted>
        <View style={{ flexDirection: 'row', marginTop: space.md }}>
          {[100, 50, 30].map((v) => (
            <Chip
              key={v}
              label={`${v}%`}
              on={st.prepayPct === v}
              onPress={() => setPct(v)}
              testID={`prepay-${v}`}
            />
          ))}
        </View>
        {msg ? (
          <Banner tone={msg === ui.payouts.saved ? 'info' : 'danger'} testID="payouts-msg">
            {msg}
          </Banner>
        ) : null}
      </Screen>
    </Guard>
  );
}

export function Vehicle({ onBack }) {
  const { profile, nav } = useApp();
  const c = profile.driver?.creds;
  const until = profile.driver ? daysToIso(profile.driver.validUntil) : '';
  return (
    <Guard section="vehicle" onBack={onBack}>
      <Screen title={ui.account.sections.vehicle} onBack={onBack} testID="vehicle">
        <Section>
          <Row title="Vehículo" value={c?.vehicleType === 2 ? 'Moto' : 'Auto'} testID="veh-type" />
          <Row title="Marca" value={c?.make ?? ''} />
          <Row title="Modelo" value={c?.model ?? ''} />
          <Row title="Patente" value={c?.plate ?? ''} />
          <Row title="Clase de licencia" value={c?.licenseClass ?? ''} />
          {profile.driverStatus?.docs.map((d) => (
            <Row
              key={d.key}
              testID={`doc-${d.key}`}
              title={ui.docNames[d.key]}
              subtitle={
                d.state === 'EXPIRED'
                  ? 'Vencido'
                  : d.state === 'SOON'
                    ? `Vence en ${d.daysLeft} días`
                    : ''
              }
              value={d.expires}
            />
          ))}
          <Row title={ui.identity.until} value={until} last />
        </Section>
        <Button
          kind="outline"
          label={ui.identity.renew}
          style={{ marginTop: space.lg }}
          testID="vehicle-renew"
          onPress={() => nav.push('kycDriver')}
        />
      </Screen>
    </Guard>
  );
}

/** Add / remove list editor used by contacts and pinned relays. */
function ListEditor({
  section,
  title,
  intro,
  items,
  render,
  fields,
  build,
  field,
  emptyText,
  invalidText,
  onBack,
  testID,
}) {
  const { saveSettings } = useApp();
  const [vals, setVals] = useState({});
  const [msg, setMsg] = useState(null);
  const add = async () => {
    const item = build(vals);
    if (!item) return setMsg(invalidText);
    const r = await saveSettings({ [field]: [...items, item] });
    if (!r.ok) return setMsg(invalidText);
    setVals({});
    setMsg(null);
  };
  const remove = (i) => saveSettings({ [field]: items.filter((_, j) => j !== i) });
  return (
    <Guard section={section} onBack={onBack}>
      <Screen title={title} onBack={onBack} testID={testID}>
        <Muted>{intro}</Muted>
        <Section>
          {items.length ? (
            items.map((it, i) => (
              <Row
                key={i}
                testID={`item-${i}`}
                title={render(it).title}
                subtitle={render(it).subtitle}
                value={ui.common.delete}
                onPress={() => remove(i)}
                last={i === items.length - 1}
              />
            ))
          ) : (
            <Row title={emptyText} last />
          )}
        </Section>
        {fields.map(([k, label, props]) => (
          <Field
            key={k}
            label={label}
            value={vals[k] ?? ''}
            onChangeText={(v) => setVals((x) => ({ ...x, [k]: v }))}
            testID={`new-${k}`}
            autoCapitalize="none"
            {...props}
          />
        ))}
        {msg ? (
          <Banner tone="danger" testID="list-error">
            {msg}
          </Banner>
        ) : null}
        <Button
          kind="outline"
          label={ui.common.add}
          onPress={add}
          style={{ marginTop: space.md }}
          testID="list-add"
        />
      </Screen>
    </Guard>
  );
}

export function Contacts({ onBack }) {
  const { profile } = useApp();
  return (
    <ListEditor
      testID="contacts"
      section="contacts"
      field="contacts"
      onBack={onBack}
      title={ui.contacts.title}
      intro={ui.contacts.intro}
      emptyText={ui.contacts.empty}
      invalidText={ui.contacts.invalid}
      items={profile.settings.contacts}
      render={(c) => ({ title: c.name, subtitle: c.phone })}
      fields={[
        ['name', ui.contacts.name, { autoCapitalize: 'words' }],
        ['phone', ui.contacts.phone, { keyboardType: 'phone-pad' }],
      ]}
      build={(v) =>
        v.name?.trim() && /^\+\d{10,15}$/.test((v.phone ?? '').trim())
          ? { name: v.name.trim(), phone: v.phone.trim() }
          : null
      }
    />
  );
}

export function Network({ onBack }) {
  const { profile, relayStatus } = useApp();
  const n = relayStatus?.connected ?? 0;
  return (
    <>
      <ListEditor
        testID="network"
        section="network"
        field="pinnedRelays"
        onBack={onBack}
        title={ui.network.title}
        intro={ui.network.intro}
        emptyText={ui.network.none}
        invalidText={ui.network.invalid}
        items={profile.settings.pinnedRelays}
        render={(r) => ({ title: r.endpoint, subtitle: r.operator ? short(r.operator) : '' })}
        fields={[
          ['endpoint', ui.network.endpoint, {}],
          ['operator', ui.network.operator, {}],
        ]}
        build={(v) =>
          v.endpoint?.trim()
            ? {
                endpoint: v.endpoint.trim(),
                ...(v.operator?.trim() ? { operator: v.operator.trim().toLowerCase() } : {}),
              }
            : null
        }
      />
      <Small style={{ position: 'absolute', bottom: 8, alignSelf: 'center' }} testID="relay-status">
        {n ? ui.network.connected(n) : ui.network.none}
      </Small>
    </>
  );
}

export function Security({ onBack }) {
  const { core, services, profile, saveSettings, nav } = useApp();
  const st = profile.settings;
  const [bioAvail, setBioAvail] = useState(null);
  const [changing, setChanging] = useState(null); // null | 'old' | 'new'
  const [oldPin, setOldPin] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState(null);
  if (bioAvail === null) services.biometrics.available().then(setBioAvail);

  const onPin = async (v) => {
    setPin(v);
    if (v.length !== PIN_LENGTH) return;
    if (changing === 'old') {
      setOldPin(v);
      setPin('');
      setChanging('new');
      return;
    }
    await new Promise((r) => setTimeout(r, 30));
    const r = await core.lock.changePin(oldPin, v);
    setPin('');
    setChanging(null);
    setMsg(
      r.ok
        ? ui.security.pinChanged
        : r.reason === 'WEAK'
          ? ui.lock.weak
          : ui.lock.wrong(r.attemptsBeforeWait ?? 0),
    );
  };

  if (changing) {
    return (
      <Screen
        title={ui.security.changePin}
        onBack={() => {
          setChanging(null);
          setPin('');
        }}
        scroll={false}
        testID="change-pin"
      >
        <H2 style={{ marginTop: space.lg }}>
          {changing === 'old' ? ui.security.oldPin : ui.security.newPin}
        </H2>
        <PinPad value={pin} onChange={onPin} testID="chpin" />
      </Screen>
    );
  }
  return (
    <Guard section="security" onBack={onBack}>
      <Screen title={ui.security.title} onBack={onBack} testID="security">
        <Section>
          <Row
            title={ui.security.changePin}
            onPress={() => {
              setMsg(null);
              setChanging('old');
            }}
            testID="change-pin-row"
            last
          />
        </Section>
        <Section>
          <Toggle
            title={ui.security.biometrics}
            subtitle={bioAvail === false ? ui.security.biometricsNone : ui.security.biometricsHint}
            value={st.biometrics && !!bioAvail}
            disabled={!bioAvail}
            onValueChange={(v) => saveSettings({ biometrics: v })}
            testID="bio-toggle"
          />
        </Section>
        <Section>
          <Toggle
            title={ui.security.onlineRoutes}
            subtitle={ui.security.onlineRoutesHint}
            value={st.onlineRoutes !== false}
            onValueChange={(v) => saveSettings({ onlineRoutes: v })}
            testID="online-routes-toggle"
          />
        </Section>
        <H2 style={{ marginTop: space.lg }}>{ui.security.autoLock}</H2>
        <Muted>{ui.security.autoLockHint}</Muted>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md }}>
          {[15, 60, 300, 900].map((v) => (
            <Chip
              key={v}
              label={ui.security.seconds[v]}
              on={st.autoLockSeconds === v}
              onPress={() => saveSettings({ autoLockSeconds: v })}
              testID={`autolock-${v}`}
            />
          ))}
        </View>
        {msg ? (
          <Banner tone="info" testID="security-msg">
            {msg}
          </Banner>
        ) : null}
        <Button
          kind="outline"
          label={ui.security.lockNow}
          onPress={() => nav.lockNow()}
          style={{ marginTop: space.lg }}
          testID="lock-now-2"
        />
      </Screen>
    </Guard>
  );
}

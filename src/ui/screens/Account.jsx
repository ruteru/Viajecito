import { View } from 'react-native';
import { colors, space } from '../../app/theme';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  H1,
  Muted,
  Row,
  Screen,
  Section,
  Segmented,
  Small,
  T,
  Toggle,
} from '../kit';
import { ui } from '../copy';
import { useApp } from '../context';

/** Who you are, which hat you wear (passenger or driver) and the sections that exist for that hat. */
const listDocs = (keys) => keys.map((k) => ui.docs[k]).join(', ');

export default function Account() {
  const { profile, nav, setMode, simulated, networkLabel } = useApp();
  const { identity, caps } = profile;
  const soon = identity?.daysLeft != null && identity.daysLeft <= 30;
  return (
    <Screen testID="account">
      <H1>{ui.account.title}</H1>
      <Card style={{ marginTop: space.lg }} testID="id-card" onPress={() => nav.push('identity')}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Avatar photo={identity?.photo} name={identity?.fullName} size={64} />
          <View style={{ flex: 1, marginLeft: space.md }}>
            <T style={{ fontWeight: '700', fontSize: 18 }} testID="account-name">
              {identity?.fullName}
            </T>
            <Small>
              {identity?.validUntilIso ? ui.account.verifiedUntil(identity.validUntilIso) : ''}
            </Small>
          </View>
          <Badge label={ui.common.verified} tone="success" />
        </View>
      </Card>
      {soon ? (
        <Banner tone="warning" testID="expiring">
          {ui.account.expiresSoon(identity.daysLeft)}
        </Banner>
      ) : null}

      {profile.driverStatus && !profile.driverStatus.ready ? (
        <Card
          style={{ marginTop: space.lg, borderColor: colors.danger }}
          testID="driver-renew"
          onPress={() => nav.push('kycDriver')}
        >
          <T style={{ fontWeight: '700', color: colors.danger }}>{ui.account.driverExpiredTitle}</T>
          <Small>
            {profile.driverStatus.expired.length
              ? ui.account.driverExpired(listDocs(profile.driverStatus.expired))
              : ui.account.driverAttestationExpired}
          </Small>
          <Small style={{ fontWeight: '700' }}>{ui.account.driverRenew}</Small>
        </Card>
      ) : null}
      {profile.driverStatus?.ready && profile.driverStatus.soon.length ? (
        <Banner tone="warning" testID="driver-soon">
          {ui.account.driverSoon(listDocs(profile.driverStatus.soon))}
        </Banner>
      ) : null}
      {caps.canDrive ? (
        <View style={{ marginTop: space.lg }}>
          <Small style={{ marginBottom: 6 }}>{ui.account.mode}</Small>
          <Segmented
            testID="mode"
            value={caps.mode}
            onChange={setMode}
            options={caps.modes.map((m) => ({ value: m, label: ui.common.modes[m] }))}
          />
        </View>
      ) : profile.driverStatus ? null : (
        <Card
          style={{ marginTop: space.lg }}
          testID="become-driver"
          onPress={() => nav.push('kycDriver')}
        >
          <T style={{ fontWeight: '700' }}>{ui.account.becomeDriver}</T>
          <Small>{ui.account.becomeDriverBody}</Small>
        </Card>
      )}

      <Section title={ui.common.modes[caps.mode]}>
        {caps.sections.map((k, i) => (
          <Row
            key={k}
            testID={`section-${k}`}
            title={ui.account.sections[k]}
            subtitle={ui.account.sectionHint[k]}
            onPress={() => nav.push(k)}
            last={i === caps.sections.length - 1}
          />
        ))}
      </Section>

      {simulated ? (
        <Section title={ui.account.dev}>
          <Row
            title={networkLabel ?? ui.network.devName}
            subtitle={ui.network.devHint}
            testID="dev-network"
            last
          />
        </Section>
      ) : null}

      <Muted style={{ marginTop: space.xl, fontSize: 12 }}>{ui.account.legal}</Muted>
      <Button
        kind="ghost"
        label={ui.security.lockNow}
        testID="lock-now"
        onPress={() => nav.lockNow()}
        style={{ marginTop: space.md }}
      />
    </Screen>
  );
}

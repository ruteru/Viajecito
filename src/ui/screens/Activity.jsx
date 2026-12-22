import { View } from 'react-native';
import { space } from '../../app/theme';
import { Badge, Card, H1, Muted, Screen, Small, T } from '../kit';
import { ui, pesos } from '../copy';
import { useApp } from '../context';

export default function Activity() {
  const { trips } = useApp();
  return (
    <Screen testID="activity">
      <H1>{ui.activity.title}</H1>
      {trips.length === 0 ? (
        <Muted style={{ marginTop: space.lg }} testID="activity-empty">
          {ui.activity.empty}
        </Muted>
      ) : null}
      {trips.map((t, i) => (
        <Card key={t.id + i} style={{ marginTop: space.md }} testID={`trip-${i}`}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <T style={{ fontWeight: '700' }}>{t.counterpart || '-'}</T>
            <T style={{ fontWeight: '700' }}>{t.amountPesos ? pesos(t.amountPesos) : ''}</T>
          </View>
          <Small>{`${t.role === 'driver' ? ui.activity.asDriver : ui.activity.asRider} · ${new Date(t.at * 1000).toLocaleDateString('es-AR')}`}</Small>
          <View style={{ flexDirection: 'row', gap: 6, marginTop: space.sm }}>
            <Badge label={t.cancelled ? ui.activity.cancelled : ui.activity.ended} />
            {!t.cancelled && t.amountPesos ? (
              <Badge
                label={t.settlement === 'PAID' ? ui.activity.paid : ui.activity.pending}
                tone={t.settlement === 'PAID' ? 'success' : 'warning'}
              />
            ) : null}
            {t.incident ? <Badge label={ui.activity.incident} tone="danger" /> : null}
          </View>
        </Card>
      ))}
      <Muted style={{ marginTop: space.xl, fontSize: 12 }}>{ui.activity.note}</Muted>
    </Screen>
  );
}

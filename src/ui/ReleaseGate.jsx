import { Button, Linking, StyleSheet, Text, View } from 'react-native';
import { UPDATE_LINKS } from '../release';
import { es } from './strings';
import { syncRegistry } from './release';

/** Full-screen block shown whenever this build is not allowed on the network. There is no "continue anyway". */
export function ReleaseGate({ status }) {
  const t = es.release[status.state] ?? es.release.DANGEROUS_BUILD;
  const dangerous = status.state === 'DANGEROUS_BUILD';
  const links = Object.entries(UPDATE_LINKS).filter(([, url]) => url);
  return (
    <View style={s.box}>
      <Text style={[s.h1, dangerous && s.danger]}>{t.title}</Text>
      <Text style={s.p}>{t.body}</Text>
      {status.reason ? <Text style={s.small}>Motivo: {status.reason}</Text> : null}
      <Button title={es.release.retry} onPress={syncRegistry} />
      {links.map(([name, url]) => (
        <Button
          key={name}
          title={`${es.release.update} (${name})`}
          onPress={() => Linking.openURL(url)}
        />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  box: { gap: 12, padding: 20 },
  h1: { fontSize: 26, fontWeight: '700' },
  danger: { color: '#b00020' },
  p: { fontSize: 16 },
  small: { fontSize: 13, color: '#555' },
});

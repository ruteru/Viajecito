import { ReleaseGate } from './src/ui/ReleaseGate';
import { developmentBuild, network, syncRegistry, useReleaseStatus } from './src/ui/release';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import AppRoot from './src/ui/AppRoot';
import { services } from './src/ui/services';
import { startNetwork } from './src/ui/network';
import { es } from './src/ui/strings';

// A development build is simulated inside the phone (bots for the other side) and has no way to reach the real network.
const demoNetwork = developmentBuild ? (o) => require('./src/ui/demo').startDemo(o) : undefined;

export default function App() {
  const release = useReleaseStatus();
  useEffect(() => {
    syncRegistry();
  }, []);
  // A build that is not allowed on its network shows only this. No "continue anyway": the development build passes this gate too, with the
  // registry of the development network.
  if (release.state !== 'OK') return <ReleaseGate status={release} />;
  return (
    <View style={{ flex: 1 }}>
      {developmentBuild ? (
        <Text style={{ backgroundColor: '#fff3cd', padding: 6, paddingTop: 36, fontSize: 12 }}>
          {es.release.devBanner(network.label)}
        </Text>
      ) : null}
      <AppRoot
        services={services}
        network={startNetwork}
        demoNetwork={demoNetwork}
        networkLabel={network.label}
      />
    </View>
  );
}

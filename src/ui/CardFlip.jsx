import { useEffect, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';

/**
 * A see through card that turns over and over on top of the camera: the way to show "turn the document", which a line of text can be missed
 * for. `to` is the side it ends on: 'back' (the zone of letters) or 'front' (the portrait and the code). Decoration only.
 */
const W = 190;
const H = 120;
const face = {
  position: 'absolute',
  width: W,
  height: H,
  borderRadius: 12,
  borderWidth: 3,
  borderColor: '#fff',
  backgroundColor: '#ffffff40',
  backfaceVisibility: 'hidden',
  padding: 12,
};

export default function CardFlip({ to = 'back' }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(500),
        Animated.timing(t, {
          toValue: 1,
          duration: 1300,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.delay(1100),
        Animated.timing(t, {
          toValue: 0,
          duration: 1300,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.delay(300),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [t]);
  const a = t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] });
  const b = t.interpolate({ inputRange: [0, 1], outputRange: ['180deg', '360deg'] });
  const bar = (w, extra) => (
    <View
      style={[
        {
          height: 6,
          width: w,
          borderRadius: 3,
          backgroundColor: '#fff',
          opacity: 0.9,
          marginBottom: 6,
        },
        extra,
      ]}
    />
  );
  const portrait = (
    <View style={{ flexDirection: 'row' }}>
      <View
        style={{ width: 52, height: 66, borderRadius: 6, backgroundColor: '#fff', opacity: 0.85 }}
      />
      <View style={{ marginLeft: 12, flex: 1 }}>
        {bar('90%')}
        {bar('70%')}
        {bar('80%')}
        {bar('50%')}
      </View>
    </View>
  );
  const zone = (
    <View style={{ marginTop: 40 }}>
      {bar('100%')}
      {bar('100%')}
      {bar('86%')}
    </View>
  );
  const first = to === 'back' ? portrait : zone;
  const second = to === 'back' ? zone : portrait;
  return (
    <View
      pointerEvents="none"
      testID="card-flip"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View style={{ width: W, height: H }}>
        <Animated.View style={[face, { transform: [{ perspective: 800 }, { rotateY: a }] }]}>
          {first}
        </Animated.View>
        <Animated.View style={[face, { transform: [{ perspective: 800 }, { rotateY: b }] }]}>
          {second}
        </Animated.View>
      </View>
    </View>
  );
}

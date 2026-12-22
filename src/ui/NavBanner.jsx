import { View } from 'react-native';
import { colors, radius, space } from '../app/theme';
import { Banner, Small, T } from './kit';
import { navText, ui } from './copy';

/**
 * The driver's turn by turn: the next manoeuvre and how far it is, where the vehicle is going and what remains. It only shows what the
 * controller computed from the road pack and the GPS; it decides nothing.
 */
export default function NavBanner({ nav }) {
  if (!nav) return null;
  if (nav.error) {
    return (
      <Banner tone="info" testID="nav-nomap">
        {ui.nav.noMap}
      </Banner>
    );
  }
  const arrived = nav.status === 'ARRIVED';
  const next = nav.next ?? nav.step;
  return (
    <View
      testID="nav-banner"
      style={{
        backgroundColor: colors.primary,
        borderRadius: radius.md,
        padding: space.md,
        marginBottom: space.md,
      }}
    >
      <T style={{ color: colors.onPrimary, opacity: 0.8, fontSize: 13 }} testID="nav-target">
        {nav.target === 'PICKUP' ? ui.nav.toPickup : ui.nav.toDropoff}
      </T>
      <T style={{ color: colors.onPrimary, fontSize: 22, fontWeight: '800' }} testID="nav-text">
        {arrived ? ui.nav.arrived : navText(next)}
      </T>
      {!arrived && nav.next ? (
        <T style={{ color: colors.onPrimary }} testID="nav-distance">
          {ui.nav.inDistance(nav.distanceToNextM)}
        </T>
      ) : null}
      {nav.status === 'OFF_ROUTE' ? (
        <T style={{ color: colors.onPrimary }} testID="nav-off">
          {ui.nav.offRoute}
        </T>
      ) : null}
      <Small style={{ color: colors.onPrimary, opacity: 0.8 }} testID="nav-remaining">
        {ui.nav.remaining(nav.remainingM, nav.remainingS)}
      </Small>
      <Small style={{ color: colors.onPrimary, opacity: 0.6 }}>{ui.nav.attribution}</Small>
    </View>
  );
}

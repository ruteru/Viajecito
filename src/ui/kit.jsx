/**
 * Small component kit in the familiar ride-hailing look: plain type, large black primary buttons, rounded sheets over a map.
 * Every interactive element has a testID so the render tests and the on-device checks can find it.
 */
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, space, type } from '../app/theme';
import { toBase64 } from './base64';
import { setSheetInset } from './insets';

export const T = ({ style, children, ...p }) => (
  <Text style={[{ color: colors.text, ...type.body }, style]} {...p}>
    {children}
  </Text>
);
export const Title = ({ children, style }) => <T style={[type.title, style]}>{children}</T>;
export const H1 = ({ children, style }) => <T style={[type.h1, style]}>{children}</T>;
export const H2 = ({ children, style }) => <T style={[type.h2, style]}>{children}</T>;
export const Muted = ({ children, style, ...p }) => (
  <T style={[{ color: colors.textMuted }, style]} {...p}>
    {children}
  </T>
);
export const Small = ({ children, style }) => (
  <T style={[type.small, { color: colors.textMuted }, style]}>{children}</T>
);

/** Full screen with the safe area and an optional back header. `scroll` for forms and lists. */
export function Screen({ title, onBack, right, scroll = true, children, footer, testID, style }) {
  const Body = scroll ? ScrollView : View;
  return (
    <SafeAreaView style={s.screen} testID={testID}>
      {(title || onBack) && (
        <View style={s.header}>
          {onBack ? (
            <Pressable
              onPress={onBack}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Volver"
              testID="back"
              style={s.back}
            >
              <T style={{ fontSize: 26 }}>{'\u2190'}</T>
            </Pressable>
          ) : (
            <View style={s.back} />
          )}
          <H2 style={{ flex: 1, textAlign: 'center' }} numberOfLines={1}>
            {title}
          </H2>
          <View style={s.back}>{right}</View>
        </View>
      )}
      <Body
        style={{ flex: 1 }}
        contentContainerStyle={scroll ? [s.body, style] : undefined}
        keyboardShouldPersistTaps="handled"
      >
        {scroll ? children : <View style={[s.body, { flex: 1 }, style]}>{children}</View>}
      </Body>
      {footer ? <View style={s.footer}>{footer}</View> : null}
    </SafeAreaView>
  );
}

/**
 * The bottom bar of a step by step flow: two equal buttons, Volver and Continuar. There is no arrow in the header, so this is the only way back.
 * `back` and `next` are `{label?, onPress, disabled?, busy?}`; pass `back: null` to show only the main button.
 */
export function NavFooter({ back, next, backLabel = 'Volver', nextLabel = 'Continuar' }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      {back ? (
        <Button
          kind="outline"
          label={back.label ?? backLabel}
          onPress={back.onPress}
          disabled={back.disabled}
          testID="kyc-back"
          style={{ flex: 1 }}
        />
      ) : null}
      {next ? (
        <Button
          label={next.label ?? nextLabel}
          onPress={next.onPress}
          disabled={next.disabled}
          busy={next.busy}
          testID="kyc-next"
          style={{ flex: 1 }}
        />
      ) : null}
    </View>
  );
}

export function Button({ label, onPress, kind = 'primary', disabled, busy, testID, style, small }) {
  const k = BUTTON[kind];
  const off = disabled || busy;
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off }}
      testID={testID}
      style={({ pressed }) => [
        s.button,
        small && s.buttonSmall,
        { backgroundColor: k.bg, borderColor: k.border, opacity: off ? 0.4 : pressed ? 0.8 : 1 },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={k.fg} />
      ) : (
        <T style={{ color: k.fg, fontWeight: '600', fontSize: small ? 14 : 17 }}>{label}</T>
      )}
    </Pressable>
  );
}
const BUTTON = {
  primary: { bg: colors.primary, fg: colors.onPrimary, border: colors.primary },
  secondary: { bg: colors.surface, fg: colors.text, border: colors.surface },
  outline: { bg: colors.bg, fg: colors.text, border: colors.border },
  danger: { bg: colors.danger, fg: '#fff', border: colors.danger },
  ghost: { bg: 'transparent', fg: colors.accent, border: 'transparent' },
};

export const Card = ({ children, style, onPress, testID }) =>
  onPress ? (
    <Pressable onPress={onPress} testID={testID} style={[s.card, style]} accessibilityRole="button">
      {children}
    </Pressable>
  ) : (
    <View testID={testID} style={[s.card, style]}>
      {children}
    </View>
  );

/** A list row like the ones in Account screens: title, optional subtitle, optional value and chevron. */
export function Row({ title, subtitle, value, onPress, testID, left, danger, last }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      testID={testID}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [
        s.row,
        last && { borderBottomWidth: 0 },
        pressed && { opacity: 0.6 },
      ]}
    >
      {left ? <View style={{ marginRight: space.md }}>{left}</View> : null}
      <View style={{ flex: 1 }}>
        <T style={danger ? { color: colors.danger } : undefined}>{title}</T>
        {subtitle ? <Small>{subtitle}</Small> : null}
      </View>
      {value ? <Muted style={{ marginLeft: space.sm }}>{value}</Muted> : null}
      {onPress ? <Muted style={{ marginLeft: space.sm }}>{'\u203a'}</Muted> : null}
    </Pressable>
  );
}

export const Section = ({ title, children }) => (
  <View style={{ marginTop: space.lg }}>
    {title ? <Small style={s.sectionTitle}>{title.toUpperCase()}</Small> : null}
    <View style={s.group}>{children}</View>
  </View>
);

export function Badge({ label, tone = 'neutral' }) {
  const t = TONES[tone];
  return (
    <View style={[s.badge, { backgroundColor: t.bg }]}>
      <T style={{ color: t.fg, fontSize: 12, fontWeight: '600' }}>{label}</T>
    </View>
  );
}
const TONES = {
  neutral: { bg: colors.surface, fg: colors.text },
  success: { bg: '#e3f5ea', fg: colors.success },
  warning: { bg: colors.warningBg, fg: colors.warning },
  danger: { bg: colors.dangerBg, fg: colors.danger },
};

/** Message strip: info / warning / danger. Danger is for things that must not be missed (unverified app, mismatch). */
export function Banner({ tone = 'warning', title, children, testID }) {
  const t = TONES[tone === 'info' ? 'neutral' : tone];
  return (
    <View
      testID={testID}
      accessibilityRole="alert"
      style={[s.banner, { backgroundColor: t.bg, borderColor: t.fg }]}
    >
      {title ? <T style={{ color: t.fg, fontWeight: '700' }}>{title}</T> : null}
      {children ? <T style={{ color: colors.text, fontSize: 14 }}>{children}</T> : null}
    </View>
  );
}

/** The person's face: the verified photo when we have bytes for it, initials otherwise. */
export function Avatar({ photo, name = '?', size = 56 }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  const box = { width: size, height: size, borderRadius: size / 2 };
  const uri = photo && isJpeg(photo) ? `data:image/jpeg;base64,${toBase64(photo)}` : null;
  return uri ? (
    <Image source={{ uri }} style={[box, { backgroundColor: colors.surface }]} />
  ) : (
    <View style={[box, s.avatar]}>
      <T style={{ color: '#fff', fontSize: size / 2.6, fontWeight: '700' }}>{initials}</T>
    </View>
  );
}
const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8;

export function Segmented({ options, value, onChange, testID }) {
  return (
    <View style={s.segmented} testID={testID}>
      {options.map((o) => (
        <Pressable
          key={o.value}
          onPress={() => onChange(o.value)}
          testID={`${testID ?? 'seg'}-${o.value}`}
          accessibilityRole="button"
          accessibilityState={{ selected: o.value === value }}
          style={[s.seg, o.value === value && s.segOn]}
        >
          <T
            style={{
              fontWeight: '600',
              color: o.value === value ? colors.onPrimary : colors.text,
            }}
          >
            {o.label}
          </T>
        </Pressable>
      ))}
    </View>
  );
}

export function Field({ label, error, hint, style, testID, ...p }) {
  return (
    <View style={[{ marginTop: space.md }, style]}>
      {label ? <Small style={{ marginBottom: 4 }}>{label}</Small> : null}
      <TextInput
        testID={testID}
        placeholderTextColor="#9a9a9a"
        autoCorrect={false}
        {...p}
        style={[
          s.input,
          p.multiline && { minHeight: 90, textAlignVertical: 'top' },
          error && { borderColor: colors.danger },
        ]}
      />
      {error ? <T style={{ color: colors.danger, fontSize: 13, marginTop: 4 }}>{error}</T> : null}
      {!error && hint ? <Small style={{ marginTop: 4 }}>{hint}</Small> : null}
    </View>
  );
}

export function Chip({ label, on, onPress, testID }) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!on }}
      style={[s.chip, on && { backgroundColor: colors.primary, borderColor: colors.primary }]}
    >
      <T style={{ color: on ? '#fff' : colors.text, fontSize: 14, fontWeight: '600' }}>{label}</T>
    </Pressable>
  );
}

export function Toggle({ title, subtitle, value, onValueChange, testID, disabled }) {
  return (
    <View style={s.row}>
      <View style={{ flex: 1, paddingRight: space.md }}>
        <T>{title}</T>
        {subtitle ? <Small>{subtitle}</Small> : null}
      </View>
      <Switch
        testID={testID}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ true: colors.primary, false: '#cfcfcf' }}
      />
    </View>
  );
}

/** Bottom sheet over the map. Not draggable on purpose: fewer gestures to get wrong in a moving car. */
export function Sheet({ children, testID }) {
  const { bottom } = useSafeAreaInsets();
  // the map behind keeps its important parts above this sheet
  useEffect(() => () => setSheetInset(0), []);
  return (
    <View
      style={[s.sheet, { paddingBottom: Math.max(bottom, space.lg) }]}
      testID={testID}
      onLayout={(e) => setSheetInset(e.nativeEvent.layout.height)}
    >
      <View style={s.grab} />
      {children}
    </View>
  );
}

/** Steps dots for the verification flows. */
export function Steps({ count, index }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6, marginBottom: space.lg }}>
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          style={{
            flex: 1,
            height: 4,
            borderRadius: 2,
            backgroundColor: i <= index ? colors.primary : colors.border,
          }}
        />
      ))}
    </View>
  );
}

/**
 * A stylised map. NO tiles and no map company: a real map needs a tile source, which is a decision for the community
 * (docs/APP.md). The pins are placed from the real coordinates, scaled into the box.
 */
export function MapPlaceholder({ pickup, dropoff, driver, children, testID }) {
  const pts = [pickup, dropoff, driver].filter(Boolean);
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const box = (v, lo, hi) => (hi - lo < 1e-5 ? 0.5 : 0.15 + (0.7 * (v - lo)) / (hi - lo));
  const place = (p) => ({
    left: `${box(p.lng, Math.min(...lngs), Math.max(...lngs)) * 100}%`,
    top: `${(1 - box(p.lat, Math.min(...lats), Math.max(...lats))) * 100}%`,
  });
  return (
    <View style={s.map} testID={testID} accessibilityLabel="Mapa (marcador de posición)">
      {[12, 30, 52, 74].map((t) => (
        <View key={`h${t}`} style={[s.road, { top: `${t}%`, height: t % 3 ? 10 : 16 }]} />
      ))}
      {[10, 34, 58, 82].map((l) => (
        <View key={`v${l}`} style={[s.roadV, { left: `${l}%` }]} />
      ))}
      {pickup ? <Pin style={place(pickup)} color={colors.primary} label="A" /> : null}
      {dropoff ? <Pin style={place(dropoff)} color={colors.accent} label="B" /> : null}
      {driver ? <Pin style={place(driver)} color={colors.success} label={'\u25cf'} /> : null}
      {children}
    </View>
  );
}
const Pin = ({ style, color, label }) => (
  <View style={[s.pin, { backgroundColor: color }, style]}>
    <T style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>{label}</T>
  </View>
);

/** Numeric keypad for the PIN. Dots show progress; nothing is ever echoed. */
export function PinPad({ length = 6, value, onChange, disabled, testID = 'pin' }) {
  const press = (d) => !disabled && value.length < length && onChange(value + d);
  const back = () => !disabled && onChange(value.slice(0, -1));
  return (
    <View testID={testID} style={{ alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', gap: 14, marginVertical: space.xl }}>
        {Array.from({ length }, (_, i) => (
          <View
            key={i}
            style={[
              s.dot,
              i < value.length && { backgroundColor: colors.primary, borderColor: colors.primary },
            ]}
          />
        ))}
      </View>
      <View
        style={{ width: 270, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}
      >
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '<'].map((k, i) =>
          k === '' ? (
            <View key={i} style={s.key} />
          ) : (
            <Pressable
              key={i}
              onPress={() => (k === '<' ? back() : press(k))}
              testID={`${testID}-${k === '<' ? 'del' : k}`}
              accessibilityRole="button"
              accessibilityLabel={k === '<' ? 'Borrar' : k}
              style={({ pressed }) => [s.key, pressed && { backgroundColor: colors.surface }]}
            >
              <T style={{ fontSize: 28, fontWeight: '500' }}>{k === '<' ? '\u232b' : k}</T>
            </Pressable>
          ),
        )}
      </View>
    </View>
  );
}

export const Spacer = ({ h = space.lg }) => <View style={{ height: h }} />;
export function Busy({ label }) {
  const [n] = useState(0);
  return (
    <View
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}
      testID={`busy${n}`}
    >
      <ActivityIndicator size="large" color={colors.primary} />
      {label ? <Muted>{label}</Muted> : null}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, height: 52 },
  back: { width: 40, alignItems: 'flex-start', justifyContent: 'center' },
  body: { padding: space.lg, paddingBottom: space.xxl },
  footer: { padding: space.lg, gap: space.sm, borderTopWidth: 1, borderTopColor: colors.border },
  button: {
    minHeight: 54,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  buttonSmall: { minHeight: 40, borderRadius: radius.sm },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.bg,
  },
  group: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    backgroundColor: colors.bg,
  },
  sectionTitle: { marginBottom: space.sm, marginLeft: space.xs, letterSpacing: 0.6 },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  banner: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: space.md,
    gap: 4,
    marginTop: space.md,
  },
  avatar: { backgroundColor: '#444', alignItems: 'center', justifyContent: 'center' },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    padding: 4,
  },
  seg: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: radius.pill },
  segOn: { backgroundColor: colors.primary },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.text,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 8,
    marginBottom: 8,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: -4 },
    elevation: 16,
  },
  grab: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: space.md,
  },
  map: { flex: 1, backgroundColor: colors.map, overflow: 'hidden' },
  road: { position: 'absolute', left: 0, right: 0, backgroundColor: colors.mapRoad },
  roadV: { position: 'absolute', top: 0, bottom: 0, width: 10, backgroundColor: colors.mapRoad },
  pin: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#fff',
  },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: colors.border },
  key: { width: 90, height: 72, alignItems: 'center', justifyContent: 'center', borderRadius: 40 },
});

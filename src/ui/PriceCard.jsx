import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { colors, radius, space } from '../app/theme';
import { Banner, Segmented, Small, T } from './kit';
import { checkOffer, nudge, VEHICLE, judgeOffer } from '../pricing';
import { pesos, ui } from './copy';

/**
 * "Poné tu precio": a minus button, the amount (tap it to type one) and a plus button, in steps of 100 pesos. The amount can never leave
 * the range: typed values are brought back to the nearest limit, and the card says why.
 */
export function PriceStepper({ value, range, onChange, testID = 'price' }) {
  const [text, setText] = useState(null); // while typing
  const commit = () => {
    if (text == null) return;
    const r = checkOffer(text, range);
    onChange(r.price ?? value, r.ok ? null : r.reason);
    setText(null);
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Step
        label="-100"
        testID={`${testID}-minus`}
        disabled={value <= range.min}
        onPress={() => onChange(nudge(value, -1, range), null)}
      />
      <View style={{ flex: 1, alignItems: 'center' }}>
        {text == null ? (
          <Pressable
            onPress={() => setText(String(value))}
            accessibilityRole="button"
            accessibilityLabel={ui.price.edit}
            testID={`${testID}-edit`}
          >
            <T style={{ fontSize: 34, fontWeight: '800' }} testID={`${testID}-amount`}>
              {pesos(value)}
            </T>
          </Pressable>
        ) : (
          <TextInput
            autoFocus
            value={text}
            onChangeText={setText}
            onBlur={commit}
            onSubmitEditing={commit}
            keyboardType="number-pad"
            testID={`${testID}-input`}
            style={{
              fontSize: 34,
              fontWeight: '800',
              minWidth: 140,
              textAlign: 'center',
              borderBottomWidth: 2,
              borderColor: colors.primary,
            }}
          />
        )}
      </View>
      <Step
        label="+100"
        testID={`${testID}-plus`}
        disabled={value >= range.max}
        onPress={() => onChange(nudge(value, 1, range), null)}
      />
    </View>
  );
}

function Step({ label, onPress, disabled, testID }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      testID={testID}
      style={{
        paddingVertical: space.md,
        paddingHorizontal: space.lg,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        opacity: disabled ? 0.35 : 1,
      }}
    >
      <T style={{ fontSize: 18, fontWeight: '700' }}>{label}</T>
    </Pressable>
  );
}

/** How the amount compares with the reference, in words. */
export function JudgeNote({ amount, base, testID }) {
  const j = judgeOffer(amount, base);
  return (
    <Small testID={testID} style={{ textAlign: 'center', marginTop: space.sm }}>
      {ui.price.judge[j.label](Math.abs(j.pct))}
    </Small>
  );
}

/**
 * The card on the rider's home: vehicle, distance, the reference price with where it comes from, and the stepper.
 * @param {{quote:object, vehicle:number, onVehicle:Function, offer:number, onOffer:Function}} p
 */
export default function PriceCard({ quote, vehicle, onVehicle, offer, onOffer }) {
  const [reason, setReason] = useState(null);
  return (
    <View testID="price-card" style={{ marginBottom: space.md }}>
      <Segmented
        testID="vehicle"
        value={vehicle}
        onChange={onVehicle}
        options={[
          { value: VEHICLE.CAR, label: ui.price.car },
          { value: VEHICLE.MOTO, label: ui.price.moto },
        ]}
      />
      {vehicle === VEHICLE.MOTO ? (
        <Banner tone="warning" testID="moto-note">
          {ui.price.motoNote}
        </Banner>
      ) : null}
      {quote.ok ? (
        <>
          <T style={{ fontWeight: '700', marginTop: space.md, textAlign: 'center' }}>
            {ui.price.title}
          </T>
          <View style={{ marginTop: space.sm }}>
            <PriceStepper
              value={offer}
              range={quote.range}
              onChange={(v, why) => {
                onOffer(v);
                setReason(why);
              }}
            />
          </View>
          <JudgeNote amount={offer} base={quote.estimate.price} testID="price-judge" />
          {reason ? (
            <Small style={{ textAlign: 'center', color: colors.danger }} testID="price-limit">
              {ui.price.limit[reason](pesos(quote.range.min), pesos(quote.range.max))}
            </Small>
          ) : null}
          <Small style={{ textAlign: 'center', marginTop: 4 }} testID="price-index">
            {`${ui.price.index(pesos(quote.estimate.price))} · ${
              quote.estimate.distanceSource === 'ROAD'
                ? ui.price.road(quote.estimate.distanceKm, quote.estimate.durationMin)
                : ui.price.distance(quote.estimate.distanceKm)
            }`}
          </Small>
          {quote.estimate.routePending ? (
            <Small style={{ textAlign: 'center' }} testID="price-pending">
              {ui.price.routePending}
            </Small>
          ) : null}
          <Small style={{ textAlign: 'center' }} testID="price-source">
            {ui.price.source[quote.estimate.ratioSource]}
          </Small>
          {quote.estimate.fuel.stale || quote.estimate.fuel.ageDays > 60 ? (
            <Banner tone="info" testID="price-stale">
              {ui.price.fuelOld}
            </Banner>
          ) : null}
        </>
      ) : (
        <Banner tone="info" testID="price-nodata">
          {ui.price.noData}
        </Banner>
      )}
    </View>
  );
}

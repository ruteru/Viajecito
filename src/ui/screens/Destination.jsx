import { useState } from 'react';
import { space } from '../../app/theme';
import { Banner, Button, Field, H2, Muted, Row, Screen, Section } from '../kit';
import { ui } from '../copy';
import { useApp } from '../context';

/**
 * Choosing a destination without a search box: a search engine would have to be told what you type. Saved places, the current
 * position, or coordinates. A community-run geocoder is an open decision (docs/APP.md).
 */
export default function Destination({ onPick, onBack }) {
  const { profile, saveSettings } = useApp();
  const places = profile.settings.savedPlaces;
  const [label, setLabel] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [err, setErr] = useState(null);

  const parse = () => ({
    label: label.trim(),
    lat: Number(lat.replace(',', '.')),
    lng: Number(lng.replace(',', '.')),
  });
  const valid = (p) =>
    p.label &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180;

  const use = (p) => {
    onPick(p);
    onBack();
  };
  const savePlace = async () => {
    const p = parse();
    if (!valid(p)) return setErr(ui.dest.invalid);
    const r = await saveSettings({ savedPlaces: [...places, p].slice(-20) });
    if (!r.ok) return setErr(ui.dest.invalid);
    use(p);
  };
  const remove = (i) => saveSettings({ savedPlaces: places.filter((_, j) => j !== i) });

  return (
    <Screen title={ui.dest.title} onBack={onBack} testID="destination">
      <Section title={ui.dest.saved}>
        {places.length ? (
          places.map((p, i) => (
            <Row
              key={p.label + i}
              title={p.label}
              subtitle={`${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`}
              onPress={() => use(p)}
              testID={`place-${i}`}
              value=""
              last={i === places.length - 1}
            />
          ))
        ) : (
          <Row title={ui.dest.none} last />
        )}
      </Section>
      {places.length ? (
        <Button
          kind="ghost"
          small
          label={`${ui.common.delete}: ${places[places.length - 1].label}`}
          onPress={() => remove(places.length - 1)}
          testID="place-delete-last"
          style={{ alignSelf: 'flex-start' }}
        />
      ) : null}
      <H2 style={{ marginTop: space.xl }}>{ui.dest.manual}</H2>
      <Field label={ui.dest.name} value={label} onChangeText={setLabel} testID="place-name" />
      <Field
        label={ui.dest.lat}
        value={lat}
        onChangeText={setLat}
        keyboardType="numbers-and-punctuation"
        testID="place-lat"
      />
      <Field
        label={ui.dest.lng}
        value={lng}
        onChangeText={setLng}
        keyboardType="numbers-and-punctuation"
        testID="place-lng"
      />
      {err ? (
        <Banner tone="danger" testID="place-error">
          {err}
        </Banner>
      ) : null}
      <Button
        label={ui.dest.save}
        onPress={savePlace}
        testID="place-save"
        style={{ marginTop: space.lg }}
      />
      <Muted style={{ marginTop: space.lg }}>{ui.dest.hint}</Muted>
    </Screen>
  );
}

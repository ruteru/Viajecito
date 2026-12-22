import { useState } from 'react';
import { View } from 'react-native';
import { space } from '../../app/theme';
import { completeDriverKyc, encodeDriverProfile, validateDriverInput } from '../../app/kycFlow';
import { todayIso } from '../../app/profile';
import {
  Banner,
  Button,
  Field,
  H1,
  Muted,
  NavFooter,
  Screen,
  Segmented,
  Small,
  Spacer,
  Steps,
  T,
} from '../kit';
import { ui } from '../copy';
import { useApp } from '../context';

/**
 * Driver verification, on top of a verified passenger identity. Nobody verifies the documents: the driver declares the vehicle (type first,
 * then make, model and plate), the licence and the dates of the VTV and the insurance, and proves with a photo of the licence and a new live
 * face check that the licence is theirs. The riders see all of it and the car at pickup, and a wrong person, car or plate is reported.
 * The name on the documents is the verified person's, taken from the identity (nobody types it). Nothing here reaches a server.
 */
export default function KycDriver({ onDone, onBack }) {
  const { core, profile, reload, services } = useApp();
  const [step, setStep] = useState(0);
  const [faceDone, setFaceDone] = useState(null);
  const [faceKey, setFaceKey] = useState(0);
  const [docs, setDocs] = useState({
    name: profile.identity?.fullName ?? '',
    // renewing: the vehicle, its details and the class are remembered, the dates are not (they must be re-read)
    vehicleType: profile.driver?.creds.vehicleType ?? 1,
    make: profile.driver?.creds.make ?? '',
    model: profile.driver?.creds.model ?? '',
    plate: profile.driver?.creds.plate ?? '',
    licenseClass: profile.driver?.creds.licenseClass ?? 'D1',
    licenseExpires: '',
    vtvExpires: '',
    insuranceExpires: '',
  });
  const [problems, setProblems] = useState([]);
  const [msg, setMsg] = useState(null);

  const today = todayIso(core.nowSec());

  const set = (k) => (v) => setDocs((d) => ({ ...d, [k]: v }));
  // the vehicle type is chosen first; the licence class that goes with it is suggested and can be corrected
  const setType = (t) =>
    setDocs((d) => ({ ...d, vehicleType: t, licenseClass: t === 2 ? 'A.1' : 'D1', plate: '' }));

  const docsNext = () => {
    const bad = validateDriverInput(docs, today);
    setProblems(bad);
    if (bad.length) return;
    setFaceDone(null);
    setStep(2);
  };

  /** After the face check: save the profile. Refused unless the licence photo and the live face matched the verified person. */
  const finish = async () => {
    const r = completeDriverKyc({ creds: docs, todayIso: today, face: faceDone });
    if (!r.ok) return setProblems(r.problems);
    await core.driverStore.save(encodeDriverProfile(r.creds, r.validUntil));
    await core.storage.setDriverEnabled(true);
    await reload();
    onDone?.();
  };

  const back = () => {
    setMsg(null);
    if (step === 0) return onBack?.();
    setStep(step - 1);
  };

  const body = [
    <View key="0">
      <H1>{ui.kyc.drvTitle}</H1>
      <Muted style={{ marginTop: space.sm }}>{ui.kyc.drvIntro}</Muted>
      <Spacer />
      <Small>{ui.kyc.drvVehicleQuestion}</Small>
      <Segmented
        testID="vtype"
        value={docs.vehicleType}
        onChange={setType}
        options={[
          { value: 1, label: ui.price.car },
          { value: 2, label: ui.price.moto },
        ]}
      />
      <Spacer h={space.md} />
      {(docs.vehicleType === 2 ? ui.kyc.drvListMoto : ui.kyc.drvListCar).map((b) => (
        <View key={b} style={{ flexDirection: 'row', marginBottom: space.sm }}>
          <T style={{ marginRight: 8 }}>{'\u2713'}</T>
          <T style={{ flex: 1 }}>{b}</T>
        </View>
      ))}
    </View>,
    <View key="1">
      <H1>{ui.kyc.drvDocsTitle}</H1>
      <Field
        label={ui.kyc.make}
        value={docs.make}
        onChangeText={set('make')}
        autoCapitalize="words"
        error={problems.includes('MAKE') ? ui.kyc.drvErrors.MAKE : null}
        testID="d-make"
      />
      <Field
        label={ui.kyc.model}
        value={docs.model}
        onChangeText={set('model')}
        autoCapitalize="words"
        error={problems.includes('MODEL') ? ui.kyc.drvErrors.MODEL : null}
        testID="d-model"
      />
      <Field
        label={ui.kyc.plate}
        value={docs.plate}
        onChangeText={set('plate')}
        autoCapitalize="characters"
        error={
          problems.includes('PLATE')
            ? docs.vehicleType === 2
              ? ui.kyc.drvErrors.PLATE_MOTO
              : ui.kyc.drvErrors.PLATE
            : null
        }
        testID="d-plate"
      />
      <Field
        label={docs.vehicleType === 2 ? ui.kyc.licenseClassMoto : ui.kyc.licenseClass}
        value={docs.licenseClass}
        onChangeText={set('licenseClass')}
        autoCapitalize="characters"
        error={
          problems.includes('LICENSE_CLASS')
            ? docs.vehicleType === 2
              ? ui.kyc.drvErrors.LICENSE_CLASS_MOTO
              : ui.kyc.drvErrors.LICENSE_CLASS
            : null
        }
        testID="d-class"
      />
      <Field
        label={ui.kyc.licenseExpires}
        value={docs.licenseExpires}
        onChangeText={set('licenseExpires')}
        keyboardType="numbers-and-punctuation"
        error={problems.includes('LICENSE_EXPIRED') ? ui.kyc.drvErrors.LICENSE_EXPIRED : null}
        testID="d-lic"
      />
      <Field
        label={ui.kyc.vtvExpires}
        value={docs.vtvExpires}
        onChangeText={set('vtvExpires')}
        keyboardType="numbers-and-punctuation"
        error={problems.includes('VTV_EXPIRED') ? ui.kyc.drvErrors.VTV_EXPIRED : null}
        testID="d-vtv"
      />
      <Field
        label={ui.kyc.insuranceExpires}
        value={docs.insuranceExpires}
        onChangeText={set('insuranceExpires')}
        keyboardType="numbers-and-punctuation"
        error={problems.includes('INSURANCE_EXPIRED') ? ui.kyc.drvErrors.INSURANCE_EXPIRED : null}
        testID="d-ins"
      />
    </View>,
    <View key="2">
      {faceDone ? (
        <View testID="licence-result">
          <H1>{ui.kyc.drvLicenceTitle}</H1>
          <Banner tone={faceDone.ok ? 'info' : 'danger'} testID="licence-verdict">
            {faceDone.ok ? ui.kyc.drvLicenceOk : ui.kyc.drvLicenceBad}
          </Banner>
          {faceDone.ok ? null : (
            <Button
              kind="outline"
              label={ui.face.retry}
              style={{ marginTop: space.md }}
              testID="licence-retry"
              onPress={() => {
                setFaceDone(null);
                setFaceKey((k) => k + 1);
              }}
            />
          )}
        </View>
      ) : (
        <View>
          <services.FaceStep
            key={faceKey}
            mode="licence"
            enrolledPhoto={profile.kyc.credential.photo}
            onDone={setFaceDone}
          />
        </View>
      )}
    </View>,
    <View key="3" testID="driver-done">
      <H1>{ui.kyc.drvDone}</H1>
      <Muted style={{ marginTop: space.sm }}>{ui.kyc.drvDoneBody}</Muted>
    </View>,
  ][step];

  const primary = {
    0: { label: ui.common.continue, onPress: () => setStep(1) },
    1: { label: ui.common.continue, onPress: docsNext },
    2: { label: ui.common.continue, onPress: () => setStep(3), disabled: !faceDone?.ok },
    3: { label: ui.kyc.accept, onPress: finish },
  }[step];

  return (
    <Screen
      title={ui.kyc.drvTitle}
      testID={`kyc-driver-${step}`}
      footer={
        <NavFooter
          back={step === 3 ? null : { onPress: back }}
          next={{ label: primary.label, onPress: primary.onPress, disabled: primary.disabled }}
        />
      }
    >
      <Steps count={ui.kyc.drvStepNames.length} index={step} />
      {body}
      {msg ? (
        <Banner tone="danger" testID="kyc-msg">
          {msg}
        </Banner>
      ) : null}
    </Screen>
  );
}

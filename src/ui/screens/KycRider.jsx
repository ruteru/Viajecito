import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { space } from '../../app/theme';
import { FIELD } from '../../identity';
import { checkRiderIdentity, completeRiderKyc } from '../../app/kycFlow';
import { todayIso } from '../../app/profile';
import {
  Avatar,
  Banner,
  Button,
  H1,
  Muted,
  NavFooter,
  Screen,
  Small,
  Spacer,
  Steps,
  T,
} from '../kit';
import { ui } from '../copy';
import { sampleIdentityEnabled, seedSampleIdentity } from '../sample';
import { useApp } from '../context';

/**
 * Passenger verification, in the order a person does it: the camera permission, the document (front, then back) and the face (live video),
 * all in one camera session (FaceStep, mode identity), and then the automatic validation of what was read. Steps:
 *   0 start and camera permission   1 document and face   2 validation (automatic)   3 done
 * Nobody types anything and nothing comes from the gallery: the data are read from the card by the camera. The credential is only built
 * when ALL the checks passed for exactly the data read. Everything stays on this phone.
 * `renew`: the yearly repeat. It has to be the same person's document as the stored credential.
 */
export default function KycRider({ renew = false, onDone, onBack }) {
  const { core, services, profile, reload } = useApp();
  const [step, setStep] = useState(0);
  const [perm, setPerm] = useState(null); // null | 'denied' | 'blocked'
  const [capture, setCapture] = useState(null); // the result of the camera session
  const [captureKey, setCaptureKey] = useState(0);
  const [outcome, setOutcome] = useState(null); // the result of the validation
  const [running, setRunning] = useState(false);
  const [asking, setAsking] = useState(false);
  const [msg, setMsg] = useState(null);
  const started = useRef(false);

  const today = todayIso(core.nowSec());

  const validate = useCallback(async () => {
    setRunning(true);
    setOutcome(null);
    let r = await checkRiderIdentity({
      barcode: capture.barcode,
      mrz: capture.mrz,
      face: capture,
      fetchFn: services.fetch,
      todayIso: today,
    });
    // renewing: it has to be the same person as before
    if (r.ok && renew && profile.kyc && r.input.cuil !== profile.kyc.credential.fields[FIELD.CUIL])
      r = { ok: false, reason: 'OTHER_PERSON' };
    setOutcome(r);
    setRunning(false);
    if (r.ok) setStep(3);
  }, [capture, services, today, renew, profile.kyc]);

  // the validation starts by itself on arriving at its step
  useEffect(() => {
    if (step === 2 && capture && !started.current) {
      started.current = true;
      validate();
    }
  }, [step, capture, validate]);

  const askCamera = async () => {
    setAsking(true);
    const p = await services.camera.ensurePermission();
    setAsking(false);
    if (p === 'granted') {
      setPerm(null);
      setStep(1);
    } else setPerm(p);
  };

  const restart = () => {
    started.current = false;
    setCapture(null);
    setOutcome(null);
    setCaptureKey((k) => k + 1);
    setStep(1);
  };

  const onCaptured = (result) => {
    // a face that did not match stays on the camera screen, which says why and lets the person try again
    if (!result.ok) return;
    started.current = false;
    setCapture(result);
    setStep(2);
  };

  const finish = async () => {
    try {
      const { credential, attestation } = completeRiderKyc({
        input: outcome.input,
        photo: capture.selfieJpeg,
        report: outcome.report,
        face: capture,
        userKey: core.identity,
        random: core.random,
        todayIso: today,
      });
      await core.vault.save(credential, attestation);
      await reload();
      onDone?.();
    } catch (e) {
      setMsg(String(e.message ?? e));
    }
  };

  // development only, when the bundle was started with EXPO_PUBLIC_SAMPLE_IDENTITY=1: a made up person instead of the camera
  const useSample = async () => {
    await seedSampleIdentity(core, today);
    await reload();
    onDone?.();
  };

  const failed = outcome && !outcome.ok ? outcome : null;
  const body = [
    // 0: start, and the camera permission
    <View key="0">
      <H1>{ui.kyc.introTitle}</H1>
      <Muted style={{ marginTop: space.sm }}>{ui.kyc.introBody}</Muted>
      <Spacer />
      {ui.kyc.introSteps.map((b, i) => (
        <View key={b} style={{ flexDirection: 'row', marginBottom: space.sm }}>
          <T style={{ marginRight: 8, fontWeight: '700' }}>{`${i + 1}.`}</T>
          <T style={{ flex: 1 }}>{b}</T>
        </View>
      ))}
      <Small style={{ marginTop: space.md }}>{ui.kyc.introPrivacy}</Small>
      {sampleIdentityEnabled() ? (
        <Button
          kind="outline"
          label={ui.kyc.useSample}
          onPress={useSample}
          style={{ marginTop: space.md }}
          testID="kyc-sample"
        />
      ) : null}
      {perm ? (
        <View testID="camera-denied">
          <Banner tone="warning">
            {perm === 'blocked' ? ui.kyc.permBlocked : ui.kyc.permNeeded}
          </Banner>
          {perm === 'blocked' ? (
            <Button
              kind="outline"
              label={ui.kyc.permSettings}
              onPress={() => services.camera.openSettings()}
              style={{ marginTop: space.sm }}
              testID="camera-settings"
            />
          ) : null}
        </View>
      ) : null}
    </View>,
    // 1: document (front, back) and face, live, with the camera only
    <View key="1" testID="capture">
      <services.FaceStep key={captureKey} mode="identity" onDone={onCaptured} />
    </View>,
    // 2: automatic validation of what was read
    <View key="2" testID="validating">
      {failed ? (
        <View>
          <H1>{ui.kyc.failTitle}</H1>
          <Banner tone="danger" testID="kyc-failed">
            {ui.kyc.fail[failed.reason] ?? ui.kyc.fail.CLAIMS}
          </Banner>
        </View>
      ) : (
        <View>
          <H1>{ui.kyc.validatingTitle}</H1>
          <Muted style={{ marginTop: space.sm }}>{ui.kyc.validatingBody}</Muted>
        </View>
      )}
    </View>,
    // 3: done
    <View key="3" testID="kyc-done">
      <H1>{ui.kyc.doneTitle}</H1>
      <View style={{ alignItems: 'center', marginVertical: space.xl }}>
        <Avatar
          photo={capture?.selfieJpeg}
          name={`${outcome?.input?.givenNames ?? ''} ${outcome?.input?.surname ?? ''}`}
          size={120}
        />
      </View>
      <Muted>{ui.kyc.doneBody}</Muted>
    </View>,
  ][step];

  const footer = {
    0: (
      <NavFooter back={{ onPress: () => onBack?.() }} next={{ onPress: askCamera, busy: asking }} />
    ),
    1: <NavFooter back={{ onPress: () => setStep(0) }} next={null} />,
    2: (
      <NavFooter
        back={{ label: ui.kyc.restart, onPress: restart, disabled: running }}
        next={
          running
            ? { onPress: () => {}, disabled: true, busy: true }
            : failed?.reason === 'UNAVAILABLE'
              ? { label: ui.kyc.retryChecks, onPress: validate }
              : null
        }
      />
    ),
    3: <NavFooter back={null} next={{ label: ui.kyc.accept, onPress: finish }} />,
  }[step];

  return (
    <Screen
      title={renew ? ui.identity.renew : ui.kyc.title}
      testID={`kyc-rider-${step}`}
      footer={footer}
    >
      <Steps count={ui.kyc.stepNames.length} index={step} />
      {renew && step === 0 ? (
        <Banner tone="warning" title={ui.identity.expired}>
          {ui.identity.expiredBody}
        </Banner>
      ) : null}
      {body}
      {msg ? (
        <Banner tone="danger" testID="kyc-msg">
          {msg}
        </Banner>
      ) : null}
    </Screen>
  );
}

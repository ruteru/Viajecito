import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, View } from 'react-native';
import { colors, space } from '../../app/theme';
import { PIN_LENGTH } from '../../app/auth';
import { Avatar, Banner, Button, H1, Muted, PinPad, Screen, Small, T, Title } from '../kit';
import { ui } from '../copy';

export function Welcome({ onStart }) {
  return (
    <Screen
      testID="welcome"
      footer={<Button testID="welcome-start" label={ui.lock.welcomeStart} onPress={onStart} />}
    >
      <View style={{ marginTop: 56 }}>
        <Image
          source={require('../../../assets/icon/logo-256.png')}
          style={{ width: 96, height: 96, marginBottom: space.lg }}
          accessibilityLabel="Viajecito"
          testID="welcome-logo"
        />
        <T style={{ fontSize: 44, fontWeight: '800' }}>Viajecito</T>
        <Title style={{ marginTop: space.lg }}>{ui.lock.welcomeTitle}</Title>
        <Muted style={{ marginTop: space.md }}>{ui.lock.welcomeBody}</Muted>
      </View>
    </Screen>
  );
}

/** Create the PIN: enter it, then repeat it. Weak PINs are refused by the lock itself. */
export function SetPin({ core, onDone }) {
  const [first, setFirst] = useState(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState(null);

  const change = async (v) => {
    setPin(v);
    setError(null);
    if (v.length !== PIN_LENGTH) return;
    if (first === null) {
      setFirst(v);
      setPin('');
      return;
    }
    if (v !== first) {
      setError(ui.lock.mismatch);
      setFirst(null);
      setPin('');
      return;
    }
    const r = await core.lock.setupPin(v);
    if (r.ok) onDone();
    else {
      setError(r.reason === 'WEAK' ? ui.lock.weak : ui.lock.mismatch);
      setFirst(null);
      setPin('');
    }
  };
  return (
    <Screen scroll={false} testID="setpin">
      <H1 style={{ marginTop: space.xl }}>
        {first === null ? ui.lock.createTitle : ui.lock.confirmTitle}
      </H1>
      <Muted style={{ marginTop: space.sm }}>{ui.lock.createBody}</Muted>
      {error ? (
        <Banner tone="danger" testID="pin-error">
          {error}
        </Banner>
      ) : null}
      <PinPad value={pin} onChange={change} />
    </Screen>
  );
}

/**
 * The check done every time the app opens (and again before sensitive actions). Shows WHOSE account this is, so a person who picked
 * up somebody else's phone knows it, tries the biometric prompt first when allowed, and falls back to the PIN with lockout.
 */
export function LockPanel({ core, services, settings, identity, onUnlocked, title, body, modal }) {
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState(null);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [canBio, setCanBio] = useState(false);
  const tried = useRef(false);

  const bio = useCallback(async () => {
    const ok = await services.biometrics.authenticate(ui.lock.biometricReason);
    if (ok) {
      core.lock.markUnlocked();
      onUnlocked();
    }
  }, [core, services, onUnlocked]);

  useEffect(() => {
    let live = true;
    (async () => {
      const avail = settings.biometrics && (await services.biometrics.available());
      if (!live) return;
      setCanBio(!!avail);
      if (avail && !tried.current) {
        tried.current = true;
        bio();
      }
    })();
    return () => {
      live = false;
    };
  }, [settings.biometrics, services, bio]);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const change = async (v) => {
    setPin(v);
    if (v.length !== PIN_LENGTH || busy) return;
    setBusy(true);
    // scrypt is deliberately slow: let the dots paint first
    await new Promise((r) => setTimeout(r, 30));
    const r = await core.lock.verifyPin(v);
    setBusy(false);
    setPin('');
    if (r.ok) return onUnlocked();
    if (r.reason === 'LOCKED_OUT') {
      setWait(r.waitSeconds);
      setMsg(null);
    } else setMsg(ui.lock.wrong(r.attemptsBeforeWait));
  };

  return (
    <Screen scroll={false} testID={modal ? 'reauth' : 'lock'}>
      <View style={{ alignItems: 'center', marginTop: space.xl }}>
        {identity ? (
          <>
            <Avatar photo={identity.photo} name={identity.fullName} size={72} />
            <T style={{ fontWeight: '700', marginTop: space.md }}>
              {ui.lock.account(identity.fullName)}
            </T>
            <Small style={{ textAlign: 'center' }}>{ui.lock.notYou}</Small>
          </>
        ) : null}
        <H1 style={{ marginTop: space.xl }}>{title ?? ui.lock.unlockTitle}</H1>
        <Muted style={{ textAlign: 'center', marginTop: 4 }}>{body ?? ui.lock.unlockBody}</Muted>
      </View>
      {wait > 0 ? (
        <Banner tone="danger" testID="lock-wait">
          {ui.lock.wait(wait)}
        </Banner>
      ) : null}
      {msg && wait <= 0 ? (
        <Banner tone="danger" testID="lock-wrong">
          {msg}
        </Banner>
      ) : null}
      <PinPad value={pin} onChange={change} disabled={busy || wait > 0} />
      {canBio ? (
        <Button
          kind="ghost"
          label={ui.lock.biometric}
          onPress={bio}
          testID="lock-bio"
          style={{ alignSelf: 'center', marginTop: space.md }}
        />
      ) : null}
    </Screen>
  );
}

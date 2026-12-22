/**
 * The app shell. Boot order, and nothing can be skipped:
 *   1. open the local stores   2. first run: welcome and PIN   3. LOCK (PIN or biometric, on EVERY open)
 *   4. no valid passenger verification: verification flow   5. the app: tabs for passenger or driver.
 * A trip in progress takes over the whole screen (no tab bar, back is ignored) so it cannot be left by accident.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Modal, Pressable, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors, space } from '../app/theme';
import { openCore } from '../app/core';
import { canOpenSection } from '../app/capabilities';
import { loadProfile } from '../app/profile';
import { Busy, T } from './kit';
import { AppCtx, useApp, useTrip } from './context';
import { ui } from './copy';
import { LockPanel, SetPin, Welcome } from './screens/Lock';
import KycRider from './screens/KycRider';
import KycDriver from './screens/KycDriver';
import RiderHome from './screens/RiderHome';
import DriverHome from './screens/DriverHome';
import Destination from './screens/Destination';
import Activity from './screens/Activity';
import Account from './screens/Account';
import {
  Contacts,
  Identity,
  Network,
  PaymentMethods,
  Payouts,
  Security,
  Vehicle,
} from './screens/Sections';
import { TRIP_PHASES, TripFlow } from './screens/Trip';

const IDLE = {
  phase: 'IDLE',
  offers: [],
  requests: [],
  alerts: [],
  notice: null,
  trip: null,
  checkInDue: false,
};
const SECTION_SCREENS = {
  identity: Identity,
  paymentMethods: PaymentMethods,
  payouts: Payouts,
  vehicle: Vehicle,
  contacts: Contacts,
  security: Security,
  network: Network,
};
const FALLBACK_POSITION = { lat: -34.6037, lng: -58.3816 }; // Obelisco, only on the simulated network when there is no GPS

/**
 * @param {{services:object, network:Function, demoNetwork?:Function, networkLabel?:string, lockParams?:object}} props
 * `services` are the phone glue (src/ui/services.js); `network` joins the network, `demoNetwork` is the simulated neighbourhood of a DEVELOPMENT build, which
 * is the only network such a build has. `networkLabel` is the name of the network this build belongs to.
 */
export default function AppRoot({ services, network, demoNetwork, networkLabel, lockParams }) {
  const [core, setCore] = useState(null);
  const [stage, setStage] = useState('boot'); // boot | welcome | setpin | locked | ready
  const [profile, setProfile] = useState(null);
  const [stack, setStack] = useState([]);
  const [tab, setTab] = useState('home');
  const [position, setPosition] = useState(null);
  const [net, setNet] = useState(null);
  const demo = !!demoNetwork; // a development build only ever runs on the simulated network
  const [trips, setTrips] = useState([]);
  const [reauthReq, setReauthReq] = useState(null);
  const [relayStatus, setRelayStatus] = useState(null);
  const profileRef = useRef(null);
  const bgAt = useRef(null);

  // ---- boot -------------------------------------------------------------------------------------------------------------
  useEffect(() => {
    let live = true;
    (async () => {
      const c = await openCore({
        store: services.store,
        bigStore: services.bigStore,
        random: services.random,
        nowSec: services.nowSec,
        lockParams,
      });
      const p = await loadProfile(c, c.nowSec());
      c.lock.autoLockSeconds = p.settings.autoLockSeconds;
      if (!live) return;
      profileRef.current = p;
      setCore(c);
      setProfile(p);
      setStage((await c.lock.isSetup()) ? 'locked' : 'welcome');
    })();
    return () => {
      live = false;
    };
  }, [services, lockParams]);

  const reload = useCallback(async () => {
    const p = await loadProfile(core, core.nowSec());
    core.lock.autoLockSeconds = p.settings.autoLockSeconds;
    profileRef.current = p;
    setProfile(p);
    net?.controller.applySettings();
    return p;
  }, [core, net]);

  const saveSettings = useCallback(
    async (patch) => {
      const r = await core.storage.update(patch);
      if (r.ok) await reload();
      return r;
    },
    [core, reload],
  );

  // ---- locking on every open ---------------------------------------------------------------------------------------------
  const controllerState = useTrip(net?.controller);
  const inTrip = !!controllerState && TRIP_PHASES.includes(controllerState.phase);
  const inActiveTrip = !!controllerState && ['ACTIVE', 'STARTING'].includes(controllerState.phase);
  const activeRef = useRef(false);
  activeRef.current = inActiveTrip;

  useEffect(() => {
    if (!core) return undefined;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background' || s === 'inactive') {
        bgAt.current ??= Date.now();
      } else if (s === 'active') {
        const away = bgAt.current ? (Date.now() - bgAt.current) / 1000 : 0;
        bgAt.current = null;
        // A trip in progress is never locked: SOS and the check-in must stay reachable.
        if (!activeRef.current && away > core.lock.autoLockSeconds) {
          core.lock.lock();
          setStage((st) => (st === 'ready' ? 'locked' : st));
        }
      }
    });
    return () => sub.remove();
  }, [core]);

  const lockNow = useCallback(() => {
    core.lock.lock();
    setStack([]);
    setStage('locked');
  }, [core]);

  const reauth = useCallback(
    () =>
      core.lock.recentlyUnlocked(120)
        ? Promise.resolve(true)
        : new Promise((resolve) => setReauthReq({ resolve })),
    [core],
  );

  // ---- position and network ----------------------------------------------------------------------------------------------
  const mode = profile?.caps.mode ?? 'rider';
  const verified = !!profile?.riderVerified;
  useEffect(() => {
    if (stage !== 'ready' || !verified) return undefined;
    let live = true;
    services.location
      .current()
      .then((p) => live && setPosition(p ?? (demo ? FALLBACK_POSITION : null)));
    return () => {
      live = false;
    };
  }, [stage, verified, demo, services]);

  const cellKey = position ? `${position.lat.toFixed(1)},${position.lng.toFixed(1)}` : null;
  useEffect(() => {
    if (stage !== 'ready' || !verified || !position) return undefined;
    const start = demoNetwork ?? network;
    let live = true;
    let started = null;
    const t = setInterval(() => setRelayStatus(started?.relays?.status?.() ?? null), 3000);
    Promise.resolve(
      start({
        core,
        profile: profileRef.current,
        mode,
        position,
        getProfile: () => profileRef.current,
        routing: services.routing,
      }),
    ).then((n) => {
      if (!live) return n.stop();
      started = n;
      setNet(n);
      return undefined;
    });
    return () => {
      live = false;
      clearInterval(t);
      started?.stop();
      setNet(null);
    };
    // the network is rebuilt when the mode, the area or the demo switch change, never on every settings edit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, verified, mode, cellKey, demo, core]);

  useEffect(() => {
    if (!core) return;
    core.storage.trips().then(setTrips);
  }, [core, tab, controllerState?.phase]);

  // ---- navigation --------------------------------------------------------------------------------------------------------
  const nav = useMemo(
    () => ({
      push: (name, params = {}) => {
        const p = profileRef.current;
        if (SECTION_SCREENS[name] && !canOpenSection(p.caps, name)) return; // guard: a passenger cannot open payouts
        if (name === 'kycDriver' && !p.riderVerified) return;
        setStack((s) => [...s, { name, params }]);
      },
      pop: () => setStack((s) => s.slice(0, -1)),
      lockNow,
    }),
    [lockNow],
  );
  const stateRef = useRef({});
  stateRef.current = { stack, tab, inTrip, reauthReq };
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const s = stateRef.current;
      if (s.reauthReq) {
        s.reauthReq.resolve(false);
        setReauthReq(null);
        return true;
      }
      if (s.inTrip) return true;
      if (s.stack.length) {
        setStack((x) => x.slice(0, -1));
        return true;
      }
      if (s.tab !== 'home') {
        setTab('home');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, []);

  const setMode = useCallback(
    async (m) => {
      if (inTrip) return;
      await saveSettings({ mode: m });
    },
    [saveSettings, inTrip],
  );

  const ctx = {
    core,
    services,
    profile,
    reload,
    saveSettings,
    nav,
    setMode,
    reauth,
    trips,
    simulated: demo,
    networkLabel,
    controller: net?.controller ?? null,
    demoInfo: net?.demo ?? null,
    relayStatus,
    position,
  };

  // ---- what to show ------------------------------------------------------------------------------------------------------
  let view;
  if (stage === 'boot' || !profile) view = <Busy />;
  else if (stage === 'welcome') view = <Welcome onStart={() => setStage('setpin')} />;
  else if (stage === 'setpin') view = <SetPin core={core} onDone={() => setStage('ready')} />;
  else if (stage === 'locked')
    view = (
      <LockPanel
        core={core}
        services={services}
        settings={profile.settings}
        identity={profile.identity}
        onUnlocked={() => setStage('ready')}
      />
    );
  else if (!profile.riderVerified)
    view = <KycRider renew={!!profile.kyc} onDone={() => setStack([])} onBack={() => {}} />;
  else
    view = (
      <Main
        ctx={ctx}
        c={controllerState ?? IDLE}
        controller={net?.controller ?? null}
        stack={stack}
        tab={tab}
        setTab={setTab}
        inTrip={inTrip}
        mode={mode}
      />
    );

  return (
    <AppCtx.Provider value={ctx}>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <View style={{ flex: 1, backgroundColor: colors.bg }} testID="app-root">
          {view}
          <Modal
            visible={!!reauthReq}
            animationType="slide"
            onRequestClose={() => {
              reauthReq?.resolve(false);
              setReauthReq(null);
            }}
          >
            {reauthReq && core ? (
              <View style={{ flex: 1 }}>
                <LockPanel
                  modal
                  core={core}
                  services={services}
                  settings={profile.settings}
                  identity={profile.identity}
                  title={ui.lock.reauthTitle}
                  body={ui.lock.reauthBody}
                  onUnlocked={() => {
                    reauthReq.resolve(true);
                    setReauthReq(null);
                  }}
                />
                <Pressable
                  testID="reauth-cancel"
                  style={{ position: 'absolute', top: 48, right: space.lg }}
                  onPress={() => {
                    reauthReq.resolve(false);
                    setReauthReq(null);
                  }}
                >
                  <T style={{ color: colors.accent, fontWeight: '600' }}>{ui.common.cancel}</T>
                </Pressable>
              </View>
            ) : null}
          </Modal>
        </View>
      </SafeAreaProvider>
    </AppCtx.Provider>
  );
}

function Main({ ctx, c, controller, stack, tab, setTab, inTrip, mode }) {
  const { profile, services, position, nav } = ctx;
  const top = stack[stack.length - 1];

  if (inTrip && controller) {
    return (
      <TripFlow
        role={mode}
        c={c}
        controller={controller}
        settings={profile.settings}
        position={position}
        identityName={profile.identity?.fullName ?? ''}
        services={services}
      />
    );
  }
  if (top) return <StackScreen top={top} nav={nav} />;

  const home =
    mode === 'driver' ? (
      <DriverHome c={c} controller={controller} position={position} />
    ) : (
      <RiderHome c={c} controller={controller} position={position} />
    );
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        {tab === 'home' ? home : tab === 'activity' ? <Activity /> : <Account />}
      </View>
      <View
        style={{
          flexDirection: 'row',
          borderTopWidth: 1,
          borderTopColor: colors.border,
          backgroundColor: colors.bg,
        }}
        testID="tabbar"
      >
        {['home', 'activity', 'account'].map((k) => (
          <Pressable
            key={k}
            onPress={() => setTab(k)}
            testID={`tab-${k}`}
            accessibilityRole="button"
            accessibilityState={{ selected: tab === k }}
            style={{ flex: 1, alignItems: 'center', paddingVertical: 14 }}
          >
            <T
              style={{
                fontWeight: tab === k ? '700' : '400',
                color: tab === k ? colors.text : colors.textMuted,
              }}
            >
              {ui.tabs[k]}
            </T>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function StackScreen({ top, nav }) {
  const back = nav.pop;
  const { setMode } = useApp();
  if (top.name === 'destination') return <Destination onPick={top.params.onPick} onBack={back} />;
  if (top.name === 'kycDriver')
    return (
      <KycDriver
        onBack={back}
        onDone={async () => {
          await setMode('driver');
          nav.pop();
        }}
      />
    );
  if (top.name === 'kycRenew') return <KycRider renew onBack={back} onDone={back} />;
  const S = SECTION_SCREENS[top.name];
  return S ? <S onBack={back} /> : null;
}

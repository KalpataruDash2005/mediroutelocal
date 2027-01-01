import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Ionicons } from '@expo/vector-icons';
import { BrandLogo } from '@/components/BrandLogo';
import { LeafletMapView } from '@/components/LeafletMapView';
import { useTheme } from '@/context/ThemeContext';
import { BUILTIN_HOSPITALS, type LocalHospital } from '@/data/hospitals';
import {
  getDriver,
  getReports,
  getTrips,
  saveReports,
  saveTrips,
  type LocalReport,
  type LocalTrip,
} from '@/services/localStore';
import {
  computeRoutes,
  haversineKm,
  minDistanceToRouteMeters,
  routeHitsObstacle,
  type RouteOption,
} from '@/services/routingEngine';

const FALLBACK_CENTER = { latitude: 22.3072, longitude: 73.1812 };

function formatDist(km: number) {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

function formatEta(sec: number) {
  const mins = Math.max(1, Math.round(sec / 60));
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export default function CaptainMapScreen() {
  const params = useLocalSearchParams<{ hospitalId?: string }>();
  const { pref, resolved, isDark, colors, cyclePref } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [vehicleCallSign, setVehicleCallSign] = useState('AMB');
  const [gpsActive, setGpsActive] = useState(false);
  const [recenterSeq, setRecenterSeq] = useState(0);
  const [userLoc, setUserLoc] = useState<{
    latitude: number;
    longitude: number;
    speedMps?: number | null;
    accuracy?: number | null;
  } | null>(null);

  const [selectedHospital, setSelectedHospital] = useState<LocalHospital | null>(null);
  const [routes, setRoutes] = useState<RouteOption[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [activeTrip, setActiveTrip] = useState<LocalTrip | null>(null);
  const [rerouteOffer, setRerouteOffer] = useState<{
    reason: string;
    route: RouteOption;
    savedSeconds: number;
  } | null>(null);

  const [reports, setReports] = useState<LocalReport[]>([]);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const watcherRef = useRef<Location.LocationSubscription | null>(null);
  const offRouteStreakRef = useRef(0);
  const lastRerouteCheckRef = useRef(0);
  const activeRouteRef = useRef<RouteOption | null>(null);
  const activeHospitalRef = useRef<LocalHospital | null>(null);
  const reportsRef = useRef<LocalReport[]>([]);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) ?? routes[0] ?? null,
    [routes, selectedRouteId],
  );

  useEffect(() => {
    activeRouteRef.current = selectedRoute;
  }, [selectedRoute]);

  useEffect(() => {
    activeHospitalRef.current = selectedHospital;
  }, [selectedHospital]);

  useEffect(() => {
    reportsRef.current = reports;
  }, [reports]);

  const sortedHospitals = useMemo(() => {
    const refLat = userLoc?.latitude ?? FALLBACK_CENTER.latitude;
    const refLon = userLoc?.longitude ?? FALLBACK_CENTER.longitude;
    return BUILTIN_HOSPITALS.map((h) => ({
      ...h,
      distanceKm: haversineKm(refLat, refLon, h.latitude, h.longitude),
    })).sort((a, b) => a.distanceKm - b.distanceKm);
  }, [userLoc]);

  useEffect(() => {
    if (params.hospitalId) {
      const match = BUILTIN_HOSPITALS.find((h) => h.id === params.hospitalId);
      if (match) setSelectedHospital(match);
    }
  }, [params.hospitalId]);

  const checkDynamicRerouting = useCallback(
    async (loc: { latitude: number; longitude: number; accuracy?: number | null }) => {
      const currentRoute = activeRouteRef.current;
      const target = activeHospitalRef.current;
      if (!currentRoute || !target) return;
      if (loc.accuracy && loc.accuracy > 100) return; // ignore poor GPS fix

      const offMeters = minDistanceToRouteMeters(loc, currentRoute.coords);
      const threshold = 50 + (loc.accuracy ?? 0);

      if (offMeters > threshold) {
        offRouteStreakRef.current += 1;
        if (offRouteStreakRef.current >= 2) {
          offRouteStreakRef.current = 0;
          setBannerMsg('Off route detected · Recalculating fastest corridor...');
          if (voiceEnabled) {
            Speech.speak('Off route. Recalculating route.', { language: 'en-IN' });
          }
          const newRoutes = await computeRoutes(
            loc,
            target,
            target.name,
            reportsRef.current,
          );
          if (newRoutes.length > 0) {
            setRoutes(newRoutes);
            setSelectedRouteId(newRoutes[0].id);
          }
          return;
        }
      } else {
        offRouteStreakRef.current = 0;
      }

      // Every 30s check if a faster or obstacle-free route exists
      const now = Date.now();
      if (now - lastRerouteCheckRef.current >= 30_000) {
        lastRerouteCheckRef.current = now;
        const freshRoutes = await computeRoutes(
          loc,
          target,
          target.name,
          reportsRef.current,
        );
        const best = freshRoutes[0];
        if (!best) return;
        const saved = currentRoute.durationSeconds - best.durationSeconds;
        if (
          saved >= 60 &&
          saved >= currentRoute.durationSeconds * 0.1 &&
          !best.hasObstacle
        ) {
          setRerouteOffer({
            reason: 'Faster route available',
            route: best,
            savedSeconds: saved,
          });
        }
      }
    },
    [voiceEnabled],
  );

  const startGps = useCallback(async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Location Permission Required',
          'Enable GPS location so MediRoute Captain can track your ambulance and route to hospitals.',
        );
        return null;
      }

      await activateKeepAwakeAsync().catch(() => {});
      setGpsActive(true);

      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      const init = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        speedMps: pos.coords.speed,
        accuracy: pos.coords.accuracy,
      };
      setUserLoc(init);
      setRecenterSeq((s) => s + 1);

      watcherRef.current?.remove();
      watcherRef.current = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 3000,
          distanceInterval: 8,
        },
        (loc) => {
          const next = {
            latitude: loc.coords.latitude,
            longitude: loc.coords.longitude,
            speedMps: loc.coords.speed,
            accuracy: loc.coords.accuracy,
          };
          setUserLoc(next);
          if (activeRouteRef.current) {
            checkDynamicRerouting(next);
          }
        },
      );
      return init;
    } catch {
      return null;
    }
  }, [checkDynamicRerouting]);

  const stopGps = () => {
    watcherRef.current?.remove();
    watcherRef.current = null;
    setGpsActive(false);
    deactivateKeepAwake().catch(() => {});
  };

  // Request GPS permission immediately upon entering the app
  useEffect(() => {
    getDriver().then((d) => {
      if (d?.vehicleCallSign) setVehicleCallSign(d.vehicleCallSign);
    });
    getReports().then(setReports);
    startGps();

    return () => {
      watcherRef.current?.remove();
      deactivateKeepAwake().catch(() => {});
    };
  }, [startGps]);

  const handlePlanOrStartTrip = async () => {
    const target = selectedHospital || sortedHospitals[0];
    if (!target) return;

    setBusy(true);
    setBannerMsg(null);
    setRerouteOffer(null);
    try {
      let origin = userLoc;
      if (!origin) {
        origin = (await startGps()) ?? FALLBACK_CENTER;
      }

      const computed = await computeRoutes(
        origin,
        target,
        target.name,
        reports,
      );
      const chosen = computed[0];
      setRoutes(computed);
      setSelectedRouteId(chosen.id);
      setSelectedHospital(target);

      const newTrip: LocalTrip = {
        id: `trip-${Date.now()}`,
        destinationName: target.name,
        distanceKm: chosen.distanceKm,
        durationSeconds: chosen.durationSeconds,
        startedAt: new Date().toISOString(),
        status: 'active',
        synced: false,
      };
      setActiveTrip(newTrip);
      lastRerouteCheckRef.current = Date.now();

      const existing = await getTrips();
      await saveTrips([newTrip, ...existing]);

      if (voiceEnabled) {
        Speech.speak(`Route started to ${target.name}. ${chosen.firstInstruction}`, {
          language: 'en-IN',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleEndTrip = async () => {
    if (!activeTrip) return;
    const ended: LocalTrip = {
      ...activeTrip,
      status: 'ended',
      endedAt: new Date().toISOString(),
    };
    const existing = await getTrips();
    await saveTrips(existing.map((t) => (t.id === activeTrip.id ? ended : t)));
    setActiveTrip(null);
    setRoutes([]);
    setSelectedRouteId(null);
    setRerouteOffer(null);
    setBannerMsg(null);
    Speech.stop();
  };

  const acceptRerouteOffer = () => {
    if (!rerouteOffer) return;
    setRoutes((prev) => [
      rerouteOffer.route,
      ...prev.filter((r) => r.id !== rerouteOffer.route.id),
    ]);
    setSelectedRouteId(rerouteOffer.route.id);
    setRerouteOffer(null);
    if (voiceEnabled) Speech.speak('Detour route accepted.', { language: 'en-IN' });
  };

  const submitReport = async (type: 'blocked' | 'accident' | 'flooding') => {
    setReportModalOpen(false);
    const pos = userLoc ?? FALLBACK_CENTER;
    const rep: LocalReport = {
      id: `rep-${Date.now()}`,
      type,
      latitude: pos.latitude,
      longitude: pos.longitude,
      createdAt: new Date().toISOString(),
      synced: false,
    };
    const updatedReports = [rep, ...reports];
    setReports(updatedReports);
    await saveReports(updatedReports);

    // If active route hits this new hurdle, calculate detour offer immediately
    if (selectedRoute && selectedHospital && routeHitsObstacle(selectedRoute.coords, [rep])) {
      const origin = userLoc ?? FALLBACK_CENTER;
      const alt = await computeRoutes(
        origin,
        selectedHospital,
        selectedHospital.name,
        updatedReports,
      );
      const clearAlt = alt.find((r) => !r.hasObstacle && r.id !== selectedRoute.id);
      if (clearAlt) {
        setRerouteOffer({
          reason: `${type.toUpperCase()} reported ahead · Clear detour ready`,
          route: clearAlt,
          savedSeconds: Math.max(0, selectedRoute.durationSeconds - clearAlt.durationSeconds),
        });
      } else {
        setBannerMsg(`${type.toUpperCase()} reported on active corridor.`);
      }
    } else {
      setBannerMsg(`${type.toUpperCase()} reported on map.`);
    }
  };

  const handleShareTrip = async () => {
    if (!activeTrip || !selectedHospital) return;
    await Share.share({
      message: `MediRoute Captain (${vehicleCallSign}) en route to ${selectedHospital.name}. ETA: ${formatEta(selectedRoute?.durationSeconds ?? activeTrip.durationSeconds)} (${formatDist(selectedRoute?.distanceKm ?? activeTrip.distanceKm)}).`,
    }).catch(() => {});
  };

  const speedKmh =
    userLoc?.speedMps && userLoc.speedMps > 0
      ? Math.round(userLoc.speedMps * 3.6)
      : 0;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.topBar}>
        <View style={styles.brandAndPill}>
          <BrandLogo size={28} showText={false} />
          <View style={styles.pill}>
            <View
              style={[
                styles.dot,
                { backgroundColor: gpsActive ? colors.success : colors.inkMuted },
              ]}
            />
            <Text style={styles.pillText}>
              {vehicleCallSign} · {gpsActive ? `${speedKmh} km/h` : 'GPS Off'}
            </Text>
          </View>
        </View>
        <View style={styles.topActions}>
          {activeTrip && (
            <Pressable style={styles.iconBtn} onPress={handleShareTrip}>
              <Ionicons name="share-social-outline" size={18} color={colors.ink} />
            </Pressable>
          )}
          <Pressable
            style={styles.iconBtn}
            onPress={cyclePref}
            accessibilityLabel={`Theme: ${pref}`}
          >
            <Ionicons
              name={
                pref === 'auto'
                  ? 'contrast-outline'
                  : resolved === 'dark'
                    ? 'moon'
                    : 'sunny'
              }
              size={18}
              color={colors.ink}
            />
          </Pressable>
          <Pressable
            style={styles.iconBtn}
            onPress={() => setVoiceEnabled((v) => !v)}
          >
            <Ionicons
              name={voiceEnabled ? 'volume-high' : 'volume-mute'}
              size={18}
              color={colors.ink}
            />
          </Pressable>
          <Pressable
            style={[styles.gpsBtn, gpsActive && styles.gpsBtnOn]}
            onPress={gpsActive ? stopGps : startGps}
          >
            <Ionicons
              name={gpsActive ? 'radio' : 'locate'}
              size={15}
              color={gpsActive ? '#fff' : colors.primaryFg}
            />
            <Text style={[styles.gpsBtnText, gpsActive && { color: '#fff' }]}>
              {gpsActive ? 'GPS Live' : 'Start GPS'}
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.mapWrap}>
        <LeafletMapView
          center={userLoc ?? FALLBACK_CENTER}
          recenterSeq={recenterSeq}
          userLocation={userLoc}
          routes={routes.map((r) => ({
            id: r.id,
            coords: r.coords,
            selected: r.id === selectedRoute?.id,
            hasObstacle: r.hasObstacle,
          }))}
          hospitals={sortedHospitals.slice(0, 40)}
          selectedHospitalId={selectedHospital?.id}
          reports={reports}
          onSelectHospital={(id) => {
            const match = sortedHospitals.find((h) => h.id === id);
            if (match) setSelectedHospital(match);
          }}
          onSelectRoute={(id) => setSelectedRouteId(id)}
        />

        {activeTrip && selectedRoute && (
          <View style={styles.hudCard}>
            <View style={styles.hudIcon}>
              <Ionicons name="arrow-up" size={20} color={colors.ink} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.hudTitle} numberOfLines={2}>
                {selectedRoute.firstInstruction}
              </Text>
              <Text
                style={[
                  styles.hudSub,
                  {
                    color: isDark
                      ? 'rgba(10,11,13,0.72)'
                      : 'rgba(255,255,255,0.75)',
                  },
                ]}
              >
                {formatDist(selectedRoute.distanceKm)} · ETA{' '}
                {formatEta(selectedRoute.durationSeconds)}
                {selectedRoute.hasObstacle ? ' · Hurdle on route' : ''}
              </Text>
            </View>
          </View>
        )}

        {rerouteOffer && (
          <View style={styles.offerBanner}>
            <View style={{ flex: 1 }}>
              <Text style={styles.offerTitle}>{rerouteOffer.reason}</Text>
              <Text style={styles.offerSub}>
                {formatDist(rerouteOffer.route.distanceKm)} · ETA{' '}
                {formatEta(rerouteOffer.route.durationSeconds)}
              </Text>
            </View>
            <Pressable style={styles.offerBtn} onPress={acceptRerouteOffer}>
              <Text style={styles.offerBtnText}>Accept</Text>
            </Pressable>
            <Pressable
              style={styles.offerDismiss}
              onPress={() => setRerouteOffer(null)}
            >
              <Text style={styles.keepText}>Keep</Text>
            </Pressable>
          </View>
        )}

        {!!bannerMsg && !rerouteOffer && (
          <View style={styles.toast}>
            <Text style={styles.toastText}>{bannerMsg}</Text>
          </View>
        )}

        <Pressable
          style={styles.recenterFab}
          onPress={() => setRecenterSeq((s) => s + 1)}
        >
          <Ionicons name="compass-outline" size={20} color={colors.ink} />
        </Pressable>

        <Pressable
          style={styles.reportFab}
          onPress={() => setReportModalOpen(true)}
        >
          <Ionicons name="warning" size={18} color={colors.warning} />
          <Text style={styles.reportFabText}>Report</Text>
        </Pressable>
      </View>

      <View style={styles.sheet}>
        {routes.length > 1 && activeTrip && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8 }}
          >
            {routes.map((r, idx) => {
              const isSel = r.id === selectedRoute?.id;
              return (
                <Pressable
                  key={r.id}
                  style={[styles.routePill, isSel && styles.routePillSel]}
                  onPress={() => setSelectedRouteId(r.id)}
                >
                  <Text
                    style={[
                      styles.routePillTitle,
                      isSel && { color: colors.primaryFg },
                    ]}
                  >
                    {idx === 0 ? 'Fastest' : `Route ${idx + 1}`} ·{' '}
                    {formatEta(r.durationSeconds)}
                  </Text>
                  <Text
                    style={[
                      styles.routePillSub,
                      isSel && {
                        color: isDark
                          ? 'rgba(10,11,13,0.72)'
                          : 'rgba(255,255,255,0.8)',
                      },
                    ]}
                  >
                    {formatDist(r.distanceKm)}
                    {r.hasObstacle ? ' · Obstacle' : ' · Clear'}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {sortedHospitals.slice(0, 6).map((h) => {
            const selected = selectedHospital?.id === h.id;
            return (
              <Pressable
                key={h.id}
                style={[styles.hospChip, selected && styles.hospChipSel]}
                onPress={() => setSelectedHospital(h)}
              >
                <Text
                  style={[styles.hospName, selected && { color: colors.primaryFg }]}
                  numberOfLines={1}
                >
                  {h.name}
                </Text>
                <Text
                  style={[
                    styles.hospDist,
                    selected && {
                      color: isDark
                        ? 'rgba(10,11,13,0.72)'
                        : 'rgba(255,255,255,0.8)',
                    },
                  ]}
                >
                  {formatDist(h.distanceKm)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {activeTrip ? (
          <Pressable
            style={[styles.primaryBtn, { backgroundColor: colors.danger }]}
            onPress={handleEndTrip}
          >
            <Ionicons name="stop-circle" size={18} color="#fff" />
            <Text style={[styles.primaryBtnText, { color: '#fff' }]}>
              End Active Trip
            </Text>
          </Pressable>
        ) : (
          <Pressable
            style={styles.primaryBtn}
            onPress={handlePlanOrStartTrip}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color={colors.primaryFg} />
            ) : (
              <>
                <Ionicons name="navigate" size={18} color={colors.primaryFg} />
                <Text style={styles.primaryBtnText}>
                  {selectedHospital
                    ? `Route to ${selectedHospital.name}`
                    : 'Route to Nearest Hospital'}
                </Text>
              </>
            )}
          </Pressable>
        )}
      </View>

      <Modal
        visible={reportModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setReportModalOpen(false)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setReportModalOpen(false)}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Report Road Hurdle / Obstacle</Text>
            <View style={styles.reportRow}>
              <Pressable
                style={styles.reportChoice}
                onPress={() => submitReport('blocked')}
              >
                <Ionicons name="close-circle" size={24} color={colors.danger} />
                <Text style={styles.choiceText}>Blocked</Text>
              </Pressable>
              <Pressable
                style={styles.reportChoice}
                onPress={() => submitReport('accident')}
              >
                <Ionicons name="car" size={24} color={colors.warning} />
                <Text style={styles.choiceText}>Accident</Text>
              </Pressable>
              <Pressable
                style={styles.reportChoice}
                onPress={() => submitReport('flooding')}
              >
                <Ionicons name="water" size={24} color={colors.ink} />
                <Text style={styles.choiceText}>Flooding</Text>
              </Pressable>
            </View>
          </View>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const createStyles = (colors: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.surface },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 10,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    brandAndPill: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.bgApp,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
    },
    dot: { width: 8, height: 8, borderRadius: 4 },
    pillText: { fontSize: 13, fontWeight: '600', color: colors.ink },
    topActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    iconBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.bgApp,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    gpsBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.primary,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
    },
    gpsBtnOn: { backgroundColor: colors.success },
    gpsBtnText: { color: colors.primaryFg, fontSize: 13, fontWeight: '700' },
    mapWrap: { flex: 1, position: 'relative' },
    hudCard: {
      position: 'absolute',
      top: 12,
      left: 12,
      right: 12,
      backgroundColor: colors.ink,
      borderRadius: 16,
      padding: 14,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    hudIcon: {
      width: 38,
      height: 38,
      borderRadius: 11,
      backgroundColor: colors.primaryFg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    hudTitle: { color: colors.primaryFg, fontSize: 15, fontWeight: '700' },
    hudSub: { fontSize: 13, marginTop: 2 },
    offerBanner: {
      position: 'absolute',
      top: 94,
      left: 12,
      right: 12,
      backgroundColor: colors.warningSoft,
      borderWidth: 1,
      borderColor: colors.warningBorder,
      borderRadius: 12,
      padding: 12,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    offerTitle: { fontWeight: '700', color: colors.ink, fontSize: 13 },
    offerSub: { color: colors.inkMuted, fontSize: 12 },
    offerBtn: {
      backgroundColor: colors.primary,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
    },
    offerBtnText: { color: colors.primaryFg, fontWeight: '700', fontSize: 12 },
    offerDismiss: {
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    keepText: { color: colors.ink, fontWeight: '600', fontSize: 12 },
    toast: {
      position: 'absolute',
      bottom: 70,
      alignSelf: 'center',
      backgroundColor: colors.ink,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
    },
    toastText: { color: colors.primaryFg, fontSize: 12, fontWeight: '600' },
    recenterFab: {
      position: 'absolute',
      right: 14,
      bottom: 62,
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
      elevation: 4,
    },
    reportFab: {
      position: 'absolute',
      right: 14,
      bottom: 14,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      elevation: 4,
    },
    reportFabText: { fontWeight: '700', color: colors.ink, fontSize: 13 },
    sheet: {
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      padding: 12,
      gap: 10,
    },
    routePill: {
      backgroundColor: colors.bgApp,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    routePillSel: { backgroundColor: colors.primary, borderColor: colors.primary },
    routePillTitle: { fontSize: 12, fontWeight: '700', color: colors.ink },
    routePillSub: { fontSize: 11, color: colors.inkMuted },
    hospChip: {
      backgroundColor: colors.bgApp,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      maxWidth: 185,
    },
    hospChipSel: { backgroundColor: colors.primary, borderColor: colors.primary },
    hospName: { fontSize: 13, fontWeight: '600', color: colors.ink },
    hospDist: { fontSize: 11, color: colors.inkMuted, marginTop: 2 },
    primaryBtn: {
      backgroundColor: colors.primary,
      borderRadius: 999,
      paddingVertical: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    primaryBtnText: { color: colors.primaryFg, fontWeight: '700', fontSize: 15 },
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(10,11,13,0.45)',
      justifyContent: 'center',
      padding: 20,
    },
    modalCard: {
      backgroundColor: colors.surface,
      borderRadius: 20,
      padding: 20,
      gap: 14,
    },
    modalTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
    reportRow: { flexDirection: 'row', gap: 10 },
    reportChoice: {
      flex: 1,
      backgroundColor: colors.bgApp,
      borderRadius: 14,
      paddingVertical: 16,
      alignItems: 'center',
      gap: 6,
      borderWidth: 1,
      borderColor: colors.border,
    },
    choiceText: { fontSize: 13, fontWeight: '600', color: colors.ink },
  });

import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FALLBACK_TINT, ProviderIcon, TINT } from '../components/ProviderIcon';
import { SERVER_NAME, useNow, useUsage } from '../lib/UsageStore';
import { fonts, palette, paceColor, type Palette } from '../lib/theme';
import {
  clampPercent,
  countdown,
  formatMoney,
  headlineName,
  pace,
  paceAllowance,
  paceDelta,
  relative,
  rolledOver,
  tightest,
  type ProviderUsage,
  type UsageWindow,
} from '../lib/usage';


export default function UsageScreen() {
  const colors = palette(useColorScheme());
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const now = useNow();
  const { snapshot, lastContact, error, refreshing, refresh } = useUsage();

  // A fixed page: it only scrolls once there are more providers than fit, and never bounces.
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);

  const providers = (snapshot?.providers ?? []).filter((p) => !p.hidden);
  const headline = tightest(providers, now);

  const openProviders = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    router.push('/providers');
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 22, paddingBottom: insets.bottom + 72 }}
        scrollEnabled={contentHeight > viewportHeight + 1}
        bounces={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
        onContentSizeChange={(_, height) => setContentHeight(height)}
      >
        {headline && <Headline provider={headline.provider} window={headline.window} now={now} colors={colors} />}

        {providers.map((provider) => (
          <Pressable key={provider.id} onLongPress={openProviders} delayLongPress={350}>
            <ProviderSection provider={provider} now={now} colors={colors} />
          </Pressable>
        ))}

        {snapshot && providers.length === 0 && (
          <Pressable onPress={openProviders} style={styles.empty}>
            <Text style={[styles.emptyText, { color: colors.secondary }]}>
              {snapshot.providers.length === 0
                ? `${SERVER_NAME} hasn't found any provider logins.`
                : 'Every provider is hidden. Tap to choose which to show.'}
            </Text>
          </Pressable>
        )}
      </ScrollView>

      <Footer
        text={footerText(snapshot !== null, lastContact, error, now)}
        warning={error !== null}
        refreshing={refreshing}
        onRefresh={refresh}
        bottom={insets.bottom}
        colors={colors}
      />
    </View>
  );
}

function footerText(hasSnapshot: boolean, lastContact: number | null, error: string | null, now: number): string {
  if (error) return hasSnapshot ? `${error} Showing older usage.` : error;
  if (lastContact === null) return `Connecting to ${SERVER_NAME}…`;
  return `${SERVER_NAME} · updated ${relative(lastContact, now)}`;
}

function Headline({ provider, window, now, colors }: { provider: ProviderUsage; window: UsageWindow; now: number; colors: Palette }) {
  const state = pace(window, now);
  const delta = paceDelta(window, now);
  const reset = countdown(window.resetsAt, now);
  const tint = TINT[provider.id] ?? FALLBACK_TINT;

  return (
    <View style={styles.headline}>
      <View style={styles.bigRow}>
        <Text style={[styles.big, { color: paceColor(state, colors) }]}>{Math.round(clampPercent(window.usedPercent))}</Text>
        <Text style={[styles.bigUnit, { color: colors.secondary }]}>%</Text>
      </View>
      <View style={styles.caption}>
        <ProviderIcon id={provider.id} color={tint} size={19} />
        <Text style={[styles.captionText, { color: colors.text }]}>{headlineName(provider, window)}</Text>
      </View>
      <Text style={[styles.sub, { color: colors.secondary }]}>
        {delta && <Text style={state === 'ahead' ? { color: colors.warning, fontFamily: fonts.medium } : null}>{delta}</Text>}
        {delta && reset ? ' · ' : ''}
        {reset ? `resets in ${reset}` : ''}
      </Text>
    </View>
  );
}

function ProviderSection({ provider, now, colors }: { provider: ProviderUsage; now: number; colors: Palette }) {
  const tint = TINT[provider.id] ?? FALLBACK_TINT;
  return (
    <View style={[styles.section, { borderTopColor: colors.hairline }]}>
      <View style={styles.sectionHead}>
        <ProviderIcon id={provider.id} color={tint} size={17} />
        <Text style={[styles.name, { color: colors.text }]}>{provider.name}</Text>
        {provider.plan && <Text style={[styles.plan, { color: colors.secondary }]}>{provider.plan}</Text>}
        <View style={styles.flex} />
        {provider.fetchedAt && now - Date.parse(provider.fetchedAt) > 10 * 60_000 && (
          <Text style={[styles.stale, { color: colors.tertiary }]}>{relative(provider.fetchedAt, now)}</Text>
        )}
      </View>

      {provider.windows.map((raw) => (
        <WindowRow key={raw.id} window={rolledOver(raw, now)} tint={tint} now={now} colors={colors} />
      ))}

      {provider.balance && (
        <View style={[styles.row, styles.line]}>
          <Text style={[styles.label, { color: colors.text }]}>Balance</Text>
          <Text style={[styles.pct, { color: colors.text }]}>{formatMoney(provider.balance)}</Text>
        </View>
      )}

      {provider.error && <Text style={[styles.note, { color: colors.warning }]}>{provider.error}</Text>}
    </View>
  );
}

function WindowRow({ window, tint, now, colors }: { window: UsageWindow; tint: string; now: number; colors: Palette }) {
  const used = clampPercent(window.usedPercent);
  const target = paceAllowance(window, now);
  const reset = countdown(window.resetsAt, now);

  return (
    <View style={styles.row} accessible accessibilityLabel={`${window.label}: ${Math.round(used)}% used${reset ? `, resets in ${reset}` : ''}`}>
      <View style={styles.line}>
        <Text style={[styles.label, { color: colors.text }]}>{window.shortLabel ?? window.label}</Text>
        <View style={styles.values}>
          <Text style={[styles.pct, { color: paceColor(pace(window, now), colors) }]}>{Math.round(used)}%</Text>
          {target !== null && <Text style={[styles.meta, { color: colors.secondary }]}>/ {Math.round(target)}%</Text>}
          {reset && (
            <>
              <Text style={[styles.meta, { color: colors.tertiary }]}>·</Text>
              <Text style={[styles.meta, { color: colors.secondary }]}>{reset}</Text>
            </>
          )}
        </View>
      </View>
      <View style={[styles.track, { backgroundColor: colors.track }]}>
        <View style={[styles.fill, { width: `${used}%`, backgroundColor: tint }]} />
        {target !== null && <View style={[styles.tick, { left: `${target}%`, backgroundColor: colors.tick }]} />}
      </View>
    </View>
  );
}

/** The status line. Tapping it asks forge to fetch every provider now. */
function Footer({
  text,
  warning,
  refreshing,
  onRefresh,
  bottom,
  colors,
}: {
  text: string;
  warning: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  bottom: number;
  colors: Palette;
}) {
  const clear = colors.dark ? 'rgba(0,0,0,0)' : 'rgba(255,255,255,0)';
  return (
    <LinearGradient
      pointerEvents="box-none"
      colors={[clear, colors.background, colors.background]}
      locations={[0, 0.45, 1]}
      style={[styles.footer, { paddingBottom: bottom + 6 }]}
    >
      <Pressable
        onPress={onRefresh}
        disabled={refreshing}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel={`${text}. Refresh`}
        style={styles.footerButton}
      >
        {refreshing ? (
          <ActivityIndicator size="small" color={colors.secondary} />
        ) : (
          <Text style={[styles.footerText, { color: warning ? colors.warning : colors.secondary }]} numberOfLines={2}>
            {text}
          </Text>
        )}
      </Pressable>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  headline: { paddingHorizontal: 24, paddingBottom: 24 },
  bigRow: { flexDirection: 'row', alignItems: 'flex-start' },
  big: { fontSize: 100, fontFamily: fonts.semibold, letterSpacing: -5, lineHeight: 108 },
  bigUnit: { fontSize: 38, fontFamily: fonts.medium, marginTop: 18, marginLeft: 4 },
  caption: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  captionText: { fontSize: 21, fontFamily: fonts.semibold },
  sub: { fontSize: 16, fontFamily: fonts.regular, marginTop: 5 },
  section: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 24, paddingTop: 18, paddingBottom: 4 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  name: { fontSize: 18, fontFamily: fonts.semibold },
  plan: { fontSize: 15, fontFamily: fonts.regular },
  stale: { fontSize: 13, fontFamily: fonts.regular },
  row: { paddingBottom: 18 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  label: { fontSize: 17, fontFamily: fonts.regular },
  values: { flexDirection: 'row', alignItems: 'baseline', gap: 7 },
  pct: { fontSize: 17, fontFamily: fonts.semibold },
  meta: { fontSize: 15, fontFamily: fonts.regular },
  track: { height: 7, borderRadius: 3.5, marginTop: 9 },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 3.5 },
  tick: { position: 'absolute', top: -3, width: 2.5, height: 13, borderRadius: 1.25, marginLeft: -1.25 },
  note: { fontSize: 14, fontFamily: fonts.regular, paddingBottom: 14 },
  empty: { paddingHorizontal: 24, paddingTop: 40 },
  emptyText: { fontSize: 17, fontFamily: fonts.regular, lineHeight: 23 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 30, paddingHorizontal: 24, alignItems: 'center' },
  footerButton: { minHeight: 22, justifyContent: 'center' },
  footerText: { fontSize: 13, fontFamily: fonts.regular, textAlign: 'center' },
});

import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FALLBACK_TINT, ProviderIcon, TINT } from '../components/ProviderIcon';
import { SERVER_NAME, useNow, useUsage } from '../lib/UsageStore';
import { palette, paceColor, type Palette } from '../lib/theme';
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

const TABULAR = { fontVariant: ['tabular-nums' as const] };

export default function UsageScreen() {
  const colors = palette(useColorScheme());
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const now = useNow();
  const { snapshot, lastContact, error, refreshing, refresh } = useUsage();

  const providers = (snapshot?.providers ?? []).filter((p) => !p.hidden);
  const headline = tightest(providers, now);

  const openProviders = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    router.push('/providers');
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + 18, paddingBottom: insets.bottom + 64 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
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
        <Text style={[styles.big, TABULAR, { color: paceColor(state, colors) }]}>{Math.round(clampPercent(window.usedPercent))}</Text>
        <Text style={[styles.bigUnit, { color: colors.secondary }]}>%</Text>
      </View>
      <View style={styles.caption}>
        <ProviderIcon id={provider.id} color={tint} size={16} />
        <Text style={[styles.captionText, { color: colors.text }]}>{headlineName(provider, window)}</Text>
      </View>
      <Text style={[styles.sub, TABULAR, { color: colors.secondary }]}>
        {delta && <Text style={state === 'ahead' ? { color: colors.warning, fontWeight: '500' } : null}>{delta}</Text>}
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
        <ProviderIcon id={provider.id} color={tint} />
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
          <Text style={[styles.pct, TABULAR, { color: colors.text }]}>{formatMoney(provider.balance)}</Text>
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
          <Text style={[styles.pct, TABULAR, { color: paceColor(pace(window, now), colors) }]}>{Math.round(used)}%</Text>
          {target !== null && <Text style={[styles.meta, TABULAR, { color: colors.secondary }]}>/ {Math.round(target)}%</Text>}
          {reset && (
            <>
              <Text style={[styles.meta, { color: colors.tertiary }]}>·</Text>
              <Text style={[styles.meta, TABULAR, { color: colors.secondary }]}>{reset}</Text>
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

function Footer({ text, warning, bottom, colors }: { text: string; warning: boolean; bottom: number; colors: Palette }) {
  const clear = colors.dark ? 'rgba(0,0,0,0)' : 'rgba(255,255,255,0)';
  return (
    <LinearGradient
      pointerEvents="none"
      colors={[clear, colors.background, colors.background]}
      locations={[0, 0.45, 1]}
      style={[styles.footer, { paddingBottom: bottom + 6 }]}
    >
      <Text style={[styles.footerText, TABULAR, { color: warning ? colors.warning : colors.secondary }]} numberOfLines={2}>
        {text}
      </Text>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  headline: { paddingHorizontal: 22, paddingBottom: 20 },
  bigRow: { flexDirection: 'row', alignItems: 'flex-start' },
  big: { fontSize: 88, fontWeight: '600', letterSpacing: -4, lineHeight: 92 },
  bigUnit: { fontSize: 34, fontWeight: '500', marginTop: 14, marginLeft: 3 },
  caption: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 6 },
  captionText: { fontSize: 17, fontWeight: '600' },
  sub: { fontSize: 14, marginTop: 4 },
  section: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 4 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 10 },
  name: { fontSize: 15, fontWeight: '600' },
  plan: { fontSize: 13 },
  stale: { fontSize: 12 },
  row: { paddingBottom: 14 },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  label: { fontSize: 15 },
  values: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  pct: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 13 },
  track: { height: 4, borderRadius: 2, marginTop: 7 },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 2 },
  tick: { position: 'absolute', top: -3, width: 2, height: 10, borderRadius: 1, marginLeft: -1 },
  note: { fontSize: 13, paddingBottom: 12 },
  empty: { paddingHorizontal: 22, paddingTop: 40 },
  emptyText: { fontSize: 15, lineHeight: 21 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 28, paddingHorizontal: 24, alignItems: 'center' },
  footerText: { fontSize: 12, textAlign: 'center' },
});

import { Host, HStack, List, RNHostView, Section, Spacer, Text, Toggle, VStack } from '@expo/ui/swift-ui';
import { environment, font, foregroundStyle, labelsHidden, listStyle } from '@expo/ui/swift-ui/modifiers';
import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { Pressable, StyleSheet, Text as RNText, View, useColorScheme } from 'react-native';
import { FALLBACK_TINT, ProviderIcon, TINT } from '../components/ProviderIcon';
import { SERVER_NAME, useUsage } from '../lib/UsageStore';
import { fonts, palette, swiftUIFonts } from '../lib/theme';
import { formatMoney, type ProviderUsage } from '../lib/usage';

/** Long press on the main screen opens this. Drag to reorder, switch to hide. Saved on forge for every device. */
export default function ProvidersSheet() {
  const colors = palette(useColorScheme());
  const router = useRouter();
  const { snapshot, setPreferences } = useUsage();
  const providers = useMemo(() => snapshot?.providers ?? [], [snapshot]);

  const hiddenIds = () => providers.filter((p) => p.hidden).map((p) => p.id);

  const onMove = (sourceIndices: number[], destination: number) => {
    const ids = providers.map((p) => p.id);
    const moving = sourceIndices.map((i) => ids[i]);
    // `destination` counts positions before the moved rows are taken out.
    const before = sourceIndices.filter((i) => i < destination).length;
    const rest = ids.filter((_, i) => !sourceIndices.includes(i));
    rest.splice(destination - before, 0, ...moving);
    setPreferences(rest, hiddenIds());
  };

  const setShown = useCallback(
    (id: string, shown: boolean) => {
      const hidden = new Set(providers.filter((p) => p.hidden).map((p) => p.id));
      if (shown) hidden.delete(id);
      else hidden.add(id);
      setPreferences(
        providers.map((p) => p.id),
        [...hidden],
      );
    },
    [providers, setPreferences],
  );

  const renderRow = useCallback(
    ({ item }: { item: ProviderUsage }) => <ProviderRow provider={item} onShownChange={(shown) => setShown(item.id, shown)} />,
    [setShown],
  );

  return (
    <View style={styles.sheet}>
      <View style={styles.header}>
        <View style={styles.side} />
        <RNText style={[styles.title, { color: colors.text }]}>Providers</RNText>
        <Pressable style={styles.side} onPress={() => router.back()} hitSlop={12} accessibilityRole="button">
          <RNText style={styles.done}>Done</RNText>
        </Pressable>
      </View>

      <Host style={styles.flex} colorScheme={colors.dark ? 'dark' : 'light'}>
        <List modifiers={[listStyle('insetGrouped'), environment('editMode', 'active')]}>
          <Section
            footer={
              <Text modifiers={[font({ family: swiftUIFonts.regular, size: 13 })]}>
                {`Drag to reorder. A provider appears when ${SERVER_NAME} finds a login for it. Changes apply on every device.`}
              </Text>
            }
          >
            <List.ForEach data={providers} keyExtractor={(p) => p.id} onMove={onMove} recycling={false}>
              {renderRow}
            </List.ForEach>
          </Section>
        </List>
      </Host>
    </View>
  );
}

function ProviderRow({ provider, onShownChange }: { provider: ProviderUsage; onShownChange: (shown: boolean) => void }) {
  const detail = provider.plan ?? (provider.balance ? `${formatMoney(provider.balance)} left` : null);
  return (
    <HStack spacing={12}>
      <RNHostView matchContents>
        <View style={[styles.tile, { backgroundColor: TINT[provider.id] ?? FALLBACK_TINT }]}>
          <ProviderIcon id={provider.id} color="#FFFFFF" size={17} />
        </View>
      </RNHostView>
      <VStack alignment="leading" spacing={1}>
        <Text modifiers={[font({ family: swiftUIFonts.medium, size: 17 })]}>{provider.name}</Text>
        {detail ? (
          <Text modifiers={[font({ family: swiftUIFonts.regular, size: 14 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>
            {detail}
          </Text>
        ) : null}
      </VStack>
      <Spacer />
      <Toggle isOn={!provider.hidden} onIsOnChange={onShownChange} label={`Show ${provider.name}`} modifiers={[labelsHidden()]} />
    </HStack>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 22, paddingBottom: 4 },
  side: { width: 60, alignItems: 'flex-end' },
  title: { flex: 1, textAlign: 'center', fontSize: 18, fontFamily: fonts.semibold },
  done: { fontSize: 17, fontFamily: fonts.semibold, color: '#007AFF' },
  tile: { width: 29, height: 29, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
});

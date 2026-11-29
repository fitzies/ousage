import { DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold, useFonts } from '@expo-google-fonts/dm-sans';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { UsageProvider } from '../lib/UsageStore';
import { palette } from '../lib/theme';

export default function RootLayout() {
  const colors = palette(useColorScheme());
  const [fontsLoaded] = useFonts({ DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold });
  if (!fontsLoaded) return null;

  return (
    <UsageProvider>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Screen name="index" />
        <Stack.Screen
          name="providers"
          options={{
            presentation: 'formSheet',
            sheetGrabberVisible: true,
            sheetAllowedDetents: [0.6, 1],
            contentStyle: { backgroundColor: colors.groupedBackground },
          }}
        />
      </Stack>
    </UsageProvider>
  );
}

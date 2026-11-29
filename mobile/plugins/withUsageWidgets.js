const fs = require('fs');
const path = require('path');
const plist = require('@expo/plist').default;
const { withDangerousMod, withXcodeProject } = require('expo/config-plugins');
const withExpoWidgets = require('expo-widgets/app.plugin').default;

// The usage widgets are SwiftUI in widgets/ios (UsageWidget.swift). They go into expo-widgets' extension
// (ExpoWidgetsTarget), so they share its app group, bundle identifier and signing. After expo-widgets has
// written the extension, this copies in the Swift files, the provider logos (Assets.xcassets) and DM Sans,
// adds them to the target, lists the fonts in its Info.plist, and adds the widget to the widget bundle.
// Same approach as real-stake-app's plugins/withSaveFaceWidgets.js.
//
// Expo runs the steps registered last first, so these are registered before expo-widgets' own.

const TARGET = 'ExpoWidgetsTarget';
const SOURCES = path.join(__dirname, '..', 'widgets', 'ios');
const ASSETS = 'Assets.xcassets';
const WIDGETS = ['UsageWidget()'];
const FONTS_DIR = path.join(path.dirname(require.resolve('@expo-google-fonts/dm-sans/package.json')));
const FONTS = ['400Regular', '500Medium', '600SemiBold'].map((weight) => ({
  source: path.join(FONTS_DIR, weight, `DMSans_${weight}.ttf`),
  name: `DMSans_${weight}.ttf`,
}));

const swiftFiles = () => fs.readdirSync(SOURCES).filter((name) => name.endsWith('.swift')).sort();

const withSources = (config) =>
  withDangerousMod(config, [
    'ios',
    async (config) => {
      const target = path.join(config.modRequest.platformProjectRoot, TARGET);
      for (const name of swiftFiles()) fs.copyFileSync(path.join(SOURCES, name), path.join(target, name));
      fs.cpSync(path.join(SOURCES, ASSETS), path.join(target, ASSETS), { recursive: true });
      for (const font of FONTS) fs.copyFileSync(font.source, path.join(target, font.name));

      const infoPath = path.join(target, 'Info.plist');
      const info = plist.parse(fs.readFileSync(infoPath, 'utf8'));
      info.UIAppFonts = FONTS.map((font) => font.name);
      fs.writeFileSync(infoPath, plist.build(info));

      const index = path.join(target, 'index.swift');
      const source = fs.readFileSync(index, 'utf8');
      if (!source.includes(WIDGETS[0])) {
        const anchor = '    WidgetLiveActivity()';
        if (!source.includes(anchor)) throw new Error(`withUsageWidgets: ${TARGET}/index.swift has no "${anchor.trim()}" to add the widgets after.`);
        fs.writeFileSync(index, source.replace(anchor, [anchor, ...WIDGETS.map((widget) => `    ${widget}`)].join('\n')));
      }
      return config;
    },
  ]);

const withTargetSources = (config) =>
  withXcodeProject(config, (config) => {
    const project = config.modResults;
    const targetUuid = project.findTargetKey(TARGET);
    const groupKey = project.findPBXGroupKey({ name: TARGET });
    if (!targetUuid || !groupKey) throw new Error(`withUsageWidgets: no ${TARGET} target or group in the Xcode project.`);

    // addSourceFile skips a file the group already has.
    for (const name of swiftFiles()) project.addSourceFile(name, { target: targetUuid }, groupKey);

    // The target's own Resources phase first: without one, the resources would land in the app's.
    const hasResources = project
      .pbxNativeTargetSection()
      [targetUuid].buildPhases.some((phase) => project.hash.project.objects.PBXResourcesBuildPhase?.[phase.value]);
    if (!hasResources) project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', targetUuid);

    const resources = [
      { name: ASSETS, type: 'folder.assetcatalog' },
      ...FONTS.map((font) => ({ name: font.name, type: 'file' })),
    ];
    for (const resource of resources) {
      const file = project.addFile(resource.name, groupKey, { target: targetUuid, lastKnownFileType: resource.type });
      if (!file) continue; // already there
      file.uuid = project.generateUuid();
      file.target = targetUuid;
      project.addToPbxBuildFileSection(file);
      project.addToPbxResourcesBuildPhase(file);
    }
    return config;
  });

module.exports = function withUsageWidgets(config, props) {
  return withExpoWidgets(withTargetSources(withSources(config)), props);
};

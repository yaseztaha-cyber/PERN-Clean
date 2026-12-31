/**
 * Application shell navigation
 * ----------------------------
 * PERN's real navigation, extracted from App.tsx so the shell (sidebar,
 * topbar breadcrumb, mobile sheet) owns it. Paths, labels, i18n keys and
 * ordering are unchanged from the pre-migration App.tsx nav data: this is a
 * structural move, not a redesign of what PERN contains.
 *
 * `labelKey` is the existing i18n key; `fallback` is the English label used
 * when a dictionary entry is missing. Group `labelKey` values come from the
 * old SECTION_I18N map.
 */
import {
  Activity,
  BarChart3,
  Beaker,
  BellRing,
  BookOpenCheck,
  BrainCircuit,
  Cable,
  CheckCheck,
  Compass,
  Cpu,
  Database,
  FileSpreadsheet,
  FlaskConical,
  Gauge,
  GitCompare,
  Globe2,
  KeyRound,
  Layers,
  LayoutDashboard,
  LineChart,
  Map,
  MessageSquareCode,
  Navigation,
  Presentation,
  Satellite,
  Share2,
  ShieldCheck,
  Sliders,
  Sprout,
  Terminal,
  UserCheck,
  Wand2,
  Wifi,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

export interface ShellNavItem {
  path: string;
  labelKey: string;
  fallback: string;
  icon: LucideIcon;
}

export interface ShellNavGroup {
  id: string;
  labelKey: string;
  fallback: string;
  icon: LucideIcon;
  items: ShellNavItem[];
}

/** Primary groups, mirroring the reference's grouped, collapsible sidebar. */
export const NAV_GROUPS: ShellNavGroup[] = [
  {
    id: 'overview',
    labelKey: 'nav.overview',
    fallback: 'Overview',
    icon: Compass,
    items: [
      { path: '/area-intelligence', labelKey: 'nav.areaIntelligence', fallback: 'Area Intelligence', icon: Globe2 },
      { path: '/', labelKey: 'nav.dashboard', fallback: 'Dashboard', icon: LayoutDashboard },
      { path: '/observatory', labelKey: 'nav.observatory', fallback: 'Observatory', icon: Compass },
      { path: '/reports', labelKey: 'nav.reports', fallback: 'Reports', icon: FileSpreadsheet },
    ],
  },
  {
    id: 'monitoring',
    labelKey: 'nav.monitoring',
    fallback: 'Monitor',
    icon: Activity,
    items: [
      { path: '/sensors', labelKey: 'nav.liveSensors', fallback: 'Live Sensors', icon: Gauge },
      { path: '/devices', labelKey: 'nav.devices', fallback: 'Devices', icon: Cpu },
      { path: '/explorer', labelKey: 'nav.earthExplorer', fallback: 'Earth Explorer', icon: Globe2 },
      { path: '/agriculture', labelKey: 'nav.agriculture', fallback: 'Agriculture', icon: Sprout },
      { path: '/maps-weather', labelKey: 'nav.mapsWeather', fallback: 'Weather & Map', icon: Map },
      { path: '/atlas', labelKey: 'nav.environmentalAtlas', fallback: 'Environmental Atlas', icon: Map },
    ],
  },
  {
    id: 'intelligence',
    labelKey: 'nav.intelligence',
    fallback: 'Understand',
    icon: BrainCircuit,
    items: [
      { path: '/analytics', labelKey: 'nav.analytics', fallback: 'Analytics', icon: BarChart3 },
      { path: '/predictions', labelKey: 'nav.predictions', fallback: 'Predictions', icon: LineChart },
      { path: '/benchmark-results', labelKey: 'nav.benchmarkResults', fallback: 'Benchmarks', icon: FlaskConical },
      { path: '/ai', labelKey: 'nav.aiEngine', fallback: 'AI Engine', icon: BrainCircuit },
      { path: '/chatbot', labelKey: 'nav.aiAssistant', fallback: 'AI Assistant', icon: MessageSquareCode },
      { path: '/virtual-sensors', labelKey: 'nav.virtualSensors', fallback: 'Virtual Sensors', icon: Beaker },
    ],
  },
  {
    id: 'automation',
    labelKey: 'nav.automation',
    fallback: 'Respond',
    icon: Workflow,
    items: [
      { path: '/alerts', labelKey: 'nav.alerts', fallback: 'Alerts', icon: BellRing },
      { path: '/notifications', labelKey: 'nav.notifications', fallback: 'Notification Center', icon: BellRing },
      { path: '/automation', labelKey: 'nav.rules', fallback: 'Rules', icon: Workflow },
      { path: '/rule-generator', labelKey: 'nav.aiRuleGen', fallback: 'AI Rule Generator', icon: Wand2 },
    ],
  },
  {
    id: 'system',
    labelKey: 'nav.system',
    fallback: 'System',
    icon: Sliders,
    items: [
      { path: '/data-sources', labelKey: 'nav.dataSources', fallback: 'Data Sources', icon: Database },
      { path: '/settings', labelKey: 'nav.settings', fallback: 'Settings', icon: Sliders },
      { path: '/protocol-status', labelKey: 'nav.protocols', fallback: 'Protocols', icon: Wifi },
      { path: '/signal-flow', labelKey: 'nav.signalFlow', fallback: 'Signal Flow', icon: Share2 },
    ],
  },
];

/** Secondary group: the old collapsible "More" section. */
export const MORE_GROUP: ShellNavGroup = {
  id: 'more',
  labelKey: 'nav.more',
  fallback: 'More tools',
  icon: Layers,
  items: [
    { path: '/monitor-hub', labelKey: 'nav.monitorHub', fallback: 'Monitoring Hub', icon: Activity },
    { path: '/device-hub', labelKey: 'nav.deviceHub', fallback: 'Device Hub', icon: Cable },
    { path: '/real-sensor-map', labelKey: 'nav.realSensorMap', fallback: 'Device Sensor Map', icon: Navigation },
    { path: '/global-sensors-v3', labelKey: 'nav.globalSensorsV3', fallback: 'Global Sensor Network', icon: Satellite },
    { path: '/compare-virtual-sensors', labelKey: 'nav.virtualCompare', fallback: 'Compare Virtual Sensors', icon: GitCompare },
    { path: '/real-data-validation', labelKey: 'nav.dataValidation', fallback: 'Data Validation', icon: CheckCheck },
    { path: '/calibration', labelKey: 'nav.calibration', fallback: 'Sensor Calibration', icon: Wrench },
    { path: '/trust', labelKey: 'nav.trust', fallback: 'Data Trust', icon: ShieldCheck },
    { path: '/compliance', labelKey: 'nav.compliance', fallback: 'Compliance', icon: ShieldCheck },
    { path: '/security-audit', labelKey: 'nav.security', fallback: 'Security Audit', icon: KeyRound },
    { path: '/digital-twin', labelKey: 'nav.digitalTwin', fallback: 'Digital Twin', icon: Layers },
    { path: '/vulnerable', labelKey: 'nav.vulnerableGroups', fallback: 'Vulnerable Groups', icon: UserCheck },
    { path: '/knowledge-hub', labelKey: 'nav.knowledgeHub', fallback: 'Knowledge Hub', icon: BookOpenCheck },
    { path: '/api-console', labelKey: 'nav.apiConsole', fallback: 'API Console', icon: Terminal },
    { path: '/support', labelKey: 'nav.support', fallback: 'Support', icon: MessageSquareCode },
    { path: '/showcase', labelKey: 'nav.showcase', fallback: 'Showcase', icon: Presentation },
  ],
};

export const ALL_NAV_GROUPS: ShellNavGroup[] = [...NAV_GROUPS, MORE_GROUP];

export const ALL_NAV_ITEMS: (ShellNavItem & { group: ShellNavGroup })[] = ALL_NAV_GROUPS.flatMap((group) => group.items.map((item) => ({ ...item, group })));

/**
 * Phase 9 W1 ↔ W8 handoff — Environmental Area Intelligence (NOT yet mounted).
 *
 * W1 owns the new `src/pages/AreaIntelligence.tsx` page and its route mount in
 * `src/App.tsx` (orchestrator-owned shared file). Until that route exists this
 * entry must NOT be added to NAV_GROUPS above: a nav item pointing at a
 * missing route would be a dead link landing on NotFound.
 *
 * When W1's page lands, the orchestrator should:
 *  1. Mount it at path `/area-intelligence` (preserving `?lat=&lng=&r=` from
 *     Explorer and accepting the `?area=` deep link per FEATURE_DECISIONS.md).
 *  2. Add this item as the FIRST item of the `overview` group in NAV_GROUPS,
 *     using a new i18n key `nav.areaIntelligence` with fallback
 *     'Area Intelligence' (add the key to the en/ar dictionaries; no other
 *     nav labels change).
 *  3. Optionally add `/area-intelligence` to MOBILE_QUICK_PATHS in place of
 *     `/ai` only if W1 wants it in the mobile bottom bar — W8 recommends
 *     keeping the quick bar unchanged for this phase.
 */
export const AREA_INTELLIGENCE_HANDOFF = {
  path: '/area-intelligence',
  labelKey: 'nav.areaIntelligence',
  fallback: 'Area Intelligence',
  groupId: 'overview',
  position: 'first',
  deepLinkParams: ['area', 'lat', 'lng', 'r'],
} as const;

/**
 * The nav item that should look active for a path. Exact matches win, then
 * the longest prefix (so /devices/:deviceId keeps Devices lit, while /map
 * does not steal Maps & Weather).
 */
export function navItemForPath(pathname: string): (ShellNavItem & { group: ShellNavGroup }) | undefined {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const exact = ALL_NAV_ITEMS.find((i) => i.path === clean);
  if (exact) return exact;
  return ALL_NAV_ITEMS.filter((i) => i.path !== '/' && (clean === i.path || clean.startsWith(`${i.path}/`))).sort((a, b) => b.path.length - a.path.length)[0];
}

export function navGroupForPath(pathname: string): ShellNavGroup | undefined {
  return navItemForPath(pathname)?.group;
}

/** Quick links kept from the pre-migration mobile bottom bar. */
export const MOBILE_QUICK_PATHS = ['/', '/sensors', '/alerts', '/ai'] as const;

export function navItemByPath(path: string): ShellNavItem | undefined {
  return ALL_NAV_ITEMS.find((i) => i.path === path);
}

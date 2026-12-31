/**
 * Atlas 2.0 W7 — workspace component tests
 * ---------------------------------------
 * Covers the presentational workspace slice:
 *   - LayerTree: fixture groups render; visibility / opacity / reorder
 *     callbacks fire with the exact ids and next values.
 *   - FeatureInspector: typed station selection renders provenance, times,
 *     quality and limitations; null selection renders the honest empty state.
 *   - TimelineBar: renders exactly the provided extent segments and periods,
 *     never fabricates a track when none are supplied.
 * Plus render/interaction smoke tests for AtlasToolbar and AoiTools.
 *
 * These components do not import a map engine, so no Leaflet/MapLibre mocks
 * are required.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

import { LayerTree } from '../components/atlas2/workspace/LayerTree';
import { FeatureInspector } from '../components/atlas2/workspace/FeatureInspector';
import { TimelineBar } from '../components/atlas2/workspace/TimelineBar';
import { AtlasToolbar } from '../components/atlas2/workspace/AtlasToolbar';
import { AoiTools } from '../components/atlas2/workspace/AoiTools';
import { LeftPanel } from '../components/atlas2/workspace/LeftPanel';
import type {
  AvailablePeriod,
  LayerGroupDescriptor,
  StationFeature,
  TemporalExtent,
} from '../components/atlas2/workspace/types';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/* -------------------------------- fixtures ------------------------------- */

const GROUPS: LayerGroupDescriptor[] = [
  {
    id: 'basemaps',
    label: 'Basemaps',
    layers: [
      {
        id: 'base-street',
        name: 'Street basemap',
        kind: 'xyz',
        visible: true,
        opacity: 1,
        status: 'operational',
        provider: 'OpenStreetMap',
      },
    ],
  },
  {
    id: 'data',
    label: 'Data layers',
    layers: [
      {
        id: 'sensors-live',
        name: 'Physical sensors',
        kind: 'geojson-points',
        visible: true,
        opacity: 0.9,
        status: 'operational',
        provider: 'PERN device registry',
        meta: { count: 12, resolution: 'point' },
      },
      {
        id: 'air-openaq',
        name: 'Air quality',
        kind: 'geojson-points',
        visible: false,
        opacity: 0.6,
        status: 'operational',
        provider: 'OpenAQ',
      },
    ],
  },
];

const STATION: StationFeature = {
  kind: 'station',
  id: 'openaq-station-42',
  title: 'Cairo University Station',
  subtitle: 'OpenAQ v3 · Greater Cairo',
  coordinates: { lat: 30.026, lng: 31.208 },
  stationType: 'Air quality reference station',
  status: 'operational',
  geoScope: 'station',
  readings: [{ variable: 'PM2.5', value: 18.4, unit: 'µg/m³', observedAt: '2026-12-30T09:00:00Z' }],
  provenance: {
    source: 'openaq',
    sourceId: 'openaq-station-42',
    provider: 'OpenAQ v3',
    observedAt: '2026-12-30T09:00:00Z',
    retrievedAt: '2026-12-30T09:05:00Z',
    timePrecision: 'hour',
    quality: 92,
    qualityLabel: '92 / 100 provider completeness',
    units: 'µg/m³',
    attribution: '© OpenAQ contributors',
    classification: 'verifiable',
    limitations: [
      'Hourly value may be revised by the provider.',
      'Low-cost sensor calibration is not independently verified by PERN.',
    ],
  },
};

const EXTENTS: TemporalExtent[] = [
  {
    id: 'ext-ndvi',
    label: 'NDVI observations · Field 1',
    start: '2026-01-01T00:00:00Z',
    end: '2026-03-01T00:00:00Z',
    kind: 'observations',
    count: 4,
  },
  {
    id: 'ext-events',
    label: 'Event coverage',
    start: '2026-06-01T00:00:00Z',
    end: '2026-06-10T00:00:00Z',
    kind: 'events',
    count: 2,
  },
];

const PERIODS: AvailablePeriod[] = [
  { id: 'p1', start: '2026-01-05T00:00:00Z', label: '5 Jan 2026', status: 'stored' },
  { id: 'p2', start: '2026-02-10T00:00:00Z', label: '10 Feb 2026', status: 'stored' },
];

/* -------------------------------- LayerTree ------------------------------ */

describe('Atlas2 LayerTree', () => {
  it('renders grouped fixtures with layer names and provider meta', () => {
    render(
      <LayerTree
        groups={GROUPS}
        onToggleLayer={vi.fn()}
        onOpacityChange={vi.fn()}
        onReorderLayer={vi.fn()}
      />,
    );
    expect(screen.getByTestId('layer-tree')).toBeInTheDocument();
    expect(screen.getByText('Basemaps')).toBeInTheDocument();
    expect(screen.getByText('Data layers')).toBeInTheDocument();
    expect(screen.getByText('Physical sensors')).toBeInTheDocument();
    expect(screen.getByText('Air quality')).toBeInTheDocument();
    expect(screen.getByText('OpenAQ')).toBeInTheDocument();
  });

  it('fires visibility toggle with the layer id and NEXT state', () => {
    const onToggle = vi.fn();
    render(
      <LayerTree
        groups={GROUPS}
        onToggleLayer={onToggle}
        onOpacityChange={vi.fn()}
        onReorderLayer={vi.fn()}
      />,
    );

    // Visible layer: the action is "Hide", next value false.
    fireEvent.click(screen.getByRole('button', { name: 'Hide Physical sensors' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith('sensors-live', false);

    // Hidden layer: the action is "Show", next value true.
    fireEvent.click(screen.getByRole('button', { name: 'Show Air quality' }));
    expect(onToggle).toHaveBeenCalledWith('air-openaq', true);
  });

  it('fires opacity change with a clamped 0..1 value', () => {
    const onOpacity = vi.fn();
    render(
      <LayerTree
        groups={GROUPS}
        onToggleLayer={vi.fn()}
        onOpacityChange={onOpacity}
        onReorderLayer={vi.fn()}
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Physical sensors opacity' });
    fireEvent.change(slider, { target: { value: '0.4' } });
    expect(onOpacity).toHaveBeenCalledWith('sensors-live', 0.4);
  });

  it('fires reorder callback with group, layer and direction', () => {
    const onReorder = vi.fn();
    render(
      <LayerTree
        groups={GROUPS}
        onToggleLayer={vi.fn()}
        onOpacityChange={vi.fn()}
        onReorderLayer={onReorder}
      />,
    );

    // Air quality is the second row, so its "up" control is enabled.
    fireEvent.click(screen.getByRole('button', { name: 'Move Air quality up' }));
    expect(onReorder).toHaveBeenCalledWith('data', 'air-openaq', 'up');

    // First row cannot move up: control is disabled.
    expect(screen.getByRole('button', { name: 'Move Physical sensors up' })).toBeDisabled();
  });

  it('renders an honest empty state when there are no layers', () => {
    render(
      <LayerTree
        groups={[]}
        onToggleLayer={vi.fn()}
        onOpacityChange={vi.fn()}
        onReorderLayer={vi.fn()}
      />,
    );
    expect(screen.getByText(/No layers are available/)).toBeInTheDocument();
  });
});

/* ---------------------------- FeatureInspector --------------------------- */

describe('Atlas2 FeatureInspector', () => {
  it('renders the honest empty state when nothing is selected', () => {
    render(<FeatureInspector feature={null} />);
    expect(screen.getByTestId('inspector-empty')).toBeInTheDocument();
    expect(screen.getByText('No feature selected')).toBeInTheDocument();
  });

  it('renders station details with full provenance, times, quality and limitations', () => {
    const { container } = render(<FeatureInspector feature={STATION} />);

    expect(screen.getByTestId('inspector-feature')).toBeInTheDocument();
    expect(screen.getByText('Cairo University Station')).toBeInTheDocument();
    expect(screen.getByText('Verifiable record')).toBeInTheDocument();

    // Type-specific reading.
    expect(screen.getByText('PM2.5')).toBeInTheDocument();
    expect(screen.getByText('18.4')).toBeInTheDocument();

    // Provenance block.
    expect(screen.getByTestId('inspector-provenance')).toBeInTheDocument();
    expect(screen.getByText('openaq')).toBeInTheDocument();
    expect(screen.getByText('OpenAQ v3')).toBeInTheDocument();
    expect(screen.getByText('92 / 100 provider completeness')).toBeInTheDocument();
    expect(screen.getByText('© OpenAQ contributors')).toBeInTheDocument();

    // Observed vs retrieved stay distinct and keep exact ISO on <time>.
    expect(container.querySelector('time[datetime="2026-12-30T09:00:00Z"]')).not.toBeNull();
    expect(container.querySelector('time[datetime="2026-12-30T09:05:00Z"]')).not.toBeNull();

    // Limitations are rendered verbatim.
    const limitations = screen.getByTestId('inspector-limitations');
    expect(limitations.querySelectorAll('li')).toHaveLength(2);
    expect(limitations.textContent).toContain('revised by the provider');
    expect(limitations.textContent).toContain('not independently verified');
  });

  it('shows action buttons only when their callbacks are supplied', () => {
    const onZoom = vi.fn();
    const onAdd = vi.fn();
    render(<FeatureInspector feature={STATION} onZoomTo={onZoom} onAddToInvestigation={onAdd} />);

    fireEvent.click(screen.getByRole('button', { name: /Zoom to/ }));
    expect(onZoom).toHaveBeenCalledWith(STATION);

    fireEvent.click(screen.getByRole('button', { name: /Add to investigation/ }));
    expect(onAdd).toHaveBeenCalledWith(STATION);
  });
});

/* ------------------------------ TimelineBar ------------------------------ */

describe('Atlas2 TimelineBar', () => {
  it('renders exactly the provided extent segments and period markers', () => {
    const onPeriod = vi.fn();
    const onSelect = vi.fn();
    render(
      <TimelineBar
        extents={EXTENTS}
        periods={PERIODS}
        onPeriodSelect={onPeriod}
        onSelectTime={onSelect}
      />,
    );

    expect(screen.getByTestId('timeline-bar')).toBeInTheDocument();
    expect(screen.getAllByTestId('timeline-extent')).toHaveLength(2);
    expect(screen.getAllByTestId('timeline-period')).toHaveLength(2);
    expect(screen.getByText('NDVI observations · Field 1')).toBeInTheDocument();
    expect(screen.getByText('Event coverage')).toBeInTheDocument();

    fireEvent.click(screen.getAllByTestId('timeline-period')[0]);
    expect(onPeriod).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
    expect(onSelect).toHaveBeenCalledWith('2026-01-05T00:00:00Z');
  });

  it('renders only extents (no period markers) when periods are absent', () => {
    render(<TimelineBar extents={EXTENTS} />);
    expect(screen.getAllByTestId('timeline-extent')).toHaveLength(2);
    expect(screen.queryAllByTestId('timeline-period')).toHaveLength(0);
  });

  it('shows the honest empty state and zero segments when no extents are supplied', () => {
    render(<TimelineBar extents={[]} />);
    expect(screen.getByTestId('timeline-empty')).toBeInTheDocument();
    expect(screen.queryAllByTestId('timeline-extent')).toHaveLength(0);
    expect(screen.queryAllByTestId('timeline-period')).toHaveLength(0);
  });

  it('does not fabricate segments from periods alone beyond the period markers', () => {
    render(<TimelineBar extents={[]} periods={PERIODS} />);
    expect(screen.queryAllByTestId('timeline-extent')).toHaveLength(0);
    expect(screen.getAllByTestId('timeline-period')).toHaveLength(2);
  });
});

/* --------------------------- toolbar + AOI smoke ------------------------- */

describe('Atlas2 AtlasToolbar / AoiTools smoke', () => {
  it('toolbar renders and routes a select tool click', () => {
    const onTool = vi.fn();
    render(
      <AtlasToolbar
        query=""
        onQueryChange={vi.fn()}
        coordText=""
        onCoordTextChange={vi.fn()}
        basemaps={[{ id: 'base-street', label: 'Street', provider: 'OSM', status: 'operational' }]}
        activeBasemapId="base-street"
        onBasemapChange={vi.fn()}
        activeTool="select"
        onToolChange={onTool}
      />,
    );
    expect(screen.getByTestId('atlas-toolbar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(onTool).toHaveBeenCalledWith('select');
  });

  it('coordinate search parses and submits valid lat,lng', () => {
    const onCoord = vi.fn();
    render(
      <AtlasToolbar
        query=""
        onQueryChange={vi.fn()}
        coordText="30.0444, 31.2357"
        onCoordTextChange={vi.fn()}
        onCoordinateSubmit={onCoord}
        basemaps={[]}
        activeBasemapId=""
        onBasemapChange={vi.fn()}
        activeTool="select"
        onToolChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Go to coordinates' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go to point' }));
    expect(onCoord).toHaveBeenCalledTimes(1);
    expect(onCoord.mock.calls[0][0]).toMatchObject({ ok: true, value: { lat: 30.0444, lng: 31.2357 } });
  });

  it('AOI tools render modes, hint and fire mode changes', () => {
    const onMode = vi.fn();
    render(<AoiTools mode="select" onModeChange={onMode} />);
    expect(screen.getByTestId('aoi-tools')).toBeInTheDocument();
    expect(screen.getByTestId('aoi-hint').textContent).toContain('Click a feature');
    fireEvent.click(screen.getByRole('button', { name: 'Measure distance' }));
    expect(onMode).toHaveBeenCalledWith('measure-distance');
  });
});

/* -------------------------------- LeftPanel ------------------------------ */

describe('Atlas2 LeftPanel composition', () => {
  const noop = () => {};
  const baseProps = {
    catalogueQuery: '',
    onCatalogueQueryChange: noop,
    categories: ['basemap', 'sensors', 'air'],
    activeCategory: '',
    onCategoryChange: noop,
    basemaps: [{ id: 'base-street', label: 'Street', provider: 'OSM', status: 'operational' as const }],
    activeBasemapId: 'base-street',
    onBasemapChange: noop,
    catalogueLayers: GROUPS.flatMap((g) => g.layers),
    onToggleLayer: noop,
    groups: GROUPS,
    onOpacityChange: noop,
    onReorderLayer: noop,
    savedMaps: [{ id: 'm1', label: 'Cairo overview', kind: 'map' as const, updatedAt: '2026-12-30T00:00:00Z' }],
    investigations: [{ id: 'i1', label: 'Cairo PM2.5 episode', kind: 'investigation' as const, status: 'open' }],
    bookmarks: [{ id: 'b1', label: 'Field 1', kind: 'bookmark' as const }],
  };

  it('renders the catalogue tab by default with basemap and data layers', () => {
    render(<LeftPanel {...baseProps} />);
    expect(screen.getByTestId('atlas-left-panel')).toBeInTheDocument();
    expect(screen.getByText('Street')).toBeInTheDocument();
    expect(screen.getAllByText('Physical sensors').length).toBeGreaterThan(0);
  });

  it('switches to the layer manager and saved lists via tabs', () => {
    render(<LeftPanel {...baseProps} />);

    fireEvent.click(screen.getByRole('button', { name: /^Layers/ }));
    expect(screen.getByTestId('layer-tree')).toBeInTheDocument();
    expect(screen.getByText('Data layers')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Saved/ }));
    expect(screen.getByText('Cairo overview')).toBeInTheDocument();
    expect(screen.getByText('Cairo PM2.5 episode')).toBeInTheDocument();
    expect(screen.getByText('Field 1')).toBeInTheDocument();
  });
});

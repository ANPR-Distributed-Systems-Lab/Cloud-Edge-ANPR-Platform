import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  output,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { formatDate } from '@angular/common';
import * as L from 'leaflet';
import {
  DetectionResponse,
  GeoPoint,
  RadialAnalysisResponse,
  TrackSegment,
} from '../../../../api/generated/operations';
import { APP_LOCALE } from '../../../../core/locale';
import { createDetectionMap, detectionPin } from '../../../../shared/detections/detection-map';
import { RadialArea } from '../radial-form/radial-form';

/** Closest zoom when a detection is picked in the list. */
const PIN_ZOOM = 16;

/** Passes take these colours in turn: .route-0 to .route-4 in detection-map.scss. */
export const ROUTE_COLORS = 5;

const DAY_AND_TIME = 'd MMM y, HH:mm';

/** When the device passed: "6 Dec 2026, 15:02 – 15:41", with the end date only on another day. */
export function passTime(segment: TrackSegment): string {
  const start = segment.points[0].recordedAt;
  const end = segment.points[segment.points.length - 1].recordedAt;
  const from = formatDate(start, DAY_AND_TIME, APP_LOCALE);
  if (end === start) {
    return from;
  }
  const sameDay =
    formatDate(start, 'y-MM-dd', APP_LOCALE) === formatDate(end, 'y-MM-dd', APP_LOCALE);
  return `${from} – ${formatDate(end, sameDay ? 'HH:mm' : DAY_AND_TIME, APP_LOCALE)}`;
}

/** A pass of the route and its parts inside the circle: more than one if it left and came back. */
export interface Pass {
  segment: TrackSegment;
  parts: GeoPoint[][];
}

/**
 * The passes of all devices cut to the circle, in the order of their colours. The API sends the
 * route of a circle 100 m wider, so that the line can end on the edge; a pass seen only in this
 * margin went past the circle and is left out.
 */
export function passesInside(result: RadialAnalysisResponse): Pass[] {
  return result.tracks
    .flatMap((track) => track.segments)
    .map((segment) => ({
      segment,
      parts: insideCircle(
        segment.points.map((point) => point.position),
        result.center,
        result.radiusMeters,
      ),
    }))
    .filter((pass) => pass.parts.length > 0);
}

/** Metres in a degree of latitude, on the 6371 km sphere (L.CRS.Earth.R) Leaflet draws on. */
const METRES_PER_DEGREE = (Math.PI / 180) * 6_371_000;

/**
 * The parts of a line inside the circle, each ending on its edge where the line crosses it.
 * Flat metres around the centre: at 50 km a few metres off, less than the width of the line.
 */
export function insideCircle(
  points: GeoPoint[],
  center: GeoPoint,
  radiusMeters: number,
): GeoPoint[][] {
  const lonScale = Math.cos((center.lat * Math.PI) / 180);
  const toMetres = (point: GeoPoint) => ({
    x: (point.lon - center.lon) * lonScale * METRES_PER_DEGREE,
    y: (point.lat - center.lat) * METRES_PER_DEGREE,
  });
  if (points.length === 1) {
    const { x, y } = toMetres(points[0]);
    return Math.hypot(x, y) <= radiusMeters ? [[points[0]]] : [];
  }
  const parts: GeoPoint[][] = [];
  let open: GeoPoint[] | null = null;
  for (let i = 1; i < points.length; i++) {
    const [from, to] = [points[i - 1], points[i]];
    const inside = insideShare(toMetres(from), toMetres(to), radiusMeters);
    if (inside === null) {
      open = null;
      continue;
    }
    // A point of the data stays as it is; only a crossing of the edge is computed.
    const at = (share: number): GeoPoint => {
      if (share === 0 || share === 1) {
        return share === 0 ? from : to;
      }
      return {
        lat: from.lat + (to.lat - from.lat) * share,
        lon: from.lon + (to.lon - from.lon) * share,
      };
    };
    if (open !== null && inside.start === 0) {
      open.push(at(inside.end));
    } else {
      open = [at(inside.start), at(inside.end)];
      parts.push(open);
    }
  }
  return parts;
}

/**
 * Which share of the line from a to b (0 at a, 1 at b) lies inside the circle, or null when none.
 * Solves |a + share * (b - a)| = radius.
 */
function insideShare(
  a: { x: number; y: number },
  b: { x: number; y: number },
  radius: number,
): { start: number; end: number } | null {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const qa = dx * dx + dy * dy;
  const qb = 2 * (a.x * dx + a.y * dy);
  const qc = a.x * a.x + a.y * a.y - radius * radius;
  if (qa === 0) {
    return qc <= 0 ? { start: 0, end: 1 } : null;
  }
  const discriminant = qb * qb - 4 * qa * qc;
  if (discriminant <= 0) {
    return null;
  }
  const start = Math.max(0, (-qb - Math.sqrt(discriminant)) / (2 * qa));
  const end = Math.min(1, (-qb + Math.sqrt(discriminant)) / (2 * qa));
  return start < end ? { start, end } : null;
}

/** Five decimals of a degree: about a metre. */
function round(degrees: number): number {
  return Number(degrees.toFixed(5));
}

/**
 * Map of View 2: the circle of the form, the route of the device and the detections inside the
 * circle. The list next to it holds the same detections, so nothing is reachable only on the map.
 */
@Component({
  selector: 'app-radial-map',
  templateUrl: './radial-map.html',
  styleUrl: '../../../../shared/detections/detection-map.scss',
  host: { class: 'detection-map' },
  // Leaflet builds the map elements outside the template (see detection-map.scss).
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RadialMap {
  /** The circle in the form, shown also before it is analyzed. */
  readonly area = input<RadialArea | null>(null);
  readonly result = input<RadialAnalysisResponse | null>(null);
  /** A detection picked in the list: the map moves to its pin and opens it. */
  readonly selected = input<DetectionResponse | null>(null);
  /** The detection whose details were asked for in its popup. */
  readonly details = output<DetectionResponse>();
  /** The point double-clicked on the map. */
  readonly picked = output<GeoPoint>();

  private readonly container = viewChild.required<ElementRef<HTMLElement>>('map');

  private readonly circle = L.layerGroup();
  // Everything drawn for a result, removed together when the next one comes.
  private readonly drawing = L.layerGroup();
  private readonly pinsById = new Map<string, L.CircleMarker>();
  private map: L.Map | undefined;

  constructor() {
    // The map needs its element in the page, which exists only after the first render.
    afterNextRender(() => {
      this.map = createDetectionMap(this.container().nativeElement)
        .addLayer(this.circle)
        .addLayer(this.drawing)
        // A single click only closes a popup; choosing the point takes a double click.
        .on('dblclick', (event) => {
          // After a trip around the world Leaflet counts past 180 degrees; wrap() brings it back.
          const { lat, lng } = event.latlng.wrap();
          this.picked.emit({ lat: round(lat), lon: round(lng) });
        });
      // Only on this map: here a double click chooses the point.
      this.map.doubleClickZoom.disable();
    });
    inject(DestroyRef).onDestroy(() => this.map?.remove());

    // After the render: the list of a result takes some of the width, and only then is the
    // new size of the map known.
    afterRenderEffect(() => this.draw(this.result()));
    effect(() => this.drawCircle(this.area()));
    effect(() => this.show(this.selected()));
  }

  private drawCircle(area: RadialArea | null): void {
    this.circle.clearLayers();
    if (area === null) {
      return;
    }
    const center = L.latLng(area.lat, area.lon);
    this.circle.addLayer(
      L.circle(center, { radius: area.radiusMeters, className: 'area', interactive: false }),
    );
    // Decoration only: an empty picture over the circle, drawn and turned by the stylesheet.
    const radar = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.circle.addLayer(
      L.svgOverlay(radar, center.toBounds(area.radiusMeters * 2), { className: 'radar' }),
    );
  }

  private draw(result: RadialAnalysisResponse | null): void {
    this.map?.invalidateSize();
    this.drawing.clearLayers();
    this.pinsById.clear();
    if (result === null) {
      return;
    }
    // One line per pass, so that two passes are not joined across the map.
    passesInside(result).forEach((pass, index) => {
      const color = `route-${index % ROUTE_COLORS}`;
      for (const part of pass.parts) {
        const points = part.map((point): L.LatLngTuple => [point.lat, point.lon]);
        // A part with a single point has no line, so it is drawn as a dot to stay visible.
        const layer =
          points.length > 1
            ? L.polyline(points, { className: `route ${color}` })
            : L.circleMarker(points[0], { className: `route-dot ${color}`, radius: 3 });
        // A double click on the line still reaches the map and chooses the point.
        this.drawing.addLayer(layer.bindTooltip(passTime(pass.segment), { sticky: true }));
      }
    });
    for (const detection of result.detections) {
      const pin = detectionPin(detection, (picked) => this.details.emit(picked));
      this.drawing.addLayer(pin);
      this.pinsById.set(detection.detectionId, pin);
    }
    const center = L.latLng(result.center.lat, result.center.lon);
    // The circle, not the route: the route of a few days can be a whole city long.
    this.map?.fitBounds(center.toBounds(result.radiusMeters * 2));
  }

  private show(detection: DetectionResponse | null): void {
    const pin = detection === null ? undefined : this.pinsById.get(detection.detectionId);
    if (pin === undefined || this.map === undefined) {
      return;
    }
    this.map.setView(pin.getLatLng(), Math.max(this.map.getZoom(), PIN_ZOOM));
    pin.openPopup();
  }
}

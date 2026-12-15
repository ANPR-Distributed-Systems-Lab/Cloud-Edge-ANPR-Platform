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
  /** The point clicked on the map. */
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
        .on('click', (event) => {
          // After a trip around the world Leaflet counts past 180 degrees; wrap() brings it back.
          const { lat, lng } = event.latlng.wrap();
          this.picked.emit({ lat: round(lat), lon: round(lng) });
        });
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
    // Counted over all devices (more than one after a replacement), as the list under the map.
    let pass = 0;
    for (const track of result.tracks) {
      // One line per pass through the circle, so that two passes are not joined across the map.
      for (const segment of track.segments) {
        const color = `route-${pass++ % ROUTE_COLORS}`;
        const points = segment.points.map((point): L.LatLngTuple => [
          point.position.lat,
          point.position.lon,
        ]);
        // A pass with a single point has no line, so it is drawn as a dot to stay visible.
        const layer =
          points.length > 1
            ? L.polyline(points, { className: `route ${color}` })
            : L.circleMarker(points[0], { className: `route-dot ${color}`, radius: 3 });
        // A click on the line still reaches the map and chooses the point.
        this.drawing.addLayer(layer.bindTooltip(passTime(segment), { sticky: true }));
      }
    }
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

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
import * as L from 'leaflet';
import {
  DetectionResponse,
  GeoPoint,
  RadialAnalysisResponse,
} from '../../../../api/generated/operations';
import { createDetectionMap, detectionPin } from '../../../../shared/detections/detection-map';
import { RadialArea } from '../radial-form/radial-form';

/** Closest zoom when a detection is picked in the list. */
const PIN_ZOOM = 16;

/** Five decimals of a degree: about a metre. */
function round(degrees: number): number {
  return Number(degrees.toFixed(5));
}

/**
 * Map of View 2: the circle chosen in the form (dashed), the analyzed circle, the route of the device and the detections inside the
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
  /** The circle in the form, shown before it is analyzed. */
  readonly area = input<RadialArea | null>(null);
  readonly result = input<RadialAnalysisResponse | null>(null);
  /** A detection picked in the list: the map moves to its pin and opens it. */
  readonly selected = input<DetectionResponse | null>(null);
  /** The detection whose details were asked for in its popup. */
  readonly details = output<DetectionResponse>();
  /** The point clicked on the map. */
  readonly picked = output<GeoPoint>();

  private readonly container = viewChild.required<ElementRef<HTMLElement>>('map');

  private readonly choice = L.layerGroup();
  // Everything drawn for a result, removed together when the next one comes.
  private readonly drawing = L.layerGroup();
  private readonly pinsById = new Map<string, L.CircleMarker>();
  private map: L.Map | undefined;

  constructor() {
    // The map needs its element in the page, which exists only after the first render.
    afterNextRender(() => {
      this.map = createDetectionMap(this.container().nativeElement)
        .addLayer(this.drawing)
        .addLayer(this.choice)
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
    effect(() => this.drawChoice(this.area()));
    effect(() => this.show(this.selected()));
  }

  private drawChoice(area: RadialArea | null): void {
    this.choice.clearLayers();
    if (area !== null) {
      this.choice.addLayer(
        L.circle([area.lat, area.lon], {
          radius: area.radiusMeters,
          className: 'choice',
          interactive: false,
        }),
      );
    }
  }

  private draw(result: RadialAnalysisResponse | null): void {
    this.map?.invalidateSize();
    this.drawing.clearLayers();
    this.pinsById.clear();
    if (result === null) {
      return;
    }
    const center = L.latLng(result.center.lat, result.center.lon);
    this.drawing.addLayer(
      L.circle(center, { radius: result.radiusMeters, className: 'area', interactive: false }),
    );
    // Usually one route; more when the device was replaced within the time range.
    for (const track of result.tracks) {
      const points = track.points.map((point): L.LatLngTuple => [
        point.position.lat,
        point.position.lon,
      ]);
      this.drawing.addLayer(L.polyline(points, { className: 'route', interactive: false }));
    }
    for (const detection of result.detections) {
      const pin = detectionPin(detection, (picked) => this.details.emit(picked));
      this.drawing.addLayer(pin);
      this.pinsById.set(detection.detectionId, pin);
    }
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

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
import { DetectionResponse } from '../../../../api/generated/operations';
import { createDetectionMap, detectionPin } from '../../../../shared/detections/detection-map';

/** Closest zoom when the map moves to the results or to one picked in the list. */
const PIN_ZOOM = 16;

/** Free space in pixels between the outermost pins and the edge of the map. */
const PIN_PADDING: L.PointTuple = [30, 30];

/**
 * Map of View 1: a pin for each detection of the shown page. The list next to it holds the same
 * detections, so nothing is reachable only on the map.
 */
@Component({
  selector: 'app-search-map',
  templateUrl: './search-map.html',
  styleUrl: '../../../../shared/detections/detection-map.scss',
  host: { class: 'detection-map' },
  // Leaflet builds the map elements outside the template (see detection-map.scss).
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchMap {
  readonly detections = input.required<DetectionResponse[]>();
  /** A detection picked in the list: the map moves to its pin and opens it. */
  readonly selected = input<DetectionResponse | null>(null);
  /** The detection whose details were asked for in its popup. */
  readonly details = output<DetectionResponse>();

  private readonly container = viewChild.required<ElementRef<HTMLElement>>('map');

  private readonly pins = L.layerGroup();
  private readonly pinsById = new Map<string, L.CircleMarker>();
  private map: L.Map | undefined;

  constructor() {
    // The map needs its element in the page, which exists only after the first render.
    afterNextRender(() => {
      this.map = createDetectionMap(this.container().nativeElement).addLayer(this.pins);
    });
    inject(DestroyRef).onDestroy(() => this.map?.remove());

    // After the render: the list takes some of the width, and only then is the new size of the
    // map known.
    afterRenderEffect(() => this.draw(this.detections()));
    effect(() => this.show(this.selected()));
  }

  private draw(detections: DetectionResponse[]): void {
    this.map?.invalidateSize();
    this.pins.clearLayers();
    this.pinsById.clear();
    for (const detection of detections) {
      const pin = detectionPin(detection, (picked) => this.details.emit(picked));
      this.pins.addLayer(pin);
      this.pinsById.set(detection.detectionId, pin);
    }
    if (detections.length > 0) {
      const points = detections.map(({ position }): L.LatLngTuple => [position.lat, position.lon]);
      this.map?.fitBounds(L.latLngBounds(points), { padding: PIN_PADDING, maxZoom: PIN_ZOOM });
    }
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

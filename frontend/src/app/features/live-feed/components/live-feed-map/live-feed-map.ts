import {
  afterNextRender,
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
import { DetectionResponse, DeviceLiveState } from '../../../../api/generated/operations';

// A constant until the tile URL is part of the runtime config (public/config.json).
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Closest zoom of the first fit, so a short route is not shown at street level. */
const DEVICE_ZOOM = 15;

/**
 * Map of View 3: the route of the device, where it is now and where the shown detections were
 * made. The list next to it holds the same detections, so nothing is reachable only on the map.
 */

@Component({
  selector: 'app-live-feed-map',
  templateUrl: './live-feed-map.html',
  styleUrl: './live-feed-map.scss',
  // Leaflet builds the map elements itself, outside the Angular template, so emulated style
  // encapsulation would never reach them. Every rule in the stylesheet starts with the host
  // selector instead.
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LiveFeedMap {
  readonly device = input<DeviceLiveState | null>(null);
  readonly detections = input<DetectionResponse[]>([]);
  /** A detection picked in the list: the map moves to its pin and opens it. */
  readonly selected = input<DetectionResponse | null>(null);
  /** Length of the route, in minutes, for the header over the map. */
  readonly windowMinutes = input.required<number>();
  /** The detection whose details were asked for in its popup. */
  readonly details = output<DetectionResponse>();

  private readonly container = viewChild.required<ElementRef<HTMLElement>>('map');

  // Layers exist before the map does, so the inputs can be drawn whenever they change.
  private readonly route = L.polyline([], { className: 'route', interactive: false });
  private readonly vehicle = L.circleMarker([0, 0], {
    className: 'vehicle',
    radius: 8,
  }).bindTooltip(
    () => `Device, last seen ${new Date(this.device()?.lastSeenAt ?? '').toLocaleTimeString()}`,
  );
  private readonly pins = L.layerGroup();
  // Pins by detection id: a poll adds only the new ones, so an open popup stays open.
  private readonly pinsById = new Map<string, L.CircleMarker>();

  private map: L.Map | undefined;
  // The view is fitted to the data once; after that it stays where the user moved it.
  private fitted = false;

  constructor() {
    // The map needs its element in the page, which exists only after the first render.
    afterNextRender(() => {
      this.map = L.map(this.container().nativeElement)
        .setView([52.23, 21.01], 12)
        .addLayer(L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }))
        .addLayer(this.route)
        .addLayer(this.pins)
        .addControl(L.control.scale({ imperial: false }));
      // The effects ran before the map existed and could not place the vehicle on it.
      this.drawDevice(this.device());
    });

    inject(DestroyRef).onDestroy(() => this.map?.remove());

    effect(() => this.drawDevice(this.device()));
    effect(() => this.drawDetections(this.detections()));
    effect(() => this.show(this.selected()));
  }

  private drawDevice(device: DeviceLiveState | null): void {
    if (device === null) {
      this.route.setLatLngs([]);
      this.vehicle.remove();
      return;
    }
    this.route.setLatLngs(device.track.map((point) => [point.position.lat, point.position.lon]));
    this.vehicle.setLatLng([device.lastPosition.lat, device.lastPosition.lon]);
    if (this.map !== undefined && !this.map.hasLayer(this.vehicle)) {
      this.vehicle.addTo(this.map);
    }
    this.fitOnce();
  }

  private drawDetections(detections: DetectionResponse[]): void {
    const shown = new Set(detections.map((detection) => detection.detectionId));
    for (const [id, pin] of this.pinsById) {
      if (!shown.has(id)) {
        pin.remove();
        this.pinsById.delete(id);
      }
    }
    // Oldest first, so the newest pins are drawn on top.
    for (const detection of [...detections].reverse()) {
      if (this.pinsById.has(detection.detectionId)) {
        continue;
      }
      const wanted = detection.alertId != null;
      const pin = L.circleMarker([detection.position.lat, detection.position.lon], {
        className: wanted ? 'pin wanted' : 'pin',
        radius: wanted ? 7 : 5,
      })
        .bindTooltip(detection.plate)
        .bindPopup(() => this.popup(detection))
        .addTo(this.pins);
      this.pinsById.set(detection.detectionId, pin);
    }
    this.fitOnce();
  }

  private show(detection: DetectionResponse | null): void {
    const pin = detection === null ? undefined : this.pinsById.get(detection.detectionId);
    if (pin === undefined || this.map === undefined) {
      return;
    }
    this.map.setView(pin.getLatLng(), Math.max(this.map.getZoom(), DEVICE_ZOOM + 1));
    pin.openPopup();
  }

  /** Content of a pin's popup, built from DOM nodes so no text from the API is read as HTML. */
  private popup(detection: DetectionResponse): HTMLElement {
    const content = document.createElement('div');
    const plate = content.appendChild(document.createElement('strong'));
    plate.textContent = detection.plate;
    if (detection.alertId != null) {
      const badge = content.appendChild(document.createElement('span'));
      badge.className = 'badge';
      badge.textContent = 'Wanted';
    }
    const time = content.appendChild(document.createElement('p'));
    time.textContent = new Date(detection.detectedAt).toLocaleString();
    const links = content.appendChild(document.createElement('div'));
    links.className = 'links';
    if (detection.imageUrl) {
      const photo = links.appendChild(document.createElement('a'));
      photo.className = 'text-link';
      photo.href = detection.imageUrl;
      photo.target = '_blank';
      photo.rel = 'noopener noreferrer';
      photo.textContent = 'View photo';
    }
    const details = links.appendChild(document.createElement('button'));
    details.type = 'button';
    details.className = 'text-link';
    details.textContent = 'Details';
    details.addEventListener('click', () => this.details.emit(detection));
    return content;
  }

  /** The first time there is anything to show, fits the view to the route, device and pins. */
  private fitOnce(): void {
    const device = this.device();
    const points: L.LatLngTuple[] = [
      ...(device?.track ?? []).map((point): L.LatLngTuple => [
        point.position.lat,
        point.position.lon,
      ]),
      ...(device === null
        ? []
        : [[device.lastPosition.lat, device.lastPosition.lon] as L.LatLngTuple]),
      ...this.detections().map((d): L.LatLngTuple => [d.position.lat, d.position.lon]),
    ];
    if (this.fitted || this.map === undefined || points.length === 0) {
      return;
    }
    this.fitted = true;
    this.map.fitBounds(L.latLngBounds(points), { padding: [32, 32], maxZoom: DEVICE_ZOOM });
  }
}

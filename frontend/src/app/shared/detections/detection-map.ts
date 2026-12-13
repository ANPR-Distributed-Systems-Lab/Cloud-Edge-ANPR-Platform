import * as L from 'leaflet';
import { DetectionResponse } from '../../api/generated/operations';

// A constant until the tile URL is part of the runtime config (public/config.json).
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Where a map starts before it has any data: the centre of Gliwice. */
const START: L.LatLngTuple = [50.2945, 18.6714];
const START_ZOOM = 13;

/**
 * A map with the OpenStreetMap tiles and a scale, for every view that shows detections. The host
 * of the component needs the class detection-map and the stylesheet detection-map.scss.
 */
export function createDetectionMap(element: HTMLElement): L.Map {
  return L.map(element)
    .setView(START, START_ZOOM)
    .addLayer(L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }))
    .addControl(L.control.scale({ imperial: false }));
}

/** The pin of a detection, with its popup; onDetails runs when Details is clicked there. */
export function detectionPin(
  detection: DetectionResponse,
  onDetails: (detection: DetectionResponse) => void,
): L.CircleMarker {
  const wanted = detection.alertId != null;
  return L.circleMarker([detection.position.lat, detection.position.lon], {
    className: wanted ? 'pin wanted' : 'pin',
    radius: wanted ? 7 : 5,
  })
    .bindTooltip(detection.plate)
    .bindPopup(() => popup(detection, onDetails));
}

/** Content of a pin's popup, built from DOM nodes so no text from the API is read as HTML. */
function popup(
  detection: DetectionResponse,
  onDetails: (detection: DetectionResponse) => void,
): HTMLElement {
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
  details.addEventListener('click', () => onDetails(detection));
  return content;
}

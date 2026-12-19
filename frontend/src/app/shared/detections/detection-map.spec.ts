import { createDetectionMap } from './detection-map';

describe('createDetectionMap', () => {
  it('credits OpenStreetMap only, without the Leaflet label and flag', () => {
    const element = document.createElement('div');
    const map = createDetectionMap(element);

    const attribution = element.querySelector('.leaflet-control-attribution');
    expect(attribution?.textContent?.trim()).toBe('© OpenStreetMap contributors');
    expect(attribution?.querySelector('svg')).toBeNull();

    map.remove();
  });
});

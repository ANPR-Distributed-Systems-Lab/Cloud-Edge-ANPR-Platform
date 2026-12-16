import { DatePipe } from '@angular/common';
import { LOCALE_ID } from '@angular/core';
import { appConfig } from '../app.config';
import { APP_LOCALE } from './locale';

describe('APP_LOCALE', () => {
  it('writes the time of an afternoon with the 24-hour clock', () => {
    const dates = new DatePipe(APP_LOCALE);
    // Local time, so the result does not depend on the time zone of the machine.
    const evening = new Date(2026, 11, 14, 20, 55, 56);

    expect(dates.transform(evening, 'medium')).toBe('14 Dec 2026, 20:55:56');
    expect(dates.transform(evening, 'mediumTime')).toBe('20:55:56');
  });

  it('is the locale of the application', () => {
    expect(appConfig.providers).toContainEqual({ provide: LOCALE_ID, useValue: APP_LOCALE });
  });
});

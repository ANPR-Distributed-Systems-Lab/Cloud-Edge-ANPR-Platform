import { registerLocaleData } from '@angular/common';
import localeEnGb from '@angular/common/locales/en-GB';

/** English with the 24-hour clock and the day before the month, in every view. */
export const APP_LOCALE = 'en-GB';

registerLocaleData(localeEnGb);

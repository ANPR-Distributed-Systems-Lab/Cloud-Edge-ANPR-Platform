import { addDays, addMonths, monthWeeks, parseInputValue, toInputValue } from './calendar';

describe('calendar', () => {
  it('counts days over the end of a year and over both changes of the clock', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(addDays('2026-10-26', -1)).toBe('2026-10-25');
  });

  it('keeps the day in another month, or takes its last one', () => {
    expect(addMonths('2026-12-18', 1)).toBe('2027-01-18');
    expect(addMonths('2027-01-18', -1)).toBe('2026-12-18');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
  });

  it.each([
    ['2026-12', '2026-11-30', '2027-01-10'],
    ['2026-11', '2026-10-26', '2026-12-06'],
    // Starts on a Monday.
    ['2026-06', '2026-06-01', '2026-07-12'],
  ])('shows six weeks of %s from Monday', (month, first, last) => {
    const weeks = monthWeeks(month);
    expect(weeks.map((week) => week.length)).toEqual([7, 7, 7, 7, 7, 7]);
    expect(weeks[0][0]).toBe(first);
    expect(weeks[5][6]).toBe(last);
  });

  it('reads and writes the local time of a field', () => {
    expect(toInputValue(new Date(2026, 11, 18, 21, 9))).toBe('2026-12-18T21:09');
    expect(parseInputValue('2026-12-18T21:09')).toEqual({ day: '2026-12-18', hour: 21, minute: 9 });
    expect(parseInputValue('')).toBeNull();
  });
});

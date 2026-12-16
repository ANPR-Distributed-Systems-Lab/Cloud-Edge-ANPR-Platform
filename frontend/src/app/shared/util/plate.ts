const PLATE_PATTERN = /^[A-Z0-9]{2,10}$/;

/** People write "sg 810aj"; the API takes SG810AJ. */
export function normalizePlate(plate: string): string {
  return plate.replace(/\s/g, '').toUpperCase();
}

/** Whether the API takes the plate, once it is normalized. */
export function isPlate(plate: string): boolean {
  return PLATE_PATTERN.test(normalizePlate(plate));
}

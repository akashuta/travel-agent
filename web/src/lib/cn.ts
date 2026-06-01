type ClassValue = string | false | null | undefined;

export const cn = (...values: ClassValue[]): string =>
  values.filter((v): v is string => typeof v === 'string' && v.length > 0).join(' ');

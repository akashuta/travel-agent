export type BookingForm = {
  employeeSlackId: string;
  departureCity: string;
  destination: string;
  dateFrom: string;
  passportCountry: string;
  baggageOutbound: string;
};

export type FormErrors = Partial<Record<keyof BookingForm, string>>;

const todayIso = (): string => new Date().toISOString().slice(0, 10);

export const validateNewBooking = (form: BookingForm): FormErrors => {
  const required: (keyof BookingForm)[] = [
    'employeeSlackId',
    'departureCity',
    'destination',
    'dateFrom',
    'passportCountry',
  ];
  const missing = required.reduce<FormErrors>(
    (acc, k) => (form[k].trim() === '' ? { ...acc, [k]: 'Required' } : acc),
    {},
  );
  const sameRoute =
    form.departureCity.trim() !== '' &&
    form.departureCity.trim().toLowerCase() === form.destination.trim().toLowerCase()
      ? { destination: 'Destination must differ from departure' }
      : {};
  const pastDate =
    form.dateFrom !== '' && form.dateFrom < todayIso()
      ? { dateFrom: 'Date must be today or later' }
      : {};
  const badPassport =
    form.passportCountry !== '' && !/^[A-Z]{2}$/.test(form.passportCountry)
      ? { passportCountry: 'Use a 2-letter ISO code (e.g. GB)' }
      : {};
  return { ...missing, ...sameRoute, ...pastDate, ...badPassport };
};

export const isValidNewBooking = (form: BookingForm): boolean =>
  Object.keys(validateNewBooking(form)).length === 0;

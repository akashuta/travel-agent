const HHMM = /T(\d{2}:\d{2})/;

export const localHhmm = (iso: string | null | undefined): string | null => {
  if (!iso) return null;
  const m = HHMM.exec(iso);
  return m ? m[1] ?? null : null;
};

export const timeLabel = (
  departAt: string | null | undefined,
  arriveAt: string | null | undefined,
  departIata: string | null | undefined,
  arriveIata: string | null | undefined,
): string | null => {
  const dep = localHhmm(departAt);
  const arr = localHhmm(arriveAt);
  if (!dep || !arr) return null;
  const from = departIata ? `${dep} ${departIata}` : dep;
  const to = arriveIata ? `${arr} ${arriveIata}` : arr;
  return `${from} → ${to}`;
};

export const timesOnly = (
  departAt: string | null | undefined,
  arriveAt: string | null | undefined,
): string | null => {
  const dep = localHhmm(departAt);
  const arr = localHhmm(arriveAt);
  if (!dep || !arr) return null;
  return `${dep} → ${arr}`;
};

export const baggageLabel = (
  carryOnIncluded: boolean,
  checkedBagsIncluded: boolean,
): string =>
  checkedBagsIncluded ? 'Checked bag' : carryOnIncluded ? 'Carry-on' : 'No checked baggage';

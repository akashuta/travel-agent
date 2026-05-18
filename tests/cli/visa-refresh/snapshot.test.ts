import { describe, expect, it } from 'vitest';
import {
  cloneToScratch,
  listLiveTransitRules,
  listLiveVisaRules,
} from '../../../src/cli/visa-refresh/snapshot.js';
import { insertTransitRule, insertVisaRule } from '../../../src/db/visa-rules.js';
import { freshTempDb as fresh } from '../../db/helpers.js';

const seedVisa = (db: import('../../../src/db/connection.js').SqliteDatabase) => {
  insertVisaRule(db, {
    passportCountry: 'UA',
    destinationCountry: 'TR',
    requirement: 'visa_free',
    maxStayDays: 90,
    passportValidityMonths: 6,
    returnTicketRequired: false,
    onwardTravelRequired: false,
    source: 'wikipedia',
    sourceUrl: 'https://en.wikipedia.org/wiki/Visa_requirements_for_Ukrainian_citizens',
    notes: null,
  });
  insertVisaRule(db, {
    passportCountry: 'UA',
    destinationCountry: 'JP',
    requirement: 'visa_required',
    maxStayDays: null,
    passportValidityMonths: 6,
    returnTicketRequired: false,
    onwardTravelRequired: false,
    source: 'manual:U1',
    sourceUrl: null,
    verifiedByHuman: true,
    notes: 'coordinator-set',
  });
  insertTransitRule(db, {
    passportCountry: 'UA',
    transitCountry: 'DE',
    transitVisaRequired: false,
    airsideTransitAllowed: true,
    maxTransitHours: 24,
    source: 'wikipedia',
    sourceUrl: null,
    notes: null,
  });
};

describe('snapshot', () => {
  it('lists live visa and transit rows', () => {
    const { db } = fresh();
    seedVisa(db);
    const visa = listLiveVisaRules(db);
    const transit = listLiveTransitRules(db);
    expect(visa).toHaveLength(2);
    expect(transit).toHaveLength(1);
    expect(visa.map((r) => r.destination_country).sort()).toEqual(['JP', 'TR']);
  });

  it('cloneToScratch returns an isolated DB with the same rows', () => {
    const live = fresh();
    seedVisa(live.db);
    const scratch = cloneToScratch(live.db);
    expect(listLiveVisaRules(scratch)).toEqual(listLiveVisaRules(live.db));
    expect(listLiveTransitRules(scratch)).toEqual(listLiveTransitRules(live.db));
    scratch.prepare('DELETE FROM visa_rules').run();
    expect(listLiveVisaRules(scratch)).toHaveLength(0);
    expect(listLiveVisaRules(live.db)).toHaveLength(2);
    scratch.close();
  });
});

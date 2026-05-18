import type { SqliteDatabase } from './connection.js';

const UPDATE_SQL = `
  UPDATE visa_rules
     SET verified_by_human = 1,
         source = @source,
         last_verified_at = @last_verified_at
   WHERE passport_country = @passport_country
     AND destination_country = @destination_country
`;

export const markVisaRuleVerified = (
  db: SqliteDatabase,
  passportCountry: string,
  destinationCountry: string,
  slackUserId: string,
  now: Date,
): void => {
  const info = db.prepare(UPDATE_SQL).run({
    passport_country: passportCountry,
    destination_country: destinationCountry,
    source: `manual:${slackUserId}`,
    last_verified_at: now.toISOString(),
  });
  if (info.changes === 0) {
    throw new Error(
      `visa rule not found for ${passportCountry}->${destinationCountry}`,
    );
  }
};

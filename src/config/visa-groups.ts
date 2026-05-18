import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { VisaRequirementSchema } from '../db/visa-rules.js';

const Iso2 = z.string().length(2).regex(/^[A-Z]{2}$/u);

export const GroupRuleSchema = z.object({
  requirement: VisaRequirementSchema,
  max_stay_days: z.number().int().positive().nullable(),
  notes: z.string().optional(),
});

export const VisaGroupSchema = z.object({
  members: z.array(Iso2).min(1),
  intra_rule: GroupRuleSchema,
});

export const VisaGroupsConfigSchema = z.object({
  groups: z.record(z.string().min(1), VisaGroupSchema),
});

export type GroupRule = z.infer<typeof GroupRuleSchema>;
export type VisaGroup = z.infer<typeof VisaGroupSchema>;
export type VisaGroupsConfig = z.infer<typeof VisaGroupsConfigSchema>;

const HERE = dirname(fileURLToPath(import.meta.url));

export const DEFAULT_VISA_GROUPS_PATH = resolve(HERE, './visa-groups.yaml');

export const loadVisaGroups = (
  path: string = DEFAULT_VISA_GROUPS_PATH,
): VisaGroupsConfig => {
  const raw = readFileSync(path, 'utf8');
  const parsed = parseYaml(raw) as unknown;
  return VisaGroupsConfigSchema.parse(parsed);
};

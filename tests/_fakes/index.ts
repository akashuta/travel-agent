import type { Ports } from '../../src/integrations/ports.js';
import { createSlackFake, type SlackFake } from './slack.js';
import { createDuffelFake, type DuffelFake } from './duffel.js';
import { createSheetsFake, type SheetsFake } from './sheets.js';
import { createGmailFake, type GmailFake } from './gmail.js';
import { createSherpaFake, type SherpaFake } from './sherpa.js';
import { createJobsFake, type JobsFake } from './jobs.js';
import { createLlmFake, type LlmFake } from './llm.js';

export { createSlackFake, createDuffelFake, createSheetsFake, createGmailFake };
export { createSherpaFake, createJobsFake, createLlmFake };
export type { SlackFake, DuffelFake, SheetsFake, GmailFake, SherpaFake, JobsFake, LlmFake };

export type PortsFake = Readonly<{
  slack: SlackFake;
  duffel: DuffelFake;
  sheets: SheetsFake;
  gmail: GmailFake;
  sherpa: SherpaFake;
  jobs: JobsFake;
  llm: LlmFake;
}> &
  Ports;

export const createPortsFake = (): PortsFake =>
  Object.freeze({
    slack: createSlackFake(),
    duffel: createDuffelFake(),
    sheets: createSheetsFake(),
    gmail: createGmailFake(),
    sherpa: createSherpaFake(),
    jobs: createJobsFake(),
    llm: createLlmFake(),
  });

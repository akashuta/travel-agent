import type { Processor } from 'bullmq';
import type { HandlerDeps, JobData } from '../types.js';
import { QUEUE, type QueueName } from '../queue-names.js';
import { makeEmployeeReminderHandler } from './employee-reminder.js';
import { makeEmployeeEscalationHandler } from './employee-escalation.js';
import { makeCoordinatorTimeoutHandler } from './coordinator-timeout.js';
import { makeReceiptReminderHandler } from './receipt-reminder.js';
import { makeReceiptEscalationHandler } from './receipt-escalation.js';
import { makeSheetSyncHandler } from './sheet-sync.js';
import { makeOfferRefreshHandler } from './offer-refresh.js';
import { makeVisaRefreshHandler } from './visa-refresh.js';

export type HandlerFactory = (deps: HandlerDeps) => Processor<JobData>;

export const HANDLER_FACTORIES: Readonly<Record<Exclude<QueueName, 'dead-letter'>, HandlerFactory>> =
  Object.freeze({
    [QUEUE.employeeReminder]: makeEmployeeReminderHandler,
    [QUEUE.employeeEscalation]: makeEmployeeEscalationHandler,
    [QUEUE.coordinatorTimeout]: makeCoordinatorTimeoutHandler,
    [QUEUE.receiptReminder]: makeReceiptReminderHandler,
    [QUEUE.receiptEscalation]: makeReceiptEscalationHandler,
    [QUEUE.sheetSync]: makeSheetSyncHandler,
    [QUEUE.offerRefresh]: makeOfferRefreshHandler,
    [QUEUE.visaRefresh]: makeVisaRefreshHandler,
  });

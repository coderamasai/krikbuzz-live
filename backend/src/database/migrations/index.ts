import { InitialDatabaseSetup1797811200000 } from './1797811200000-InitialDatabaseSetup.js';
import { CreateUsers1797829200000 } from './1797829200000-CreateUsers.js';
import { CreateMatches1797840000000 } from './1797840000000-CreateMatches.js';
import { AddDemoMatch1797843600000 } from './1797843600000-AddDemoMatch.js';
import { AddPredictions1797850800000 } from './1797850800000-AddPredictions.js';
import { AddFanChat1797858000000 } from './1797858000000-AddFanChat.js';
import { AddAiCommentary1797944400000 } from './1797944400000-AddAiCommentary.js';
import { AddInningsSummaries1797955200000 } from './1797955200000-AddInningsSummaries.js';
import { AddWicketAlerts1798156800000 } from './1798156800000-AddWicketAlerts.js';
import { AddWicketAlertDeliveries1798200000000 } from './1798200000000-AddWicketAlertDeliveries.js';

/** Every migration, oldest first. Listed by hand so that the build and Jest need no file globs. */
export const migrations = [
  InitialDatabaseSetup1797811200000,
  CreateUsers1797829200000,
  CreateMatches1797840000000,
  AddDemoMatch1797843600000,
  AddPredictions1797850800000,
  AddFanChat1797858000000,
  AddAiCommentary1797944400000,
  AddInningsSummaries1797955200000,
  AddWicketAlerts1798156800000,
  AddWicketAlertDeliveries1798200000000,
];

import { resource } from '../erp/api.ts';
import { parseMaster } from './master-api.ts';
import type { MasterKind } from './master-model.ts';

/// Creates a customer, supplier or product under a request key, like a posting:
/// repeated with the same body, it finds the first record instead of making a
/// second, and until its result is known it waits under Unconfirmed entries.
export const createMaster = async (kind:MasterKind, body:object & {requestId:string}) => parseMaster(kind,await resource('/'+kind,'POST',body));

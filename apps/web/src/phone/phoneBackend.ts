/**
 * The phone's on-device backend call, registered once at boot (`setPhoneModuleBackend` in offline/moduleAssets.ts
 * stores it here). A leaf module on purpose: importModule.ts reads it without pulling in the offline asset stack.
 */
import type { LocalCall } from '../local/PoolAssetStore';

let current: LocalCall | null = null;

export const getPhoneModuleCall = (): LocalCall | null => current;
export function storePhoneModuleCall(call: LocalCall | null): void { current = call; }

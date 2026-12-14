/**
 * The example pack's signature providers: none (docs/format-packs.md, "Pack extensions"). Without them signatures
 * count live games only and every viewer sees that one set. Read only through `@/lib/pack-extensions/signature-providers`.
 */
import type { PackSignatureProviders } from '@/lib/pack-extensions/types';

const exampleSignatureProviders: PackSignatureProviders = {};

export default exampleSignatureProviders;

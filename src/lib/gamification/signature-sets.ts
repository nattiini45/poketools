import type { SignaturePokemon, SignatureSets } from '@/types/signature';

/**
 * The signature set one viewer sees: the supplemented set when supplementary records count for them and the player has
 * one, the live set otherwise. The supplemented set never leaves the server: the result drops it.
 */
export function selectSignatureSet<T extends Partial<SignatureSets> & { signatures: SignaturePokemon[] }>(
  row: T,
  includeSupplement: boolean,
): Omit<T, 'supplemented_signatures'> {
  const { supplemented_signatures: supplemented, ...rest } = row;
  return { ...rest, signatures: includeSupplement && supplemented ? supplemented : row.signatures };
}

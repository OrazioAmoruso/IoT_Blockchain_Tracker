export interface HasherPort {
  sha256(bytes: Uint8Array): string;
}

export interface SignaturePort {
  sign(bytes: Uint8Array, privateSeedHex: string): string;
  verify(bytes: Uint8Array, signatureHex: string, publicKeyHex: string): boolean;
}

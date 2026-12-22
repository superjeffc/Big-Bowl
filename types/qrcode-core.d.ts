declare module 'qrcode/lib/core/qrcode' {
  export interface BitMatrix {
    size: number;
    data: Uint8Array;
    get(row: number, col: number): number;
  }

  export interface QRCodeData {
    modules: BitMatrix;
    version: number;
    errorCorrectionLevel: { bit: number };
    maskPattern: number;
  }

  export function create(
    text: string,
    options?: {
      errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
      version?: number;
      maskPattern?: number;
    }
  ): QRCodeData;
}

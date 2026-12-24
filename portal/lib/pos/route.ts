import { NextResponse } from 'next/server';
import { SaleError } from '@/lib/pos/sale';

export function posError(status: number, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export function saleFailure(error: unknown) {
  if (error instanceof SaleError) return posError(error.status, error.message, error.extra);
  console.error('[pos]', error instanceof Error ? error.message : error);
  return posError(500, 'The sale could not be completed. Try again. You will not be charged twice.');
}

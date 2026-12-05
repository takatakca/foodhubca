import { NextResponse } from 'next/server';
import { leadCorsHeaders } from '@/lib/foodhub/restaurant-leads';
import { receiveRestaurantLead } from './receive';

export const dynamic = 'force-dynamic';

export function POST(req: Request) {
  return receiveRestaurantLead(req, 'directory');
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: leadCorsHeaders(req.headers.get('origin')) });
}

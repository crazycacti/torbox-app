import { NextResponse } from 'next/server';

import { API_BASE, TORBOX_MANAGER_VERSION } from '@/components/constants';

const PLATFORM_HEALTH_CACHE_MS = 30000;

let cachedResult = null;
let cachedAt = 0;
let inFlight = null;

async function probePlatform() {
  try {
    const startTime = Date.now();
    const response = await fetch(API_BASE, {
      method: 'GET',
      headers: {
        'User-Agent': `TorBoxManager/${TORBOX_MANAGER_VERSION}`,
      },
      signal: AbortSignal.timeout(10000),
    });

    const responseTime = Date.now() - startTime;
    const data = await response.json().catch(() => ({}));

    if (response.ok && data.success === true) {
      return {
        status: 'healthy',
        message: data.detail || 'TorBox API is running',
        timestamp: new Date().toISOString(),
        responseTime,
      };
    }

    return {
      status: 'unhealthy',
      message: data.detail || `TorBox API responded with status ${response.status}`,
      timestamp: new Date().toISOString(),
      responseTime,
    };
  } catch (error) {
    return {
      status: 'unhealthy',
      message: error.message,
      timestamp: new Date().toISOString(),
      error: error.name,
    };
  }
}

export async function GET() {
  if (cachedResult && Date.now() - cachedAt < PLATFORM_HEALTH_CACHE_MS) {
    return NextResponse.json(cachedResult);
  }

  if (!inFlight) {
    inFlight = probePlatform()
      .then((result) => {
        if (result.status === 'healthy') {
          cachedResult = result;
          cachedAt = Date.now();
        } else {
          cachedResult = null;
        }
        return result;
      })
      .finally(() => {
        inFlight = null;
      });
  }

  return NextResponse.json(await inFlight);
}

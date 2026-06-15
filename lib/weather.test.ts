import { describe, it, expect } from 'vitest';
import { resolveClimate, OUTERWEAR_TEMP_C } from './weather';
import chicagoFixture from './__fixtures__/open-meteo-chicago.json';

// A fetchImpl that returns a recorded Open-Meteo response (the offline guard
// blocks real network, so the test injects its own fetch).
function fixtureFetch(body: unknown): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch;
}

// A fetchImpl that throws (network failure) — exercises the fail-soft path.
const throwingFetch = (async () => {
  throw new Error('offline: blocked fetch');
}) as unknown as typeof fetch;

describe('resolveClimate', () => {
  it('parses a recorded Open-Meteo response -> { zone, tempC, outerwearRequired }', async () => {
    const r = await resolveClimate('chicago_cold', fixtureFetch(chicagoFixture));
    expect(r.zone).toBe('chicago_cold');
    expect(r.tempC).toBeCloseTo(6.4, 3);
    expect(r.failSoft).toBe(false);
  });

  it('the TOGGLE is authoritative for the zone — temp only refines outerwear', async () => {
    // An unseasonably WARM Chicago day (28C) must NOT flip the zone to miami_warm.
    const warmChicago = { current: { temperature_2m: 28 } };
    const r = await resolveClimate('chicago_cold', fixtureFetch(warmChicago));
    expect(r.zone).toBe('chicago_cold'); // zone unchanged
    expect(r.outerwearRequired).toBe(false); // warm -> no outerwear
  });

  it('a cold reading sets outerwearRequired=true', async () => {
    const r = await resolveClimate('chicago_cold', fixtureFetch(chicagoFixture));
    // fixture is 6.4C, below the outerwear threshold.
    expect(chicagoFixture.current.temperature_2m).toBeLessThan(OUTERWEAR_TEMP_C);
    expect(r.outerwearRequired).toBe(true);
  });

  it('miami_warm + warm temp -> no outerwear', async () => {
    const warmMiami = { current: { temperature_2m: 30 } };
    const r = await resolveClimate('miami_warm', fixtureFetch(warmMiami));
    expect(r.zone).toBe('miami_warm');
    expect(r.outerwearRequired).toBe(false);
  });

  it('FAIL-SOFT: fetch throws -> never throws; defaults outerwearRequired=false + banner flag', async () => {
    const r = await resolveClimate('chicago_cold', throwingFetch);
    expect(r.zone).toBe('chicago_cold'); // toggle still authoritative
    expect(r.outerwearRequired).toBe(false); // safe default
    expect(r.tempC).toBeNull();
    expect(r.failSoft).toBe(true); // banner flag
  });

  it('FAIL-SOFT: non-OK HTTP status -> fail-soft default, never throws', async () => {
    const errFetch = (async () =>
      new Response('upstream error', { status: 503 })) as unknown as typeof fetch;
    const r = await resolveClimate('chicago_cold', errFetch);
    expect(r.failSoft).toBe(true);
    expect(r.outerwearRequired).toBe(false);
  });

  it('FAIL-SOFT: malformed JSON body -> fail-soft default, never throws', async () => {
    const badJson = (async () =>
      new Response('not json', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
    const r = await resolveClimate('miami_warm', badJson);
    expect(r.failSoft).toBe(true);
    expect(r.zone).toBe('miami_warm');
    expect(r.outerwearRequired).toBe(false);
  });

  it('calls the keyless Open-Meteo forecast URL with the zone coordinates', async () => {
    let calledUrl = '';
    const spyFetch = (async (input: RequestInfo | URL) => {
      calledUrl = typeof input === 'string' ? input : input.toString();
      return new Response(JSON.stringify(chicagoFixture), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    await resolveClimate('miami_warm', spyFetch);
    expect(calledUrl).toContain('api.open-meteo.com/v1/forecast');
    expect(calledUrl).toContain('latitude=25.76');
    expect(calledUrl).toContain('longitude=-80.19');
    expect(calledUrl).toContain('current=temperature_2m');
  });
});

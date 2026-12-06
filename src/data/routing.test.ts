import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LatLon, Route } from "@/core";

/** A route whose path starts at `lat`, so each test route gets its own URL. */
function routeAt(lat: number): Route {
  const origin: LatLon = { lat, lon: -0.18 };
  const stop = { id: `n${lat}`, name: "Stop", category: "pharmacy" as const, tags: {}, lat: lat + 0.01, lon: -0.17 };
  return {
    id: `r${lat}`,
    variant: "essentials",
    title: "Test",
    stops: [stop],
    path: [origin, stop],
    distanceKm: 1,
    estimatedMinutes: 10,
    mode: "walk",
    categoriesCovered: ["pharmacy"],
  };
}

const okBody = {
  code: "Ok",
  routes: [{ distance: 1500, geometry: { coordinates: [[-0.18, 5.6], [-0.17, 5.61]] } }],
  waypoints: [{ location: [-0.18, 5.6] }, { location: [-0.17, 5.61] }],
};

describe("routeOnStreets pacing", () => {
  let sentAt: number[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T09:00:00Z"));
    // Fresh module each test: the pacing slot and URL cache are module state.
    vi.resetModules();
    sentAt = [];
    fetchMock = vi.fn(async () => {
      sentAt.push(Date.now());
      return { ok: true, json: async () => okBody } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("spaces requests at least a second apart, even when fired together", async () => {
    const { routeOnStreets, MIN_REQUEST_GAP_MS } = await import("./routing");
    const all = Promise.all([routeAt(5.6), routeAt(5.62), routeAt(5.64)].map(routeOnStreets));
    await vi.runAllTimersAsync();
    const routed = await all;

    expect(routed.every((r) => r?.routed)).toBe(true);
    expect(sentAt).toHaveLength(3);
    for (let i = 1; i < sentAt.length; i++) {
      expect(sentAt[i] - sentAt[i - 1]).toBeGreaterThanOrEqual(MIN_REQUEST_GAP_MS);
    }
  });

  it("spaces back-to-back requests that answer instantly", async () => {
    const { routeOnStreets, MIN_REQUEST_GAP_MS } = await import("./routing");
    for (const lat of [5.6, 5.62]) {
      const p = routeOnStreets(routeAt(lat));
      await vi.runAllTimersAsync();
      await p;
    }
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(MIN_REQUEST_GAP_MS);
  });

  it("serves a repeat route from cache without a new request", async () => {
    const { routeOnStreets } = await import("./routing");
    const first = routeOnStreets(routeAt(5.6));
    await vi.runAllTimersAsync();
    await first;
    const again = await routeOnStreets(routeAt(5.6));

    expect(again?.routed).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("doesn't cache failures, so a later attempt retries", async () => {
    const { routeOnStreets } = await import("./routing");
    fetchMock.mockImplementationOnce(async () => ({ ok: false }) as Response);

    const failed = routeOnStreets(routeAt(5.6));
    await vi.runAllTimersAsync();
    expect(await failed).toBeNull();

    const retry = routeOnStreets(routeAt(5.6));
    await vi.runAllTimersAsync();
    expect((await retry)?.routed).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

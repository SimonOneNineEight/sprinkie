// The suite's one mock API — the api seam's second adapter. Every contract
// arm the app calls is implemented here once, stateful where the server is
// (entries per date, the idempotency-key replay of #17, category creation,
// category delete), with per-arm failure switches for the airplane-mode
// stories. Suites declare a world in installMockApi() and assert through the
// returned helpers; nobody hand-rolls globalThis.fetch anymore.
//
// Failure semantics mirror what the screens actually meet: entry writes,
// presign, category writes and the month, year and day reads fail as
// network throws (TypeError), categoryPost fails creation as a 500
// response, health fails either way. With both categoryWrites and
// categoryPost on, creation throws: airplane mode never reaches a server
// that could answer 500.

type FetchInit = { method?: string; headers?: Record<string, string>; body?: unknown };
// The recorded view types body as string — the JSON wire case every suite
// parses; photo-blob PUTs re-widen locally where asserted.
type RecordedCall = [string, { method?: string; headers?: Record<string, string>; body?: string } | undefined];

export type MockEntry = {
  id: string;
  date: string;
  position: number;
  categoryId: string;
  subcategoryId?: string;
  authorId: string;
  content: string;
  photos?: object[];
};

type MockCategory = { id: string; parentId?: string; inUse?: boolean; hasChildren?: boolean };

export type MockWorld = {
  /**
   * The day lists GET /entries?date= serves, as copies; POST appends
   * position = length + 1, PATCH edits a row in place and moves it to the
   * end of its new date's list when the date changes, DELETE removes it.
   */
  entries: Record<string, MockEntry[]>;
  /** Per-month day payloads keyed YYYY-MM; an unseeded month serves none. */
  monthDays: Record<string, object[]>;
  /** Per-year payloads; unknown years serve { days: [], totalEntries: 0 }. */
  years: Record<string, { days: object[]; totalEntries: number }>;
  colorRecents: string[];
  me: object;
  /** The #15 gate: /me 403s until /me/reactivate flips this off. */
  deactivated: boolean;
  health: object;
  /** Override the indexed presign default (uploadPhotos pins named paths). */
  presignUploads?: { objectPath: string; thumbPath: string; uploadUrl: string; thumbUploadUrl: string }[];
  /** The register response's photos array. */
  registeredPhotos: object[];
  /** file:// URIs containing this marker read as purged (OS-evicted cache). */
  purgedFileMarker?: string;
};

export type MockFailures = {
  entryWrites: boolean;
  presign: boolean;
  categoryPost: boolean;
  categoryWrites: boolean;
  colorRecentDelete: boolean;
  monthReads: boolean;
  yearReads: boolean;
  dayReads: boolean;
  /** GET /me fails as a network throw (#139's offline launch). */
  meReads: boolean;
  /** POST /onboarding-events fails as a network throw (#170). */
  onboardingEvents: boolean;
  health?: 'reject' | 'unhealthy';
};

const ok = (payload: unknown, status = 200) => ({
  ok: true,
  status,
  json: async () => payload,
});

export function installMockApi(
  setup: Partial<Omit<MockWorld, 'entries'>> & {
    entries?: Record<string, MockEntry[]>;
    failures?: Partial<MockFailures>;
  } = {},
) {
  const realFetch = globalThis.fetch;
  const world: MockWorld = {
    entries: setup.entries ?? {},
    monthDays: setup.monthDays ?? {},
    years: setup.years ?? {},
    colorRecents: setup.colorRecents ?? [],
    me: setup.me ?? { userId: 'u1', journalId: 'j1', categories: [] },
    deactivated: setup.deactivated ?? false,
    health: setup.health ?? { status: 'ok', schemaVersion: 1 },
    ...(setup.presignUploads ? { presignUploads: setup.presignUploads } : {}),
    registeredPhotos: setup.registeredPhotos ?? [],
    ...(setup.purgedFileMarker ? { purgedFileMarker: setup.purgedFileMarker } : {}),
  };
  const failures: MockFailures = {
    entryWrites: false,
    presign: false,
    categoryPost: false,
    categoryWrites: false,
    colorRecentDelete: false,
    monthReads: false,
    yearReads: false,
    dayReads: false,
    meReads: false,
    onboardingEvents: false,
    ...setup.failures,
  };
  // The server's idempotency memory (#17): the first 201 per key replays
  // verbatim on the same key. Seedable to play "the create landed but the
  // response was lost".
  const entriesByKey: Record<string, MockEntry> = {};
  let createdEntries = 0;
  let createdCategories = 0;

  const network = () => {
    throw new TypeError('Network request failed');
  };

  // Month responses can be held in flight, so a suite can assert what the
  // grid paints while the month it is looking at has no answer yet.
  let monthHold: { month?: string; promise: Promise<void>; release: () => void } | null = null;
  let yearHold: { year?: string; promise: Promise<void>; release: () => void } | null = null;
  // Day lists too, so a suite can see what a screen shows while the day it
  // moved to has no answer yet (#119).
  let entriesHold: { date?: string; promise: Promise<void>; release: () => void } | null = null;
  // Storage uploads can be held the same way (#44), which is how a suite
  // sees which transfers are already in the air while none has answered,
  // and what the form shows while a save is still running.
  let uploadHold: { promise: Promise<void>; release: () => void } | null = null;

  const handler = async (url: unknown, init?: FetchInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    const body = () => JSON.parse(typeof init?.body === 'string' ? init.body : '{}');

    if (u.startsWith('file://')) {
      if (world.purgedFileMarker && u.includes(world.purgedFileMarker)) network();
      return { ok: true, blob: async () => new Blob(['bytes']) };
    }
    if (u.startsWith('https://store/up/')) {
      if (uploadHold) await uploadHold.promise;
      return ok({});
    }
    if (u.endsWith('/health')) {
      if (failures.health === 'reject') throw new Error('network down');
      if (failures.health === 'unhealthy') {
        return { ok: false, json: async () => ({ message: 'database unreachable' }) };
      }
      return ok(world.health);
    }
    if (u.endsWith('/me/reactivate') && method === 'POST') {
      world.deactivated = false;
      return ok(world.me);
    }
    if (u.endsWith('/me') && method === 'DELETE') return ok({}, 204);
    if (u.endsWith('/me')) {
      if (failures.meReads) network();
      if (world.deactivated) {
        return { ok: false, status: 403, json: async () => ({ message: 'account is deactivated' }) };
      }
      return ok(world.me);
    }
    if (u.endsWith('/photos/presign') && method === 'POST') {
      if (failures.presign) network();
      const count = body().count as number;
      const uploads =
        world.presignUploads ??
        Array.from({ length: count }, (_, i) => ({
          objectPath: `u/e/${i}.jpg`,
          thumbPath: `u/e/${i}_t.jpg`,
          uploadUrl: `https://store/up/${i}`,
          thumbUploadUrl: `https://store/up/${i}t`,
        }));
      return ok({ uploads });
    }
    if (u.endsWith('/photos') && method === 'POST') {
      return ok({ photos: world.registeredPhotos }, 201);
    }
    if (u.includes('/photos/') && method === 'DELETE') return ok({}, 204);
    if (u.includes('/categories') && method === 'POST') {
      if (failures.categoryWrites) network();
      if (failures.categoryPost) {
        return { ok: false, status: 500, json: async () => ({ message: 'nope' }) };
      }
      const requested = body();
      createdCategories += 1;
      return ok({
        id: `c-new-${createdCategories}`,
        name: requested.name,
        color: requested.color,
        icon: requested.parentId ? 'tag' : (requested.icon ?? 'tag'),
        parentId: requested.parentId,
        position: 9,
        inUse: false,
        hasChildren: false,
      });
    }
    if (u.includes('/categories/') && method === 'PATCH') {
      if (failures.categoryWrites) network();
      return ok({ id: u.split('/').pop(), ...body() });
    }
    if (u.includes('/categories/') && method === 'DELETE') {
      // As DeleteCategory (#109): a Category in use or with children is a
      // 409, in use winning when both apply. In use is its own flag or any
      // Entry the world holds on it; children are its flag or any child in
      // /me. A deleted Category leaves the next /me, and a Subcategory's
      // parent loses hasChildren with its last child. A Category the world
      // never declared deletes like any other.
      const id = u.split('/').pop();
      const me = world.me as { categories?: MockCategory[] };
      const all = me.categories ?? [];
      const target = all.find((c) => c.id === id);
      const conflict = (message: string) => ({ ok: false, status: 409, json: async () => ({ message }) });
      const inUse =
        target?.inUse === true ||
        Object.values(world.entries)
          .flat()
          .some((entry) => entry.categoryId === id || entry.subcategoryId === id);
      if (inUse) return conflict('category in use');
      if (target?.hasChildren === true || all.some((c) => c.parentId === id)) {
        return conflict('category has children');
      }
      if (me.categories) {
        me.categories = all.filter((c) => c.id !== id);
        const parent = me.categories.find((c) => c.id === target?.parentId);
        if (parent) parent.hasChildren = me.categories.some((c) => c.parentId === parent.id);
      }
      return ok({}, 204);
    }
    if (u.includes('/color-recents') && method === 'PUT') {
      return ok({ colors: [body().color, ...world.colorRecents] });
    }
    if (u.includes('/color-recents/') && method === 'DELETE') {
      if (failures.colorRecentDelete) network();
      // The six digits ride bare in the path and the server uppercases
      // before matching (#47); forgetting one that was never saved is a 204
      // like any other. Categories are untouched: a Saved Color is a memory
      // of use, not a possession.
      const hex = `#${u.split('/color-recents/')[1].toUpperCase()}`;
      world.colorRecents = world.colorRecents.filter((color) => color.toUpperCase() !== hex);
      return ok({}, 204);
    }
    if (u.includes('/color-recents')) return ok({ colors: world.colorRecents });
    if (u.endsWith('/onboarding-events') && method === 'POST') {
      if (failures.onboardingEvents) network();
      return ok({}, 204);
    }
    if (u.includes('/months/')) {
      // The Filter rides as query params; the month key is the path.
      const month = u.split('/months/')[1].split('?')[0];
      if (failures.monthReads) network();
      if (monthHold && (monthHold.month === undefined || monthHold.month === month)) {
        await monthHold.promise;
      }
      return ok({ days: world.monthDays[month] ?? [] });
    }
    if (u.includes('/years/')) {
      const year = u.split('/years/')[1].split('?')[0];
      if (failures.yearReads) network();
      if (yearHold && (yearHold.year === undefined || yearHold.year === year)) {
        await yearHold.promise;
      }
      return ok(world.years[year] ?? { days: [], totalEntries: 0 });
    }
    if (u.includes('/order') && method === 'PUT') {
      const all = Object.values(world.entries).flat();
      const byId = new Map(all.map((entry) => [entry.id, entry]));
      return ok({ entries: (body().entryIds as string[]).map((id) => byId.get(id)) });
    }
    if (u.includes('/entries/') && method === 'PATCH') {
      if (failures.entryWrites) network();
      const id = u.split('/').pop();
      const existing = Object.values(world.entries)
        .flat()
        .find((entry) => entry.id === id);
      const updated = { id, date: '2026-08-19', position: 1, authorId: 'u1', ...existing, ...body() };
      // A seeded Entry keeps the edit, so the next read of its day shows it,
      // and a new date moves it to the end of that day, as the server does
      // (#25, #119).
      if (existing) {
        const from = existing.date;
        Object.assign(existing, updated);
        if (existing.date !== from) {
          world.entries[from] = world.entries[from].filter((entry) => entry !== existing);
          const to = (world.entries[existing.date] ??= []);
          existing.position = to.length + 1;
          to.push(existing);
        }
      }
      return ok(existing ?? updated);
    }
    if (u.includes('/entries/') && method === 'DELETE') {
      // Gone from its day for the next read, as on the server (#119).
      const id = u.split('/').pop();
      for (const day of Object.keys(world.entries)) {
        world.entries[day] = world.entries[day].filter((entry) => entry.id !== id);
      }
      return ok({}, 204);
    }
    if (u.endsWith('/entries') && method === 'POST') {
      if (failures.entryWrites) network();
      const requested = body();
      const replayed = requested.idempotencyKey && entriesByKey[requested.idempotencyKey];
      if (replayed) return ok(replayed);
      createdEntries += 1;
      const created: MockEntry = {
        id: createdEntries === 1 ? 'e-new' : `e-new-${createdEntries}`,
        date: requested.date,
        position: (world.entries[requested.date] ?? []).length + 1,
        categoryId: requested.categoryId,
        ...(requested.subcategoryId !== undefined
          ? { subcategoryId: requested.subcategoryId }
          : {}),
        authorId: 'u1',
        content: requested.content,
      };
      if (requested.idempotencyKey) entriesByKey[requested.idempotencyKey] = created;
      (world.entries[requested.date] ??= []).push(created);
      return ok(created);
    }
    if (u.includes('/entries')) {
      const date = u.includes('date=') ? u.split('date=')[1] : undefined;
      if (failures.dayReads) network();
      if (entriesHold && (entriesHold.date === undefined || entriesHold.date === date)) {
        await entriesHold.promise;
      }
      const listed = date !== undefined ? (world.entries[date] ?? []) : [];
      // Copies, as off the wire: a later PATCH edits the world's rows in
      // place, which must not reach into a list the app already holds.
      return ok({ entries: listed.map((entry) => ({ ...entry })) });
    }
    throw new Error(`unexpected fetch ${u}`);
  };

  const fetchMock = jest.fn(handler);
  globalThis.fetch = fetchMock as unknown as typeof fetch;

  const calls = () => fetchMock.mock.calls as unknown as RecordedCall[];
  return {
    world,
    failures,
    seedReplay(key: string, entry: MockEntry) {
      entriesByKey[key] = entry;
    },
    /**
     * Hold month responses in flight until the returned release() is called;
     * one month when named, otherwise all of them. restore() releases too, so
     * a suite that fails before releasing cannot leave the handler pending.
     */
    holdMonths(month?: string) {
      let release = () => {};
      const promise = new Promise<void>((resolve) => {
        release = () => {
          monthHold = null;
          resolve();
        };
      });
      monthHold = { ...(month !== undefined ? { month } : {}), promise, release };
      return release;
    },
    /**
     * Hold year responses in flight until the returned release() is called;
     * one year when named, otherwise all of them. The ribbon (#51) fetches
     * several years at once, and a year dropped because a sibling response
     * landed first is invisible unless they can be staggered.
     */
    holdYears(year?: string) {
      let release = () => {};
      const promise = new Promise<void>((resolve) => {
        release = () => {
          yearHold = null;
          resolve();
        };
      });
      yearHold = { ...(year !== undefined ? { year } : {}), promise, release };
      return release;
    },
    /**
     * Hold day-list responses (GET /entries?date=) in flight until the
     * returned release() is called; one date when named, otherwise all.
     */
    holdEntries(date?: string) {
      let release = () => {};
      const promise = new Promise<void>((resolve) => {
        release = () => {
          entriesHold = null;
          resolve();
        };
      });
      entriesHold = { ...(date !== undefined ? { date } : {}), promise, release };
      return release;
    },
    /**
     * Hold every storage upload in flight until the returned release() is
     * called. restore() releases too, so a suite that fails before
     * releasing cannot leave the handler pending.
     */
    holdUploads() {
      let release = () => {};
      const promise = new Promise<void>((resolve) => {
        release = () => {
          uploadHold = null;
          resolve();
        };
      });
      uploadHold = { promise, release };
      return release;
    },
    calls,
    entryPosts: () =>
      calls().filter(([u, init]) => String(u).endsWith('/entries') && init?.method === 'POST'),
    /** The Onboarding funnel's events (#170), as sent, in order. */
    onboardingEvents: () =>
      calls()
        .filter(([u, init]) => String(u).endsWith('/onboarding-events') && init?.method === 'POST')
        .map(([, init]) => JSON.parse(init?.body ?? '{}')),
    find: (method: string, urlPart: string) =>
      calls().find(([u, init]) => (init?.method ?? 'GET') === method && String(u).includes(urlPart)),
    restore() {
      monthHold?.release();
      yearHold?.release();
      entriesHold?.release();
      uploadHold?.release();
      globalThis.fetch = realFetch;
    },
  };
}

export type MockApi = ReturnType<typeof installMockApi>;

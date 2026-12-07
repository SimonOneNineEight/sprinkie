import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AuthApiError } from '@supabase/supabase-js';
import { Alert } from 'react-native';

import { AppLanguageProvider } from '../i18n/AppLanguageProvider';
import { installMockApi, type MockApi } from '../testing/mockApi';
import { SettingsScreen, zoneLabel } from './SettingsScreen';

const mockSignOut = jest.fn(async () => ({ error: null }));
// The account's sign-in methods as Supabase holds them (#20).
let mockIdentities: { provider: string }[] = [];
jest.mock('../auth/supabase', () => ({
  supabase: {
    auth: {
      signOut: () => mockSignOut(),
      getUserIdentities: () => mockGetUserIdentities(),
      linkIdentity: (args: { provider: string; token: string }) => mockLinkIdentity(args),
    },
  },
}));
const mockGetUserIdentities = jest.fn(async () => ({
  data: { identities: mockIdentities } as { identities: { provider: string }[] } | null,
  error: null as unknown,
}));
// Supabase links the provider's ID token to the signed-in account and hands
// back the account with its identities.
const mockLinkIdentity = jest.fn(async ({ provider }: { provider: string; token: string }) => {
  mockIdentities = [...mockIdentities, { provider }];
  return { data: { user: { identities: mockIdentities }, session: {} }, error: null as unknown };
});
// The two native sign-in sheets, each answering with its ID token.
const mockAppleSignIn = jest.fn(async (_options: unknown) => ({
  identityToken: 'apple-id-token' as string | null,
}));
// The running update, as expo-updates reports it (#147). Each test sets it.
const mockUpdates: { isEmbeddedLaunch: boolean; createdAt: Date | null; updateId: string | null } = {
  isEmbeddedLaunch: true,
  createdAt: null,
  updateId: null,
};
jest.mock('expo-updates', () => ({
  get isEmbeddedLaunch() {
    return mockUpdates.isEmbeddedLaunch;
  },
  get createdAt() {
    return mockUpdates.createdAt;
  },
  get updateId() {
    return mockUpdates.updateId;
  },
}));

jest.mock('expo-apple-authentication', () => ({
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
  signInAsync: (options: unknown) => mockAppleSignIn(options),
}));
const mockGoogleSignIn = jest.fn(async () => ({
  type: 'success',
  data: { idToken: 'google-id-token' as string | null },
}));
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: { configure: jest.fn(), signIn: () => mockGoogleSignIn() },
}));
const mockOpenBrowser = jest.fn(async (_url: string) => ({ type: 'cancel' as const }));
jest.mock('expo-web-browser', () => ({
  openBrowserAsync: (url: string) => mockOpenBrowser(url),
}));
jest.mock('../auth/useSession', () => ({
  useSession: () => ({ access_token: 'tok', user: { id: 'u1', email: 'simon@wlog.local' } }),
}));

// Real phone language for the English legal-link case; every other case runs
// without the provider and so renders zh-TW.
jest.mock('expo-localization', () => ({
  useLocales: () => [{ languageCode: 'en', languageTag: 'en-US' }],
}));

let api: MockApi;

beforeEach(() => {
  mockSignOut.mockClear();
  mockIdentities = [{ provider: 'email' }];
  mockLinkIdentity.mockClear();
  mockGetUserIdentities.mockClear();
  mockAppleSignIn.mockClear();
  mockGoogleSignIn.mockClear();
  mockOpenBrowser.mockClear();
  api = installMockApi();
});

afterEach(() => {
  api.restore();
});

// Settles the 連結帳戶 read that opening the screen starts (#20).
async function renderSettings(
  overrides: Partial<React.ComponentProps<typeof SettingsScreen>> = {},
) {
  render(<SettingsScreen accessToken="tok" onBack={jest.fn()} {...overrides} />);
  await act(async () => {});
}

it('shows the account row', async () => {
  await renderSettings();
  expect(screen.getByText('simon@wlog.local')).toBeTruthy();
  // 類別 moved out (ratified 2026-08-20): it lives behind the calendar's
  // 類別 sheet, not in settings.
  expect(screen.queryByText('類別')).toBeNull();
});

// The two legal rows (#60). Beta App Review expects a reachable privacy
// policy from an app that collects journal content, and App Store Connect
// wants the same URL. The literal URLs are asserted here rather than the
// constants the screen reads: a test that compares a value to the value it
// came from would pass through any typo.
it('opens the privacy policy in an in-app browser', async () => {
  await renderSettings();
  fireEvent.press(screen.getByText('隱私權政策'));
  expect(mockOpenBrowser).toHaveBeenCalledWith(
    'https://simononenineeight.github.io/sprinkie/privacy/',
  );
});

it('opens the terms in an in-app browser', async () => {
  await renderSettings();
  fireEvent.press(screen.getByText('服務條款'));
  expect(mockOpenBrowser).toHaveBeenCalledWith(
    'https://simononenineeight.github.io/sprinkie/terms/',
  );
});

// An English UI opens the English documents (#162): a US user must be able
// to read what they agree to.
it('opens the English legal pages when the app is in English', async () => {
  render(
    <AppLanguageProvider>
      <SettingsScreen accessToken="tok" onBack={jest.fn()} />
    </AppLanguageProvider>,
  );
  fireEvent.press(await screen.findByText('Privacy Policy'));
  expect(mockOpenBrowser).toHaveBeenLastCalledWith(
    'https://simononenineeight.github.io/sprinkie/en/privacy/',
  );
  fireEvent.press(screen.getByText('Terms of Service'));
  expect(mockOpenBrowser).toHaveBeenLastCalledWith(
    'https://simononenineeight.github.io/sprinkie/en/terms/',
  );
});

it('signs out from its own row', async () => {
  await renderSettings();
  fireEvent.press(screen.getByText('登出'));
  expect(mockSignOut).toHaveBeenCalled();
});

it('deletes the account after the 30-day confirm, then signs out', async () => {
  const alertSpy = jest.spyOn(Alert, 'alert');
  await renderSettings();

  fireEvent.press(screen.getByText('刪除帳號'));
  expect(alertSpy).toHaveBeenCalledWith(
    '刪除帳號？',
    '30天內重新登入即可復原。之後所有紀錄、照片與類別將永久刪除。',
    expect.anything(),
  );
  const buttons = alertSpy.mock.calls[0][2] ?? [];
  const destructive = buttons.find((b) => b.style === 'destructive');
  await act(async () => {
    destructive?.onPress?.();
  });

  const del = (globalThis.fetch as jest.Mock).mock.calls.find(([, init]) => init?.method === 'DELETE');
  expect(String(del?.[0])).toContain('/me');
  expect(mockSignOut).toHaveBeenCalled();
  alertSpy.mockRestore();
});

// ST.11 (#109)
it('does nothing when the delete confirmation is cancelled', async () => {
  const alertSpy = jest.spyOn(Alert, 'alert');
  const onBack = jest.fn();
  await renderSettings({ onBack });

  fireEvent.press(screen.getByText('刪除帳號'));
  const buttons = alertSpy.mock.calls[0][2] ?? [];
  const cancel = buttons.find((b) => b.style === 'cancel');
  expect(cancel).toBeTruthy();
  await act(async () => {
    cancel?.onPress?.();
  });

  expect(api.calls().filter(([, init]) => init?.method === 'DELETE')).toEqual([]);
  expect(mockSignOut).not.toHaveBeenCalled();
  expect(onBack).not.toHaveBeenCalled();
  // Still on 設定, the account as it was.
  expect(screen.getByText('simon@wlog.local')).toBeTruthy();
  expect(screen.getByText('刪除帳號')).toBeTruthy();
  alertSpy.mockRestore();
});

describe('連結帳戶 (#20)', () => {
  // A row reads as its provider then its state, e.g. "Apple 已連結". Whether
  // it takes a tap is asserted through toBeDisabled, which reads the
  // disabled state VoiceOver announces rather than anything drawn, a
  // departure from #45's testing rule.
  const row = (provider: string) =>
    screen.findByRole('button', { name: new RegExp(`^${provider}`) });

  it('shows each provider as linked or not, from the account', async () => {
    mockIdentities = [{ provider: 'email' }, { provider: 'apple' }];
    await renderSettings();

    const apple = await row('Apple');
    expect(within(apple).getByText('已連結')).toBeTruthy();
    expect(apple).toBeDisabled();
    const google = await row('Google');
    expect(within(google).getByText('連結')).toBeTruthy();
    expect(google).toBeEnabled();
  });

  it('steers someone with an existing account to link from it', async () => {
    await renderSettings();
    expect(screen.getByText('已有帳戶？請先用原本的方式登入，再從這裡連結。')).toBeTruthy();
  });

  it.each([
    ['Apple', 'apple', 'apple-id-token'],
    ['Google', 'google', 'google-id-token'],
  ])('links %s through its own sign-in, then shows it linked', async (name, provider, token) => {
    await renderSettings();

    await act(async () => {
      fireEvent.press(await row(name));
    });

    expect(mockLinkIdentity).toHaveBeenCalledWith({ provider, token });
    const linked = await row(name);
    expect(within(linked).getByText('已連結')).toBeTruthy();
    expect(linked).toBeDisabled();
  });

  it('shows 已連結 when the method turns out to be on this account already', async () => {
    await renderSettings();
    // Linked from another phone after 設定 opened here: Supabase answers
    // with the same code it uses for another account's method.
    mockIdentities = [...mockIdentities, { provider: 'google' }];
    mockLinkIdentity.mockResolvedValueOnce({
      data: { user: null, session: null } as never,
      error: new AuthApiError('Identity is already linked', 422, 'identity_already_exists'),
    });

    await act(async () => {
      fireEvent.press(await row('Google'));
    });

    const google = await row('Google');
    expect(within(google).getByText('已連結')).toBeTruthy();
    expect(google).toBeDisabled();
    expect(screen.queryByText('此登入方式已屬於另一個帳戶')).toBeNull();
    expect(screen.queryByText('連結失敗，請再試一次')).toBeNull();
  });

  it('says linking failed, not another account, when the re-read after that code fails', async () => {
    await renderSettings();
    mockLinkIdentity.mockResolvedValueOnce({
      data: { user: null, session: null } as never,
      error: new AuthApiError('Identity is already linked', 422, 'identity_already_exists'),
    });
    // Which of the two the code meant cannot be told without the read.
    mockGetUserIdentities.mockRejectedValueOnce(new TypeError('Network request failed'));

    await act(async () => {
      fireEvent.press(await row('Google'));
    });

    expect(screen.getByText('連結失敗，請再試一次')).toBeTruthy();
    expect(screen.queryByText('此登入方式已屬於另一個帳戶')).toBeNull();
    const google = await row('Google');
    expect(within(google).getByText('連結')).toBeTruthy();
    expect(google).toBeEnabled();
  });

  it('says linking failed when Supabase refuses for any other reason', async () => {
    mockLinkIdentity.mockResolvedValueOnce({
      data: { user: null, session: null } as never,
      error: new AuthApiError('Manual linking is disabled', 422, 'manual_linking_disabled'),
    });
    await renderSettings();

    await act(async () => {
      fireEvent.press(await row('Google'));
    });

    expect(screen.getByText('連結失敗，請再試一次')).toBeTruthy();
    expect(screen.queryByText('此登入方式已屬於另一個帳戶')).toBeNull();
    const google = await row('Google');
    expect(within(google).getByText('連結')).toBeTruthy();
    expect(google).toBeEnabled();
  });

  it('says so when the identity belongs to another account, and links nothing', async () => {
    // What Supabase Auth answers when the token's identity is already
    // linked to a different user.
    mockLinkIdentity.mockResolvedValueOnce({
      data: { user: null, session: null } as never,
      error: new AuthApiError(
        'Identity is already linked to another user',
        422,
        'identity_already_exists',
      ),
    });
    await renderSettings();

    await act(async () => {
      fireEvent.press(await row('Google'));
    });

    expect(screen.getByText('此登入方式已屬於另一個帳戶')).toBeTruthy();
    expect(
      screen.getByText('若要連結，請先登入那個帳戶並刪除它；刪除 30 天後，它的登入方式才會釋出。'),
    ).toBeTruthy();
    const google = await row('Google');
    expect(within(google).getByText('連結')).toBeTruthy();
    expect(google).toBeEnabled();
  });

  it.each([
    [
      'Apple',
      () =>
        mockAppleSignIn.mockRejectedValueOnce(
          Object.assign(new Error('The user canceled'), { code: 'ERR_REQUEST_CANCELED' }),
        ),
    ],
    [
      'Google',
      () => mockGoogleSignIn.mockResolvedValueOnce({ type: 'cancelled', data: null as never }),
    ],
  ])('changes nothing when the %s sheet is closed', async (name, closeSheet) => {
    closeSheet();
    await renderSettings();

    await act(async () => {
      fireEvent.press(await row(name));
    });

    expect(mockLinkIdentity).not.toHaveBeenCalled();
    const unlinked = await row(name);
    expect(within(unlinked).getByText('連結')).toBeTruthy();
    expect(unlinked).toBeEnabled();
    expect(screen.queryByText('此登入方式已屬於另一個帳戶')).toBeNull();
    expect(screen.queryByText('連結失敗，請再試一次')).toBeNull();
  });

  it.each([
    [
      'answers with an error',
      () =>
        mockGetUserIdentities.mockResolvedValueOnce({
          data: null,
          error: new AuthApiError('Session expired', 401, 'session_expired'),
        }),
    ],
    [
      'cannot reach Supabase',
      () => mockGetUserIdentities.mockRejectedValueOnce(new TypeError('Network request failed')),
    ],
  ])('offers 重試 when reading the account %s, then shows the state', async (_how, fail) => {
    mockIdentities = [{ provider: 'email' }, { provider: 'apple' }];
    fail();
    await renderSettings();

    expect(screen.getByText('無法載入連結狀態')).toBeTruthy();
    expect(screen.queryByText('已連結')).toBeNull();
    expect(screen.queryByText('連結')).toBeNull();

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: '重試' }));
    });

    expect(screen.queryByText('無法載入連結狀態')).toBeNull();
    expect(within(await row('Apple')).getByText('已連結')).toBeTruthy();
    expect(within(await row('Google')).getByText('連結')).toBeTruthy();
  });
});

// The 關於 version line (#147). The version names what the running code
// is (semver, #149); when the running update was published tells a tester
// it arrived, even one that forgot to bump. It reads in the phone's
// own time, with its offset, so a tester elsewhere can be compared exactly.
// 0.12.2 is app.json's version, written out rather than read back. Jest
// runs in UTC (jest.global-setup.js), so the screen reads GMT+0; the
// offsets a tester abroad would see are checked on zoneLabel.
describe('the version line (#147)', () => {
  afterEach(() => {
    Object.assign(mockUpdates, { isEmbeddedLaunch: true, createdAt: null, updateId: null });
  });

  it('shows only the version while the build runs its own code', async () => {
    await renderSettings();
    expect(screen.getByText('版本 0.12.2')).toBeTruthy();
  });

  it('adds when the running update was published, in local time with its offset', async () => {
    Object.assign(mockUpdates, {
      isEmbeddedLaunch: false,
      createdAt: new Date(Date.UTC(2026, 10, 14, 15, 5)),
      updateId: '0b7c2f9e-41aa-4c55-9d1e-3f0a8c6b2d11',
    });
    await renderSettings();
    expect(screen.getByText('版本 0.12.2 · 11月14日 15:05 (GMT+0) 更新')).toBeTruthy();
  });

  it('names the offset east and west of UTC, half hours included', () => {
    expect(zoneLabel(480)).toBe('GMT+8');
    expect(zoneLabel(-360)).toBe('GMT-6');
    expect(zoneLabel(330)).toBe('GMT+5:30');
    expect(zoneLabel(0)).toBe('GMT+0');
  });
});

// A tapped photo opens the viewer (#118), which holds its own gesture root
// and SafeAreaProvider inside its Modal: the gesture library's setup and the
// safe-area mock let both render in jest, as in PhotoViewer.test.tsx.
import 'react-native-gesture-handler/jestSetup';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { ActionSheetIOS, Alert, Linking, StyleSheet, TextInput, type TextStyle } from 'react-native';

import { encodeContent } from '../entries/content';
import { listDrafts } from '../entries/drafts';
import { cat } from '../testing/fixtures';
import { expectSingleLineField } from '../testing/expectSingleLineField';
import { installMockApi, type MockApi } from '../testing/mockApi';
import type { ProcessedPhoto } from '../photos/processPhoto';
import { processPhoto } from '../photos/processPhoto';
import { theme } from '../theme';
import { EntryFormScreen } from './EntryFormScreen';

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  getCameraPermissionsAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
}));
jest.mock('../photos/processPhoto', () => ({ processPhoto: jest.fn() }));
jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const categories = [{ ...cat.sport, position: 1 }];

let api: MockApi;

beforeEach(() => {
  api = installMockApi();
});

afterEach(() => {
  api.restore();
});

// Assertion views over the recorded wire calls, replacing the old mock's
// capture variables.
const lastBody = (call?: [string, { body?: unknown } | undefined]) =>
  call ? JSON.parse(typeof call[1]?.body === 'string' ? call[1].body : '{}') : null;
const postedEntry = () => lastBody(api.entryPosts().at(-1));
const patchedEntry = () => lastBody(api.find('PATCH', '/entries/'));
const categoryPosts = () =>
  api
    .calls()
    .filter(([u, init]) => String(u).includes('/categories') && init?.method === 'POST')
    .map((call) => lastBody(call));

// The original the viewer opened on: the pager starts at the tapped index.
// Read from the pager's props, a departure from #45's testing rule like
// expectSingleLineField's: jest renders no image to look at.
const openedOn = () => {
  const pager = screen.getByTestId('photo-viewer-pager');
  return pager.props.data[pager.props.initialScrollIndex].uri;
};

// Moves fake time on, and lets whatever it sets off render.
const wait = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });

function renderForm(overrides: Partial<React.ComponentProps<typeof EntryFormScreen>> = {}) {
  return render(
    <EntryFormScreen
      accessToken="tok"
      date="2026-08-17"
      categories={categories}
      onDone={jest.fn()}
      {...overrides}
    />,
  );
}

async function fillAndSave() {
  fireEvent.press(screen.getByText('運動'));
  fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨跑');
  await act(async () => {
    fireEvent.press(screen.getByText('儲存'));
  });
}

describe('date row (#24)', () => {
  it('shows the opened-for date and saves onto it untouched', async () => {
    const onDone = jest.fn();
    renderForm({ onDone });

    expect(screen.getByText('日期')).toBeTruthy();
    expect(screen.getAllByText('8月17日 星期一').length).toBeGreaterThan(0);
    await fillAndSave();
    expect(postedEntry()?.date).toBe('2026-08-17');
    expect(onDone).toHaveBeenCalledWith({ kind: 'saved', date: '2026-08-17' });
  });

  it('saves onto the date picked in the compact picker', async () => {
    renderForm();

    fireEvent.press(screen.getByText('日期'));
    const sheet = within(screen.getByTestId('date-picker-sheet'));
    // '20' also exists as a neighboring outside cell; the first is August's.
    await act(async () => {
      fireEvent.press(sheet.getAllByText('20')[0]);
    });
    expect(screen.getAllByText('8月20日 星期四').length).toBeGreaterThan(0);

    await fillAndSave();
    expect(postedEntry()?.date).toBe('2026-08-20');
  });

  it('steps the picker to a neighboring month before picking', async () => {
    renderForm();

    fireEvent.press(screen.getByText('日期'));
    fireEvent.press(screen.getByLabelText('下個月'));
    const sheet = within(screen.getByTestId('date-picker-sheet'));
    await act(async () => {
      fireEvent.press(sheet.getAllByText('2')[0]);
    });

    await fillAndSave();
    expect(postedEntry()?.date).toBe('2026-09-02');
  });

  it("edit mode shows the entry's date and picking a new one drives the move (#25)", async () => {
    renderForm({
      entry: {
        id: 'e1',
        date: '2026-08-10',
        position: 1,
        categoryId: 'c-sport',
        authorId: 'u1',
        content: encodeContent({ title: '晨跑', note: '' }),
      },
    });

    expect(screen.getAllByText('8月10日 星期一').length).toBeGreaterThan(0);
    fireEvent.press(screen.getByText('日期'));
    const sheet = within(screen.getByTestId('date-picker-sheet'));
    await act(async () => {
      fireEvent.press(sheet.getAllByText('12')[0]);
    });

    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });
    expect(patchedEntry()?.date).toBe('2026-08-12');
  });
});

describe('category step (#28)', () => {
  it('creates a typed-but-unconfirmed subcategory together with the entry at 儲存', async () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));
    fireEvent.press(screen.getByLabelText('新增子類別'));
    fireEvent.changeText(screen.getByPlaceholderText('子類別'), '夜跑');
    fireEvent(screen.getByPlaceholderText('子類別'), 'blur');

    // The pending name renders in the category line like a confirmed pick.
    expect(screen.getByText('夜跑')).toBeTruthy();

    fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨跑');
    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });

    expect(categoryPosts()).toEqual([{ name: '夜跑', color: '#73B062', parentId: 'c-sport' }]);
    expect(postedEntry()?.subcategoryId).toBe('c-new-1');
  });

  it('has no 建立: the return key, labeled 完成, turns the name into the selected pending pill (#102)', () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));
    fireEvent.press(screen.getByLabelText('新增子類別'));
    const field = screen.getByPlaceholderText('子類別');
    expect(field.props.returnKeyType).toBe('done');
    expect(screen.queryByText('建立')).toBeNull();

    fireEvent.changeText(field, '夜跑');
    fireEvent(field, 'submitEditing');

    expect(screen.queryByPlaceholderText('子類別')).toBeNull();
    expect(screen.getByText('夜跑')).toBeTruthy();
    // Nothing is created before 儲存.
    expect(categoryPosts()).toEqual([]);
  });

  it('reopens the field with the name when the pending pill is tapped; emptied, it is gone (#102)', () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));
    fireEvent.press(screen.getByLabelText('新增子類別'));
    fireEvent.changeText(screen.getByPlaceholderText('子類別'), '夜跑');
    fireEvent(screen.getByPlaceholderText('子類別'), 'blur');

    fireEvent.press(screen.getByText('夜跑'));
    expect(screen.getByPlaceholderText('子類別').props.value).toBe('夜跑');

    fireEvent.changeText(screen.getByPlaceholderText('子類別'), '');
    fireEvent(screen.getByPlaceholderText('子類別'), 'blur');
    expect(screen.queryByText('夜跑')).toBeNull();
    expect(screen.getByLabelText('新增子類別')).toBeTruthy();
  });

  it('selects the existing Subcategory when the typed name matches one (#102)', async () => {
    renderForm({ categories: [...categories, cat.gym] });
    fireEvent.press(screen.getByText('運動'));
    fireEvent.press(screen.getByLabelText('新增子類別'));
    fireEvent.changeText(screen.getByPlaceholderText('子類別'), ' 健身房 ');
    fireEvent(screen.getByPlaceholderText('子類別'), 'blur');

    fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨練');
    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });
    expect(categoryPosts()).toEqual([]);
    expect(postedEntry()?.subcategoryId).toBe('c-gym');
  });

  it('a new name typed while a Subcategory is picked replaces the pick (#102)', async () => {
    renderForm({ categories: [...categories, cat.gym] });
    fireEvent.press(screen.getByText('運動'));
    fireEvent.press(screen.getByText('健身房'));
    fireEvent.press(screen.getByLabelText('新增子類別'));
    fireEvent.changeText(screen.getByPlaceholderText('子類別'), '夜跑');
    fireEvent(screen.getByPlaceholderText('子類別'), 'blur');
    // EF.46: the typed pill takes the selection; 健身房 is only offered now.
    const selectedPill = { borderColor: theme.colors.focusRing };
    expect(screen.getByRole('button', { name: '夜跑' })).toHaveStyle(selectedPill);
    expect(screen.getByRole('button', { name: '健身房' })).not.toHaveStyle(selectedPill);

    fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨跑');
    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });
    expect(categoryPosts()).toEqual([{ name: '夜跑', color: '#73B062', parentId: 'c-sport' }]);
    // The id the Subcategory POST returned, not merely "not 健身房": an
    // Entry saved with no Subcategory at all passed the old assertion.
    expect(postedEntry()?.subcategoryId).toBe('c-new-1');
  });

  it('creates nothing when the subcategory field is whitespace or cleared', async () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));
    fireEvent.press(screen.getByLabelText('新增子類別'));
    fireEvent.changeText(screen.getByPlaceholderText('子類別'), '   ');
    fireEvent(screen.getByPlaceholderText('子類別'), 'blur');

    fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨跑');
    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });
    expect(categoryPosts()).toEqual([]);
    expect(postedEntry()?.subcategoryId).toBeUndefined();
  });

  it('renders the save failure when the subcategory create fails', async () => {
    // The branching itself (no entry write, the Draft keeping the typed
    // name) is unit-tested at the pipeline's interface in entries/save.test;
    // the screen's job is mapping subcategoryFailed onto the error line.
    api.failures.categoryPost = true;
    const onDone = jest.fn();
    renderForm({ onDone });
    fireEvent.press(screen.getByText('運動'));
    fireEvent.press(screen.getByLabelText('新增子類別'));
    fireEvent.changeText(screen.getByPlaceholderText('子類別'), '夜跑');
    fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨跑');
    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });

    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByText('儲存失敗，請再試一次')).toBeTruthy();
  });

  it('restores a draft with a pending subcategory and creates it on retry', async () => {
    renderForm({
      draft: {
        id: 'd-restore',
        date: '2026-08-17',
        categoryId: 'c-sport',
        pendingSubcategoryName: '夜跑',
        content: encodeContent({ title: '晨跑', note: '' }),
        photos: [],
        savedAt: '2026-09-10T12:00:00.000Z',
      },
    });

    // The pending name comes back as the same pick-shaped pill.
    expect(screen.getByText('夜跑')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });
    expect(categoryPosts()).toEqual([{ name: '夜跑', color: '#73B062', parentId: 'c-sport' }]);
    expect(postedEntry()?.subcategoryId).toBe('c-new-1');
  });

  it('pins a 新增類別 row that opens the category editor sheet without typing', async () => {
    renderForm();

    fireEvent.press(screen.getByText('新增類別'));
    const sheet = within(screen.getByTestId('category-editor-sheet'));
    fireEvent.changeText(sheet.getByPlaceholderText('名稱'), '閱讀');
    await act(async () => {
      fireEvent.press(sheet.getByText('儲存'));
    });

    expect(categoryPosts()).toEqual([
      { name: '閱讀', color: expect.any(String), icon: expect.any(String) },
    ]);
    // The sheet closes into the chosen-category state.
    expect(screen.getByText('閱讀')).toBeTruthy();
    expect(screen.getByPlaceholderText('想記下什麼？')).toBeTruthy();
  });

  it('a subcategory made in the sheet selects its parent and itself', async () => {
    renderForm();

    fireEvent.press(screen.getByText('新增類別'));
    const sheet = within(screen.getByTestId('category-editor-sheet'));
    fireEvent.changeText(sheet.getByPlaceholderText('名稱'), '夜跑');
    fireEvent.press(sheet.getByText('無'));
    fireEvent.press(sheet.getByText('運動'));
    await act(async () => {
      fireEvent.press(sheet.getByText('儲存'));
    });

    expect(categoryPosts()).toEqual([
      { name: '夜跑', color: '#73B062', parentId: 'c-sport' },
    ]);
    // The form lands on 運動 refined by the new 夜跑.
    expect(screen.getByText('運動')).toBeTruthy();
    expect(screen.getByText('夜跑')).toBeTruthy();
    expect(screen.getByPlaceholderText('想記下什麼？')).toBeTruthy();
  });
});

// PM round 2, item 14: the category search clipped what you typed. A
// typography token spread into a TextInput carries its lineHeight, which
// shifts an iOS input off its baseline and cuts the CJK glyph; a forced
// height top-anchors the placeholder inside it. Same rule as subInput
// (2026-08-19) and now every single-line field (#42).
describe('single-line fields (#42)', () => {
  it('sizes the category search field for CJK, at the hit target', () => {
    renderForm();

    expectSingleLineField('類別');
  });
});

// The title was single-line under #42; a long one scrolled out of sight
// while it was typed (PM round 3). It wraps now, and still never holds a
// newline: Return moves on to the note, and a pasted line break becomes a
// space (#115).
describe('title and note fields (#115)', () => {
  it('wraps the title, still capped at 80 characters', () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));

    const title = screen.getByPlaceholderText('想記下什麼？');
    expect(title.props.multiline).toBe(true);
    expect(title.props.maxLength).toBe(80);
  });

  // jest types nothing natively, so the newline Return would insert is
  // ruled out by the submit behaviour rather than by watching for one; the
  // focus is read off the input the form called focus() on. EF.50 and EF.53
  // walk the real key.
  it('moves Return in the title on to the note, with no newline saved', async () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));
    const focus = jest.mocked(TextInput.prototype.focus);
    focus.mockClear();

    const title = screen.getByPlaceholderText('想記下什麼？');
    expect(title.props.returnKeyType).toBe('next');
    expect(title.props.submitBehavior).toBe('submit');
    fireEvent.changeText(title, '晨跑');
    fireEvent(title, 'submitEditing');

    expect(focus.mock.contexts.at(-1)?.props.placeholder).toBe('再多寫一些（選填）');
    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });
    expect(postedEntry()?.content).toBe(encodeContent({ title: '晨跑', note: '' }));
  });

  it('saves a pasted title with spaces where its line breaks were', async () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));

    fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨跑\n河濱\r\n十公里');
    expect(screen.getByPlaceholderText('想記下什麼？').props.value).toBe('晨跑 河濱 十公里');
    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });

    expect(postedEntry()?.content).toBe(
      encodeContent({ title: '晨跑 河濱 十公里', note: '' }),
    );
  });

  // The PM's imported journal came from Numbers, whose cells can hold line
  // breaks, so an older title may carry one the form never typed.
  it('opens an older title with spaces where its line breaks were, and saves it so', async () => {
    renderForm({
      entry: {
        id: 'e1',
        date: '2026-08-17',
        position: 1,
        categoryId: 'c-sport',
        authorId: 'u1',
        content: encodeContent({ title: '晨跑\n河濱\r\n十公里', note: '' }),
      },
    });

    expect(screen.getByPlaceholderText('想記下什麼？').props.value).toBe('晨跑 河濱 十公里');
    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
    });
    expect(patchedEntry()?.content).toBe(
      encodeContent({ title: '晨跑 河濱 十公里', note: '' }),
    );
  });

  // The two heights below read the field's style rather than the screen,
  // the same departure from #45's testing rule expectSingleLineField makes:
  // jest lays out no text, so nothing here can see a line wrap or a field
  // scroll. A height in lines is the line box times the count, plus the
  // field's own padding. The device checks are EF.22, EF.52 and KB.10.
  const linesTall = (style: TextStyle, lines: number) =>
    lines * Number(style.lineHeight) + Number(style.paddingTop) + Number(style.paddingBottom);

  it('opens the note five lines tall, and it scrolls rather than grows past that', () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));

    const note = screen.getByPlaceholderText('再多寫一些（選填）');
    const style = StyleSheet.flatten(note.props.style);
    expect(style.minHeight).toBe(linesTall(style, 5));
    expect(style.maxHeight).toBe(linesTall(style, 5));
    expect(note.props.scrollEnabled).not.toBe(false);
  });

  it('starts the title at one line, at the hit target, and grows it to three before it scrolls', () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));

    const title = screen.getByPlaceholderText('想記下什麼？');
    const style = StyleSheet.flatten(title.props.style);
    expect(style.height).toBeUndefined();
    expect(style.minHeight).toBe(linesTall(style, 1));
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    expect(style.maxHeight).toBe(linesTall(style, 3));
    expect(title.props.scrollEnabled).not.toBe(false);
  });
});

// PM round 2, items 3 and 7. Three Photos per Entry, and a save that says
// it is saving instead of sitting there (#44, ratified 2026-09-12).
describe('photos (#44)', () => {
  const draftWith = (count: number) => ({
    id: 'd-photos',
    date: '2026-08-17',
    categoryId: 'c-sport',
    content: encodeContent({ title: '拍照', note: '' }),
    photos: Array.from({ length: count }, (_, i) => ({
      fullUri: `file:///${i}.jpg`,
      thumbUri: `file:///${i}_t.jpg`,
    })),
    savedAt: '2026-08-17T12:00:00Z',
  });

  const savedPhotos = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      id: `p${i}`,
      position: i + 1,
      url: `https://store/${i}.jpg`,
      thumbUrl: `https://store/${i}_t.jpg`,
    }));

  describe('attaching from the library (#87)', () => {
    // These spies would otherwise outlive their tests: a later add-tile press
    // would silently pick the library, and Alert would stay stubbed.
    afterEach(() => {
      jest.restoreAllMocks();
      jest.mocked(processPhoto).mockReset();
      jest.mocked(ImagePicker.launchImageLibraryAsync).mockReset();
    });

    const pressAddTile = async () => {
      jest
        .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
        .mockImplementation((_options, choose) => choose(1));
      await act(async () => {
        fireEvent.press(screen.getByTestId('grid-item-__add__'));
      });
    };
    const pressAddFromLibrary = async () => {
      // A new Entry opens on its category step; the photo grid follows it.
      fireEvent.press(screen.getByText('運動'));
      await pressAddTile();
    };
    const pickFromLibrary = async (uris: string[]) => {
      jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({
        canceled: false,
        assets: uris.map((uri) => ({ uri, width: 6048, height: 8064 })),
      } as ImagePicker.ImagePickerResult);
      await pressAddFromLibrary();
    };

    it('says so when a photo cannot be added, rather than doing nothing', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      jest.mocked(processPhoto).mockRejectedValue(new Error('ImageContextLostException'));
      renderForm();

      await pickFromLibrary(['file:///IMG_3630.HEIC']);

      expect(alert).toHaveBeenCalledWith('無法加入照片');
      expect(screen.getByText('0/3')).toBeTruthy();
    });

    it('still attaches the photos that worked when one in the batch fails', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      jest.mocked(processPhoto).mockImplementation(async (asset) => {
        if (asset.uri.includes('bad')) throw new Error('ImageContextLostException');
        return { fullUri: `${asset.uri}.full`, thumbUri: `${asset.uri}.thumb` };
      });
      renderForm();

      await pickFromLibrary(['file:///good.heic', 'file:///bad.heic']);

      expect(screen.getByText('1/3')).toBeTruthy();
      expect(alert).toHaveBeenCalledWith('無法加入照片');
    });

    it('says so when the picker itself fails', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      jest.mocked(ImagePicker.launchImageLibraryAsync).mockRejectedValue(new Error('picker failed'));
      renderForm();

      await pressAddFromLibrary();

      expect(alert).toHaveBeenCalledWith('無法加入照片');
    });

    describe('while the photos process (#92)', () => {
      // Each picked photo processes until the test finishes or fails it by
      // hand, so the form can be asked what it shows in between.
      const processByHand = () => {
        const pending = new Map<string, { resolve: (p: ProcessedPhoto) => void; reject: (e: Error) => void }>();
        jest.mocked(processPhoto).mockImplementation(
          (asset) => new Promise((resolve, reject) => pending.set(asset.uri, { resolve, reject })),
        );
        return {
          finish: (uri: string) =>
            act(async () => pending.get(uri)!.resolve({ fullUri: `${uri}.full`, thumbUri: `${uri}.thumb` })),
          fail: (uri: string) =>
            act(async () => pending.get(uri)!.reject(new Error('ImageContextLostException'))),
        };
      };

      it('shows a processing tile per picked photo, each filling in, in its place, when its photo is ready', async () => {
        const photos = processByHand();
        renderForm();

        await pickFromLibrary(['file:///a.heic', 'file:///b.heic', 'file:///c.heic']);

        expect(screen.getAllByLabelText('處理中')).toHaveLength(3);
        // They hold their places against the cap: no room is left to add.
        expect(screen.queryByTestId('grid-item-__add__')).toBeNull();

        await photos.finish('file:///b.heic');

        // b was picked second, so it fills the second tile, with a still
        // processing before it.
        expect(screen.getAllByLabelText('處理中')).toHaveLength(2);
        expect(within(screen.getByTestId('grid-item-staged:0')).getByLabelText('處理中')).toBeTruthy();
        fireEvent.press(screen.getByTestId('grid-item-staged:1'));
        expect(openedOn()).toBe('file:///b.heic.full');
      });

      it('ignores a tap on a processing tile, which has no ✕ to remove it', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        processByHand();
        renderForm();

        await pickFromLibrary(['file:///a.heic']);
        const tile = screen.getByTestId('grid-item-staged:0');
        fireEvent.press(tile);

        expect(screen.queryByTestId('photo-viewer-pager')).toBeNull();
        expect(within(tile).queryByLabelText('移除')).toBeNull();
        expect(alert).not.toHaveBeenCalled();
        expect(screen.getAllByLabelText('處理中')).toHaveLength(1);
      });

      it('drops the tile of a photo that fails and says so once, keeping the rest', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const photos = processByHand();
        renderForm();

        await pickFromLibrary(['file:///a.heic', 'file:///b.heic', 'file:///c.heic']);
        await photos.finish('file:///a.heic');
        await photos.fail('file:///b.heic');
        await photos.finish('file:///c.heic');

        expect(screen.queryByLabelText('處理中')).toBeNull();
        expect(screen.getAllByLabelText('移除')).toHaveLength(2);
        expect(screen.getByText('2/3')).toBeTruthy();
        expect(alert).toHaveBeenCalledTimes(1);
        expect(alert).toHaveBeenCalledWith('無法加入照片');
      });

      describe('saving before they are ready', () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        const pressSave = () =>
          act(async () => {
            fireEvent.press(screen.getByText('儲存'));
          });
        const presignedCount = () => lastBody(api.find('POST', '/photos/presign'))?.count;
        // The Photos the Entry was given, as registered against it.
        const registered = () =>
          lastBody(
            api.calls().find(([u, init]) => String(u).endsWith('/photos') && init?.method === 'POST'),
          )?.photos;

        it('waits for them under the overlay, then saves every one', async () => {
          const onDone = jest.fn();
          const photos = processByHand();
          renderForm({ onDone });

          await pickFromLibrary(['file:///a.heic', 'file:///b.heic']);
          fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨跑');
          await pressSave();
          await wait(300);

          expect(screen.getByLabelText('儲存中')).toBeTruthy();
          expect(api.entryPosts()).toHaveLength(0);

          await photos.finish('file:///a.heic');
          await photos.finish('file:///b.heic');

          expect(presignedCount()).toBe(2);
          expect(registered()).toHaveLength(2);
          expect(screen.queryByLabelText('儲存中')).toBeNull();
          expect(onDone).toHaveBeenCalledWith({ kind: 'saved', date: '2026-08-17' });
        });

        it('closes the overlay on a failed save and keeps the photos that finished', async () => {
          api.failures.entryWrites = true;
          const photos = processByHand();
          renderForm();

          await pickFromLibrary(['file:///a.heic', 'file:///b.heic']);
          fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨跑');
          await photos.finish('file:///a.heic');
          await pressSave();
          await wait(300);
          expect(screen.getByLabelText('儲存中')).toBeTruthy();

          await photos.finish('file:///b.heic');

          expect(screen.queryByLabelText('儲存中')).toBeNull();
          expect(screen.getByText('儲存失敗，請再試一次')).toBeTruthy();
          expect(screen.getAllByLabelText('移除')).toHaveLength(2);
        });
      });

      it('keeps in a failed save\'s Draft only the photos that made it', async () => {
        // Earlier saves here leave their Drafts behind.
        await AsyncStorage.clear();
        api.failures.entryWrites = true;
        const photos = processByHand();
        renderForm();

        await pickFromLibrary(['file:///a.heic', 'file:///b.heic']);
        fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '晨跑');
        await act(async () => {
          fireEvent.press(screen.getByText('儲存'));
        });
        await photos.finish('file:///a.heic');
        await photos.fail('file:///b.heic');

        expect(screen.getByText('儲存失敗，請再試一次')).toBeTruthy();
        const [draft] = await listDrafts('2026-08-17');
        expect(draft.photos).toEqual([{ fullUri: 'file:///a.heic.full', thumbUri: 'file:///a.heic.thumb' }]);
      });

      it('keeps a photo that finishes while another is dragged', async () => {
        const photos = processByHand();
        renderForm({ draft: draftWith(1) });

        // A Draft opens on its chosen Category, so the add tile is already up.
        jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({
          canceled: false,
          assets: [{ uri: 'file:///a.heic', width: 6048, height: 8064 }],
        } as ImagePicker.ImagePickerResult);
        await pressAddTile();
        const grid = (globalThis as { __mockGridState?: { onDragRelease?: (data: { key: string }[]) => void } })
          .__mockGridState!;
        // The drag picked up only the photo that was ready when it began.
        await photos.finish('file:///a.heic');
        await act(async () => {
          grid.onDragRelease!([{ key: 'staged:0' }]);
        });

        expect(screen.getAllByLabelText('移除')).toHaveLength(2);
        fireEvent.press(screen.getByTestId('grid-item-staged:1'));
        expect(openedOn()).toBe('file:///a.heic.full');
      });

      it('says nothing of a photo that fails after the form is left', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const photos = processByHand();
        const { unmount } = renderForm();

        await pickFromLibrary(['file:///a.heic']);
        fireEvent.press(screen.getByText('取消'));
        unmount();
        await photos.fail('file:///a.heic');

        expect(alert).not.toHaveBeenCalled();
      });

      it('throws away the photos still processing on 取消', async () => {
        const onDone = jest.fn();
        const photos = processByHand();
        renderForm({ onDone });

        await pickFromLibrary(['file:///a.heic']);
        fireEvent.press(screen.getByText('取消'));
        expect(onDone).toHaveBeenCalledWith({ kind: 'cancelled' });

        await photos.finish('file:///a.heic');

        expect(onDone).toHaveBeenCalledTimes(1);
        expect(api.calls()).toHaveLength(0);
      });
    });
  });

  it('counts towards three and stops offering the tile at three', () => {
    const { unmount } = renderForm({ draft: draftWith(2) });
    expect(screen.getByText('2/3')).toBeTruthy();
    unmount();

    renderForm({ draft: draftWith(3) });
    expect(screen.queryByTestId('grid-item-__add__')).toBeNull();
  });

  it('keeps every Photo of an Entry saved under the old cap of ten', () => {
    renderForm({
      entry: {
        id: 'e1',
        date: '2026-08-17',
        position: 1,
        categoryId: 'c-sport',
        authorId: 'u1',
        content: encodeContent({ title: '舊紀錄', note: '' }),
        photos: savedPhotos(5),
      },
    });

    // All five are on screen, and the grid simply cannot gain a sixth.
    for (let i = 0; i < 5; i += 1) {
      expect(screen.getByTestId(`grid-item-photo:p${i}`)).toBeTruthy();
    }
    expect(screen.queryByTestId('grid-item-__add__')).toBeNull();
  });

  describe('the saving overlay (#92)', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());


    it('never shows for a save that is done within 300ms', async () => {
      const onDone = jest.fn();
      renderForm({ onDone });

      await fillAndSave();
      await wait(1000);

      expect(onDone).toHaveBeenCalledWith({ kind: 'saved', date: '2026-08-17' });
      expect(screen.queryByLabelText('儲存中')).toBeNull();
    });

    it('covers a save still running at 300ms, the form inert beneath it, until it is done', async () => {
      const onDone = jest.fn();
      // Storage answers nothing until released: the save stays in flight and
      // the form can be asked what it looks like mid-save.
      const release = api.holdUploads();
      renderForm({ draft: draftWith(1), onDone });

      await act(async () => {
        fireEvent.press(screen.getByText('儲存'));
      });
      await wait(299);
      expect(screen.queryByLabelText('儲存中')).toBeNull();
      await wait(1);
      expect(screen.getByLabelText('儲存中')).toBeTruthy();
      // Inert beneath it: tapping the chosen category, which normally
      // reopens the picker, changes nothing.
      fireEvent.press(screen.getByText('運動'));
      expect(screen.getByPlaceholderText('想記下什麼？')).toBeTruthy();
      expect(onDone).not.toHaveBeenCalled();

      await act(async () => {
        release();
      });
      expect(onDone).toHaveBeenCalledWith({ kind: 'saved', date: '2026-08-17' });
      expect(screen.queryByLabelText('儲存中')).toBeNull();
    });
  });

  it('saves once when 儲存 is pressed twice inside one render pass', async () => {
    renderForm({ draft: draftWith(1) });

    await act(async () => {
      fireEvent.press(screen.getByText('儲存'));
      fireEvent.press(screen.getByText('儲存'));
    });

    expect(api.entryPosts()).toHaveLength(1);
  });

  describe('taking a photo once the camera was denied (#89)', () => {
    afterEach(() => {
      jest.restoreAllMocks();
      jest.mocked(ImagePicker.getCameraPermissionsAsync).mockReset();
      jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockReset();
      jest.mocked(ImagePicker.launchCameraAsync).mockReset();
    });

    const denied = { granted: false, status: 'denied', canAskAgain: false, expires: 'never' };
    const pressTakePhoto = async () => {
      jest
        .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
        .mockImplementation((_options, choose) => choose(0));
      fireEvent.press(screen.getByText('運動'));
      await act(async () => {
        fireEvent.press(screen.getByTestId('grid-item-__add__'));
      });
    };

    it('offers Settings, and only Settings, on a 拍照 after the camera was denied', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
      jest.mocked(ImagePicker.getCameraPermissionsAsync).mockResolvedValue(denied as ImagePicker.PermissionResponse);
      renderForm();

      await pressTakePhoto();

      expect(ImagePicker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
      expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
      expect(alert).toHaveBeenCalledTimes(1);
      const [title, message, buttons] = alert.mock.calls[0];
      expect(title).toBe('無法使用相機');
      expect(message).toBe('請到設定開啟 Sprinkie 的相機權限。');
      buttons?.find((b) => b.text === '取消')?.onPress?.();
      expect(openSettings).not.toHaveBeenCalled();
      buttons?.find((b) => b.text === '開啟設定')?.onPress?.();
      expect(openSettings).toHaveBeenCalled();
    });

    it('stays silent at the moment the camera is denied', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      jest.mocked(ImagePicker.getCameraPermissionsAsync).mockResolvedValue({
        granted: false,
        status: 'undetermined',
        canAskAgain: true,
        expires: 'never',
      } as ImagePicker.PermissionResponse);
      jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue(denied as ImagePicker.PermissionResponse);
      renderForm();

      await pressTakePhoto();

      expect(ImagePicker.requestCameraPermissionsAsync).toHaveBeenCalled();
      expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled();
      expect(alert).not.toHaveBeenCalled();
      expect(screen.getByText('0/3')).toBeTruthy();
    });

    it('opens the camera as before once access is granted', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const granted = { granted: true, status: 'granted', canAskAgain: true, expires: 'never' };
      jest.mocked(ImagePicker.getCameraPermissionsAsync).mockResolvedValue(granted as ImagePicker.PermissionResponse);
      jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue(granted as ImagePicker.PermissionResponse);
      jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValue({ canceled: true, assets: null });
      renderForm();

      await pressTakePhoto();

      expect(ImagePicker.launchCameraAsync).toHaveBeenCalled();
      expect(alert).not.toHaveBeenCalled();
    });
  });

  // The PM tapped to see which photo they'd picked and lost it: a tap now
  // shows the photo, and only its ✕ removes it (#118).
  describe('tapping and removing (#118)', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    const savedEntry = (count: number) => ({
      id: 'e1',
      date: '2026-08-17',
      position: 1,
      categoryId: 'c-sport',
      authorId: 'u1',
      content: encodeContent({ title: '拍照', note: '' }),
      photos: savedPhotos(count),
    });

    it('opens the viewer on a tapped saved photo and removes nothing', () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      renderForm({ entry: savedEntry(3) });

      fireEvent.press(screen.getByTestId('grid-item-photo:p1'));

      expect(screen.getByLabelText('關閉')).toBeTruthy();
      expect(screen.getByText('2 / 3')).toBeTruthy();
      // The original, not the grid's thumbnail.
      expect(openedOn()).toBe('https://store/1.jpg');
      expect(alert).not.toHaveBeenCalled();
      expect(api.find('DELETE', '/photos/')).toBeUndefined();
      expect(screen.getByTestId('grid-item-photo:p1')).toBeTruthy();
    });

    it('opens the viewer on a tapped staged photo, counted after the saved ones', () => {
      renderForm({ entry: savedEntry(1), draft: { ...draftWith(2), entryId: 'e1' } });

      fireEvent.press(screen.getByTestId('grid-item-staged:1'));

      expect(screen.getByText('3 / 3')).toBeTruthy();
      expect(openedOn()).toBe('file:///1.jpg');
      expect(screen.getByTestId('grid-item-staged:1')).toBeTruthy();
    });

    it('opens the photo on the tapped tile after a drag reorder', async () => {
      renderForm({ draft: draftWith(3) });

      const grid = (globalThis as { __mockGridState?: { onDragRelease?: (data: { key: string }[]) => void } })
        .__mockGridState!;
      await act(async () => {
        grid.onDragRelease!([{ key: 'staged:2' }, { key: 'staged:0' }, { key: 'staged:1' }]);
      });
      // file:///0.jpg now sits second.
      fireEvent.press(screen.getByTestId('grid-item-staged:0'));

      expect(screen.getByText('2 / 3')).toBeTruthy();
      expect(openedOn()).toBe('file:///0.jpg');
    });

    it('removes a saved photo from its ✕ after the confirmation', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      renderForm({ entry: savedEntry(2) });

      fireEvent.press(within(screen.getByTestId('grid-item-photo:p1')).getByLabelText('移除'));

      expect(screen.queryByLabelText('關閉')).toBeNull();
      expect(alert).toHaveBeenCalledWith('移除這張照片？', undefined, expect.any(Array));
      expect(api.find('DELETE', '/photos/')).toBeUndefined();
      const buttons = alert.mock.calls[0][2]!;
      await act(async () => {
        buttons.find((b) => b.text === '移除')!.onPress!();
      });
      expect(api.find('DELETE', '/photos/p1')).toBeTruthy();
      expect(screen.queryByTestId('grid-item-photo:p1')).toBeNull();
      expect(screen.getByTestId('grid-item-photo:p0')).toBeTruthy();
    });

    it('removes a staged photo from its ✕ at once, with no confirmation', () => {
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      renderForm({ draft: draftWith(2) });

      fireEvent.press(within(screen.getByTestId('grid-item-staged:0')).getByLabelText('移除'));

      expect(alert).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('關閉')).toBeNull();
      expect(screen.getByText('1/3')).toBeTruthy();
      // The one left is the second photo.
      fireEvent.press(screen.getByTestId('grid-item-staged:1'));
      expect(openedOn()).toBe('file:///1.jpg');
    });

    // Reads the ✕'s size and slop rather than touching around it, the same
    // departure from #45's testing rule expectSingleLineField makes: jest
    // has no hit-testing, so this only stops the numbers shrinking. Whether
    // a real tap lands is EF.49, on a device.
    it('gives each ✕ a hit target of at least 44pt', () => {
      renderForm({ entry: savedEntry(1), draft: { ...draftWith(1), entryId: 'e1' } });

      const removes = screen.getAllByLabelText('移除');
      expect(removes).toHaveLength(2);
      for (const remove of removes) {
        const { width, height } = StyleSheet.flatten(remove.props.style);
        const slop = remove.props.hitSlop;
        expect(width + slop.left + slop.right).toBeGreaterThanOrEqual(44);
        expect(height + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);
      }
    });
  });
});

describe('title length (#90)', () => {
  it('holds a title longer than the old 40-character cap', () => {
    renderForm();
    fireEvent.press(screen.getByText('運動'));

    // An imported journal carries titles up to 72 characters, because a whole
    // thought gets written as the title. At 40 the field truncates such a
    // title the next time the entry is opened, losing text already saved.
    const title = screen.getByPlaceholderText('想記下什麼？');
    expect(title.props.maxLength).toBe(80);

    const long = '今天晚餐做了泡菜炒飯，原本都覺得很好吃，但最後吃一吃覺得荷包蛋好像臭掉了…可惡';
    fireEvent.changeText(title, long);
    expect(title.props.maxLength).toBeGreaterThanOrEqual(long.length);
  });
});

describe('the manual pass, without a device (#109)', () => {
  // EF.5
  it('closes the date sheet on a scrim tap without changing the date', async () => {
    renderForm();

    fireEvent.press(screen.getByText('日期'));
    // Browsing another month is not picking a day in it.
    fireEvent.press(screen.getByLabelText('下個月'));
    fireEvent.press(screen.getByLabelText('取消'));

    expect(screen.queryByTestId('date-picker-sheet')).toBeNull();
    expect(screen.getAllByText('8月17日 星期一').length).toBeGreaterThan(0);
    await fillAndSave();
    expect(postedEntry()?.date).toBe('2026-08-17');
  });

  // EF.12
  it('deselects on a tap of the collapsed Category row, back to the list', () => {
    renderForm({ categories: [...categories, { ...cat.food, position: 2 }] });
    fireEvent.press(screen.getByText('運動'));
    expect(screen.getByPlaceholderText('想記下什麼？')).toBeTruthy();
    expect(screen.queryByText('美食')).toBeNull();

    fireEvent.press(screen.getByText('運動'));

    // The list, as before any Category was chosen: no title, note or photos.
    expect(screen.getByPlaceholderText('類別')).toBeTruthy();
    expect(screen.getByText('運動')).toBeTruthy();
    expect(screen.getByText('美食')).toBeTruthy();
    expect(screen.getByText('新增類別')).toBeTruthy();
    expect(screen.queryByPlaceholderText('想記下什麼？')).toBeNull();
    expect(screen.queryByPlaceholderText('再多寫一些（選填）')).toBeNull();
    expect(screen.getByRole('button', { name: '儲存' })).toBeDisabled();
  });

  // EF.40
  it('offers only 新增類別 with every Category deleted, and 儲存 waits for one', async () => {
    renderForm({ categories: [] });

    // The pinned row, and no Category rows or type-to-create row above it.
    expect(screen.getByRole('button', { name: '新增類別' })).toBeTruthy();
    expect(screen.queryByText('運動')).toBeNull();
    expect(screen.queryByText(/建立「/)).toBeNull();
    expect(screen.getByPlaceholderText('類別')).toBeTruthy();
    const save = () => screen.getByRole('button', { name: '儲存' });
    expect(save()).toBeDisabled();

    fireEvent.press(screen.getByText('新增類別'));
    const sheet = within(screen.getByTestId('category-editor-sheet'));
    fireEvent.changeText(sheet.getByPlaceholderText('名稱'), '閱讀');
    await act(async () => {
      fireEvent.press(sheet.getByText('儲存'));
    });
    // One exists now, chosen into the form; 儲存 waits only for the title.
    expect(screen.getByText('閱讀')).toBeTruthy();
    expect(save()).toBeDisabled();
    fireEvent.changeText(screen.getByPlaceholderText('想記下什麼？'), '讀完一本書');
    expect(save()).toBeEnabled();
    await act(async () => {
      fireEvent.press(save());
    });
    expect(postedEntry()?.categoryId).toBe('c-new-1');
  });
});

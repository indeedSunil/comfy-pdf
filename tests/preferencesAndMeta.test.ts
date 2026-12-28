import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { TEXT_FONT_SIZES } from '../src/types/annotations';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  extractPdfMetadata,
  extractPdfOutline,
  formatFileSize,
  formatPageDimensions,
  formatPdfInfoDate,
} from '../src/core/pdfMetadata';
import { writeAnnotationsToPdf } from '../src/core/pdfSerializer';
import { hasPotentialEditableAnnotations } from '../src/core/pdfSerializerClient';
import {
  DOCUMENT_SETTINGS_STORAGE_KEY,
  getDefaultDocumentSettings,
  getDefaultPreferences,
  getDocumentSettingsKey,
  loadDocumentSettings,
  loadPreferences,
  MAX_DOCUMENT_SETTINGS_ENTRIES,
  PREFERENCES_STORAGE_KEY,
  resolveMarginTextColor,
  saveDocumentSettings,
  savePreferences,
  type DocumentSettings,
  type UserPreferences,
} from '../src/core/preferences';

class MemoryStorage {
  private map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe('preferences persistence & validation', () => {
  it('keeps autosave off on first use and when upgrading the old default', () => {
    const store = new MemoryStorage();
    expect(loadPreferences(null).autosaveEnabled).toBe(false);
    expect(loadPreferences(store).autosaveEnabled).toBe(false);
    store.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ autosaveEnabled: true, theme: 'light' }));
    expect(loadPreferences(store)).toMatchObject({ autosaveEnabled: false, theme: 'light' });
    store.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ autosaveOptIn: 'true' }));
    expect(loadPreferences(store).autosaveEnabled).toBe(false);
  });

  it('remembers explicit autosave opt-in and opt-out', () => {
    const store = new MemoryStorage();
    savePreferences({ ...getDefaultPreferences(), autosaveEnabled: true }, store);
    expect(loadPreferences(store).autosaveEnabled).toBe(true);
    savePreferences({ ...loadPreferences(store), autosaveEnabled: false }, store);
    expect(loadPreferences(store).autosaveEnabled).toBe(false);
  });

  it('offers the default text size in the font size menus', () => {
    expect(TEXT_FONT_SIZES).toContain(getDefaultDocumentSettings().textStyle.fontSize);
  });

  it('round-trips all user tool, style, dock, and sidebar preferences', () => {
    const store = new MemoryStorage();
    const custom: UserPreferences = {
      toolMode: 'ink',
      highlightColor: '#6EE7B7',
      inkColor: '#4CC2FF',
      inkWidth: 4,
      eraserMode: 'partial',
      eraserSize: 24,
      textStyle: {
        fontFamily: 'serif',
        fontSize: 18,
        color: '#2563EB',
        bold: true,
        italic: true,
        underline: false,
      },
      shapeStyle: {
        kind: 'circle',
        color: '#16A34A',
        fillColor: '#16A34A',
        strokeWidth: 0,
      },
      noteColor: '#FBCFE8',
      autosaveEnabled: false,
      toolbarPosition: 'bottom',
      theme: 'light',
      sideMarginsExpanded: true,
      sidebarOpen: true,
      sidebarTab: 'info',
    };

    savePreferences(custom, store);
    expect(loadPreferences(store)).toEqual(custom);
  });

  it('migrates legacy toolbarPosition & sideMargins keys and falls back safely on malformed JSON', () => {
    const store = new MemoryStorage();
    store.setItem('edgeflow.toolbarPosition', 'bottom');
    store.setItem('edgeflow.sideMargins', 'true');
    store.setItem(PREFERENCES_STORAGE_KEY, '{broken json');

    const loaded = loadPreferences(store);
    expect(loaded.toolbarPosition).toBe('bottom');
    expect(loaded.sideMarginsExpanded).toBe(true);
    expect(loaded.toolMode).toBe(getDefaultPreferences().toolMode);
  });

  it('sanitizes out-of-range or invalid fields without throwing', () => {
    const store = new MemoryStorage();
    store.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        toolMode: 'unknown-tool',
        inkColor: 'not-a-color',
        inkWidth: -99,
        eraserSize: 9999,
        theme: 'sepia',
        shapeStyle: { kind: 'line', strokeWidth: 0 },
      })
    );
    const loaded = loadPreferences(store);
    const defaults = getDefaultPreferences();
    expect(loaded.toolMode).toBe(defaults.toolMode);
    expect(loaded.inkColor).toBe(defaults.inkColor);
    expect(loaded.inkWidth).toBe(defaults.inkWidth);
    expect(loaded.eraserSize).toBe(defaults.eraserSize);
    expect(loaded.theme).toBe('dark');
    expect(loaded.shapeStyle.kind).toBe('line');
    expect(loaded.shapeStyle.strokeWidth).toBe(2.5);
  });
});

describe('per-PDF document settings persistence', () => {
  it('keys entries by filePath when available and falls back to fileName', () => {
    expect(getDocumentSettingsKey('/home/linus/notes.pdf', 'notes.pdf')).toBe(
      'path:/home/linus/notes.pdf'
    );
    expect(getDocumentSettingsKey(null, 'welcome.pdf')).toBe('name:welcome.pdf');
  });

  it('persists settings per PDF without leaking across different PDFs', () => {
    const store = new MemoryStorage();
    const keyA = getDocumentSettingsKey('/books/a.pdf', 'a.pdf');
    const keyB = getDocumentSettingsKey('/books/b.pdf', 'b.pdf');

    const settingsA: DocumentSettings = {
      ...getDefaultDocumentSettings(),
      zoom: 1.75,
      currentPage: 42,
      scrollLeft: 18,
      scrollTop: 12450,
      sideMarginsExpanded: true,
      sidebarOpen: true,
      sidebarTab: 'info',
      highlightColor: '#6EE7B7',
      inkColor: '#4CC2FF',
      inkWidth: 4,
      eraserMode: 'partial',
      eraserSize: 22,
      noteColor: '#FBCFE8',
      updatedAt: 1000,
    };

    saveDocumentSettings(keyA, settingsA, store);

    const loadedA = loadDocumentSettings(keyA, store);
    expect(loadedA).toEqual(settingsA);
    expect(loadDocumentSettings(keyB, store)).toBeNull();
  });

  it('sanitizes out-of-range fields and safely ignores malformed JSON', () => {
    const store = new MemoryStorage();
    store.setItem(DOCUMENT_SETTINGS_STORAGE_KEY, '{corrupt');
    expect(loadDocumentSettings('path:/a.pdf', store)).toBeNull();

    store.setItem(
      DOCUMENT_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        'path:/a.pdf': {
          zoom: 99,
          currentPage: -3,
          scrollLeft: -10,
          scrollTop: 'bad',
          inkColor: 'invalid',
          inkWidth: 0,
          eraserSize: 999,
          shapeStyle: { kind: 'line', strokeWidth: 0 },
        },
      })
    );

    const defaults = getDefaultDocumentSettings();
    const loaded = loadDocumentSettings('path:/a.pdf', store);
    expect(loaded).not.toBeNull();
    expect(loaded?.zoom).toBe(4);
    expect(loaded?.currentPage).toBeUndefined();
    expect(loaded?.scrollLeft).toBeUndefined();
    expect(loaded?.scrollTop).toBeUndefined();
    expect(loaded?.inkColor).toBe(defaults.inkColor);
    expect(loaded?.inkWidth).toBe(defaults.inkWidth);
    expect(loaded?.eraserSize).toBe(defaults.eraserSize);
    expect(loaded?.shapeStyle.kind).toBe('line');
    expect(loaded?.shapeStyle.strokeWidth).toBe(2.5);
  });

  it('evicts the oldest entries when exceeding MAX_DOCUMENT_SETTINGS_ENTRIES', () => {
    const store = new MemoryStorage();
    const base = getDefaultDocumentSettings();

    for (let i = 1; i <= MAX_DOCUMENT_SETTINGS_ENTRIES + 5; i += 1) {
      saveDocumentSettings(`path:/doc-${i}.pdf`, { ...base, currentPage: i, updatedAt: i }, store);
    }

    // Oldest 5 entries should be evicted
    for (let i = 1; i <= 5; i += 1) {
      expect(loadDocumentSettings(`path:/doc-${i}.pdf`, store)).toBeNull();
    }
    // Newest entries remain intact
    expect(loadDocumentSettings(`path:/doc-6.pdf`, store)?.currentPage).toBe(6);
    expect(
      loadDocumentSettings(`path:/doc-${MAX_DOCUMENT_SETTINGS_ENTRIES + 5}.pdf`, store)?.currentPage
    ).toBe(MAX_DOCUMENT_SETTINGS_ENTRIES + 5);
  });

  it('adapts monochrome margin text colors cleanly for dark and light modes', () => {
    expect(resolveMarginTextColor('#000000', 'dark')).toBe('#F1F3F5');
    expect(resolveMarginTextColor('#1A1A1A', 'dark')).toBe('#F1F3F5');
    expect(resolveMarginTextColor('#1A1A1A', 'light')).toBe('#1A1A1A');

    expect(resolveMarginTextColor('#FFFFFF', 'light')).toBe('#1A1A1A');
    expect(resolveMarginTextColor('#F8FAFC', 'light')).toBe('#1A1A1A');
    expect(resolveMarginTextColor('#F8FAFC', 'dark')).toBe('#F8FAFC');

    expect(resolveMarginTextColor('#D92B2B', 'dark')).toBe('#D92B2B');
    expect(resolveMarginTextColor('#D92B2B', 'light')).toBe('#D92B2B');
    expect(resolveMarginTextColor('#4CC2FF', 'dark')).toBe('#4CC2FF');
    expect(resolveMarginTextColor('#4CC2FF', 'light')).toBe('#4CC2FF');
  });
});

describe('PDF metadata & outline extraction helpers', () => {
  it('formats file sizes, PDF dates, and A4 / US Letter dimensions cleanly', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(15 * 1024 * 1024)).toBe('15.00 MB');

    expect(formatPdfInfoDate("D:20261214194500+05'45'")).toBe('2026-12-14 19:45');
    expect(formatPdfInfoDate('D:20250109')).toBe('2025-01-09');
    expect(formatPdfInfoDate('')).toBeNull();

    expect(formatPageDimensions({ pageNumber: 1, widthPt: 612, heightPt: 792 })).toContain(
      'US Letter'
    );
    expect(formatPageDimensions({ pageNumber: 1, widthPt: 595.28, heightPt: 841.89 })).toContain(
      'A4'
    );
  });

  it('extracts nested chapter outlines and metadata from a PDFDocumentProxy', async () => {
    const fakePdfDoc = {
      numPages: 120,
      getMetadata: async () => ({
        info: {
          Title: 'Operating Systems: Three Easy Pieces',
          Author: 'Remzi H. Arpaci-Dusseau',
          PDFFormatVersion: '1.7',
          CreationDate: 'D:20240815103000Z',
        },
      }),
      getDestination: async (name: string) =>
        name === 'ch2' ? [{ num: 22, gen: 0 }, { name: 'XYZ' }] : null,
      getPageIndex: async (ref: { num: number }) => (ref.num === 22 ? 34 : 0),
      getOutline: async () => [
        {
          title: '  Chapter 1:   Introduction ',
          dest: [0, { name: 'XYZ' }],
          items: [
            {
              title: '1.1 Virtualizing the CPU',
              dest: [4, { name: 'XYZ' }],
              items: [],
            },
          ],
        },
        {
          title: 'Chapter 2: Persistence',
          dest: 'ch2',
          items: [],
        },
      ],
    } as unknown as PDFDocumentProxy;

    const meta = await extractPdfMetadata(
      fakePdfDoc,
      {
        fileName: 'ostep.pdf',
        filePath: '/home/linus/Books/ostep.pdf',
        sizeBytes: 12_582_912,
      },
      { pageNumber: 1, widthPt: 612, heightPt: 792 }
    );
    expect(meta.title).toBe('Operating Systems: Three Easy Pieces');
    expect(meta.author).toBe('Remzi H. Arpaci-Dusseau');
    expect(meta.pdfVersion).toBe('1.7');
    expect(meta.creationDate).toBe('2024-08-15 10:30');
    expect(meta.pageCount).toBe(120);

    const outline = await extractPdfOutline(fakePdfDoc);
    expect(outline).toHaveLength(2);
    expect(outline[0].title).toBe('Chapter 1: Introduction');
    expect(outline[0].pageNumber).toBe(1);
    expect(outline[0].children[0].title).toBe('1.1 Virtualizing the CPU');
    expect(outline[0].children[0].pageNumber).toBe(5);
    expect(outline[1].title).toBe('Chapter 2: Persistence');
    expect(outline[1].pageNumber).toBe(35);
  });

  it('pre-detects whether raw PDF bytes can contain editable annotations without false negatives', async () => {
    const plainDoc = await PDFDocument.create();
    plainDoc.addPage([612, 792]);
    const plainBytes = await plainDoc.save({ useObjectStreams: false });
    expect(hasPotentialEditableAnnotations(plainBytes)).toBe(false);

    const annotatedBytes = await writeAnnotationsToPdf(
      plainBytes,
      [
        {
          id: 'note-margin-1',
          type: 'note',
          pageIndex: 0,
          x: -120,
          y: 650,
          color: '#FEF08A',
          text: 'Margin study note',
          createdByApp: true,
        },
      ],
      new Set()
    );
    expect(hasPotentialEditableAnnotations(annotatedBytes)).toBe(true);
  });
});

it('keeps independent custom font defaults per document and validates both editors', () => {
  const store = new MemoryStorage();
  const defaults = getDefaultDocumentSettings();
  saveDocumentSettings('notes', {
    ...defaults,
    textStyle: { ...defaults.textStyle, fontFamily: 'dm-sans', fontSize: 81.25 },
    noteFont: { fontFamily: 'caveat', fontSize: 14.5 },
  }, store);
  expect(loadDocumentSettings('notes', store)).toMatchObject({
    textStyle: { fontFamily: 'dm-sans', fontSize: 81.25 },
    noteFont: { fontFamily: 'caveat', fontSize: 14.5 },
  });
  store.setItem(DOCUMENT_SETTINGS_STORAGE_KEY, JSON.stringify({
    bad: { textStyle: { fontFamily: 'toString', fontSize: 0 }, noteFont: { fontFamily: 'url(x)', fontSize: 145 } },
    old: { noteColor: '#FFEF22' },
  }));
  expect(loadDocumentSettings('bad', store)).toMatchObject({
    textStyle: defaults.textStyle, noteFont: defaults.noteFont,
  });
  expect(loadDocumentSettings('old', store)?.noteFont).toEqual(defaults.noteFont);
});

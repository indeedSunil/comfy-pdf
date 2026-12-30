import { PageChoices } from './PageChoices';
import { useState, useRef } from 'react';
import {
  ArrowDown,
  ArrowUp,
  FilePlus2,
  Files,
  FileMinus2,
  FileOutput,
  FileImage,
  ListOrdered,
  Copy,
  Combine,
  Scissors,
  Stamp,
  GalleryVerticalEnd,
  Shrink,
  X,
} from 'lucide-react';
import type { ToolInput, Operation } from '../core/pdfTools';
import type { ExportFormat } from '../core/exportFile';
import { readAnnotationsOffThread, writeAnnotationsOffThread } from '../core/pdfSerializerClient';
import { prepareImageFile } from '../core/imageUtils';
import { formatFileSize } from '../core/pdfMetadata';
import { EditorDialog } from './PaperDialog';

const tools = {
  merge: [Combine, 'Merge PDFs', 'Combine files in order'],
  split: [Scissors, 'Split PDF', 'Separate at page breaks'],
  compress: [Shrink, 'Compress PDF', 'Reduce file size losslessly'],
  extract: [FileOutput, 'Extract pages', 'Keep a selection of pages'],
  insert: [FilePlus2, 'Add pages', 'Insert paper anywhere'],
  remove: [FileMinus2, 'Remove pages', 'Leave out selected pages'],
  order: [GalleryVerticalEnd, 'Reorder pages', 'Change the page sequence'],
  duplicate: [Copy, 'Duplicate pages', 'Repeat selected pages'],
  images: [Files, 'Images to PDF', 'Combine photos and scans'],
  image: [FileImage, 'PDF to image', 'Save a page as PNG or JPEG'],
  numbers: [ListOrdered, 'Page numbers', 'Number pages in the footer'],
  watermark: [Stamp, 'Watermark', 'Add a diagonal text stamp'],
} as const;
export type Tool = keyof typeof tools;
export type Panel = Tool | 'unlock' | 'tools' | 'export' | 'clear' | 'reset';
export function ToolGrid({ onChoose }: { onChoose: (tool: Tool) => void }) {
  const [expanded, setExpanded] = useState(false);
  const primary: Tool[] = ['merge', 'split', 'insert', 'remove'];
  const visible = expanded
    ? [...primary, ...(Object.keys(tools) as Tool[]).filter((tool) => !primary.includes(tool))]
    : primary;
  return (
    <>
      <div className="pdf-tools-grid">
        {visible.map((key) => {
          const [Icon, label, detail] = tools[key];
          return (
            <button key={key} className={'tool-choice choice-' + key} onClick={() => onChoose(key)}>
              <Icon size={22} strokeWidth={1.75} />
              <span>
                <strong>{label}</strong>
                <small>{detail}</small>
              </span>
            </button>
          );
        })}
      </div>
      <button
        className="icon-btn more-tools"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? 'Show fewer tools' : 'See 8 more tools'}
      </button>
    </>
  );
}

type FileEntry = { name: string; count?: number; file?: File };
interface Props {
  panel: Exclude<Panel, 'unlock'>;
  current?: {
    name: string;
    count: number;
    page: number;
    board: boolean;
    margins: boolean;
    autosave: boolean;
  };
  onChoose: (key: Tool) => void;
  onClose: () => void;
  onResult: (file: ToolInput, compact: boolean) => Promise<void>;
  getBytes: (expand: boolean) => Promise<Uint8Array>;
  onConfirm: (kind: 'reset' | 'clear') => Promise<void>;
}
export function PdfTools({ panel, current, onChoose, onClose, onResult, getBytes, onConfirm }: Props) {
  const images = panel === 'images';
  const multiple = panel === 'merge' || images;
  const exporting = panel === 'export' || panel === 'image';
  const reset = panel === 'clear' || panel === 'reset';
  const [files, setFiles] = useState<FileEntry[]>(current && !images ? [current] : []);
  const [pages, setPages] = useState('');
  const [text, setText] = useState('');
  const [start, setStart] = useState(1);
  const [strength, setStrength] = useState(24);
  const [format, setFormat] = useState<ExportFormat>(panel === 'image' ? 'png' : 'pdf');
  const [page, setPage] = useState(current?.page ?? 1);
  const [scale, setScale] = useState(2);
  const [marginChoice, setMarginChoice] = useState<boolean>();
  const expand = marginChoice ?? current?.margins ?? false;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');
  const input = useRef<HTMLInputElement>(null);
  if (panel === 'tools')
    return (
      <EditorDialog title="PDF tools" onClose={onClose}>
        <ToolGrid onChoose={onChoose} />
      </EditorDialog>
    );
  const title =
    panel === 'export'
      ? 'Export'
      : panel === 'reset'
        ? current?.board
          ? 'Reset board'
          : 'Reset PDF'
        : panel === 'clear'
          ? 'Clear all annotations'
          : tools[panel][1];
  const count = files[0]?.count ?? 0;
  const ranges = ['extract', 'order', 'remove', 'split', 'duplicate', 'numbers', 'watermark'].includes(
    panel,
  );
  const allPages = panel === 'numbers' || panel === 'watermark';
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    setSummary('');
    try {
      await task();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  async function addFiles(chosen: File[]) {
    const list: FileEntry[] = [];
    for (const file of chosen) {
      if (images) list.push({ name: file.name, file });
      else {
        const { PDFDocument, EncryptedPDFError } = await import('pdf-lib');
        const doc = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false }).catch(
          (error) => {
            if (error instanceof EncryptedPDFError)
              throw Error('Open the protected PDF in a tab and use Remove password before processing it.');
            throw error;
          },
        );
        list.push({ name: file.name, file, count: doc.getPageCount() });
      }
    }
    setFiles((prev) => (multiple ? [...prev, ...list] : list));
    setPage(1);
  }
  function move(index: number, delta: number) {
    const list = files.slice();
    list.splice(index + delta, 0, ...list.splice(index, 1));
    setFiles(list);
  }
  async function execute() {
    if (panel === 'clear' || panel === 'reset') {
      await onConfirm(panel);
      onClose();
      return;
    }
    const currentBytes = async (entry: FileEntry) =>
      entry.file ? new Uint8Array(await entry.file.arrayBuffer()) : getBytes(false);
    if (exporting) {
      if (format !== 'pdf' && (!Number.isInteger(page) || page < 1 || page > count))
        throw Error('Choose a page from 1 to ' + count + '.');
      const { exportFile } = await import('../core/exportFile');
      let bytes = files[0].file ? await currentBytes(files[0]) : await getBytes(expand);
      if (files[0].file && expand) {
        const annotations = await readAnnotationsOffThread(bytes);
        bytes = await writeAnnotationsOffThread(bytes, annotations, new Set(), true, {
          expandMargins: true,
        });
      }
      if (await exportFile(bytes, files[0].name, format, page, scale)) onClose();
      return;
    }
    const { runPdfTool, imagesToPdf } = await import('../core/pdfTools');
    if (images) {
      const prepared = [];
      for (const entry of files) prepared.push(await prepareImageFile(entry.file!));
      await onResult({ name: 'Images.pdf', bytes: await imagesToPdf(prepared) }, false);
    } else {
      const inputs = [];
      for (const entry of files) inputs.push({ name: entry.name, bytes: await currentBytes(entry) });
      const results = await runPdfTool(panel as Operation, inputs, { pages, text, start, strength });
      for (const result of results) await onResult(result, panel === 'compress');
      if (panel === 'compress') {
        setSummary(
          'Opened in a new tab. ' +
            formatFileSize(inputs[0].bytes.length) +
            ' → ' +
            formatFileSize(results[0].bytes.length),
        );
        return;
      }
    }
    onClose();
  }
  return (
    <EditorDialog
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {summary ? (
        <p role="status">{summary}</p>
      ) : reset ? (
        <>
          <p>
            Are you sure you want to{' '}
            {panel === 'clear'
              ? 'erase all editable annotations from'
              : 'restore the opening version of'}{' '}
            <strong>{current?.name}</strong>?
          </p>
          <p className="tool-help">
            {panel === 'clear'
              ? 'Highlights, ink, text, shapes, notes, images and margin edits will be removed from every page. The pages stay in place.'
              : 'This discards all changes since opening this tab, including inserted pages. The original annotations will return.'}{' '}
            You can undo this change while the tab is open.
            {current?.autosave && ' Autosave is on and will save this change.'}
          </p>
        </>
      ) : (
        <fieldset className="tool-form" disabled={busy}>
          {files.length > 0 && (
            <ol className="tool-files">
              {files.map(({ name, count, file }, i) => (
                <li key={i}>
                  <span title={name}>{name}</span>
                  <small>{count ? count + ' pg' : file ? formatFileSize(file.size) : ''}</small>
                  {multiple && (
                    <>
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={!i}
                        aria-label={'Move up ' + name}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUp size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={i === files.length - 1}
                        aria-label={'Move down ' + name}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDown size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={'Remove ' + name}
                        onClick={() => setFiles(files.filter((_, j) => i !== j))}
                      >
                        <X size={14} />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
          {(!current || multiple) && (
            <>
              <input
                type="file"
                hidden
                ref={input}
                multiple={multiple}
                accept={
                  images ? 'image/png,image/jpeg,image/webp,image/gif,image/bmp' : 'application/pdf,.pdf'
                }
                onChange={(e) => {
                  const chosen = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (chosen.length) void run(() => addFiles(chosen));
                }}
              />
              <button className="choose-files" onClick={() => input.current?.click()}>
                <FilePlus2 size={18} />
                {images
                  ? 'Choose images'
                  : multiple
                    ? 'Add PDFs'
                    : files.length
                      ? 'Change PDF'
                      : 'Choose PDF'}
              </button>
            </>
          )}
          {ranges && count > 0 && (
            <PageChoices
              key={files[0].name + (files[0].file?.lastModified ?? '')}
              count={count}
              pages={pages}
              setPages={setPages}
              source={async () =>
                files[0].file ? new Uint8Array(await files[0].file.arrayBuffer()) : getBytes(false)
              }
              label={
                panel === 'remove'
                  ? 'Select pages to remove'
                  : panel === 'split'
                    ? 'Select pages to split after'
                    : panel === 'order'
                      ? 'Select pages in their new order'
                      : 'Select pages'
              }
            />
          )}
          {ranges && (
            <>
              <label className="tool-field">
                {panel === 'split'
                  ? 'Split after pages'
                  : panel === 'order'
                    ? 'New page order'
                    : 'Pages'}
                <input
                  value={pages}
                  onChange={(e) => setPages(e.target.value)}
                  placeholder={
                    allPages
                      ? 'All pages'
                      : panel === 'split'
                        ? '2, 5'
                        : panel === 'order'
                          ? '3, 1-2'
                          : '1, 3-5'
                  }
                />
              </label>
              <small>
                {panel === 'split'
                  ? 'Separate the document at each break. Each part opens in a new tab.'
                  : panel === 'order'
                    ? 'List every page once. Descending ranges reverse the order.'
                    : 'Use commas and ranges, for example 1, 3-5.'}
              </small>
            </>
          )}
          {panel === 'numbers' && (
            <label>
              Start at
              <input
                type="number"
                min="0"
                value={start}
                onChange={(e) => setStart(e.target.valueAsNumber)}
              />
            </label>
          )}
          {panel === 'watermark' && (
            <>
              <label className="tool-field">
                Watermark text
                <input
                  value={text}
                  maxLength={140}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Draft"
                />
              </label>
              <label>
                Opacity
                <input
                  type="range"
                  value={strength}
                  min={5}
                  max={100}
                  onChange={(e) => setStrength(+e.target.value)}
                />
                {strength}%
              </label>
            </>
          )}
          {exporting ? (
            <>
              <label>
                Format
                <select
                  aria-label="Format"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as ExportFormat)}
                >
                  {panel === 'export' && <option value="pdf">PDF · all pages</option>}
                  <option value="png">PNG image</option>
                  <option value="jpeg">JPEG image</option>
                </select>
              </label>
              {format !== 'pdf' && (
                <>
                  <label>
                    Page
                    <input
                      type="number"
                      min={1}
                      max={count || 1}
                      value={page || ''}
                      onChange={(e) => setPage(+e.target.value)}
                    />
                  </label>
                  <label>
                    Resolution
                    <select
                      aria-label="Resolution"
                      value={scale}
                      onChange={(e) => setScale(+e.target.value)}
                    >
                      {[1, 2, 3, 4].map((n) => (
                        <option key={n} value={n}>
                          {n * 72} dpi
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {!current?.board && (
                <label>
                  Include side margins
                  <input
                    type="checkbox"
                    checked={expand}
                    onChange={(e) => setMarginChoice(e.target.checked)}
                  />
                </label>
              )}
              <p className="tool-help">
                {current?.board
                  ? 'The page fits your drawing.'
                  : expand
                    ? 'Widen each page to show margin edits in other viewers.'
                    : format === 'pdf'
                      ? 'Keep the original width. Side notes remain available in ComfyPDF.'
                      : 'Only the original page area appears in the image.'}{' '}
                {current && 'Includes unsaved edits.'}
              </p>
            </>
          ) : (
            <p className="tool-help">Results open in new tabs. Your source files stay unchanged.</p>
          )}
        </fieldset>
      )}
      {busy && <progress aria-label="Processing files" />}
      {error && (
        <div role="alert" className="tool-error">
          {error}
        </div>
      )}
      <footer>
        {!summary && (
          <button className="icon-btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
        )}
        <button
          className={'icon-btn ' + (reset ? 'confirm-danger' : 'primary')}
          disabled={busy || (!reset && files.length < (panel === 'merge' ? 2 : 1))}
          onClick={() => (summary ? onClose() : void run(execute))}
        >
          {busy
            ? 'Working…'
            : summary
              ? 'Done'
              : panel === 'clear'
                ? 'Erase all'
                : reset
                  ? 'Reset'
                  : exporting
                    ? 'Export'
                    : title}
        </button>
      </footer>
    </EditorDialog>
  );
}

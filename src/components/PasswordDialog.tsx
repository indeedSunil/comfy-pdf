import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, FilePlus2, LockKeyhole } from 'lucide-react';
import type { ToolInput } from '../core/pdfTools';
import { removePdfPassword } from '../core/pdfPassword';
import { EditorDialog } from './PaperDialog';

export type PasswordRequest = {
  name: string;
  incorrect: boolean;
  respond: (password: string | null) => void;
};

type Props =
  | { mode: 'open'; request: PasswordRequest }
  | {
      mode: 'remove';
      current?: ToolInput;
      onClose: () => void;
      onResult: (file: ToolInput) => Promise<void>;
    };

export function PasswordDialog(props: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const opening = props.mode === 'open';
  const name = opening ? props.request.name : (file?.name ?? props.current?.name);
  const request = opening ? props.request : undefined;
  useEffect(() => {
    if (!request || !field.current) {
      if (!opening && props.current) field.current?.focus();
      return;
    }
    field.current.value = '';
    field.current.focus();
    setShow(false);
  }, [request, opening]);
  const close = () => {
    if (!busy) opening ? props.request.respond(null) : props.onClose();
  };
  const submit = async () => {
    const password = field.current?.value;
    if (!password || busy) return;
    if (opening) return props.request.respond(password);
    setBusy(true);
    setError('');
    try {
      const input = file
        ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
        : props.current;
      if (!input) throw Error('Choose a PDF first.');
      const unlocked = await removePdfPassword(input, password);
      await props.onResult(unlocked);
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open this PDF.');
      requestAnimationFrame(() => field.current?.select());
    } finally {
      setBusy(false);
    }
  };
  return (
    <EditorDialog title={opening ? 'Password required' : 'Remove password'} onClose={close}>
      <form
        className="password-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        autoComplete="off"
      >
        {name && (
          <p className="protected-file">
            <LockKeyhole size={16} />
            <strong>{name}</strong>
          </p>
        )}
        {!opening && (
          <>
            <input
              type="file"
              hidden
              accept=".pdf,application/pdf"
              ref={picker}
              onChange={(e) => {
                const picked = e.target.files?.[0];
                e.target.value = '';
                if (!picked) return;
                setFile(picked);
                setError('');
                setShow(false);
                if (field.current) {
                  field.current.value = '';
                  field.current.focus();
                }
              }}
            />
            <button
              type="button"
              className="icon-btn choose-files"
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              <FilePlus2 size={16} />
              {name ? 'Choose another PDF' : 'Choose PDF'}
            </button>
          </>
        )}
        <p className="tool-help">
          {opening
            ? 'Open this PDF for reading. To edit it, use Remove password after opening.'
            : 'Enter the current password to open an editable, unprotected copy in a new tab. The original stays protected.'}
        </p>
        <label htmlFor="pdf-password">PDF password</label>
        <div className="password-field">
          <input
            type={show ? 'text' : 'password'}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            id="pdf-password"
            ref={field}
            disabled={busy || !name}
            autoFocus
            required
          />
          <button
            className="icon-btn"
            type="button"
            aria-label={show ? 'Hide password' : 'Show password'}
            onClick={() => setShow(!show)}
          >
            {show ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        {(error || (opening && props.request.incorrect)) && (
          <div role="alert" className="tool-error">
            {error || 'Incorrect password. Try again.'}
          </div>
        )}
        <footer>
          <button type="button" className="icon-btn" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="icon-btn primary" type="submit" disabled={!name || busy}>
            {busy ? 'Opening…' : opening ? 'Open PDF' : 'Remove password'}
          </button>
        </footer>
      </form>
    </EditorDialog>
  );
}

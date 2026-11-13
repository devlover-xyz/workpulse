// WYSIWYG description editor (Tiptap). The value is a JSON document string; older plain-text
// descriptions are shown as paragraphs and become a document the first time they are saved.
import { useEffect, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';

export function toDoc(value) {
  const text = (value || '').trim();
  if (!text) return { type: 'doc', content: [{ type: 'paragraph' }] };
  if (text.startsWith('{')) {
    try {
      const doc = JSON.parse(text);
      if (doc && doc.type === 'doc') return doc;
    } catch { /* plain text */ }
  }
  return {
    type: 'doc',
    content: text.split('\n').map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
  };
}

const safeUrl = (url) => /^(https?:\/\/|mailto:)/i.test(url.trim());

export default function RichText({ value, onSave, label = 'Description', placeholder = 'Add a more detailed description…' }) {
  const [editing, setEditing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState('');
  const [, setTick] = useState(0); // re-render so the toolbar reflects the selection

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Underline,
      Link.configure({ openOnClick: 'whenNotEditable', autolink: true, protocols: ['mailto'], HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' } }),
    ],
    content: toDoc(value),
    editable: false,
    editorProps: {
      attributes: { class: 'rt-content', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label },
      handleKeyDown: (_view, event) => {
        // Keep Escape from closing the whole card while typing.
        if (event.key === 'Escape') event.stopPropagation();
        return false;
      },
    },
    onTransaction: () => setTick((n) => n + 1),
  });

  // Follow the saved value (e.g. after another save) while not editing.
  useEffect(() => {
    if (editor && !editing) editor.commands.setContent(toDoc(value), false);
  }, [editor, value, editing]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(editing);
    if (editing) editor.commands.focus('end');
  }, [editor, editing]);

  if (!editor) return <div className="description">{placeholder}</div>;

  const empty = !(value || '').trim();
  if (!editing) {
    if (empty) return <button className="description empty" onClick={() => setEditing(true)}>{placeholder}</button>;
    const open = (e) => { if (!e.target.closest('a')) setEditing(true); };
    return (
      <div className="description rt" role="button" tabIndex={0} aria-label={`Edit ${label.toLowerCase()}`}
        onClick={open} onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}>
        <EditorContent editor={editor} />
      </div>
    );
  }

  const cancel = () => {
    editor.commands.setContent(toDoc(value), false);
    setLinking(false);
    setEditing(false);
  };
  const save = async () => {
    const next = editor.isEmpty ? null : JSON.stringify(editor.getJSON());
    if (await onSave(next)) { setLinking(false); setEditing(false); }
  };
  const chain = () => editor.chain().focus();
  const openLink = () => {
    setUrl(editor.getAttributes('link').href || 'https://');
    setLinking(true);
  };
  const applyLink = () => {
    const href = url.trim();
    if (!href || href === 'https://') chain().extendMarkRange('link').unsetLink().run();
    else if (safeUrl(href)) chain().extendMarkRange('link').setLink({ href }).run();
    else return;
    setLinking(false);
  };

  const tools = [
    ['Bold', <b>B</b>, () => chain().toggleBold().run(), editor.isActive('bold')],
    ['Italic', <i>I</i>, () => chain().toggleItalic().run(), editor.isActive('italic')],
    ['Underline', <u>U</u>, () => chain().toggleUnderline().run(), editor.isActive('underline')],
    ['Strikethrough', <s>S</s>, () => chain().toggleStrike().run(), editor.isActive('strike')],
    null,
    ['Heading 1', 'H1', () => chain().toggleHeading({ level: 1 }).run(), editor.isActive('heading', { level: 1 })],
    ['Heading 2', 'H2', () => chain().toggleHeading({ level: 2 }).run(), editor.isActive('heading', { level: 2 })],
    ['Heading 3', 'H3', () => chain().toggleHeading({ level: 3 }).run(), editor.isActive('heading', { level: 3 })],
    null,
    ['Bullet list', '• List', () => chain().toggleBulletList().run(), editor.isActive('bulletList')],
    ['Numbered list', '1. List', () => chain().toggleOrderedList().run(), editor.isActive('orderedList')],
    ['Quote', '❝', () => chain().toggleBlockquote().run(), editor.isActive('blockquote')],
    ['Code', '</>', () => chain().toggleCodeBlock().run(), editor.isActive('codeBlock')],
    ['Link', 'Link', openLink, editor.isActive('link')],
    null,
    ['Undo', '↶', () => chain().undo().run(), false, !editor.can().undo()],
    ['Redo', '↷', () => chain().redo().run(), false, !editor.can().redo()],
  ];

  return (
    <div className="rt-editor" onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }}>
      <div className="rt-toolbar" role="toolbar" aria-label="Formatting">
        {tools.map((t, i) => (t === null
          ? <span key={i} className="rt-sep" aria-hidden="true" />
          : (
            <button key={t[0]} type="button" className={`rt-tool${t[3] ? ' active' : ''}`} title={t[0]} aria-label={t[0]}
              aria-pressed={t[3]} disabled={t[4]} onMouseDown={(e) => e.preventDefault()} onClick={t[2]}>{t[1]}</button>
          )))}
      </div>
      {linking && (
        <form className="rt-link" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); applyLink(); }}>
          <input autoFocus aria-label="Link address" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…"
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setLinking(false); } }} />
          <button className="btn small">Apply</button>
          {editor.isActive('link') && (
            <button type="button" className="btn ghost small" onClick={() => { chain().extendMarkRange('link').unsetLink().run(); setLinking(false); }}>Remove</button>
          )}
          {url.trim() && url.trim() !== 'https://' && !safeUrl(url) && <span className="small muted">Use an http(s) or mailto address</span>}
        </form>
      )}
      <div className="rt"><EditorContent editor={editor} /></div>
      <div className="row-actions">
        <button type="button" className="btn primary small" onClick={save}>Save</button>
        <button type="button" className="btn ghost small" onClick={cancel}>Cancel</button>
      </div>
    </div>
  );
}

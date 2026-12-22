import { mapHighlights } from '../shared/highlights.mjs';
import { useMemo, useState } from 'react';
import { createShapeId, GeoShapeUtil, HTMLContainer, Rectangle2d, toRichText, useValue } from 'tldraw';
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript.js';
import 'prismjs/components/prism-python.js';
import 'prismjs/components/prism-json.js';
import 'prismjs/components/prism-sql.js';
import 'prismjs/components/prism-rust.js';
import 'prismjs/components/prism-go.js';
import 'prismjs/components/prism-bash.js';
import 'prismjs/components/prism-yaml.js';
import { codeOptions, codeSize, enclosingSize, languages, lineHeight, maxCode } from '../shared/code.mjs';
import { label } from '../shared/selection.mjs';

const font = '16px/25px "tldraw_mono", monospace';
const colors = {
  keyword: ['#7841b6','#cfabff'], builtin: ['#8545ad','#dbb5fd'],
  comment: ['#52687a','#95a9c0'], string: ['#176a48','#96dfad'],
  number: ['#9d4b0a','#ffc381'], boolean: ['#a33362','#ff95bd'],
  'class-name': ['#016779','#68d9e0'], function: ['#2850b8','#93beff'],
  property: ['#005fa5','#9acbff'], operator: ['#ae3357','#ff9aa8'],
};

// Render only text nodes, never highlighted HTML. Split multiline tokens
// into runs so comments keep their colour across line numbers and exports.
function tokenize(source, language) {
  const lines = [[]];
  function add(token, role) {
    if (Array.isArray(token)) return token.forEach(t => add(t, role));
    if (typeof token !== 'string') return add(token.content, token.type);
    token.split(/\r?\n/).forEach((text, i) => {
      if (i) lines.push([]);
      if (text) lines.at(-1).push({ text, role });
    });
  }
  const grammar = languages.includes(language) && Prism.languages[language];
  try { add(grammar ? Prism.tokenize(source, grammar) : source); }
  catch { lines.length = 1; lines[0] = []; add(source); }
  return lines;
}

export function Source({ shape, dark }) {
  const { w, h } = shape.props;
  const { language, filename, highlightLines, lineNumbers } = codeOptions(shape);
  const source = label(shape);
  const lines = useMemo(() => tokenize(source, language), [source, language]);
  const { gutter } = codeSize(source, codeOptions(shape));
  const muted = dark ? '#9dafc8' : '#536880';
  const marked = new Set(highlightLines);
  return <svg width={w} height={h} style={{ font, tabSize: 4 }} fill={dark ? '#e7edf7' : '#17253a'}>
    <rect x={1} y={1} width={w-2} height={h-2} rx={12} fill={dark ? '#111926' : '#f8fafd'} stroke={dark ? '#42516a' : '#bdccdc'}/>
    <path d={`M1 40H${w-1}`} stroke={dark ? '#38475f' : '#d0dae7'}/>
    <text x={16} y={26} fill={muted}>{filename ? filename + '  ·  ' : ''}{language}</text>
    {lines.map((runs, i) => <g key={i} transform={`translate(0 ${54 + i * lineHeight})`}>
      {marked.has(i+1) && <rect x={2} width={w-4} height={lineHeight} fill={dark ? '#253c5c' : '#dfedff'}/>}
      {lineNumbers && <text x={gutter-16} y={18} textAnchor="end" fill={muted}>{i+1}</text>}
      <text x={gutter} y={18} style={{whiteSpace:'pre'}}>{runs.map(({text, role}, j) =>
        <tspan key={j} fill={colors[role]?.[Number(dark)]}>{text}</tspan>)}</text>
    </g>)}
  </svg>;
}

const stop = e => e.stopPropagation();
function Block({ editor, shape }) {
  const editing = useValue('editing code', () => editor.getEditingShapeId() === shape.id, [editor, shape.id]);
  const dark = useValue('code theme', () => editor.user.getIsDarkMode(), [editor]);
  const [copy, setCopy] = useState('Copy');
  const opts = codeOptions(shape), source = label(shape);
  const { gutter } = codeSize(source, opts);
  const [lostMarks, setLostMarks] = useState(false);
  function update(code, options = opts) {
    if (code !== source && opts.highlightLines?.length) {
      const mapped = mapHighlights(source, code, opts.highlightLines);
      options = {...options,highlightLines:mapped.lines};
      if (mapped.lost) setLostMarks(true);
    }
    const { w, h } = codeSize(code, options);
    if (code.length > maxCode || Math.max(w,h) > 100000) return;
    const props = { w, h, richText: toRichText(code), growY: 0 };
    const updates = [{ id:shape.id, type:'geo', props, meta:{ ...shape.meta, whiteboardCode: options } }];
    const frame = editor.getShape(shape.parentId);
    if (frame?.type === 'frame' && !shape.rotation) {
      updates.push({ id:frame.id, type:'frame', props:enclosingSize(frame, {...shape, props}) });
    }
    editor.updateShapes(updates);
  }
  return <HTMLContainer data-code={opts.language} style={{width:shape.props.w, height:shape.props.h}}>
    <Source shape={shape} dark={dark}/>
    <button style={{position:'absolute',right:12,top:6,pointerEvents:'all',color:dark?'#b6d5ff':'#22467c',font,background:'transparent',border:0,cursor:'pointer'}}
      onPointerDown={stop} onClick={async e=>{
        stop(e);
        try { await navigator.clipboard.writeText(source); setCopy('Copied'); }
        catch { setCopy('Denied'); }
        setTimeout(()=>setCopy('Copy'),1500);
      }}>{copy}</button>
    {editing && <>
      {lostMarks && <button role="status" onPointerDown={stop} onClick={()=>setLostMarks(false)}
        style={{position:'absolute',top:-32,left:0,pointerEvents:'all',background:'#ffedba',color:'#442c00',padding:5}}>
        Unmatched highlights cleared · Dismiss
      </button>}
      <select aria-label="Code language" value={opts.language} onPointerDown={stop} onKeyDown={stop}
        style={{position:'absolute',top:7,right:92,pointerEvents:'all',font}}
        onChange={e=>update(source,{...opts,language:e.target.value})}>
        {languages.map(l=><option key={l}>{l}</option>)}
      </select>
      <textarea autoFocus aria-label="Source code" spellCheck={false} wrap="off" maxLength={maxCode}
        style={{position:'absolute',left:gutter,top:54,width:shape.props.w-gutter,height:shape.props.h-54,
          font,tabSize:4,padding:0,margin:0,border:0,outline:0,resize:'none',overflow:'hidden',background:'transparent',
          color:'transparent',caretColor:dark?'white':'black',pointerEvents:'all',userSelect:'text'}}
        value={source} onChange={e=>update(e.target.value)} onPointerDown={stop} onCopy={stop} onPaste={stop} onCut={stop}
        onKeyDown={e=>{
          stop(e);
          if (e.key === 'Escape') editor.complete();
          if (e.key === 'Tab') {
            e.preventDefault();
            e.target.setRangeText('\t',e.target.selectionStart,e.target.selectionEnd,'end');
            update(e.target.value);
          }
        }}/>
    </>}
  </HTMLContainer>;
}

export function addCode(editor) {
  const id = createShapeId(), {x,y} = editor.getViewportPageBounds().center;
  const options = {language:'typescript', lineNumbers:true, highlightLines:[]};
  const {w,h} = codeSize('',options);
  editor.markHistoryStoppingPoint('insert code');
  editor.createShape({id,type:'geo',x:x-w/2,y:y-h/2,props:{w,h,geo:'rectangle',font:'mono',richText:toRichText('')},
    meta:{whiteboardCode:options}}).select(id).setEditingShape(id);
}

// Keep ordinary geometric shapes on the native rendering and editing path.
export class CodeGeoUtil extends GeoShapeUtil {
  component(s) { return codeOptions(s) ? <Block shape={s} editor={this.editor}/> : super.component(s); }
  toSvg(s,ctx) { return codeOptions(s) ? <Source shape={s} dark={ctx.isDarkMode}/> : super.toSvg(s,ctx); }
  getGeometry(s) { return codeOptions(s) ? new Rectangle2d({width:s.props.w,height:s.props.h,isFilled:true}) : super.getGeometry(s); }
  canResize(s) { return codeOptions(s) ? false : super.canResize(s); }
  onBeforeCreate(s) { if (!codeOptions(s)) return super.onBeforeCreate(s); }
  onBeforeUpdate(a,b) {
    if (!codeOptions(b)) return super.onBeforeUpdate(a,b);
    // The shared geo style picker can also target mixed selections.
    // A code block must stay a rectangle with a monospace fallback.
    if (b.props.geo !== 'rectangle' || b.props.font !== 'mono') {
      return {...b, props:{...b.props, geo:'rectangle', font:'mono'}};
    }
  }
}

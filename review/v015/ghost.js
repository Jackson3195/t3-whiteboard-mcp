// One live panel, one revision. Apply locally as one undoable editor operation.
let dispose
export function preview(editor, msg, current, fresh) {
  dispose?.()
  const layer = document.createElement('div')
  layer.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:500'
  document.querySelector('.canvas').append(layer)
  const bar = document.createElement('div')
  bar.style.cssText='position:absolute;bottom:18px;left:24px;padding:12px;background:#182344;color:white;border-radius:12px;pointer-events:auto;font:15px system-ui'
  bar.textContent='Preview · '+msg.moves.length+(msg.moves.length===1?' change  ':' changes  ')
  const shadows=msg.moves.map(move=>{
    const box=document.createElement('div')
    box.dataset.ghost=move.id
    box.style.cssText='position:absolute;box-sizing:border-box;background:#f59e0b18;border:3px dashed #d97706;border-radius:6px'
    layer.append(box)
    return box
  })
  layer.append(bar)
  let raf
  dispose=()=>{cancelAnimationFrame(raf);layer.remove();dispose=null}
  const page=editor.getCurrentPageId()
  function invalidate(){
    cancelAnimationFrame(raf)
    for(const box of shadows) box.remove()
    bar.textContent='Preview closed because the board or page changed. Request a new preview.'
    bar.setAttribute('role','status')
    const close=dispose
    setTimeout(()=>{ if(close===dispose) close() },5000)
  }
  function refresh(){
    if(!layer.isConnected) return
    if(fresh && (!fresh() || page!==editor.getCurrentPageId())) return invalidate()
    const z=editor.getZoomLevel()
    msg.moves.forEach((m,i)=>{
      const {x,y}=editor.pageToViewport(m)
      Object.assign(shadows[i].style,{left:x+'px',top:y+'px',width:m.w*z+'px',height:m.h*z+'px'})
    })
    raf=requestAnimationFrame(refresh)
  }
  for(const title of ['Dismiss','Apply locally']){
    const b=document.createElement('button')
    b.textContent=title
    b.style.cssText='margin-left:10px;background:white;color:#182344;padding:6px 12px;border-radius:6px'
    b.onclick=()=>{
      try{
        if(title==='Apply locally'){
          if(!current() || page!==editor.getCurrentPageId()) return invalidate()
          editor.markHistoryStoppingPoint('preview')
          editor.updateShapes(msg.moves.map(({id,x,y,w,h})=>({id,type:'frame',x,y,props:{w,h}})))
        }
        dispose()
      } catch { invalidate() }
    }
    bar.append(b)
  }
  refresh()
  return true
}

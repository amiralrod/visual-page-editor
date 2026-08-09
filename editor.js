/* ===== EDIT-SINGLE-FILE-WEB · EDITOR (additive, self-contained) =====
   Forked from Brain-edit-slides. Works on any single-file HTML page: a
   fixed-canvas slide deck (#deck + .slide elements) if present, or the
   whole page as one canvas otherwise. Adds: text formatting (bold/italic/
   underline, font, size, alignment) on the whole element or a highlighted
   word, an upgraded color picker (wheel/eyedropper/hex), an opacity slider,
   and whole-slide Duplicate/Delete - on top of everything Brain-edit-slides
   already did (drag/resize, undo/redo, autosave, copy/paste, image/blur/
   shape/textbox insertion, z-order, center, nudge, save/export). */
(function(){
  if(window.__esfwInit) return; window.__esfwInit=true;
  var deckEl=document.getElementById('deck');
  var isDeckMode=!!deckEl && document.querySelectorAll('.slide').length>0;
  var deck=isDeckMode?deckEl:document.body;
  if(!isDeckMode) deck.classList.add('slide','active');
  var edOn=false, selected=null, undoStack=[], redoStack=[], editState=null, blockBlur=false;
  var clipInternal=null, pasteCount=0, zTop=60, lastNudge={el:null,t:0};
  var touched={}, persistTimer=null, persistWarned=false;
  var LS_KEY='brainEd:'+(location.pathname.split('/').pop()||'deck');
  var MARKER='__brain-ed-copy__';

  var ADDED='.ed-img,.ed-blur,.ed-shape,.ed-textbox,.ed-clone';
  /* DENY = full-bleed backgrounds, slide-filling wrappers, deck chrome, editor UI */
  var DENY='#deck,.slide,.bg-img,.foot,.pg,#nav,.nav-btn,#slide-counter,#btn-fs,#progress-bar,#ed-toolbar,#ed-hint,#ed-toast,#ed-ctx,#ed-restore,#ed-text-tb,#ed-guide-v,#ed-guide-h,.wrap,.div-wrap,.show-wrap,.bs-wrap,.applayer,.hero-image-content,.hero-image-vignette,.lay-side,.lay-wrap,.tower,.tower-inner,.hero-image,.hero-ring,.hero-ring2,.loop-wrap,.loop-content';
  /* TEXTY = elements that may be inline-edited on double-click */
  var TEXTY='h1,h2,h3,h4,h5,h6,p,li,span,.div-word,.s-title,.eyebrow,.bp-text,.bs-context,.hero-title,.hero-sub,.div-sub,.div-eyebrow,.ed-textbox,.vl-name,.vl-val,.lay-tx,.pl-tx,.card,.chip,.engine,.step-name,.price-num,.vt-num,.hbar-lbl,.hbar-val,.vs-name,.vs-item,.bs-number,.bs-label';

  function scale(){ if(!isDeckMode) return 1; var r=deck.getBoundingClientRect(); return (r.width/1920)||1; }
  function canvasCenter(){
    if(isDeckMode){
      var sl=activeSlide();
      if(sl) return {x:sl.offsetWidth/2, y:sl.offsetHeight/2};
      return {x:960,y:540};
    }
    var r=deck.getBoundingClientRect();
    return {x:r.width/2, y:r.height/2};
  }
  function isTextEditable(el){
    if(!el || !el.classList) return false;
    /* never treat editor runtime elements (handles, delete button) as text */
    if(el.classList.contains('ed-runtime')||el.classList.contains('ed-del')||el.classList.contains('ed-handle')) return false;
    if(matches(el,TEXTY)) return true;
    /* Count non-runtime children only — handles/delete buttons appended by the editor
       during selection must not disqualify an element from being a leaf text node */
    var realKids=0, brOnly=false;
    for(var i=0;i<el.children.length;i++){
      var c=el.children[i];
      if(c.classList.contains('ed-runtime')) continue;
      realKids++; brOnly=(el.children.length-1===0&&c.tagName==='BR');
    }
    var isLeaf=realKids===0||(realKids===1&&brOnly);
    /* compute text content excluding the × from the delete button */
    var txt='';
    for(var j=0;j<el.childNodes.length;j++){
      var nd=el.childNodes[j];
      if(nd.nodeType===3) txt+=nd.nodeValue;
      else if(nd.nodeType===1&&!nd.classList.contains('ed-runtime')) txt+=nd.textContent;
    }
    return isLeaf && txt.trim().length>0;
  }
  function activeSlide(){ return document.querySelector('.slide.active')||document.querySelector('.slide'); }
  function slideIndex(s){ return [].slice.call(document.querySelectorAll('.slide')).indexOf(s); }
  function matches(el,sel){ return el && el.matches && el.matches(sel); }
  function deckXY(cx,cy){ var d=deck.getBoundingClientRect(), s=scale(); return {x:(cx-d.left)/s, y:(cy-d.top)/s}; }

  /* Permissive: deepest element under the cursor that is NOT a denied wrapper.
     Clicking inside an ADDED element (image/clone/...) grabs the whole unit. */
  function eligible(el){
    if(el && el.closest){ var ad=el.closest(ADDED); if(ad) return ad; }
    var cur=el;
    while(cur && cur!==deck){
      if(matches(cur,ADDED)) return cur;
      if(cur.classList && cur.classList.contains('slide')) return null;
      if(matches(cur,DENY)){ cur=cur.parentElement; continue; }
      if(cur.closest && cur.closest('.slide')) return cur;
      cur=cur.parentElement;
    }
    return null;
  }
  /* For double-click text editing: deepest texty element (also inside clones) */
  function eligibleText(el){
    var cur=el;
    while(cur && cur!==deck){
      if(matches(cur,'.ed-textbox')) return cur;
      if(cur.classList && cur.classList.contains('slide')) return null;
      if(!matches(cur,DENY) && isTextEditable(cur) && cur.closest && cur.closest('.slide')) return cur;
      cur=cur.parentElement;
    }
    return null;
  }
  function selectParent(){
    if(!selected){ toast('Select an element first'); return; }
    var p=selected.parentElement;
    while(p && p!==deck){
      if(p.classList && p.classList.contains('slide')) break;
      if(!matches(p,DENY) && p.closest('.slide')){ select(p); toast('Frame selected'); return; }
      p=p.parentElement;
    }
    toast('No parent frame');
  }

  /* ---------- undo / redo (per-slide innerHTML snapshots) ---------- */
  function snap(){
    var s=activeSlide(); if(!s) return;
    var idx=slideIndex(s);
    undoStack.push({slide:s, idx:idx, html:s.innerHTML});
    if(undoStack.length>80) undoStack.shift();
    redoStack.length=0;
    touched[idx]=1; schedulePersist();
    toast('');
  }
  function undo(){
    var last=undoStack.pop(); if(!last){ toast('Nothing to undo'); return; }
    deselect();
    if(last.slide!==activeSlide() && last.idx>=0 && typeof show==='function'){ show(last.idx); }
    redoStack.push({slide:last.slide, idx:last.idx, html:last.slide.innerHTML});
    last.slide.innerHTML=last.html;
    touched[last.idx]=1; schedulePersist();
    toast('Undone');
  }
  function redo(){
    var nx=redoStack.pop(); if(!nx){ toast('Nothing to redo'); return; }
    deselect();
    if(nx.slide!==activeSlide() && nx.idx>=0 && typeof show==='function'){ show(nx.idx); }
    undoStack.push({slide:nx.slide, idx:nx.idx, html:nx.slide.innerHTML});
    nx.slide.innerHTML=nx.html;
    touched[nx.idx]=1; schedulePersist();
    toast('Redone');
  }

  /* ---------- autosave (localStorage, debounced, normalized compare) ---------- */
  function cleanSlideHTML(slide){
    var c=slide.cloneNode(true), i, n;
    n=c.querySelectorAll('.ed-runtime,.ed-handle,.ed-del'); for(i=0;i<n.length;i++) n[i].remove();
    n=c.querySelectorAll('.ed-hover,.ed-selected'); for(i=0;i<n.length;i++){ n[i].classList.remove('ed-hover'); n[i].classList.remove('ed-selected'); }
    n=c.querySelectorAll('[contenteditable]'); for(i=0;i<n.length;i++) n[i].removeAttribute('contenteditable');
    n=c.querySelectorAll('.on'); for(i=0;i<n.length;i++) n[i].classList.remove('on');
    n=c.querySelectorAll('.anim'); for(i=0;i<n.length;i++) n[i].style.animationDelay='';
    n=c.querySelectorAll('[data-w]'); for(i=0;i<n.length;i++) n[i].style.width='';
    var fmt; try{ fmt=new Intl.NumberFormat('en-US'); }catch(e){ fmt=null; }
    n=c.querySelectorAll('[data-count]');
    for(i=0;i<n.length;i++){ var v=parseInt(n[i].getAttribute('data-count'),10); if(isNaN(v)) continue;
      var out=n[i].querySelector('.cval')||n[i]; out.textContent= fmt?fmt.format(v):(''+v); }
    n=c.querySelectorAll('[style=""]'); for(i=0;i<n.length;i++) n[i].removeAttribute('style');
    return c.innerHTML;
  }
  function persist(){
    try{
      var data; try{ data=JSON.parse(localStorage.getItem(LS_KEY)||'{}'); }catch(e){ data={}; }
      data.ts=Date.now(); data.slides=data.slides||{};
      var list=document.querySelectorAll('.slide');
      for(var k in touched){ if(list[k]) data.slides[k]=cleanSlideHTML(list[k]); }
      localStorage.setItem(LS_KEY,JSON.stringify(data));
    }catch(err){
      if(!persistWarned){ persistWarned=true; toast('Autosave failed — file too large, save manually'); }
    }
  }
  function schedulePersist(){ clearTimeout(persistTimer); persistTimer=setTimeout(persist,800); }
  function checkRestore(){
    var data; try{ data=JSON.parse(localStorage.getItem(LS_KEY)||'null'); }catch(e){ return; }
    if(!data || !data.slides) return;
    var list=document.querySelectorAll('.slide'), diff=[];
    for(var k in data.slides){ var i=+k; if(list[i] && cleanSlideHTML(list[i])!==data.slides[k]) diff.push(i); }
    if(!diff.length) return;
    var bar=document.createElement('div'); bar.id='ed-restore';
    var when=new Date(data.ts||Date.now());
    var hh=('0'+when.getHours()).slice(-2)+':'+('0'+when.getMinutes()).slice(-2);
    var lbl=document.createElement('span'); lbl.textContent='🕘 Unsaved changes found ('+hh+') — '+diff.length+' slides';
    var b1=document.createElement('button'); b1.className='ed-btn primary'; b1.textContent='Restore';
    var b2=document.createElement('button'); b2.className='ed-btn'; b2.textContent='Dismiss & discard';
    b1.onclick=function(){
      for(var j=0;j<diff.length;j++){ list[diff[j]].innerHTML=data.slides[diff[j]]; touched[diff[j]]=1; }
      var cur=slideIndex(activeSlide());
      if(typeof activate==='function' && cur>=0) activate(cur);
      bar.remove(); toast('Restored ✓');
    };
    b2.onclick=function(){ try{ localStorage.removeItem(LS_KEY); }catch(e){} bar.remove(); };
    bar.appendChild(lbl); bar.appendChild(b1); bar.appendChild(b2);
    document.body.appendChild(bar);
  }

  /* ---------- selection + handles ---------- */
  function deselect(){
    if(editState) endTextEdit();
    if(selected){
      selected.classList.remove('ed-selected');
      if(selected.__edRel && selected.style.zIndex===''){ selected.style.position=''; selected.__edRel=false; }
    }
    var rt=document.querySelectorAll('.ed-runtime'); for(var i=0;i<rt.length;i++) rt[i].remove();
    selected=null; hideTextTb(); refreshTb();
  }
  function select(el){
    deselect();
    selected=el; el.classList.add('ed-selected');
    if(!matches(el,ADDED) && getComputedStyle(el).position==='static'){ el.style.position='relative'; el.__edRel=true; }
    var del=document.createElement('div'); del.className='ed-del ed-runtime'; del.textContent='×';
    del.addEventListener('mousedown',function(e){ e.stopPropagation(); e.preventDefault(); });
    del.addEventListener('click',function(e){ e.stopPropagation(); snap(); var t=selected; deselect(); if(t) t.remove(); schedulePersist(); });
    el.appendChild(del);
    if(matches(el,ADDED)){
      /* all added elements (images, shapes, textboxes, clones) get 8-direction handles */
      ['nw','n','ne','w','e','sw','s','se'].forEach(function(dir){
        var h=document.createElement('div'); h.className='ed-handle '+dir+' ed-runtime';
        (function(d){ h.addEventListener('mousedown',function(e){ startResize(e,el,d); }); })(dir);
        el.appendChild(h);
      });
    } else {
      /* regular deck elements get a single SE handle */
      var h=document.createElement('div'); h.className='ed-handle se ed-runtime';
      h.addEventListener('mousedown',function(e){ startResize(e,el,'se'); });
      el.appendChild(h);
    }
    if(matches(el,TEXTY)) positionTextTb(el); else hideTextTb();
    refreshTb();
  }

  /* ---------- generic move helper (nudge/center share it) ---------- */
  function moveBy(el,dx,dy){
    if(matches(el,ADDED)){
      el.style.left=((parseFloat(el.style.left)||el.offsetLeft)+dx)+'px';
      el.style.top=((parseFloat(el.style.top)||el.offsetTop)+dy)+'px';
    }else{
      el.style.animation='none';
      var m=(el.style.transform||'').match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/);
      var tx=m?parseFloat(m[1]):0, ty=m?parseFloat(m[2]):0;
      var base=(el.style.transform||'').replace(/translate\([^)]*\)/,'').trim();
      el.style.transform=(base+' translate('+(tx+dx)+'px,'+(ty+dy)+'px)').trim();
    }
  }

  /* ---------- drag move with center snap-guides ---------- */
  var drag=null, gV=null, gH=null;
  function hideGuides(){ if(gV) gV.style.display='none'; if(gH) gH.style.display='none'; }
  function onDown(e){
    if(!edOn) return;
    if(e.target.closest && e.target.closest('#ed-toolbar,#ed-hint,#ed-toast,#ed-restore,#ed-text-tb')) return;
    if(e.target.classList && (e.target.classList.contains('ed-handle')||e.target.classList.contains('ed-del'))) return;
    var el;
    if(selected && selected.contains(e.target)){
      /* clicking within the current selection drags THAT element (e.g. a group
         you escalated to with "⤴ Frame"), instead of re-grabbing a child */
      el=selected;
    } else {
      el=eligible(e.target);
      if(!el){ deselect(); return; }
      if(el.isContentEditable) return;
      select(el);
    }
    var s=scale(), d=deck.getBoundingClientRect();
    drag={el:el,x:e.clientX,y:e.clientY,moved:false,added:matches(el,ADDED),s:s};
    var r0=el.getBoundingClientRect();
    if(drag.added){
      drag.l=parseFloat(el.style.left)||el.offsetLeft; drag.t=parseFloat(el.style.top)||el.offsetTop;
      drag.w2=el.offsetWidth/2; drag.h2=el.offsetHeight/2;
    }else{
      var m=(el.style.transform||'').match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/);
      drag.tx=m?parseFloat(m[1]):0; drag.ty=m?parseFloat(m[2]):0;
      drag.base=(el.style.transform||'').replace(/translate\([^)]*\)/,'').trim();
      /* element center in deck coords EXCLUDING current translate (for snapping) */
      drag.cx0=((r0.left-d.left)+r0.width/2)/s - drag.tx;
      drag.cy0=((r0.top-d.top)+r0.height/2)/s - drag.ty;
    }
    e.preventDefault();
    window.addEventListener('mousemove',onMove);
    window.addEventListener('mouseup',onUp);
  }
  function onMove(e){
    if(!drag) return;
    var dx=(e.clientX-drag.x)/drag.s, dy=(e.clientY-drag.y)/drag.s;
    if(!drag.moved){ if((Math.abs(dx)+Math.abs(dy))>2){ drag.moved=true; snap();
        /* neutralise the entry animation (fadeUp, fill:both) which otherwise
           pins `transform` and blocks our inline translate */
        if(!drag.added) drag.el.style.animation='none';
      } else return; }
    var SN=7, offX=null, offY=null;
    if(drag.added){
      var lx=drag.l+dx, ty=drag.t+dy;
      if(isDeckMode && !e.altKey){
        var cx=lx+drag.w2, cy=ty+drag.h2;
        if(Math.abs(960-cx)<SN){ lx+=(960-cx); offX=true; }
        if(Math.abs(540-cy)<SN){ ty+=(540-cy); offY=true; }
      }
      drag.el.style.left=lx+'px'; drag.el.style.top=ty+'px';
    }else{
      var txr=drag.tx+dx, tyr=drag.ty+dy;
      if(isDeckMode && !e.altKey){
        var ecx=drag.cx0+txr, ecy=drag.cy0+tyr;
        if(Math.abs(960-ecx)<SN){ txr+=(960-ecx); offX=true; }
        if(Math.abs(540-ecy)<SN){ tyr+=(540-ecy); offY=true; }
      }
      drag.el.style.transform=(drag.base+' translate('+txr+'px,'+tyr+'px)').trim();
    }
    if(gV) gV.style.display=offX?'block':'none';
    if(gH) gH.style.display=offY?'block':'none';
    if(matches(drag.el,TEXTY)) positionTextTb(drag.el);
  }
  function onUp(){
    window.removeEventListener('mousemove',onMove); window.removeEventListener('mouseup',onUp);
    hideGuides(); if(drag&&drag.moved) schedulePersist(); drag=null;
  }

  /* ---------- resize (images keep aspect ratio; Shift = free; dir = nw/n/ne/w/e/sw/s/se) ---------- */
  function startResize(e,el,dir){
    e.preventDefault(); e.stopPropagation();
    dir=dir||'se';
    var s=scale();
    var isAdded=matches(el,ADDED);
    var initW=el.offsetWidth, initH=el.offsetHeight;
    var initL=parseFloat(el.style.left)||el.offsetLeft;
    var initT=parseFloat(el.style.top)||el.offsetTop;
    var x0=e.clientX, y0=e.clientY, moved=false;
    var isImg=matches(el,'.ed-img'), ratio=(initH/initW)||1;
    function mv(ev){
      var dx=(ev.clientX-x0)/s, dy=(ev.clientY-y0)/s;
      if(!moved){moved=true;snap();}
      var nw=initW, nh=initH, nl=initL, nt=initT;
      /* images lock ratio by default; other elements lock with Shift */
      var lockRatio=(isImg && !ev.shiftKey) || (!isImg && ev.shiftKey);
      if(dir==='se'||dir==='br'){
        nw=Math.max(40,initW+dx);
        nh=lockRatio ? Math.max(28,Math.round(nw*ratio)) : Math.max(28,initH+dy);
      } else if(dir==='e'){
        nw=Math.max(40,initW+dx); if(lockRatio) nh=Math.max(28,Math.round(nw*ratio));
      } else if(dir==='w'){
        nw=Math.max(40,initW-dx); nl=initL+initW-nw; if(lockRatio) nh=Math.max(28,Math.round(nw*ratio));
      } else if(dir==='s'){
        nh=Math.max(28,initH+dy); if(lockRatio) nw=Math.max(40,Math.round(nh/ratio));
      } else if(dir==='n'){
        nh=Math.max(28,initH-dy); nt=initT+initH-nh; if(lockRatio) nw=Math.max(40,Math.round(nh/ratio));
      } else if(dir==='ne'){
        nw=Math.max(40,initW+dx);
        nh=lockRatio ? Math.max(28,Math.round(nw*ratio)) : Math.max(28,initH-dy); nt=initT+initH-nh;
      } else if(dir==='nw'){
        nw=Math.max(40,initW-dx); nl=initL+initW-nw;
        nh=lockRatio ? Math.max(28,Math.round(nw*ratio)) : Math.max(28,initH-dy); nt=initT+initH-nh;
      } else if(dir==='sw'){
        nw=Math.max(40,initW-dx); nl=initL+initW-nw;
        nh=lockRatio ? Math.max(28,Math.round(nw*ratio)) : Math.max(28,initH+dy);
      }
      el.style.width=nw+'px'; el.style.height=nh+'px';
      if(isAdded){ el.style.left=nl+'px'; el.style.top=nt+'px'; }
    }
    function up(){ window.removeEventListener('mousemove',mv); window.removeEventListener('mouseup',up); schedulePersist(); }
    window.addEventListener('mousemove',mv); window.addEventListener('mouseup',up);
  }

  /* ---------- inline text edit ---------- */
  /* if an edited element drives a [data-count] counter, sync the attribute so the
     deck's re-animation (activate()) lands on the NEW number instead of reverting */
  function bakeCountFromEdit(el){
    var dc=el.closest ? el.closest('[data-count]') : null;
    if(!dc) return;
    var cv=dc.querySelector('.cval')||dc;
    var n=parseInt((cv.textContent||'').replace(/[^0-9]/g,''),10);
    if(!isNaN(n)) dc.setAttribute('data-count', n);
  }
  function onDbl(e){
    if(!edOn) return;
    /* ignore double-clicks landing on editor UI (handles, delete button) */
    if(e.target.classList && (e.target.classList.contains('ed-runtime')||e.target.classList.contains('ed-del')||e.target.classList.contains('ed-handle'))) return;
    var el=eligibleText(e.target)||eligible(e.target);
    if(!el) return;
    if(matches(el,ADDED) && !matches(el,'.ed-textbox')) return;
    if(!isTextEditable(el)){
      /* el is a container — use elementFromPoint for precise target, fall back to DOM order */
      var found=null;
      var fromPt=document.elementFromPoint(e.clientX, e.clientY);
      if(fromPt && fromPt!==el && el.contains(fromPt) && !fromPt.classList.contains('ed-runtime')){
        var cur=fromPt;
        while(cur && cur!==el){
          if(!matches(cur,DENY) && !matches(cur,'.ed-runtime') && isTextEditable(cur)){ found=cur; break; }
          cur=cur.parentElement;
        }
      }
      if(!found){
        var desc=el.querySelectorAll('*');
        for(var di=0;di<desc.length;di++){
          if(!matches(desc[di],DENY) && !matches(desc[di],'.ed-runtime') && isTextEditable(desc[di])){ found=desc[di]; break; }
        }
      }
      if(!found){ toast('Not editable as text'); return; }
      el=found;
    }
    if(editState){
      if(editState.el!==el) endTextEdit();
      else if(editState.blurHandler) el.removeEventListener('blur', editState.blurHandler);
    }
    deselect(); snap();
    editState={el:el, orig:el.innerHTML, cancelled:false};
    el.classList.add('ed-editing');
    refreshTb();
    positionTextTb(el);
    el.setAttribute('contenteditable','true');
    /* attach blur handler BEFORE focus so it is ready if blur fires during the
       event cycle; then defer the actual focus + cursor placement to after the
       dblclick event fully unwinds (needed in Safari) */
    editState.blurHandler=function(e){
      if(blockBlur) return;
      if(e.relatedTarget && (e.relatedTarget===el || textTb.contains(e.relatedTarget) || ctx.contains(e.relatedTarget))) return;
      endTextEdit();
    };
    el.addEventListener('blur', editState.blurHandler);
    var _edEl=el;
    setTimeout(function(){
      if(!editState || editState.el!==_edEl) return;
      _edEl.focus();
      try{
        var sel=window.getSelection();
        if(!sel.rangeCount || !_edEl.contains(sel.anchorNode)){
          var r=document.createRange(); r.selectNodeContents(_edEl); r.collapse(false);
          sel.removeAllRanges(); sel.addRange(r);
        }
      }catch(_){}
    },0);
    e.preventDefault();
  }

  /* ---------- add elements ---------- */
  function insertImageFile(f, pos){
    if(!f || !/^image\//.test(f.type)) return;
    var rd=new FileReader();
    rd.onload=function(){ var im=new Image(); im.onload=function(){
      snap(); var s=activeSlide();
      var w=560, h=Math.round(560*im.naturalHeight/im.naturalWidth);
      if(h>820){ h=820; w=Math.round(820*im.naturalWidth/im.naturalHeight); }
      var box=document.createElement('div'); box.className='ed-img';
      var c=canvasCenter();
      var lx=pos? Math.round(pos.x-w/2) : Math.round(c.x-w/2);
      var ly=pos? Math.round(pos.y-h/2) : Math.round(c.y-h/2);
      box.style.left=lx+'px'; box.style.top=ly+'px'; box.style.width=w+'px'; box.style.height=h+'px';
      var img=document.createElement('img'); img.src=rd.result; box.appendChild(img);
      s.appendChild(box); select(box); toast('Image added'); schedulePersist();
    }; im.src=rd.result; };
    rd.readAsDataURL(f);
  }
  function addImage(){
    var inp=document.createElement('input'); inp.type='file'; inp.accept='image/*';
    inp.onchange=function(){ insertImageFile(inp.files[0], null); };
    inp.click();
  }
  function addBlur(){ snap(); var s=activeSlide(); var c=canvasCenter(); var b=document.createElement('div'); b.className='ed-blur'; b.style.cssText='left:'+(c.x-200)+'px;top:'+(c.y-80)+'px;width:400px;height:150px;'; s.appendChild(b); select(b); toast('Blur — drag over the content'); schedulePersist(); }
  var SHAPE_SVG={
    triangle:'M 50,5 L 95,95 L 5,95 Z',
    rtriangle:'M 5,5 L 95,95 L 5,95 Z',
    diamond:'M 50,5 L 95,50 L 50,95 L 5,50 Z',
    arrow:'M 5,38 L 62,38 L 62,18 L 95,50 L 62,82 L 62,62 L 5,62 Z',
    star:'M 50,5 L 61,35 L 95,35 L 68,57 L 79,91 L 50,70 L 21,91 L 32,57 L 5,35 L 39,35 Z',
    hexagon:'M 25,5 L 75,5 L 95,50 L 75,95 L 25,95 L 5,50 Z',
    pentagon:'M 50,5 L 95,38 L 78,95 L 22,95 L 5,38 Z',
    parallelogram:'M 20,5 L 95,5 L 80,95 L 5,95 Z',
  };
  function addShapeOfType(k){
    snap(); var s=activeSlide(); var c=canvasCenter();
    var b=document.createElement('div'); b.className='ed-shape'; b.setAttribute('data-shape',k);
    var W=280,H=200;
    b.style.cssText='left:'+(c.x-W/2)+'px;top:'+(c.y-H/2)+'px;width:'+W+'px;height:'+H+'px;';
    if(k==='circle'){ b.style.borderRadius='50%'; }
    else if(k==='rounded'){ b.style.borderRadius='20px'; }
    else if(k==='rect'){ b.style.borderRadius='0'; }
    else if(SHAPE_SVG[k]){
      b.style.background='none'; b.style.borderColor='transparent'; b.style.borderRadius='0';
      var svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 100 100'); svg.setAttribute('preserveAspectRatio','none');
      svg.style.cssText='position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none;';
      var path=document.createElementNS('http://www.w3.org/2000/svg','path');
      path.setAttribute('d',SHAPE_SVG[k]);
      path.setAttribute('fill','#8f4fd7'); path.setAttribute('stroke','#5f2fa0');
      path.setAttribute('stroke-width','3'); path.setAttribute('vector-effect','non-scaling-stroke');
      svg.appendChild(path); b.appendChild(svg);
    }
    s.appendChild(b); select(b); schedulePersist();
  }
  function addShape(){ addShapeOfType('rounded'); }
  function mkTextbox(text,x,y){
    var s=activeSlide(); var t=document.createElement('div'); t.className='ed-textbox';
    var c=canvasCenter();
    t.style.left=(x!=null?x:c.x-240)+'px'; t.style.top=(y!=null?y:c.y-60)+'px';
    t.textContent=text||'New text'; s.appendChild(t); select(t); return t;
  }
  function addText(){ snap(); mkTextbox('New text'); toast('Double-click to edit'); schedulePersist(); }

  /* ---------- copy / paste (Cmd+C / Cmd+V) ---------- */
  function cleanOuter(el){
    var c=el.cloneNode(true), i, n;
    n=c.querySelectorAll('.ed-runtime,.ed-handle,.ed-del'); for(i=0;i<n.length;i++) n[i].remove();
    c.classList.remove('ed-selected'); c.classList.remove('ed-hover');
    c.removeAttribute('contenteditable');
    n=c.querySelectorAll('[contenteditable]'); for(i=0;i<n.length;i++) n[i].removeAttribute('contenteditable');
    /* strip our positioning so the stored copy is pristine */
    if(c.style && c.style.transform) c.style.transform=c.style.transform.replace(/translate\([^)]*\)/,'').trim()||'';
    if(el.__edRel) c.style.position='';
    return c.outerHTML;
  }
  function copySel(){
    if(!selected) return false;
    var d=deck.getBoundingClientRect(), s=scale(), r=selected.getBoundingClientRect();
    clipInternal={
      html:cleanOuter(selected),
      added:matches(selected,ADDED),
      left:(r.left-d.left)/s, top:(r.top-d.top)/s, width:r.width/s
    };
    pasteCount=0;
    try{ navigator.clipboard.writeText(MARKER).catch(function(){}); }catch(e){}
    toast('Copied ✓ (Cmd+V to paste)');
    return true;
  }
  function pasteInternal(){
    if(!clipInternal) return;
    snap(); pasteCount++;
    var off=24*pasteCount, s=activeSlide(), el;
    var tmp=document.createElement('div'); tmp.innerHTML=clipInternal.html;
    var src=tmp.firstElementChild; if(!src) return;
    if(clipInternal.added){
      el=src;
      el.style.left=Math.round((parseFloat(el.style.left)||clipInternal.left)+off)+'px';
      el.style.top=Math.round((parseFloat(el.style.top)||clipInternal.top)+off)+'px';
    }else{
      el=document.createElement('div'); el.className='ed-clone';
      el.style.left=Math.round(clipInternal.left+off)+'px';
      el.style.top=Math.round(clipInternal.top+off)+'px';
      el.style.width=Math.round(clipInternal.width)+'px';
      el.appendChild(src);
    }
    s.appendChild(el); select(el); toast('Pasted'); schedulePersist();
  }
  document.addEventListener('paste',function(e){
    if(!edOn) return;
    var ae=document.activeElement;
    if(ae && ae.isContentEditable) return; /* normal paste inside a text edit */
    var items=(e.clipboardData&&e.clipboardData.items)||[];
    for(var i=0;i<items.length;i++){
      if(items[i].type && items[i].type.indexOf('image')===0){
        var f=items[i].getAsFile();
        if(f){ e.preventDefault(); insertImageFile(f,null); return; }
      }
    }
    var txt=''; try{ txt=e.clipboardData.getData('text/plain')||''; }catch(err){}
    if(clipInternal && (txt===MARKER || txt==='')){ e.preventDefault(); pasteInternal(); return; }
    if(txt){ e.preventDefault(); snap(); mkTextbox(txt); toast('Text pasted as a new textbox'); schedulePersist(); }
  });
  /* drag & drop image files from Finder/desktop */
  deck.addEventListener('dragover',function(e){ if(edOn){ e.preventDefault(); } });
  deck.addEventListener('drop',function(e){
    if(!edOn) return; e.preventDefault();
    var fs=e.dataTransfer && e.dataTransfer.files;
    if(!fs || !fs.length) return;
    for(var i=0;i<fs.length;i++){
      if(/^image\//.test(fs[i].type)){ insertImageFile(fs[i], deckXY(e.clientX,e.clientY)); return; }
    }
  });

  /* ---------- colors (whole element, or selected word while editing) ---------- */
  var GRAD='linear-gradient(135deg,#71b9c3,#549cbc,#2d70aa,#6556d0,#9c4ed7)';
  var COLORS=[['White','#ffffff'],['Turquoise','#62aabf'],['Purple','#8f4fd7'],['Red','#ef4444'],['Green','#22c55e'],['Gray','#8f8f9b']];
  function applyColor(c){
    var applied=withLiveOrSavedSelection(function(){
      document.execCommand('styleWithCSS',false,true);
      document.execCommand('foreColor',false,c);
    });
    if(applied) return;
    var target=wholeElementTarget();
    if(!target){ toast('Select an element, or highlight a word'); return; }
    snap();
    target.style.background='none';
    target.style.webkitBackgroundClip=''; target.style.backgroundClip='';
    target.style.webkitTextFillColor=c; target.style.color=c;
    schedulePersist();
  }
  function applyFillColor(c){
    var target=wholeElementTarget();
    if(!target){ toast('Select a shape first'); return; }
    snap();
    var svgPaths=target.querySelectorAll('svg path,svg polygon,svg circle,svg ellipse');
    if(svgPaths.length){ for(var i=0;i<svgPaths.length;i++) svgPaths[i].setAttribute('fill',c); }
    else { target.style.background=c; }
    schedulePersist();
  }
  function applyStrokeColor(c){
    var target=wholeElementTarget();
    if(!target){ toast('Select a shape first'); return; }
    snap();
    var svgPaths=target.querySelectorAll('svg path,svg polygon,svg circle,svg ellipse');
    if(svgPaths.length){ for(var i=0;i<svgPaths.length;i++) svgPaths[i].setAttribute('stroke',c); }
    else { target.style.borderColor=c; }
    schedulePersist();
  }
  function applyElementColor(c){
    var target=wholeElementTarget();
    if(!target){ toast('Select an element first'); return; }
    snap();
    target.style.background=c;
    schedulePersist();
  }
  function applyGradient(){
    var ae=document.activeElement, sel=window.getSelection();
    if(ae && ae.isContentEditable && sel && !sel.isCollapsed){
      var t=sel.toString();
      document.execCommand('insertHTML',false,'<span class="grad">'+t.replace(/&/g,'&amp;').replace(/</g,'&lt;')+'</span>');
      return;
    }
    if(!selected){ toast('Select an element, or highlight a word'); return; }
    snap();
    selected.style.background=GRAD;
    selected.style.webkitBackgroundClip='text'; selected.style.backgroundClip='text';
    selected.style.webkitTextFillColor='transparent'; selected.style.color='';
    schedulePersist();
  }

  /* ---------- z-order / center / nudge / blur controls ---------- */
  function zOrder(front){
    if(!selected){ toast('Select an element first'); return; }
    snap();
    if(getComputedStyle(selected).position==='static'){ selected.style.position='relative'; selected.__edRel=true; }
    selected.style.zIndex= front? (++zTop) : 0;
    toast(front?'Brought to front':'Sent to back'); schedulePersist();
  }
  function zStep(up){
    if(!selected){ toast('Select an element first'); return; }
    snap();
    if(getComputedStyle(selected).position==='static'){ selected.style.position='relative'; selected.__edRel=true; }
    var cur=parseInt(selected.style.zIndex,10);
    if(isNaN(cur)) cur=parseInt(getComputedStyle(selected).zIndex,10)||0;
    if(isNaN(cur)) cur=0;
    selected.style.zIndex=Math.max(0,cur+(up?1:-1));
    toast(up?'Brought forward':'Sent backward'); schedulePersist();
  }
  function centerSel(axis){
    if(!selected){ toast('Select an element first'); return; }
    snap();
    var sl=activeSlide();
    if(matches(selected,ADDED)){
      /* use slide CSS dimensions — works for scale-based (1920px) and fluid decks alike */
      var slW=sl?sl.offsetWidth:1920, slH=sl?sl.offsetHeight:1080;
      if(axis==='h') selected.style.left=Math.round((slW-selected.offsetWidth)/2)+'px';
      else           selected.style.top =Math.round((slH-selected.offsetHeight)/2)+'px';
    } else {
      /* translate: compute screen-space delta then convert to CSS pixels, accounting
         for a CSS transform:scale() on the slide (scale-based decks) vs none (fluid) */
      var r=selected.getBoundingClientRect();
      var sr=sl?sl.getBoundingClientRect():deck.getBoundingClientRect();
      var sct=sl?getComputedStyle(sl).transform:'none';
      var scsM=sct&&sct!=='none'&&sct.match(/matrix\(([^,]+)/);
      var scs=scsM?parseFloat(scsM[1]):1; /* CSS-pixel scale of slide content */
      var eCx=(r.left-sr.left)+r.width/2, eCy=(r.top-sr.top)+r.height/2;
      var sCx=sr.width/2, sCy=sr.height/2;
      if(axis==='h') moveBy(selected,(sCx-eCx)/scs,0);
      else           moveBy(selected,0,(sCy-eCy)/scs);
    }
    schedulePersist();
  }
  function nudge(dx,dy){
    if(!selected) return false;
    var now=Date.now();
    if(lastNudge.el!==selected || now-lastNudge.t>1200) snap();
    lastNudge={el:selected,t:now};
    moveBy(selected,dx,dy); schedulePersist();
    return true;
  }
  function blurDelta(d){
    if(!selected || !matches(selected,'.ed-blur')) return;
    snap();
    var cur=parseFloat(((selected.style.backdropFilter||'').match(/[\d.]+/)||[15])[0])||15;
    var v=Math.min(40,Math.max(2,cur+d));
    selected.style.backdropFilter='blur('+v+'px)'; selected.style.webkitBackdropFilter='blur('+v+'px)';
    toast('Blur strength: '+v); schedulePersist();
  }
  function toggleOpaque(){
    if(!selected || !matches(selected,'.ed-blur')) return;
    snap(); selected.classList.toggle('ed-opaque');
    toast(selected.classList.contains('ed-opaque')?'Opaque (fully hides)':'Transparent blur'); schedulePersist();
  }
  function imgCorners(){
    if(!selected || !matches(selected,'.ed-img')) return;
    snap(); var img=selected.querySelector('img'); if(!img) return;
    img.style.borderRadius=(img.style.borderRadius==='18px')?'0px':'18px'; schedulePersist();
  }
  function setOpacity(v){
    if(!selected) return;
    snap();
    var n=Math.max(0,Math.min(100,v))/100;
    selected.style.opacity=(n===1)?'':String(n);
    schedulePersist();
  }
  function mkOpacitySlider(){
    var s=document.createElement('input'); s.type='range'; s.className='ed-opacity-slider'; s.min='0'; s.max='100'; s.title='Opacity';
    var cur=selected?parseFloat(selected.style.opacity||'1'):1;
    s.value=Math.round(cur*100);
    s.addEventListener('input',function(){ setOpacity(parseInt(s.value,10)); });
    return s;
  }

  function deleteSel(){ if(!selected){ toast('Select an element first'); return; } snap(); var el=selected; deselect(); el.remove(); schedulePersist(); }

  /* ---------- navigation (reuse deck) ---------- */
  function go(dir){
    deselect();
    var list=[].slice.call(document.querySelectorAll('.slide'));
    var i=list.indexOf(activeSlide());
    var n=Math.max(0,Math.min(list.length-1,i+dir));
    if(typeof show==='function') show(n);
    else { list[i].classList.remove('active'); list[n].classList.add('active'); }
  }

  /* ---------- whole-slide operations (deck mode only) ---------- */
  function duplicateSlide(){
    if(!isDeckMode) return;
    var s=activeSlide(); if(!s) return;
    var idx=slideIndex(s);
    var clone=document.createElement('div');
    clone.className='slide';
    clone.innerHTML=cleanSlideHTML(s);
    s.parentNode.insertBefore(clone, s.nextSibling);
    deselect();
    if(typeof show==='function') show(idx+1);
    else { s.classList.remove('active'); clone.classList.add('active'); }
    schedulePersist();
    toast('Slide duplicated');
  }
  function deleteSlide(){
    if(!isDeckMode) return;
    var list=[].slice.call(document.querySelectorAll('.slide'));
    if(list.length<=1){ toast('Can\'t delete the last slide'); return; }
    if(!window.confirm('Delete this slide? This can\'t be undone.')) return;
    var s=activeSlide(); if(!s) return;
    var idx=slideIndex(s);
    deselect();
    s.remove();
    var remaining=[].slice.call(document.querySelectorAll('.slide'));
    var next=Math.min(idx, remaining.length-1);
    if(typeof show==='function') show(next);
    else if(remaining[next]) remaining[next].classList.add('active');
    schedulePersist();
    toast('Slide deleted');
  }

  /* ---------- export ---------- */
  /* rewrite every relative url (img src, font/href, css url()) to an absolute
     file:// path so the saved file keeps its background + fonts from any folder */
  function absolutizeURLs(root){
    var base=location.href, keep=/^(data:|https?:|file:|blob:|#)/i;
    function abs(u){ try{ return new URL(u, base).href; }catch(e){ return u; } }
    function fixCss(t){ return t.replace(/url\((['"]?)([^'")]+)\1\)/g,function(m,q,u){ return keep.test(u)?m:('url('+q+abs(u)+q+')'); }); }
    var s=root.querySelectorAll('[src]'); for(var i=0;i<s.length;i++){ var v=s[i].getAttribute('src'); if(v&&!keep.test(v)) s[i].setAttribute('src',abs(v)); }
    var h=root.querySelectorAll('[href]'); for(var j=0;j<h.length;j++){ var w=h[j].getAttribute('href'); if(w&&!keep.test(w)) h[j].setAttribute('href',abs(w)); }
    var st=root.querySelectorAll('style'); for(var k=0;k<st.length;k++){ st[k].textContent=fixCss(st[k].textContent); }
    var il=root.querySelectorAll('[style]'); for(var l=0;l<il.length;l++){ var sv=il[l].getAttribute('style'); if(sv&&sv.indexOf('url(')>-1) il[l].setAttribute('style',fixCss(sv)); }
  }
  /* bake every [data-count] to its final formatted number so un-visited stat
     slides aren't frozen at 0 in the saved file */
  function bakeCounters(root){
    var fmt; try{ fmt=new Intl.NumberFormat('en-US'); }catch(e){ fmt=null; }
    var n=root.querySelectorAll('[data-count]');
    for(var i=0;i<n.length;i++){ var v=parseInt(n[i].getAttribute('data-count'),10); if(isNaN(v)) continue;
      var out=n[i].querySelector('.cval')||n[i]; out.textContent= fmt?fmt.format(v):(''+v); }
  }
  function exportHTML(){
    deselect(); var was=edOn; setEdit(false);
    var clone=document.documentElement.cloneNode(true);
    var kill=clone.querySelectorAll('#ed-toolbar,#ed-hint,#ed-toast,#ed-restore,#ed-guide-v,#ed-guide-h,.ed-runtime,.ed-handle,.ed-del');
    for(var i=0;i<kill.length;i++) kill[i].remove();
    var cl=clone.querySelectorAll('.ed-hover,.ed-selected'); for(var j=0;j<cl.length;j++){ cl[j].classList.remove('ed-hover'); cl[j].classList.remove('ed-selected'); }
    var ce=clone.querySelectorAll('[contenteditable]'); for(var k=0;k<ce.length;k++) ce[k].removeAttribute('contenteditable');
    var sl=clone.querySelectorAll('.slide'); for(var m=0;m<sl.length;m++){ if(m===0) sl[m].classList.add('active'); else sl[m].classList.remove('active'); }
    var b=clone.querySelector('body'); if(b) b.classList.remove('ed-on');
    absolutizeURLs(clone);
    bakeCounters(clone);
    var html='<!DOCTYPE html>\n'+clone.outerHTML;
    var blob=new Blob([html],{type:'text/html;charset=utf-8'});
    var a=document.createElement('a'); a.href=URL.createObjectURL(blob);
    var fname=(location.pathname.split('/').pop()||'deck.html').replace(/\.html?$/i,'');
    try{ fname=decodeURIComponent(fname); }catch(e){}
    a.download=fname+'-edited.html'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); },3000);
    if(was) setEdit(true);
    toast('Saved! Replace the original file with the downloaded one');
  }

  /* ---------- toolbar UI ---------- */
  var tb=document.createElement('div'); tb.id='ed-toolbar';
  var toast_el, ctx;
  function mkBtn(label,fn,cls){ var b=document.createElement('button'); b.type='button'; b.className='ed-btn'+(cls?(' '+cls):''); b.textContent=label;
    b.addEventListener('mousedown',function(e){e.preventDefault();}); b.addEventListener('click',function(e){e.stopPropagation();fn();}); return b; }
  function mkSep(){ var s=document.createElement('span'); s.className='ed-sep'; return s; }
  function mkDot(name,color,fn){ var d=document.createElement('button'); d.type='button'; d.className='ed-dot'; d.title=name; d.style.background=color;
    d.addEventListener('mousedown',function(e){e.preventDefault();}); d.addEventListener('click',function(e){e.stopPropagation();(fn||applyColor)(color);}); return d; }

  /* drag-to-move handle for the toolbar */
  var dragBar=document.createElement('div'); dragBar.id='ed-dragbar';
  dragBar.addEventListener('mousedown',function(e){
    e.preventDefault(); e.stopPropagation();
    if(!tb.style.left){
      var r0=tb.getBoundingClientRect();
      tb.style.left=r0.left+'px'; tb.style.top=r0.top+'px'; tb.style.right='auto';
    }
    var r0=tb.getBoundingClientRect(), ox=e.clientX-r0.left, oy=e.clientY-r0.top;
    function mv(ev){
      tb.style.left=Math.max(0,Math.min(window.innerWidth-tb.offsetWidth,ev.clientX-ox))+'px';
      tb.style.top=Math.max(0,Math.min(window.innerHeight-tb.offsetHeight,ev.clientY-oy))+'px';
    }
    function up(){ window.removeEventListener('mousemove',mv); window.removeEventListener('mouseup',up); }
    window.addEventListener('mousemove',mv); window.addEventListener('mouseup',up);
  });
  tb.appendChild(dragBar);

  /* ---------- shape picker panel ---------- */
  var spEl=document.createElement('div'); spEl.id='ed-shape-picker';
  [
    {k:'rect',icon:'▭',name:'Rectangle'},
    {k:'rounded',icon:'▢',name:'Rounded'},
    {k:'circle',icon:'◯',name:'Circle / Oval'},
    {k:'triangle',icon:'△',name:'Triangle'},
    {k:'rtriangle',icon:'◺',name:'Right △'},
    {k:'diamond',icon:'◇',name:'Diamond'},
    {k:'arrow',icon:'➜',name:'Arrow'},
    {k:'star',icon:'★',name:'Star'},
    {k:'hexagon',icon:'⬡',name:'Hexagon'},
    {k:'pentagon',icon:'⬠',name:'Pentagon'},
    {k:'parallelogram',icon:'▱',name:'Parallelogram'},
  ].forEach(function(sd){
    var b=document.createElement('button'); b.type='button'; b.className='ed-sp-btn'; b.title=sd.name;
    b.innerHTML='<span class="ed-sp-icon">'+sd.icon+'</span><span class="ed-sp-lbl">'+sd.name+'</span>';
    b.addEventListener('mousedown',function(e){e.preventDefault();e.stopPropagation();});
    b.addEventListener('click',function(e){e.stopPropagation(); spEl.classList.remove('on'); addShapeOfType(sd.k);});
    spEl.appendChild(b);
  });
  document.addEventListener('click',function(e){
    if(spEl.classList.contains('on') && !spEl.contains(e.target) && !e.target.closest('#ed-toolbar')){
      spEl.classList.remove('on');
    }
  });
  document.body.appendChild(spEl);
  function toggleShapePicker(){
    var isOn=spEl.classList.toggle('on');
    if(isOn){ var r=tb.getBoundingClientRect(); spEl.style.left=r.left+'px'; spEl.style.top=(r.bottom+6)+'px'; }
  }

  var row=document.createElement('div'); row.id='ed-row';
  if(isDeckMode){
    row.appendChild(mkBtn('‹ Prev',function(){go(-1);}));
    row.appendChild(mkBtn('Next ›',function(){go(1);}));
    row.appendChild(mkBtn('⧉ Duplicate Slide',duplicateSlide));
    row.appendChild(mkBtn('🗑️ Delete Slide',deleteSlide,'danger'));
    row.appendChild(mkSep());
  }
  row.appendChild(mkBtn('🖼️ Image',addImage));
  row.appendChild(mkBtn('🌫️ Blur',addBlur));
  row.appendChild(mkBtn('▭ Shape ▾',toggleShapePicker));
  row.appendChild(mkBtn('🔤 Text',addText));
  row.appendChild(mkSep());
  row.appendChild(mkBtn('⤴ Frame',selectParent));
  row.appendChild(mkBtn('⬆ Front',function(){zOrder(true);}));
  row.appendChild(mkBtn('↑ Fwd',function(){zStep(true);}));
  row.appendChild(mkBtn('↓ Bwd',function(){zStep(false);}));
  row.appendChild(mkBtn('⬇ Back',function(){zOrder(false);}));
  row.appendChild(mkBtn('↔ Center',function(){centerSel('h');}));
  row.appendChild(mkBtn('↕ Center',function(){centerSel('v');}));
  row.appendChild(mkSep());
  row.appendChild(mkBtn('🗑️ Delete',deleteSel,'danger'));
  row.appendChild(mkBtn('↶ Undo',undo));
  row.appendChild(mkBtn('↷ Redo',redo));
  row.appendChild(mkSep());
  row.appendChild(mkBtn('💾 Save',exportHTML,'primary'));
  row.appendChild(mkBtn('✖ Close',function(){ setEdit(false); }));
  tb.appendChild(row);

  ctx=document.createElement('div'); ctx.id='ed-ctx'; tb.appendChild(ctx);
  ctx.addEventListener('mousedown',function(){ if(editState) blockBlur=true; });
  document.body.appendChild(tb);

  /* ---------- floating text-formatting toolbar ---------- */
  var textTb=document.createElement('div'); textTb.id='ed-text-tb';
  /* set blockBlur on any mousedown inside either formatting toolbar so the
     contenteditable blur handler doesn't tear down the edit session before
     the button's click handler runs (Safari doesn't guarantee relatedTarget) */
  textTb.addEventListener('mousedown',function(){ if(editState) blockBlur=true; });
  document.addEventListener('mouseup',function(){ blockBlur=false; },true);
  function mkTextBtn(label,fn,title){ var b=document.createElement('button'); b.type='button'; b.className='ed-tt-btn'; b.textContent=label; if(title) b.title=title;
    b.addEventListener('mousedown',function(e){e.preventDefault();}); b.addEventListener('click',function(e){e.stopPropagation();fn();}); return b; }
  var btnBold=mkTextBtn('B',function(){toggleBold();},'Bold');
  var btnItalic=mkTextBtn('I',function(){toggleItalic();},'Italic');
  var btnUnderline=mkTextBtn('U',function(){toggleUnderline();},'Underline');
  var modeLbl=document.createElement('span'); modeLbl.id='ed-mode-lbl'; modeLbl.textContent='';
  textTb.appendChild(btnBold); textTb.appendChild(btnItalic); textTb.appendChild(btnUnderline);
  document.body.appendChild(textTb);

  function detectFonts(){
    var GENERIC=['serif','sans-serif','monospace','cursive','fantasy','system-ui','ui-sans-serif','ui-serif','ui-monospace'];
    var set={};
    try{
      for(var i=0;i<document.styleSheets.length;i++){
        var rules; try{ rules=document.styleSheets[i].cssRules; }catch(e){ continue; }
        if(!rules) continue;
        for(var j=0;j<rules.length;j++){
          var r=rules[j];
          if(r.style && r.style.fontFamily){
            var first=r.style.fontFamily.split(',')[0].replace(/["']/g,'').trim();
            if(first && GENERIC.indexOf(first.toLowerCase())===-1) set[first]=1;
          }
        }
      }
    }catch(e){}
    var fonts=Object.keys(set);
    /* system fonts */
    ['Arial','Georgia','Courier New','Times New Roman','Verdana','Trebuchet MS'].forEach(function(f){ if(fonts.indexOf(f)===-1) fonts.push(f); });
    /* free Google Fonts (loaded at editor init) */
    ['Inter','Open Sans','Lato','Roboto','Montserrat','Playfair Display','Merriweather','Poppins','Raleway','Nunito','Oswald','Source Sans 3','Ubuntu','Quicksand'].forEach(function(f){ if(fonts.indexOf(f)===-1) fonts.push(f); });
    return fonts;
  }
  /* inject Google Fonts once */
  if(!document.querySelector('#ed-gfonts')){
    var gfl=document.createElement('link'); gfl.id='ed-gfonts'; gfl.rel='stylesheet';
    gfl.href='https://fonts.googleapis.com/css2?family=Inter:wght@400;700&family=Open+Sans:wght@400;700&family=Lato:wght@400;700&family=Roboto:wght@400;700&family=Montserrat:wght@400;700&family=Playfair+Display:wght@400;700&family=Merriweather:wght@400;700&family=Poppins:wght@400;700&family=Raleway:wght@400;700&family=Nunito:wght@400;700&family=Oswald:wght@400;700&family=Source+Sans+3:wght@400;700&family=Ubuntu:wght@400;700&family=Quicksand:wght@400;700&display=swap';
    document.head.appendChild(gfl);
  }
  /* Any focus-stealing toolbar control (fontSel, sizeInput here; Task 6's
     color-wheel/hex-input reuse this) must end the edit session itself
     when focus lands somewhere that is neither the edited element nor
     anywhere else inside the toolbar - independent of whether the user
     ever actually applied a change. Relying only on "refocus el after a
     successful apply" is NOT enough: a control the user clicks into and
     then clicks away from without changing anything never refocuses el,
     so el's own blur handler would never fire again to tear down.
     Checked against BOTH #ed-text-tb (fontSel/sizeInput/align/B/I/U) and
     #ed-ctx (Task 6's color wheel/hex input live there, a separate toolbar
     surface from #ed-text-tb) - a focus move between controls in either one
     is still "staying inside the editing UI", not a click-away. */
  function tornDownIfFocusLeftEditingUI(e){
    if(!editState) return;
    var goingTo=e.relatedTarget;
    if(goingTo && (editState.el===goingTo || textTb.contains(goingTo) || ctx.contains(goingTo))) return;
    endTextEdit();
  }
  var fontSel=document.createElement('select'); fontSel.className='ed-tt-select'; fontSel.title='Font';
  detectFonts().forEach(function(f){ var o=document.createElement('option'); o.value=f; o.textContent=f; fontSel.appendChild(o); });
  fontSel.addEventListener('mousedown',function(e){e.stopPropagation();});
  fontSel.addEventListener('change',function(e){ e.stopPropagation(); applyFontFamily(fontSel.value); });
  fontSel.addEventListener('blur', tornDownIfFocusLeftEditingUI);
  var sizeInput=document.createElement('input'); sizeInput.type='number'; sizeInput.className='ed-tt-size'; sizeInput.title='Font size (px)'; sizeInput.min='6'; sizeInput.max='400';
  sizeInput.addEventListener('mousedown',function(e){e.stopPropagation();});
  sizeInput.addEventListener('change',function(e){ e.stopPropagation(); var v=parseInt(sizeInput.value,10); if(!isNaN(v) && v>0) applyFontSize(v); });
  sizeInput.addEventListener('blur', tornDownIfFocusLeftEditingUI);
  var btnAlignL=mkTextBtn('⟸',function(){applyAlign('left');},'Align left');
  var btnAlignC=mkTextBtn('≡',function(){applyAlign('center');},'Align center');
  var btnAlignR=mkTextBtn('⟹',function(){applyAlign('right');},'Align right');
  textTb.appendChild(fontSel); textTb.appendChild(sizeInput);
  textTb.appendChild(btnAlignL); textTb.appendChild(btnAlignC); textTb.appendChild(btnAlignR);
  var ttSep=document.createElement('span'); ttSep.className='ed-tt-sep'; textTb.appendChild(ttSep);
  textTb.appendChild(modeLbl);

  /* Clicking into a <select>/<input> (font, size, and later the color-wheel
     and hex box) steals focus from the contentEditable text, which collapses
     window.getSelection() before our click/change handler ever runs - so a
     highlighted word would silently stop being "the target". Continuously
     mirror the last real, non-collapsed selection into savedRange so those
     controls can restore it right before applying a change. */
  var savedRange=null;
  document.addEventListener('selectionchange', function(){
    if(!editState) return;
    var sel=window.getSelection();
    if(sel && sel.rangeCount && !sel.isCollapsed && editState.el.contains(sel.anchorNode)){
      savedRange=sel.getRangeAt(0).cloneRange();
    }
  });
  /* Runs fn(sel) against the live selection if there is one, else restores
     the last-known highlighted range before running fn(sel) against that.
     Returns false if neither exists, so the caller can fall back to
     "whole element" behavior. */
  function withLiveOrSavedSelection(fn){
    var ae=document.activeElement, sel=window.getSelection();
    if(ae && ae.isContentEditable && sel && !sel.isCollapsed){ fn(sel); return true; }
    if(editState && savedRange){
      editState.el.focus();
      sel=window.getSelection(); sel.removeAllRanges(); sel.addRange(savedRange);
      fn(sel); return true;
    }
    return false;
  }
  /* The "whole element" target for a format change: the element currently
     under active (double-click) edit if there is one, else whatever's
     plainly selected. Needed because clicking into fontSel/sizeInput ends
     up with neither a live selection NOR (if nothing was highlighted) a
     savedRange, and `selected` alone is null while mid-edit (onDbl calls
     deselect() at entry) - so bare `selected` used to silently fail here. */
  function wholeElementTarget(){
    return (editState && editState.el) || selected || null;
  }

  function positionTextTb(el){
    if(!el) return;
    var r=el.getBoundingClientRect();
    var h=textTb.offsetHeight||36;
    var top=r.top-h-8;
    if(top<4) top=r.bottom+8;
    textTb.style.left=Math.max(4,r.left)+'px';
    textTb.style.top=top+'px';
    textTb.classList.add('on');
    var cs=getComputedStyle(el);
    var w=parseInt(cs.fontWeight,10);
    btnBold.classList.toggle('active', (isNaN(w)&&cs.fontWeight==='bold') || w>=600);
    btnItalic.classList.toggle('active', cs.fontStyle==='italic');
    btnUnderline.classList.toggle('active', (cs.textDecorationLine||cs.textDecoration||'').indexOf('underline')>-1);
    var curFont=cs.fontFamily.split(',')[0].replace(/["']/g,'').trim();
    var hasOpt=false;
    for(var oi=0;oi<fontSel.options.length;oi++){ if(fontSel.options[oi].value===curFont){ hasOpt=true; break; } }
    if(curFont && !hasOpt){ var o=document.createElement('option'); o.value=curFont; o.textContent=curFont; fontSel.insertBefore(o, fontSel.firstChild); }
    if(curFont) fontSel.value=curFont;
    sizeInput.value=Math.round(parseFloat(cs.fontSize))||'';
    modeLbl.textContent=editState ? '✏ highlight to style a word' : '◼ whole element';
  }
  function hideTextTb(){ textTb.classList.remove('on'); }

  function applyFontFamily(name){
    var applied=withLiveOrSavedSelection(function(){
      document.execCommand('styleWithCSS', false, true);
      document.execCommand('fontName', false, name);
    });
    if(applied) return;
    var target=wholeElementTarget();
    if(!target){ toast('Select an element, or highlight a word'); return; }
    snap();
    target.style.fontFamily=name;
    positionTextTb(target);
    schedulePersist();
  }
  function applyFontSize(px){
    /* execCommand('fontSize') only supports 7 legacy preset sizes, not an
       arbitrary pixel value, so wrap the selected range in a styled span
       directly instead */
    var applied=withLiveOrSavedSelection(function(sel){
      var range=sel.getRangeAt(0);
      var span=document.createElement('span');
      span.style.fontSize=px+'px';
      span.appendChild(range.extractContents());
      range.insertNode(span);
      sel.removeAllRanges();
      bakeCountFromEdit(span);
      schedulePersist();
    });
    if(applied) return;
    var target=wholeElementTarget();
    if(!target){ toast('Select an element, or highlight a word'); return; }
    snap();
    target.style.fontSize=px+'px';
    positionTextTb(target);
    schedulePersist();
  }
  function endTextEdit(){
    if(!editState) return;
    var el=editState.el;
    el.classList.remove('ed-editing');
    if(editState.blurHandler) el.removeEventListener('blur', editState.blurHandler);
    el.removeAttribute('contenteditable');
    if(!editState.cancelled) bakeCountFromEdit(el);
    editState=null;
    hideTextTb();
    refreshTb(); schedulePersist();
  }
  function applyAlign(v){
    var target=wholeElementTarget();
    if(!target){ toast('Select an element first'); return; }
    snap();
    target.style.textAlign=v;
    schedulePersist();
  }

  /* whole element (nothing highlighted) or just the highlighted word/phrase
     while editing - same dual-mode pattern applyColor() already uses */
  function toggleStyleProp(prop, onVal, offVal, cmd, isOnFn){
    var ae=document.activeElement, sel=window.getSelection();
    if(ae && ae.isContentEditable && sel && !sel.isCollapsed){
      document.execCommand('styleWithCSS', false, true);
      document.execCommand(cmd, false, null);
      if(editState) positionTextTb(editState.el);
      return;
    }
    /* restore saved selection if available so execCommand still targets the right text */
    if(editState && savedRange){
      editState.el.focus();
      var rs=window.getSelection(); rs.removeAllRanges(); rs.addRange(savedRange);
      document.execCommand('styleWithCSS', false, true);
      document.execCommand(cmd, false, null);
      if(editState) positionTextTb(editState.el);
      return;
    }
    var target=wholeElementTarget();
    if(!target){ toast('Select an element, or highlight a word'); return; }
    snap();
    var cs=getComputedStyle(target);
    var isOn=isOnFn(cs);
    target.style[prop]=isOn?offVal:onVal;
    positionTextTb(target);
    schedulePersist();
  }
  function toggleBold(){ toggleStyleProp('fontWeight','bold','normal','bold',function(cs){ var w=parseInt(cs.fontWeight,10); return (isNaN(w)&&cs.fontWeight==='bold') || w>=600; }); }
  function toggleItalic(){ toggleStyleProp('fontStyle','italic','normal','italic',function(cs){ return cs.fontStyle==='italic'; }); }
  function toggleUnderline(){ toggleStyleProp('textDecoration','underline','none','underline',function(cs){ return (cs.textDecorationLine||cs.textDecoration||'').indexOf('underline')>-1; }); }

  function mkColorWheel(fn){
    /* hidden <input type="color"> + a visible palette button that clicks it */
    var applyFn=fn||applyColor;
    var inp=document.createElement('input'); inp.type='color'; inp.className='ed-color-wheel'; inp.value='#ffffff';
    var btn=document.createElement('button'); btn.type='button'; btn.className='ed-color-picker'; btn.title='Custom color (opens color picker)'; btn.textContent='🎨';
    inp.addEventListener('input',function(){ applyFn(inp.value); });
    inp.addEventListener('blur', tornDownIfFocusLeftEditingUI);
    btn.addEventListener('mousedown',function(e){ e.preventDefault(); e.stopPropagation(); if(editState) blockBlur=true; });
    btn.addEventListener('click',function(e){ e.stopPropagation(); inp.click(); });
    var cont=document.createElement('span'); cont.style.cssText='position:relative;display:inline-flex;align-items:center;';
    cont.appendChild(inp); cont.appendChild(btn);
    return cont;
  }
  function mkEyedropper(fn){
    var applyFn=fn||applyColor;
    var b=document.createElement('button'); b.type='button'; b.className='ed-dot ed-eyedrop'; b.title='Pick from screen'; b.textContent='💧';
    b.addEventListener('mousedown',function(e){e.preventDefault();});
    b.addEventListener('click',function(e){
      e.stopPropagation();
      new window.EyeDropper().open().then(function(res){ applyFn(res.sRGBHex); }).catch(function(){});
    });
    return b;
  }
  function mkHexInput(fn){
    var applyFn=fn||applyColor;
    var h=document.createElement('input'); h.type='text'; h.className='ed-hex'; h.placeholder='RRGGBB or #RRGGBB'; h.maxLength=7; h.title='Hex color — with or without #';
    function applyHex(){
      var v=h.value.trim();
      if(/^[0-9a-fA-F]{6}$/.test(v)) v='#'+v;
      if(/^#[0-9a-fA-F]{6}$/.test(v)) applyFn(v);
    }
    h.addEventListener('keydown',function(e){ if(e.key==='Enter') applyHex(); });
    h.addEventListener('change', applyHex);
    h.addEventListener('mousedown',function(e){ e.stopPropagation(); if(editState) blockBlur=true; });
    h.addEventListener('blur',function(e){ applyHex(); tornDownIfFocusLeftEditingUI(e); });
    return h;
  }
  function buildColors(){
    var lbl=document.createElement('span'); lbl.className='ed-ctx-lbl'; lbl.textContent='Text color:';
    ctx.appendChild(lbl);
    var g=document.createElement('button'); g.type='button'; g.className='ed-dot grad-dot'; g.title='Gradient';
    g.addEventListener('mousedown',function(e){e.preventDefault();});
    g.addEventListener('click',function(e){e.stopPropagation();applyGradient();});
    ctx.appendChild(g);
    for(var i=0;i<COLORS.length;i++) ctx.appendChild(mkDot(COLORS[i][0],COLORS[i][1]));
    ctx.appendChild(mkColorWheel());
    if('EyeDropper' in window) ctx.appendChild(mkEyedropper());
    ctx.appendChild(mkHexInput());
    if(editState){
      var tip=document.createElement('span'); tip.className='ed-ctx-lbl'; tip.textContent='(Highlight a word to color just that word)';
      ctx.appendChild(tip);
    }
  }
  function buildShapeColors(){
    var fillLbl=document.createElement('span'); fillLbl.className='ed-ctx-lbl'; fillLbl.textContent='Fill:';
    ctx.appendChild(fillLbl);
    for(var i=0;i<COLORS.length;i++) ctx.appendChild(mkDot(COLORS[i][0],COLORS[i][1],applyFillColor));
    ctx.appendChild(mkColorWheel(applyFillColor));
    if('EyeDropper' in window) ctx.appendChild(mkEyedropper(applyFillColor));
    ctx.appendChild(mkHexInput(applyFillColor));
    ctx.appendChild(mkSep());
    var strokeLbl=document.createElement('span'); strokeLbl.className='ed-ctx-lbl'; strokeLbl.textContent='Stroke:';
    ctx.appendChild(strokeLbl);
    for(var j=0;j<COLORS.length;j++) ctx.appendChild(mkDot(COLORS[j][0],COLORS[j][1],applyStrokeColor));
    ctx.appendChild(mkColorWheel(applyStrokeColor));
    if('EyeDropper' in window) ctx.appendChild(mkEyedropper(applyStrokeColor));
    ctx.appendChild(mkHexInput(applyStrokeColor));
    ctx.appendChild(mkOpacitySlider());
  }
  function buildElementColors(){
    var lbl=document.createElement('span'); lbl.className='ed-ctx-lbl'; lbl.textContent='Color:';
    ctx.appendChild(lbl);
    for(var i=0;i<COLORS.length;i++) ctx.appendChild(mkDot(COLORS[i][0],COLORS[i][1],applyElementColor));
    ctx.appendChild(mkColorWheel(applyElementColor));
    if('EyeDropper' in window) ctx.appendChild(mkEyedropper(applyElementColor));
    ctx.appendChild(mkHexInput(applyElementColor));
  }
  function refreshTb(){
    if(!ctx) return;
    ctx.innerHTML='';
    var show=false;
    if(editState){ buildColors(); show=true; }
    else if(selected){
      if(matches(selected,'.ed-blur')){
        ctx.appendChild(mkBtn('Blur −',function(){blurDelta(-5);}));
        ctx.appendChild(mkBtn('Blur +',function(){blurDelta(5);}));
        ctx.appendChild(mkBtn('Opaque ◼',toggleOpaque));
        show=true;
      } else if(matches(selected,'.ed-img')){
        ctx.appendChild(mkBtn('Corners ◰',imgCorners));
        ctx.appendChild(mkOpacitySlider());
        show=true;
      } else if(matches(selected,'.ed-shape')){
        buildShapeColors();
        show=true;
      } else if(matches(selected,'.ed-textbox')){
        buildColors();   /* whole-textbox text color (user can dbl-click for word-level) */
        show=true;
      } else if(matches(selected,TEXTY)){
        buildColors();   /* text element: color = text color */
        show=true;
      } else {
        buildElementColors();   /* container/box: color = background */
        show=true;
      }
    }
    ctx.style.display=show?'flex':'none';
  }

  var hint=document.createElement('div'); hint.id='ed-hint';
  hint.innerHTML='<b>Page frozen while editing</b> — buttons and links won\'t fire. Exit with the toolbar button, ✖ Close, E or Esc.<br>Click = select · Drag = move (Alt = no snap) · Double-click = edit text · Arrows = nudge (Shift=10) · Cmd+C/V = copy/paste · Cmd+S = save';
  document.body.appendChild(hint);

  toast_el=document.createElement('div'); toast_el.id='ed-toast'; document.body.appendChild(toast_el);
  var toastTimer;
  function toast(msg){ if(!toast_el) return; toast_el.textContent=msg||''; toast_el.classList.toggle('on',!!msg);
    clearTimeout(toastTimer); if(msg) toastTimer=setTimeout(function(){ toast_el.classList.remove('on'); },2600); }

  /* center snap guide lines (live inside #deck so they scale with it) */
  gV=document.createElement('div'); gV.id='ed-guide-v'; deck.appendChild(gV);
  gH=document.createElement('div'); gH.id='ed-guide-h'; deck.appendChild(gH);

  function setEdit(on){
    edOn=on; document.body.classList.toggle('ed-on',on);
    tb.classList.toggle('on',on);
    hideGuides();
    if(!on){ deselect(); spEl.classList.remove('on'); toast(''); }
    else toast('Edit mode on — the page is frozen');
  }

  /* ---------- outside control (browser toolbar button) ----------
     Two doors, because the extension may be talking to us from a different
     JavaScript world than the one this script runs in:
       · window.__esfwSetEdit  - direct call, same world
       · the 'esfw:toggle' DOM event - crosses worlds, since the DOM is shared
     Both beat the old trick of faking an "e" keypress, which any page script
     could swallow. */
  window.__esfwSetEdit=function(on){ setEdit(on===undefined?!edOn:!!on); return edOn; };
  document.addEventListener('esfw:toggle',function(e){
    var d=e&&e.detail;
    setEdit(d&&typeof d.on==='boolean' ? d.on : !edOn);
  });

  /* ---------- hover outline ---------- */
  document.addEventListener('mouseover',function(e){ if(!edOn) return; var el=eligible(e.target);
    var hv=document.querySelectorAll('.ed-hover'); for(var i=0;i<hv.length;i++){ if(hv[i]!==el) hv[i].classList.remove('ed-hover'); }
    if(el && el!==selected) el.classList.add('ed-hover'); });
  document.addEventListener('mouseout',function(e){ if(!edOn) return; var el=eligible(e.target); if(el) el.classList.remove('ed-hover'); });

  /* ---------- page freeze ----------
     While edit mode is on the page has to behave like a static mock-up: its
     own buttons, links, menus and scripts must not react, otherwise you can't
     click a button to select it without also triggering it.

     Dropping pointer-events on everything is not an option - the editor needs
     to know WHICH element you clicked. So instead we catch each interaction
     event in the CAPTURE phase at window level (the very first stop an event
     makes, before any page handler sees it), run the editor's own logic, then
     stop the event dead with stopPropagation() + preventDefault().

     Exempt: our own toolbars, resize handles and delete buttons.
     Not frozen on purpose: mousemove / mouseup (the editor's own drag needs
     them to reach its window listeners), scrolling, and hover styling. */
  var ED_UI='#ed-toolbar,#ed-hint,#ed-toast,#ed-restore,#ed-text-tb,#ed-shape-picker';
  function inEditorUI(t){
    if(!t||!t.closest) return false;
    if(t.closest(ED_UI)) return true;
    return !!(t.classList&&(t.classList.contains('ed-runtime')||t.classList.contains('ed-handle')||t.classList.contains('ed-del')));
  }
  /* run our own handler first (if any), then swallow the event */
  function shield(type,handler,killDefault){
    window.addEventListener(type,function(e){
      if(!edOn) return;                 /* edit mode off: the page works normally */
      if(inEditorUI(e.target)) return;  /* our own UI stays clickable */
      if(handler) handler(e);
      if(killDefault) e.preventDefault();
      e.stopPropagation();
    },true);
  }
  /* pointerdown is only silenced, never preventDefault()-ed: cancelling it
     would also cancel the mousedown that the editor's drag relies on */
  shield('pointerdown',null,false);
  shield('mousedown',function(e){ spEl.classList.remove('on'); onDown(e); },false);
  shield('dblclick',onDbl,false);
  shield('click',null,true);      /* links, buttons, checkboxes, <details>… */
  shield('auxclick',null,true);   /* middle-click "open in new tab" */
  shield('submit',null,true);     /* forms */
  /* Enter / Space activate whatever has keyboard focus - block those two keys
     only, so every editor hotkey still gets through to its own handler */
  window.addEventListener('keydown',function(e){
    if(!edOn) return;
    if(e.key!=='Enter'&&e.key!==' ') return;
    var ae=document.activeElement;
    if(ae&&(ae.isContentEditable||['INPUT','TEXTAREA','SELECT'].indexOf(ae.tagName)>-1)) return;
    if(inEditorUI(e.target)||inEditorUI(ae)) return;
    e.preventDefault(); e.stopPropagation();
  },true);

  document.addEventListener('keydown',function(e){
    var ae=document.activeElement;
    var editing=ae && ae.isContentEditable;
    var inPlainField=ae && ['INPUT','TEXTAREA','SELECT'].includes(ae.tagName);
    var inField=editing || inPlainField;
    if((e.key==='e'||e.key==='E')&&!inField&&!e.metaKey&&!e.ctrlKey){
      setEdit(!edOn);
      return;
    }
    if(!edOn) return;
    var meta=e.metaKey||e.ctrlKey;
    /* block slide-navigation keys from reaching deck handlers while editing text */
    if(inField && !meta && (e.key===' '||e.key==='PageDown'||e.key==='PageUp')){
      e.stopImmediatePropagation(); return;
    }
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'||e.key==='ArrowUp'||e.key==='ArrowDown'){
      if(inField){ e.stopImmediatePropagation(); return; } /* stop deck nav, let browser move cursor */
      if(selected){
        e.preventDefault();
        var st=e.shiftKey?10:1;
        nudge(e.key==='ArrowLeft'?-st:e.key==='ArrowRight'?st:0, e.key==='ArrowUp'?-st:e.key==='ArrowDown'?st:0);
      }
      e.stopImmediatePropagation(); return;
    }
    if(meta && (e.key==='z'||e.key==='Z') && !inPlainField){
      e.preventDefault(); e.stopImmediatePropagation();
      if(e.shiftKey) redo(); else undo();
      return;
    }
    if(meta && (e.key==='s'||e.key==='S')){ e.preventDefault(); e.stopImmediatePropagation(); exportHTML(); return; }
    if(meta && (e.key==='c'||e.key==='C') && !inField && selected){ copySel(); return; }
    if(meta && (e.key==='d'||e.key==='D') && !inField && selected){ e.preventDefault(); e.stopImmediatePropagation(); if(copySel()) pasteInternal(); return; }
    if((e.key==='Delete'||e.key==='Backspace') && !inField){
      if(selected){ e.preventDefault(); deleteSel(); }
      return;
    }
    if(e.key==='Escape'){
      if(editing){
        if(editState && editState.el){ editState.cancelled=true; editState.el.innerHTML=editState.orig; if(undoStack.length) undoStack.pop(); editState.el.blur(); }
        else document.activeElement.blur();
      } else if(!inPlainField){
        /* Escape = step back: drop the selection first, then leave edit mode
           entirely - so there is always a keyboard way out of the frozen page */
        if(selected) deselect(); else setEdit(false);
      }
    }
  },true);

  /* optional: auto-enter for screenshot testing via ?edtest */
  if(location.search.indexOf('edtest')>-1){ setEdit(true); }
  /* offer to restore unsaved work (after deck init settles) */
  setTimeout(checkRestore,400);
})();

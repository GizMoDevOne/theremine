"use strict";
/* ============================================================================
   INPUT — mouse/touch field, computer keyboard, voice lifecycle
   ==========================================================================*/
(function(Th){
  const $=Th.$, V=Th.V, P=Th.P, Input=Th.Input, Geo=Th.Geo, clamp01=Th.clamp01, posForNote=Th.posForNote;
  const cvs = $('stage');

  /* -- mouse / touch field -- */
  const hover = Th.hover = { x:0, y:0, on:false, inside:false, fx:0.5 };
  let ptrId = null;   // the pointer that is playing: any other finger or click is ignored
  let ptrForce = 0;   // last real pointer pressure (always 0 for a mouse) — what the vibrato falls back to when Shift is released
  let restForce = 0, hasForce = false;
  const VIB_FADE = 0.60;   // seconds for the Shift vibrato to ease out once the key is released
  let vibFade = 0;         // >0 while that fade-out is running

  function fieldXY(e){ const r=cvs.getBoundingClientRect();
    const px=(e.clientX-r.left-Geo.ox)/Geo.sideW, py=(e.clientY-r.top-Geo.oy)/Geo.sideH;
    return { x:clamp01(px), y:clamp01(1-py), inside:px>=-0.02&&px<=1.02&&py>=-0.02&&py<=1.02 }; }

  /* a screen without a force sensor reports a constant pressure while touched: only a value
     that moves during the stroke is a real one, otherwise every touch would play with vibrato */
  function forceOf(e){
    if(e.pointerType==='mouse'||!e.pressure) return 0;
    if(e.pressure!==restForce) hasForce=true;
    return hasForce ? e.pressure : 0;
  }

  function updateHover(e){ const r=cvs.getBoundingClientRect(), p=fieldXY(e);
    hover.x=e.clientX-r.left; hover.y=e.clientY-r.top; hover.on=true; hover.inside=p.inside; hover.fx=p.x;
    Th.wake(); return p; }

  /* ---- voice lifecycle ---- */
  function startVoice(){ if(!V.active){ V.active=true; Th.audioActivate(true);
    // avoid a glide from the old position on (re)start
    if(!Input.pointerDown){ V.cx=V.tx; V.cy=V.ty; } } }
  function stopVoice(){ V.active=false; Th.audioActivate(false); }
  Th.startVoice = startVoice;
  Th.stopVoice = stopVoice;

  /* every source calls this when it lets go. Another one may still hold the voice: the note
     then goes back to it instead of being cut */
  Th.releaseVoice = function(){
    if(Th.noActiveSource()){ stopVoice(); return; }
    if(Input.pointerDown||Input.handDrag||Input.camActive) return;
    if(Input.keysDown.size) playKeyboard(); else Th.applyKbdPitch();
  };

  /* vibrato release: once Shift is let go, ease the depth down instead of cutting it. Only drives
     V.pressure while a fade is running, so the pointer, MIDI and the webcam keep full control. */
  Th.inputTick = function(dt){
    if(vibFade>0){
      vibFade = Math.max(0, vibFade - dt/VIB_FADE);
      V.pressure = Math.max(vibFade, ptrForce);
    }
  };

  /* a key or a button held when the page loses focus never gets its keyup/pointerup:
     drop every local source, but leave MIDI playing, which keeps sending in the background */
  function releaseAll(){
    Input.keysDown.clear(); Input.shiftVib=false; Input.pointerDown=false; ptrId=null; ptrForce=0; vibFade=0;
    if(Th.noActiveSource()) V.pressure=0;
    Th.releaseVoice();
  }

  Th.initPointerInput = function(){
    cvs.addEventListener('pointerdown',e=>{
      if(ptrId!==null||e.button!==0) return;
      const p=updateHover(e); if(!p.inside) return;
      Th.demoInterrupt(); Th.initAudio();
      // captured, so the release is always received, even over the panels or outside the window
      try{ cvs.setPointerCapture(e.pointerId); }catch(_){}
      ptrId=e.pointerId; restForce=e.pressure; hasForce=false; ptrForce=0;
      Input.pointerDown=true; V.tx=p.x; V.ty=p.y; startVoice(); });
    cvs.addEventListener('pointermove',e=>{
      if(ptrId!==null&&e.pointerId!==ptrId) return;
      const p=updateHover(e);
      if(Input.pointerDown){ V.tx=p.x; V.ty=p.y; ptrForce=forceOf(e); if(ptrForce>0) V.pressure=ptrForce; } });
    cvs.addEventListener('pointerenter',e=>{ if(ptrId===null) updateHover(e); });
    cvs.addEventListener('pointerleave',e=>{ if(ptrId===null||e.pointerId===ptrId) hover.on=false; });
    // pointercancel too: on touch a system gesture aborts the stroke without a pointerup
    function end(e){
      if(e.pointerId!==ptrId) return;
      if(ptrForce>0&&!Input.shiftVib) V.pressure=0;
      ptrId=null; ptrForce=0; Input.pointerDown=false;
      Th.releaseVoice();
    }
    cvs.addEventListener('pointerup',end);
    cvs.addEventListener('pointercancel',end);
  };

  /* -- computer keyboard -- */
  const KEYMAP = {KeyA:0,KeyW:1,KeyS:2,KeyE:3,KeyD:4,KeyF:5,KeyT:6,KeyG:7,KeyY:8,KeyH:9,KeyU:10,KeyJ:11,KeyK:12};
  const KEYS_PREF = 'theremine:keys';

  function playKeyboard(){
    const codes=[...Input.keysDown]; const semi=KEYMAP[codes[codes.length-1]];  // last key
    V.tx=posForNote(48+semi); V.ty=Input.kbCut; startVoice();                   // 48 = C3 on A ; octave transposes via freqFromX
  }

  /* a list reached with the keyboard needs its letters; one that was only clicked does not,
     and neither does a slider: the notes stay playable right after adjusting something.
     (:focus-visible cannot tell: Chrome matches it on a clicked list too) */
  let clicked=null;
  const isTyping = t => t.isContentEditable || t.matches('textarea,input:not([type=range],[type=checkbox])')
    || (t.matches('select')&&t!==clicked);

  function toggleKeys(on){
    Input.keysOn=on; Th.remember(KEYS_PREF, on?'on':'off');
    if(!on){ Input.keysDown.clear(); Th.releaseVoice(); }
  }

  function setTimbre(v){ Input.kbCut=clamp01(v); V.ty=Input.kbCut; }

  Th.initKeyboardInput = function(onStart){
    Input.keysOn = Th.stored(KEYS_PREF)!=='off';
    $('keysOn').checked = Input.keysOn;
    $('keysOn').addEventListener('change',e=>toggleKeys(e.target.checked));

    addEventListener('pointerdown',e=>{ clicked=e.target; });
    addEventListener('blur',releaseAll);
    // a hidden tab stops the frame loop that reads the camera, so its note would never end
    document.addEventListener('visibilitychange',()=>{ if(document.hidden){ Th.visionPause(); releaseAll(); } else Th.wake(); });
    addEventListener('keydown',e=>{
      if(e.code==='Tab') clicked=null;
      if(e.repeat) return;
      // Ctrl+S and friends land on note keys: the dialog then steals the focus and the
      // keyup never arrives, leaving the note droning
      if(e.ctrlKey||e.metaKey||e.altKey||isTyping(e.target)) return;
      Th.learnKey(e);
      if(e.key==='?'&&Input.keysOn&&!Th.demoOpen()){ e.preventDefault(); Th.toggleHelp(); return; }
      if(Th.helpOpen()||Th.demoOpen()) return;        // a panel is open: don't intercept gameplay keys
      if(!Input.boot){                                // a focused button already answers to Space itself
        if(e.code==='Space'&&!e.target.closest('button')){ e.preventDefault(); onStart(); }
        return;
      }
      if(e.code==='ShiftLeft'||e.code==='ShiftRight'){ Input.shiftVib=true; V.pressure=1; vibFade=0; return; }
      if(e.code==='ArrowUp'||e.code==='ArrowDown'){
        if(!e.target.matches('select,input')) setTimbre(Input.kbCut+(e.code==='ArrowUp'?0.08:-0.08));
        return;
      }
      if(!Input.keysOn) return;
      if(e.code==='KeyZ'){ Th.setOctave(P.octave-1); return; }
      if(e.code==='KeyX'){ Th.setOctave(P.octave+1); return; }
      if(e.code in KEYMAP){ e.preventDefault(); Th.demoInterrupt(); Th.initAudio(); Input.keysDown.add(e.code); playKeyboard(); }
    });
    addEventListener('keyup',e=>{
      if(e.code==='ShiftLeft'||e.code==='ShiftRight'){ Input.shiftVib=false; if(ptrForce>0) V.pressure=ptrForce; else vibFade=V.pressure; }
      if(Input.keysDown.delete(e.code)) Th.releaseVoice();
    });
  };
})(window.Th);

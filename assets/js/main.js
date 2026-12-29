"use strict";
/* ============================================================================
   THÉRÉMINE — continuous X/Y field
   X = pitch · Y = timbre (filter) · pressure/aftertouch = vibrato
   Glissando (portamento) for continuous glide, even from discrete pads.
   Mouse/touch/keyboard/MIDI; phosphor-persistence oscilloscope.

   Entry point: wires up all the files and drives the rAF loop.
   Loaded last, as a classic <script> (like the other assets/js/*.js files)
   so the page stays openable via file:// without a local server.
   ==========================================================================*/
(function(Th){
  const $=Th.$, V=Th.V, P=Th.P, Input=Th.Input, Motion=Th.Motion,
        FMIN=Th.FMIN, FMAX=Th.FMAX, freqFromX=Th.freqFromX, cutFromY=Th.cutFromY,
        noteName=Th.noteName, clamp01=Th.clamp01;

  /* ============================ LOOP ============================ */
  /* pushed every frame, and from the MIDI handler in a hidden tab, where no frame runs */
  function pushAudio(glide){
    V.freq=freqFromX(V.cx); V.cut=cutFromY(V.cy);
    const A=Th.getAudioNodes(); if(!A) return;
    const t=A.c.currentTime;
    A.o1.frequency.setTargetAtTime(V.freq,t,glide);
    A.o2.frequency.setTargetAtTime(V.freq,t,glide);
    A.filt.frequency.setTargetAtTime(V.cut,t,0.02);
    A.filt.Q.setTargetAtTime(P.res,t,0.05);
    A.lfo.frequency.setTargetAtTime(P.vibRate,t,0.05);
    A.lfoAmt.gain.setTargetAtTime(V.pressure*55,t,0.04);   // depth in cents
    A.wet.gain.setTargetAtTime(P.reverb,t,0.05);
  }
  Th.syncHidden = function(){ V.cx=V.tx; V.cy=V.ty; pushAudio(Math.max(0.015,P.glide)); };

  /* the canvas is redrawn while something moves, then rests: nothing on it changes once the
     reverb tail is gone, and painting it anyway only drains the battery */
  const IDLE_AFTER=4000;
  let awakeAt=0;
  Th.wake = function(){ awakeAt=performance.now(); };

  let last=0;
  function tick(now){
    requestAnimationFrame(tick);
    const dt=Math.min(0.05,(now-last)/1000); last=now;

    Th.inputTick(dt);                 // eases the Shift vibrato down after the key is released
    Th.demoTick(dt);                  // demo mode drives the voice like a hand would
    Th.visionTick(dt);                // webcam mode: hands in the air drive it too
    // glissando: smoothing toward the target
    const tau=Math.max(0.001,P.glide), k=1-Math.exp(-dt/tau);
    V.cx+=(V.tx-V.cx)*k; V.cy+=(V.ty-V.cy)*k;

    Motion.lfoPhase+=dt*P.vibRate*2*Math.PI;
    pushAudio(0.015);
    Th.updateLEDs();
    if(V.active||Input.camOn) Th.wake();
    if(now-awakeAt<IDLE_AFTER) Th.render(dt);
    updateReadout();
    updateFig();
  }
  let readAcc=0;
  function setText(id,txt){ const el=$(id); if(el.textContent!==txt) el.textContent=txt; }
  function updateReadout(){
    readAcc++; if(readAcc%4) return;
    setText('oNote',V.active?noteName(V.freq):'—');
    setText('oFreq',V.active?V.freq.toFixed(1)+' Hz':'— Hz');
    setText('oCut',V.active?Math.round(V.cut)+' Hz':'— Hz');
    setText('oVib',Math.round(V.pressure*100)+' %');
  }
  /* theremin illustration: antennas glowing, hand tracking pitch */
  const FIG={};
  function updateFig(){
    if(FIG.fig===undefined){ FIG.fig=$('thereminFig'); FIG.pitch=$('thPitchGlow');
      FIG.loop=$('thLoopGlow'); FIG.hand=$('thHand'); }
    if(FIG.fig.style.display==='none') return;
    const pitchN=V.active?clamp01(Math.log(V.freq/FMIN)/Math.log(FMAX/FMIN)):0;
    const shownN=Input.handDrag?Input.handN:pitchN;                     // while dragging: hand tracks the pointer 1:1
    FIG.pitch.style.opacity = V.active ? (0.25+pitchN*0.75) : 0.05;      // pitch antenna
    FIG.loop.style.opacity  = V.active ? (0.18+V.pressure*0.8) : 0.05;   // volume loop (vibrato)
    FIG.hand.setAttribute('transform','translate('+(shownN*56).toFixed(1)+',0)'); // hand -> antenna as pitch rises
    FIG.hand.style.opacity = V.active ? 0.95 : 0.4;
    FIG.fig.classList.toggle('playing', V.active);
  }

  /* ============================ STARTUP ============================ */
  function start(){ if(Input.boot)return; Input.boot=true; Th.initAudio();
    $('boot').close();
    Th.autoConnectMIDI();
  }
  Th.powerOn = start;

  Th.initControls();
  Th.initHelp();
  Th.initDemo();
  Th.initVision();
  Th.initPlayableDiagram();
  Th.initMIDIControls();
  Th.initPointerInput();
  Th.initKeyboardInput(start);
  // anywhere on the screen, the button being what the keyboard and screen readers get.
  // 'close' too: Escape closes a modal dialog, and there is nothing behind this one to go back to
  $('boot').addEventListener('click',start);
  $('boot').addEventListener('close',start);
  $('boot').showModal();

  Th.resize();
  // the geometry is measured off the readout and the bottom bar, both sized by webfonts
  // that land after this script: without a second pass the field is offset until a resize
  if(document.fonts) document.fonts.ready.then(Th.resize);
  last=performance.now(); requestAnimationFrame(tick);
})(window.Th);

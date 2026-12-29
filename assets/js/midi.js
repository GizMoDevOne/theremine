"use strict";
/* ============================================================================
   MIDI — legato keyboard, X/Y pads, pitch bend, aftertouch, LED feedback
   ==========================================================================*/
(function(Th){
  const $=Th.$, N=Th.N, V=Th.V, Input=Th.Input, posForNote=Th.posForNote, BEND_RANGE=Th.BEND_RANGE;

  let access=null, midiOut=null;
  let padIn=null;                      // the input the pads are played on: its LEDs answer
  let status={ on:false, text:()=>Th.t('midi.status.disconnected') };

  Th.initMIDIControls = function(){
    $('mapSel').onchange=e=>{ clearLEDs(); releaseMIDI(); Input.layout=e.target.value; };
    $('inSel').onchange=e=>{ clearLEDs(); releaseMIDI(); Input.inputMode=e.target.value; Th.showMidi(); };
    $('midiBtn').onclick=connectMIDI;
    Th.showMidi();
  };

  async function connectMIDI(){
    if(!navigator.requestMIDIAccess){ setMidi(false,()=>Th.t('midi.status.unavailable')); return; }
    try{ access=await navigator.requestMIDIAccess({sysex:false}); }
    catch(err){ setMidi(false,()=>Th.t('midi.status.denied')); return; }
    access.onstatechange=e=>{
      // an unplugged controller never sends its note-off
      if(e.port&&e.port.state==='disconnected'){ if(e.port===padIn) padIn=null; releaseMIDI(); }
      hookPorts();
    };
    hookPorts();
  }

  /* power-on reconnects a controller that was already allowed, but never asks: a visitor
     without one should not be greeted by a permission prompt */
  Th.autoConnectMIDI = async function(){
    try{ if((await navigator.permissions.query({name:'midi'})).state==='granted') connectMIDI(); }catch(_){}
  };

  const plugged = ports => [...ports.values()].filter(p=>p.state!=='disconnected');

  function hookPorts(){
    const ins=plugged(access.inputs), n=ins.length;
    ins.forEach(i=>{ i.onmidimessage=onMIDI; });
    pickOut();
    setMidi(n>0, ()=> !n ? Th.t('midi.status.none') : n===1&&ins[0].name ? ins[0].name : Th.t('midi.status.inputsCount',n));
  }

  /* the LEDs are plain notes, so they only go to the pad controller itself: any other output
     may be a synth or a digital piano, which would play them */
  const portKey = name => (name||'').toLowerCase().replace(/midi(in|out)/,'midi').replace(/\b(in|out|input|output)\b|[^a-z0-9]+/g,'');
  function pickOut(){
    const ins=plugged(access.inputs), outs=plugged(access.outputs);
    const pads = padIn || (ins.length===1 ? ins[0] : null);
    midiOut = pads && outs.find(o=>portKey(o.name)===portKey(pads.name)) || null;
    lastLED.fill(-1);
  }

  function applyKbdPitch(){ if(Input.kbdNote!=null) V.tx=posForNote(Input.kbdNote+Input.bendSemi); }
  Th.applyKbdPitch = applyKbdPitch;

  function releaseMIDI(){
    Input.heldNotes=[]; Input.kbdNote=null; Input.activeNote=null; Input.sustainOn=false; Input.bendSemi=0;
    if(Th.noActiveSource()) V.pressure=0;
    Th.releaseVoice();
  }

  function onMIDI(e){
    const [st,d1,d2]=e.data, cmd=st&0xf0;
    if(cmd===0x90&&d2>0){ Th.demoInterrupt(); Th.initAudio();
      if(Input.inputMode==='pads'){
        const src=e.currentTarget||e.target;
        if(src!==padIn){ padIn=src; pickOut(); }
        const cp=cellForNote(d1); Input.activeNote=d1;
        V.tx=cp.c/(N-1); V.ty=(N-1-cp.r)/(N-1); Th.startVoice(); }
      else { // MIDI keyboard: note -> pitch, monophonic legato, velocity -> timbre
        Input.heldNotes=Input.heldNotes.filter(x=>x!==d1); Input.heldNotes.push(d1);
        Input.kbdNote=d1; V.ty=0.32+(d2/127)*0.55; applyKbdPitch(); Th.startVoice(); }
    }
    else if(cmd===0x80 || (cmd===0x90&&d2===0)){
      if(Input.inputMode==='pads'){ if(d1===Input.activeNote){ Input.activeNote=null; Th.releaseVoice(); } }
      else { Input.heldNotes=Input.heldNotes.filter(x=>x!==d1);
        if(Input.heldNotes.length){ Input.kbdNote=Input.heldNotes[Input.heldNotes.length-1]; applyKbdPitch(); }        // legato: fall back to the held note
        else if(!Input.sustainOn){ Input.kbdNote=null; Th.releaseVoice(); } }
    }
    else if(cmd===0xE0){ Input.bendSemi=(((d2<<7|d1)-8192)/8192)*BEND_RANGE; applyKbdPitch(); }        // pitch bend -> glissando
    else if(cmd===0xA0){ if(d1===Input.activeNote||Input.inputMode==='keys') V.pressure=d2/127; }           // polyphonic aftertouch
    else if(cmd===0xD0){ V.pressure=d1/127; }                                                    // channel pressure
    else if(cmd===0xB0){
      if(d1===1) V.pressure=d2/127;                                                              // mod wheel -> vibrato
      else if(d1===64){ Input.sustainOn=d2>=64;                                                   // sustain pedal
        if(!Input.sustainOn&&!Input.heldNotes.length){ Input.kbdNote=null; Th.releaseVoice(); } }
      else if(d1===120||d1===123) releaseMIDI();                                                 // all sound / all notes off
    }
    if(document.hidden) Th.syncHidden();
  }

  function setMidi(on,text){ status={on,text}; $('midiDot').classList.add('said'); Th.showMidi(); }
  /* also called on a language switch: the text is rebuilt, not looked up from the markup.
     The two selectors only make sense once there is a controller to interpret */
  Th.showMidi = function(){
    $('midiDot').classList.toggle('on',status.on); $('midiTxt').textContent=status.text();
    $('inSel').hidden=!status.on; $('mapSel').hidden=!status.on||Input.inputMode!=='pads';
  };

  /* -- pad <-> grid cell mapping (LED) -- */
  function padNote(r,c){ if(Input.layout==='launchpad'){ const rb=N-1-r; return 11+rb*10+c; } return 36+r*N+c; }
  function cellForNote(note){
    if(Input.layout==='launchpad'){ const rb=Math.floor(note/10)-1, c=(note%10)-1;
      if(rb>=0&&rb<N&&c>=0&&c<N) return {r:N-1-rb,c}; }
    else { const n=note-36; if(n>=0&&n<N*N) return {r:Math.floor(n/N),c:n%N}; }
    const m=note%(N*N); return {r:Math.floor(m/N),c:m%N};
  }
  /* light field: pads near the cursor light up */
  const lastLED=new Int16Array(N*N).fill(-1);
  Th.updateLEDs = function(){
    if(!midiOut||Input.inputMode!=='pads') return;
    if(!V.active){ clearLEDs(); return; }
    const gx=V.cx*(N-1), gyRow=(1-V.cy)*(N-1);   // column, row
    for(let r=0;r<N;r++)for(let c=0;c<N;c++){
      const d=Math.hypot(c-gx,r-gyRow), b=Math.max(0,1-d/2.2);
      let val=0;
      if(b>0.02){ val= Input.layout==='launchpad' ? (b>0.6?9:b>0.3?60:105) : Math.round(b*b*127); }
      const idx=r*N+c;
      if(val!==lastLED[idx]){ lastLED[idx]=val;
        try{ midiOut.send(val>0?[0x90,padNote(r,c),val]:[0x80,padNote(r,c),0]); }catch(e){} }
    }
  };
  function clearLEDs(){ if(!midiOut||Input.inputMode!=='pads')return;
    for(let i=0;i<N*N;i++){ if(lastLED[i]!==0){ lastLED[i]=0; const r=(i/N)|0,c=i%N;
      try{midiOut.send([0x80,padNote(r,c),0]);}catch(e){} } } }
})(window.Th);

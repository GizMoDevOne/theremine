"use strict";
/* ============================================================================
   UI: sliders, wave/scale chips, octave, volume, help modal, playable SVG diagram
   ==========================================================================*/
(function(Th){
  const $=Th.$, V=Th.V, P=Th.P, Out=Th.Out, Input=Th.Input, clamp01=Th.clamp01;

  /* ============================ CONTROLS ============================ */
  /* slider id, value id, target object and key, slider units per unit, displayed (and spoken) value */
  const percent = v => Math.round(v*100)+' %';
  const SLIDERS = [
    ['rGli','vGli',P,'glide',1000, v=>Math.round(v*1000)+' ms'],
    ['rVib','vVib',P,'vibRate',10, v=>v.toFixed(1)+' Hz'],
    ['rRes','vRes',P,'res',10, v=>v.toFixed(1)],
    ['rRev','vRev',P,'reverb',100, percent],
    ['rVol',null,Out,'volume',100, percent],
  ];
  function showSlider([id,vid,obj,key,k,fmt]){
    const el=$(id), txt=fmt(obj[key]);
    el.value=Math.round(obj[key]*k); el.setAttribute('aria-valuetext',txt);
    if(vid) $(vid).textContent=txt;
  }

  function setOctave(o){ P.octave=Math.max(-2,Math.min(2,o));
    const el=$('octVal'), txt=(P.octave>0?'+':'')+P.octave;
    if(el.textContent!==txt) el.textContent=txt; }      // a live region: rewriting the same value would announce it again
  Th.setOctave = setOctave;

  /* the state is exposed as well as drawn: aria-pressed is what a screen reader hears */
  function setActiveChip(group,el){
    [...group.children].forEach(c=>{ c.classList.toggle('active',c===el); c.setAttribute('aria-pressed',c===el); });
  }
  Th.setActiveChip = setActiveChip;

  /* the sliders and chips write to P; this is the other way around, so the bottom bar
     stays truthful when something else sets the params (demo mode, presets...) */
  function syncControls(){
    SLIDERS.forEach(showSlider);
    setActiveChip($('waveChips'),$('waveChips').querySelector(`[data-w="${P.wave}"]`));
    setActiveChip($('scaleChips'),$('scaleChips').querySelector(`[data-s="${P.scale}"]`));
    setOctave(P.octave);
  }
  Th.snapshotParams = () => ({...P});
  Th.setParams = patch => { Object.assign(P,patch); if(patch.wave) Th.setWave(patch.wave); syncControls(); };

  function setMuted(on){
    Out.muted=on; Th.applyVolume();
    $('muteBtn').setAttribute('aria-pressed',on);
  }

  Th.initControls = function(){
    $('waveChips').onclick=e=>{ const b=e.target.closest('.chip'); if(!b)return;
      setActiveChip($('waveChips'),b); Th.setWave(b.dataset.w); };
    $('scaleChips').onclick=e=>{ const b=e.target.closest('.chip'); if(!b)return;
      setActiveChip($('scaleChips'),b); P.scale=b.dataset.s; };
    SLIDERS.forEach(s=>{ const [id,,obj,key,k]=s; $(id).addEventListener('input',e=>{ obj[key]=e.target.value/k; showSlider(s); }); });
    $('octDn').onclick=()=>setOctave(P.octave-1); $('octUp').onclick=()=>setOctave(P.octave+1);
    $('rVol').addEventListener('input',()=>setMuted(false));     // moving the volume is asking to hear it
    $('muteBtn').onclick=()=>setMuted(!Out.muted);
    // small screens only: the bottom bar opens over the field instead of taking half of it
    $('setBtn').onclick=()=>{ const on=$('dock').classList.toggle('open'); $('setBtn').setAttribute('aria-expanded',on); };
    syncControls();
  };

  /* ============================ HELP ============================ */
  Th.helpOpen = ()=>$('help').open;
  Th.toggleHelp = ()=>{ $('help').open ? $('help').close() : $('help').showModal(); };

  Th.initHelp = function(){
    $('helpBtn').onclick=Th.toggleHelp;
    $('helpClose').onclick=Th.toggleHelp;
    // Safari has no closedby="any" yet: same click-outside behaviour, measured on the pointer
    if(!('closedBy' in HTMLDialogElement.prototype)){
      document.querySelectorAll('dialog[closedby="any"]').forEach(d=>d.addEventListener('pointerdown',e=>{
        const r=d.getBoundingClientRect();
        if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) d.close();
      }));
    }
  };

  /* ============================ PLAYABLE DIAGRAM ============================ */
  Th.initPlayableDiagram = function(){
    const svg=$('thSvg'), fig=$('thereminFig');
    const toVB=e=>{ const r=svg.getBoundingClientRect();
      return { x:(e.clientX-r.left)/r.width*260, y:(e.clientY-r.top)/r.height*180 }; };
    function apply(e){ const p=toVB(e);
      Input.handN=clamp01((p.x-46)/(184-46));            // left toward the antenna = low -> high pitch
      V.tx=Input.handN; V.ty=clamp01((150-p.y)/(150-30)); // up = brighter timbre
    }
    svg.addEventListener('pointerdown',e=>{ e.preventDefault(); Th.demoInterrupt(); Th.initAudio();
      Input.handDrag=true; fig.classList.add('grabbing');
      try{ svg.setPointerCapture(e.pointerId); }catch(_){}
      apply(e); Th.startVoice(); });
    svg.addEventListener('pointermove',e=>{ if(Input.handDrag) apply(e); });
    function end(){ Input.handDrag=false; fig.classList.remove('grabbing'); Th.releaseVoice(); }
    svg.addEventListener('pointerup',end);
    svg.addEventListener('pointercancel',end);

    const show=on=>{ Input.figOn=on; Th.resize(); };
    $('figBtn').onclick=()=>show($('figBtn').getAttribute('aria-pressed')!=='true');
    $('figClose').onclick=()=>{ show(false); $('figBtn').focus(); };
  };
})(window.Th);

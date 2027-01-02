// Etie — map-first hooks (vanilla JS + localStorage + Supabase)
// Plain English: drop a hook on the map, connect, verify with photos.
var ETIE_KEY = 'etie-v1';

function todayISO(){ try{ var d=new Date(); var m=('0'+(d.getMonth()+1)).slice(-2), day=('0'+d.getDate()).slice(-2); return d.getFullYear()+'-'+m+'-'+day; }catch(e){ return ''; } }

// ---- Living Film Roll: taken-at provenance + time stamps ----
// taken_at is personal. It is never used for challenges, reputation or ranking.
var _logTakenAtSource=null,_logTakenAtOffset=null,_logTakenAtInputValue='';

// Read DateTimeOriginal (0x9003) + OffsetTimeOriginal (0x9011) from JPEG EXIF.
// Runs on the original File, before uploadPhoto() strips metadata with canvas.
function exifReadDate(view, base){
  try{
    var little=view.getUint16(base,false)===0x4949;
    var g16=function(o){return view.getUint16(o,little);};
    var g32=function(o){return view.getUint32(o,little);};
    if(g16(base+2)!==42)return null;
    var ifd0=base+g32(base+4),exifPtr=null,n=g16(ifd0);
    for(var i=0;i<n;i++){var e=ifd0+2+i*12;if(g16(e)===0x8769)exifPtr=base+g32(e+8);}
    if(!exifPtr)return null;
    var dateStr=null,offStr=null,en=g16(exifPtr);
    for(var j=0;j<en;j++){
      var e2=exifPtr+2+j*12,tag=g16(e2),count=g32(e2+4);
      if(tag!==0x9003&&tag!==0x9011)continue;
      var vo=count>4?base+g32(e2+8):e2+8,s='';
      for(var k=0;k<count;k++){var ch=view.getUint8(vo+k);if(ch===0)break;s+=String.fromCharCode(ch);}
      if(tag===0x9003)dateStr=s.trim();else offStr=s.trim();
    }
    if(!dateStr)return null;
    var mm=dateStr.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    if(!mm)return null;
    var y=+mm[1],mo=+mm[2]-1,d=+mm[3],h=+mm[4],mi=+mm[5],se=+mm[6];
    var offsetMinutes=null;
    if(offStr){
      var om=offStr.match(/^([+-])(\d{2}):?(\d{2})/);
      if(om)offsetMinutes=(om[1]==='-'?-1:1)*(+om[2]*60+ +om[3]);
    }
    var ms=offsetMinutes!=null
      ? Date.UTC(y,mo,d,h,mi,se)-offsetMinutes*60000
      : new Date(y,mo,d,h,mi,se).getTime();
    return {takenAt:new Date(ms).toISOString(),offsetMinutes:offsetMinutes};
  }catch(e){return null;}
}
function readExifTakenAt(file){
  return new Promise(function(resolve){
    try{
      if(!file||!/^image\/jpe?g$/i.test(file.type||'')){resolve(null);return;}
      var r=new FileReader();
      r.onload=function(ev){
        try{
          var view=new DataView(ev.target.result);
          if(view.byteLength<12||view.getUint16(0,false)!==0xFFD8){resolve(null);return;}
          var off=2,len=view.byteLength;
          while(off+4<len){
            if(view.getUint8(off)!==0xFF){off++;continue;}
            var marker=view.getUint8(off+1);
            if(marker===0xD8){off+=2;continue;}
            if(marker===0xDA||marker===0xD9)break;
            var size=view.getUint16(off+2,false);
            if(marker===0xE1&&view.getUint32(off+4,false)===0x45786966&&view.getUint16(off+8,false)===0){
              resolve(exifReadDate(view,off+10));return;
            }
            off+=2+size;
          }
          resolve(null);
        }catch(e){resolve(null);}
      };
      r.onerror=function(){resolve(null);};
      r.readAsArrayBuffer(file.slice(0,256*1024));
    }catch(e){resolve(null);}
  });
}
function stampInfoFor(ts, source, offset, stampId){
  try{
    var T=window.ETIE_TIME_STAMPS;if(!T)return null;
    var iso=ts?new Date(ts).toISOString():new Date().toISOString();
    var id=stampId||T.stampIdFor(iso, offset);
    var st=T.byId(id);if(!st)return null;
    var approx=!source||source==='file_modified'||source==='upload';
    return {stamp:st,approx:approx,n:T.TIME_STAMPS.indexOf(st)+1};
  }catch(e){return null;}
}
function stampIconSvg(name){
  try{
    var T=window.ETIE_TIME_STAMPS,paths=T&&T.ICONS?T.ICONS[name]:null;
    if(!paths)return '';
    return '<svg class="stamp-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'+paths+'</svg>';
  }catch(e){return '';}
}
function stampPillHtml(info, full){
  try{
    if(!info)return '';
    return '<span class="stamp-pill stamp-pill--'+info.n+'" role="note" aria-label="'+logEsc(info.stamp.label)+'">'
      +stampIconSvg(info.stamp.icon)
      +'<span>'+logEsc(full?info.stamp.label:info.stamp.short)+'</span>'
      +(info.approx?'<span class="stamp-approx">approx</span>':'')
      +'</span>';
  }catch(e){return '';}
}
// ---- Sealed film (Stage 2) ----
var SEALED_PROMPTS=[
  'What do you want to remember about today?',
  'One thing that happened.',
  'What should future you know?',
  'Write it down while it is fresh.'
];
function sealedPendingFor(m){
  try{return !!(m&&m.isSealed&&m.unlocksAt&&new Date(m.unlocksAt).getTime()>Date.now());}catch(e){return false;}
}
function sealedReadyFor(m){
  try{return !!(m&&m.isSealed&&(!m.unlocksAt||new Date(m.unlocksAt).getTime()<=Date.now()));}catch(e){return false;}
}
function sealedHoursLeft(unlocksAt){
  try{var h=Math.ceil((new Date(unlocksAt).getTime()-Date.now())/3600000);return h>0?h:0;}catch(e){return 0;}
}
function canisterMarkup(unlocksAt, big){
  var sz=big?'44px':'26px';
  return '<div class="sealed-canister" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:100%;height:100%;background:rgba(11,6,18,.92);border:1px solid rgba(251,191,36,.55);border-radius:8px;color:#FBBF24;">'
    +'<svg class="stamp-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false" style="width:'+sz+';height:'+sz+';">'+((window.ETIE_TIME_STAMPS&&ETIE_TIME_STAMPS.ICONS.canister)||'')+'</svg>'
    +(big?'<span style="font-size:10px;font-weight:700;line-height:1.2;text-align:center;padding:0 4px;">Developing</span>':'')
    +'</div>';
}
function toggleSeal24(){
  try{
    var on=document.getElementById('logSeal24')&&document.getElementById('logSeal24').checked;
    var wrap=document.getElementById('logFutureNoteWrap');
    if(wrap)wrap.style.display=on?'block':'none';
    var cap=document.getElementById('logCaption');
    if(cap){
      if(on){
        if(cap.getAttribute('data-old-ph')==null)cap.setAttribute('data-old-ph',cap.getAttribute('placeholder')||'');
        cap.setAttribute('placeholder',SEALED_PROMPTS[Math.floor(Math.random()*SEALED_PROMPTS.length)]);
      }else{
        var old=cap.getAttribute('data-old-ph');
        if(old!=null)cap.setAttribute('placeholder',old);
      }
    }
    var sq=document.getElementById('logIsSidequest');
    if(on&&sq&&sq.checked){sq.checked=false;try{toggleSidequestChallenge();}catch(e){}}
    if(sq)sq.disabled=!!on;
    var sqWrap=document.getElementById('logSidequestToggleWrap');
    if(sqWrap)sqWrap.style.opacity=on?'.4':'1';
  }catch(e){}
}
function attachHoldReveal(container){
  try{
    var veil=document.createElement('div');
    veil.className='sealed-veil';
    veil.innerHTML='<button type="button" class="sealed-hold" aria-label="Hold to develop this memory">'
      +'<svg class="stamp-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'+((window.ETIE_TIME_STAMPS&&ETIE_TIME_STAMPS.ICONS.canister)||'')+'</svg>'
      +'<span>Hold to develop</span></button>';
    container.style.position='relative';
    container.appendChild(veil);
    var btn=veil.querySelector('button'),timer=null;
    var reduce=false;try{reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(e){}
    var done=function(){try{veil.remove();}catch(e){}};
    var start=function(){if(reduce){done();return;}clearTimeout(timer);timer=setTimeout(done,700);};
    var cancel=function(){clearTimeout(timer);};
    btn.addEventListener('pointerdown',start);
    btn.addEventListener('pointerup',cancel);
    btn.addEventListener('pointerleave',cancel);
    btn.addEventListener('pointercancel',cancel);
    btn.addEventListener('click',function(){if(reduce)done();});
  }catch(e){}
}
function openSealedMemoryView(photo, spot){
  try{
    var old=document.getElementById('sealedOverlay');if(old)old.remove();
    var o=document.createElement('div');
    o.id='sealedOverlay';
    o.className='chat-overlay';
    o.style.alignItems='center';o.style.justifyContent='center';
    o.onclick=function(e){if(e.target===o)o.remove();};
    var card=document.createElement('div');
    card.className='glass-modal';
    card.setAttribute('role','dialog');
    card.setAttribute('aria-modal','true');
    card.setAttribute('aria-label','Sealed memory');
    card.style.cssText='width:min(420px,calc(100vw - 24px));padding:24px;border-radius:20px;text-align:center;';
    card.innerHTML='<div style="width:96px;height:96px;margin:0 auto 12px;">'+canisterMarkup(photo.unlocksAt,true)+'</div>'
      +'<h3 style="margin:0 0 4px;color:#fff;">Sealed film</h3>'
      +'<p class="muted small" style="margin:0 0 16px;">Developing · unlocks in '+sealedHoursLeft(photo.unlocksAt)+'h</p>'
      +'<label class="muted small" style="display:block;text-align:left;margin-bottom:6px;">Who can see this after it develops?</label>'
      +'<select id="sealedVisibility" style="width:100%;padding:10px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.08);color:#fff;min-height:44px;">'
      +'<option value="only_me">Only me</option><option value="tagged">Tagged - me and people I tag</option>'
      +'<option value="connections">Connections</option><option value="public">Public</option></select>'
      +'<div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap;">'
      +'<button class="secondary" id="sealedCloseBtn" style="flex:1;min-height:44px;">Close</button>'
      +'<button id="sealedDeleteBtn" style="flex:1;min-height:44px;background:rgba(255,60,60,.12);border:1px solid rgba(255,60,60,.3);color:#f87171;border-radius:12px;cursor:pointer;font-weight:700;">Delete memory</button>'
      +'</div>'
      +'<p class="muted small" style="margin:12px 0 0;">Your note to future you stays private until it develops.</p>';
    o.appendChild(card);
    document.body.appendChild(o);
    var sel=document.getElementById('sealedVisibility');
    if(sel){sel.value=photo.visibility||'tagged';sel.onchange=function(){try{window.EtieCloud.updateHangoutLog(photo.logId,{visibility:sel.value});toast('Visibility saved.');}catch(e){}};}
    var closeBtn=document.getElementById('sealedCloseBtn');
    if(closeBtn)closeBtn.onclick=function(){o.remove();};
    var delBtn=document.getElementById('sealedDeleteBtn');
    if(delBtn)delBtn.onclick=function(){
      if(!confirm('Delete this sealed memory? This cannot be undone.'))return;
      try{
        window.EtieCloud.deleteHangoutLog(photo.logId).then(function(ok){
          try{
            if(ok){toast('Sealed memory deleted.');o.remove();if(window.refreshMapMode)refreshMapMode();}
            else{toast('Delete failed.');}
          }catch(e){}
        });
      }catch(e){}
    };
  }catch(e){}
}
// District tiers count DISTINCT DAYS, not memories.
var DISTRICT_TIERS={unlocked:1,regular:3,localLegend:8};
function districtTierNode(rows){
  try{
    var byDistrict={};
    (rows||[]).forEach(function(r){
      var name=r.district_name||storedDistrictLabel(r.lat,r.lng);
      if(!name)return;
      var d=new Date(r.taken_at);
      if(isNaN(d.getTime()))return;
      var key=d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate();
      byDistrict[name]=byDistrict[name]||{days:{},count:0};
      byDistrict[name].days[key]=1;
      byDistrict[name].count++;
    });
    var names=Object.keys(byDistrict);
    if(!names.length)return null;
    names.sort(function(a,b){
      return Object.keys(byDistrict[b].days).length-Object.keys(byDistrict[a].days).length;
    });
    var wrap=document.createElement('div');wrap.className='roll-block';
    var head=document.createElement('div');head.className='roll-head';head.textContent='Districts';
    wrap.appendChild(head);
    names.slice(0,5).forEach(function(name){
      var days=Object.keys(byDistrict[name].days).length;
      var tier=days>=DISTRICT_TIERS.localLegend?'Local Legend':days>=DISTRICT_TIERS.regular?'Regular':'Unlocked';
      var row=document.createElement('div');row.className='district-row';
      row.innerHTML='<span>'+logEsc(name)+'</span><span class="district-tier">'+tier+' \u00b7 '+days+' day'+(days===1?'':'s')+'</span>';
      wrap.appendChild(row);
    });
    return wrap;
  }catch(e){return null;}
}
function monthlyRollNode(rows){
  try{
    var now=new Date(),y=now.getFullYear(),m=now.getMonth();
    var months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var count=(rows||[]).filter(function(r){
      var d=new Date(r.taken_at);
      return !isNaN(d.getTime())&&d.getFullYear()===y&&d.getMonth()===m;
    }).length;
    var wrap=document.createElement('div');wrap.className='roll-block';
    var head=document.createElement('div');head.className='roll-head';
    head.textContent=months[m]+' '+y+' Roll \u00b7 '+count+' frames';
    wrap.appendChild(head);
    var strip=document.createElement('div');strip.className='roll-frames';
    for(var i=0;i<12;i++){
      var f=document.createElement('span');
      f.className='roll-frame'+(i<count?' filled':'');
      strip.appendChild(f);
    }
    if(count>12){
      var more=document.createElement('span');more.className='roll-more';more.textContent='+'+(count-12);
      strip.appendChild(more);
    }
    wrap.appendChild(strip);
    return wrap;
  }catch(e){return null;}
}
function rhythmNode(counts, approx){
  try{
    var T=window.ETIE_TIME_STAMPS;if(!T)return null;
    var wrap=document.createElement('div');wrap.className='rhythm-grid';
    T.TIME_STAMPS.forEach(function(s,i){
      var cell=document.createElement('div');
      cell.className='rhythm-cell stamp-pill--'+(i+1);
      cell.innerHTML=stampIconSvg(s.icon)+'<span>'+logEsc(s.short)+'</span><strong>'+((counts&&counts[s.id])||0)+'</strong>';
      wrap.appendChild(cell);
    });
    if(approx){
      var a=document.createElement('div');a.className='rhythm-note';
      a.textContent=approx+' with an approximate time';
      wrap.appendChild(a);
    }
    return wrap;
  }catch(e){return null;}
}
function storedDistrictLabel(lat,lng){
  try{
    if(lat==null||lng==null)return null;
    if(haversineKm(lat,lng,HK_HOME[0],HK_HOME[1])<=80)return nearestDistrictLabel(lat,lng);
    if(haversineKm(lat,lng,52.402786,-1.526290)<=40)return 'Coventry';
    return 'Elsewhere';
  }catch(e){return null;}
}
function applyLogPhotoDateUI(){
  try{
    var dt=new Date(_logTakenAt||Date.now());
    var pad=function(n){return n<10?'0'+n:n;};
    var val=dt.getFullYear()+'-'+pad(dt.getMonth()+1)+'-'+pad(dt.getDate())+'T'+pad(dt.getHours())+':'+pad(dt.getMinutes());
    _logTakenAtInputValue=val;
    var dateInput=document.getElementById('logPhotoDate');
    if(dateInput)dateInput.value=val;
    var pv=document.getElementById('logPreview');
    if(pv){
      var note=pv.querySelector('.log-taken-note');
      if(!note){note=document.createElement('div');note.className='muted small log-taken-note';pv.appendChild(note);}
      note.textContent='Taken: '+fmtWhen(_logTakenAt)+(_logTakenAtSource==='camera'||_logTakenAtSource==='manual'?'':' (approx)');
    }
  }catch(e){}
}
function markLogDateManual(){
  try{
    var dateInput=document.getElementById('logPhotoDate');if(!dateInput||!dateInput.value)return;
    var parsed=new Date(dateInput.value);if(isNaN(parsed.getTime()))return;
    _logTakenAt=parsed.getTime();
    _logTakenAtSource='manual';
    _logTakenAtOffset=-parsed.getTimezoneOffset();
    applyLogPhotoDateUI();
  }catch(e){}
}
function uuidv4(){try{return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g,(c)=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c).toString(16));}catch(e){return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,(c)=>((c||crypto.randomUUID?crypto.randomUUID():0).toString(16)));}}

function etieDefaults() {
  return {
    activeRole: null,
    trip: { destination: 'Hong Kong', dates: '', dateFrom: todayISO(), dateTo: '', country: 'HK', district: 'Central / Soho' },
    traveller: {
      nickname: '',
      nationality: '',
      verificationMethods: [],
      interests: [],
      sidequestModifiers: {},
      personality: { social: 5, spontaneous: 5, curious: 5 },
      socialVibe: null, travelPace: null, _vibeSet: false, styleInterests: [],
      lookingFor: [],
      hook: '',
      photo: null,
      travelPhotos: [],
      tier: 'Rookie',
      completedTrips: 0,
      avgRatingReceived: 0
    },
    local: {
      displayName: '',
      city: 'Hong Kong', cities: ['Hong Kong'], district: 'Central / Soho', age: '', nationality: '',
      verificationMethods: [],
      interests: [],
      sidequestModifiers: {},
      personality: { social: 5, spontaneous: 5, curious: 5 },
      socialVibe: 1, travelPace: 1, styleInterests: [],
      availDates: [], travelPhotos: [],
      offer: '',
      offerTags: [],
      availability: [
        { label: 'Weekday evenings', status: 'Available' },
        { label: 'Weekend afternoons', status: 'Available' },
        { label: 'Other times', status: 'Ask me' }
      ],
      photo: null,
      tier: 'Rookie',
      hostedCount: 0,
      avgHostRating: 0,
      references: [],
      activities: []
    },
    requests: {},
    messages: {},
    meetups: {},
    reviews: {},
    reports: [],
    _travStars: 0,
    _localStars: 0,
    _lastTrav: 1,
    _lastLocal: 1,
    _pers10: true
  };
}

function etieNorm15(v){v=+v;if(isNaN(v))return 5;if(v>10)return Math.min(10,Math.max(1,Math.round(v/10)));return Math.min(10,Math.max(1,Math.round(v)));}
function etieNormPers(p){try{return {social:etieNorm15(p.social),spontaneous:etieNorm15(p.spontaneous),curious:etieNorm15(p.curious)};}catch(e){return {social:3,spontaneous:3,curious:3};}}
function loadState() {
  try {
    var raw = localStorage.getItem(ETIE_KEY);
    if (!raw) { var d = etieDefaults(); localStorage.setItem(ETIE_KEY, JSON.stringify(d)); return d; }
    var s = JSON.parse(raw);
    var def = etieDefaults();
    if(s.activeRole==null) s.activeRole=null;
    if(s._lastTrav==null) s._lastTrav=1;
    if(s._lastLocal==null) s._lastLocal=1;
    if(s.traveller&&s.traveller.verificationMethods==null) s.traveller.verificationMethods=[];
    s.trip = Object.assign(def.trip, s.trip || {});
    s.traveller = Object.assign(def.traveller, s.traveller || {});
    s.local = Object.assign(def.local, s.local || {});
    // migrate old 0-100 slider values to 1-5
    try{ if(s.traveller&&s.traveller.personality)s.traveller.personality=etieNormPers(s.traveller.personality); }catch(e){}
    try{ if(s.local&&s.local.personality)s.local.personality=etieNormPers(s.local.personality); }catch(e){}
    // one-time migration: 1-5 scale → 1-10 (x2). 0-100 legacy already handled above.
    if(!s._pers10){
      ['traveller','local'].forEach(function(r){
        var p=s[r]&&s[r].personality;
        if(p){['social','spontaneous','curious'].forEach(function(k){
          var v=+p[k];
          if(v>10)v=Math.round(v/10);
          else if(v>=1&&v<=5)v=Math.min(10,v*2);
          p[k]=Math.min(10,Math.max(1,v||5));
        });}
      });
      s._pers10=true;
    }
    if(!s.requests)s.requests={};
    if(!s.traveller.travelPhotos)s.traveller.travelPhotos=[];
    if(!s.traveller.nickname) s.traveller.nickname='';
    if(s.traveller.bio==null) s.traveller.bio='';
    if(!s.profileStep) s.profileStep=1;
    if(s.profileComplete==null) s.profileComplete=false;
    if(s.inviteOk==null) s.inviteOk=false;
    if(!s.inviteCode) s.inviteCode='';
    if(s.cloudOnboarded==null) s.cloudOnboarded=false;
    s._editingProfile=false;
    if(!Array.isArray(s.traveller.memories)) s.traveller.memories=[];
    if(!Array.isArray(s.traveller.spots)) s.traveller.spots=[];
    if(!s.traveller.activityStats||typeof s.traveller.activityStats!=='object') s.traveller.activityStats={};
    if(!Array.isArray(s.photoOutbox)) s.photoOutbox=[];
    if(s.traveller.socialVibe==null){ var sc=s.traveller.personality&&s.traveller.personality.social||5; s.traveller.socialVibe=sc<=3?0:sc>=8?2:1; }
    if(s.traveller.travelPace==null){ var pc=s.traveller.personality&&s.traveller.personality.spontaneous||5; s.traveller.travelPace=pc<=3?0:pc>=8?2:1; }
    if(!s.traveller.styleInterests)s.traveller.styleInterests=[];
    if(s.traveller.nationality==null) s.traveller.nationality='';
    if(!s.local.styleInterests)s.local.styleInterests=[];
    if(s.local.displayName==null) s.local.displayName='';
    if(s.local.socialVibe==null){ var lsc=s.local.personality&&s.local.personality.social||5; s.local.socialVibe=lsc<=3?0:lsc>=8?2:1; }
    if(s.local.travelPace==null){ var lpc=s.local.personality&&s.local.personality.spontaneous||5; s.local.travelPace=lpc<=3?0:lpc>=8?2:1; }
    if(!s.local.availDates)s.local.availDates=[];
    if(!s.local.travelPhotos)s.local.travelPhotos=[];
    if(!s.messages)s.messages={};
    if(!s.meetups)s.meetups={};
    if(!s.reviews)s.reviews={};
    if(!s.reports)s.reports=[];
    if(s.mapPins==null)s.mapPins=[];
    // v4 map-first: purge all legacy seed/demo/guide pins — live hooks only
    if(!s._pinsV4){
      try{
        s.mapPins=(s.mapPins||[]).filter(function(p){
          if(!p||!p.id)return false;
          if(p.id.indexOf('seed-')===0)return false;
          if(p.kind==='guide')return false;
          return true;
        });
      }catch(e){ s.mapPins=[]; }
      s._pinsV4=true;
      try{ localStorage.setItem(ETIE_KEY, JSON.stringify(s)); }catch(e){}
    }
    // one-time clean-defaults migration: wipe demo pre-fills for fresh traveller flow (only start date = today)
    if(!s._cleanDefaultsV1){
      var hasRealActivity = s.requests && Object.keys(s.requests).length>0;
      // treat legacy demo interests/hook as pre-fill to clear if no real activity
      var demoInt = ['Football','Salsa','Cooking','Thrift shopping'];
      var isDemoInt = s.traveller.interests && s.traveller.interests.length===4 && demoInt.every(function(x){return s.traveller.interests.indexOf(x)!==-1;});
      if(!hasRealActivity){
        // force blank traveller flow 1-6: only dateFrom = today
        s.trip.destination=''; s.trip.country=''; s.trip.dates=''; s.trip.dateFrom=todayISO(); s.trip.dateTo='';
        if(isDemoInt) s.traveller.interests=[];
        if(s.traveller.lookingFor && s.traveller.lookingFor.length===1 && s.traveller.lookingFor[0].indexOf('Hidden Gems')!==-1) s.traveller.lookingFor=[];
        // style chips + hook blank (keep neutral personality 5/5/5, vibe 1/1 is okay but chips cleared)
        s.traveller.styleInterests=[];
        if(s.traveller.hook && s.traveller.hook.length<80 && s.traveller.hook.indexOf('guidebook')!==-1) s.traveller.hook='';
        // photo/travel photos must be empty when off-cloud — clear stale base64 demo photo if no cloud session yet
        try{
          var hasCloud = window.EtieCloud && window.EtieCloud.isSharedOn && window.EtieCloud.isSharedOn();
          if(!hasCloud){
            // keep photo only if user explicitly set after this migration; clear old base64 blob for clean slate
            if(s.traveller.photo && typeof s.traveller.photo==='string' && s.traveller.photo.slice(0,22).indexOf('data:image')===0){
              // don't wipe if user is currently on Traveller Step 6 with a real recent upload — heuristic: wipe only demo-era blobs (>50k chars) or when flagged demo
              s.traveller.photo=null; s.traveller.travelPhotos=[];
            }
          }
        }catch(e){ s.traveller.photo=null; s.traveller.travelPhotos=[]; }
        s.traveller.nationality=''; s.traveller.nickname='';
      } else {
        // even with activity, ensure nationality not forced to HK and dateTo blank if never set
        if(s.traveller.nationality==='HK' && !s.traveller.nickname) s.traveller.nationality='';
      }
      s._cleanDefaultsV1=true;
      try{ localStorage.setItem(ETIE_KEY, JSON.stringify(s)); }catch(e){}
    }
    // v2: profile truly empty-start — clear untouched vibe/personality display defaults
    if(!s._cleanDefaultsV2){
      var noActivity = !(s.requests && Object.keys(s.requests).length);
      if(noActivity){
        // if user never touched Step 3 (no flag, no style tags), reset vibe to null = "Not set yet"
        if(!s.traveller._vibeSet && !(s.traveller.styleInterests&&s.traveller.styleInterests.length)){
          s.traveller.socialVibe=null; s.traveller.travelPace=null; s.traveller._vibeSet=false;
          s.traveller.personality={social:5,spontaneous:5,curious:5};
        }
        // clear any legacy personality display that was never user-set is handled by _vibeSet flag in renderProfiles
      }
      if(s.traveller.socialVibe==null && s.traveller._vibeSet==null) s.traveller._vibeSet=false;
      s._cleanDefaultsV2=true;
      try{ localStorage.setItem(ETIE_KEY, JSON.stringify(s)); }catch(e){}
    }
    // v3: start date always rolls to today when no real trip yet (stale 20th -> 21st)
    try{
      var noReq=!(s.requests && Object.keys(s.requests).length);
      var today=todayISO();
      if(noReq && today && (!s.trip.dateFrom || s.trip.dateFrom<today) && !s.trip.destination){
        s.trip.dateFrom=today; s.trip.dateTo=''; s.trip.dates='';
        try{ localStorage.setItem(ETIE_KEY, JSON.stringify(s)); }catch(e){}
      }
    }catch(e){}
    return s;
  } catch (e) { return etieDefaults(); }
}
var ETIE = loadState();
window.ETIE = ETIE;
function saveState() { try { localStorage.setItem(ETIE_KEY, JSON.stringify(ETIE)); } catch (e) {} try { if (typeof window!=='undefined' && window.EtieCloud && window.EtieCloud.push) window.EtieCloud.push(); } catch (e) {} }
window.saveState = saveState;

// Photo handling — cloud-first (Supabase Storage), fallback to base64
// Optional travel photos (traveller step 6 + local step 7) — any role, detected by input id

// Tier helpers
// --- HK hook helpers (district/vibe maps + modifiers) ---
// Flag helpers
function flagEmoji(code){if(!code)return '';return String.fromCodePoint(...code.toUpperCase().split('').map(c=>127397+c.charCodeAt(0)));}
function flagForCountry(countryCode){var map={'PT':'🇵🇹','ES':'🇪🇸','FR':'🇫🇷','IT':'🇮🇹','JP':'🇯🇵','TH':'🇹🇭','US':'🇺🇸','AU':'🇦🇺','HK':'🇭🇰','SG':'🇸🇬','GB':'🇬🇧','DE':'🇩🇪','CA':'🇨🇦'};return map[countryCode]||flagEmoji(countryCode)||'🌍';}
function getRegionFlag(p){return flagForCountry(p.region||'HK');}
function flagForCity(name){
  // city or country name -> flag, '' when unknown (never guess)
  try{
    if(!name)return '';
    var n=String(name).trim().toLowerCase();if(!n)return '';
    var hit=null;
    (window.ETIE_CITIES||[]).forEach(function(c){if(!hit&&c&&c.city&&String(c.city).toLowerCase()===n)hit=c.code;});
    if(!hit)(window.ETIE_COUNTRIES||[]).forEach(function(c){if(!hit&&c&&c.name&&String(c.name).toLowerCase()===n)hit=c.code;});
    return hit?flagForCountry(hit):'';
  }catch(e){return '';}
}

function toast(msg){var t=document.getElementById('toast');if(!t){alert(msg);return;}t.textContent=msg;t.style.display='block';clearTimeout(t._h);t._h=setTimeout(function(){t.style.display='none';},2200);}
function gateState(){
  try{
    var signed=false;try{signed=isSignedIn();}catch(e){}
    if(!signed)return 'signin';
    // Onboarding check: first-time users see Coventry intro (before profile)
    var onboarded=false;try{onboarded=!!ETIE.onboardingCompleted||!!ETIE.cloudOnboarded;}catch(e){}
    if(!onboarded)return 'onboarding';
    // Profile check
    var cloud=false;try{cloud=!!ETIE.cloudOnboarded;}catch(e){}
    var local=false;try{local=!!ETIE.profileComplete||isProfileComplete();}catch(e){}
    if(!(cloud||local))return 'profile';
  }catch(e){return 'signin';}
  return 'open';
}
function refreshGate(){
  try{
    var st=gateState();
    var o=document.getElementById('gateOverlay');if(!o)return st;
    if(st==='open'){
      o.classList.add('hidden');
      // Re-enable map interactions (in case onboarding was triggered by race condition)
      if(_map){
        try{_map.dragPan.enable();}catch(e){}
        try{_map.scrollZoom.enable();}catch(e){}
        try{_map.boxZoom.enable();}catch(e){}
        try{_map.dragRotate.enable();}catch(e){}
        try{_map.keyboard.enable();}catch(e){}
        try{_map.doubleClickZoom.enable();}catch(e){}
        try{_map.touchZoomRotate.enable();}catch(e){}
      }
      // Hide spotlight
      var sp=document.getElementById('coventrySpotlight');
      if(sp)sp.classList.add('hidden');
      var modal=document.getElementById('introStoryModal');
      if(modal)modal.classList.add('hidden');
      return st;
    }
    if(st==='onboarding'){o.classList.add('hidden');try{startOnboarding();}catch(e){}return st;}
    if(st==='profile'){o.classList.remove('hidden');renderGateBody(st);return st;}
    try{var hp=document.getElementById('profile');if(hp&&hp.classList.contains('panel-open'))return st;}catch(e){}
    o.classList.remove('hidden');
    renderGateBody(st);
    return st;
  }catch(e){return 'signin';}
}
function startOnboarding(){
  try{
    if(_map){
      try{_map.setCenter([ALBANY_LNG,ALBANY_LAT]);}catch(e){}
      try{_map.setZoom(14);}catch(e){}
      try{_map.dragPan.disable();}catch(e){}
      try{_map.scrollZoom.disable();}catch(e){}
      try{_map.boxZoom.disable();}catch(e){}
      try{_map.dragRotate.disable();}catch(e){}
      try{_map.keyboard.disable();}catch(e){}
      try{_map.doubleClickZoom.disable();}catch(e){}
      try{_map.touchZoomRotate.disable();}catch(e){}
    }
    var sp=document.getElementById('coventrySpotlight');
    if(sp)sp.classList.remove('hidden');
    showAlbany303();
  }catch(e){console.error('startOnboarding error:',e);}
}

// ===== Coventry Onboarding =====
var ALBANY_LAT=52.402786, ALBANY_LNG=-1.526290;

function requireSignIn(prompt){
  try{
    if(isSignedIn())return true;
    var msg=prompt||'Sign in with Google to continue.';
    var old=document.getElementById('etieSignInModal');if(old)old.remove();
    var m=document.createElement('div');
    m.id='etieSignInModal';
    m.className='chat-overlay';
    m.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(10,8,18,.8);';
    m.innerHTML=''
    +'<div style="width:min(420px,90vw);max-height:88vh;overflow-y:auto;background:#14101c;border:1px solid rgba(255,255,255,.12);border-radius:20px;color:#fff;padding:28px 24px;text-align:center;position:relative;">'
    +'<button onclick="document.getElementById(\'etieSignInModal\').remove()" style="position:absolute;top:12px;right:12px;padding:6px 10px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:8px;color:rgba(255,255,255,.7);cursor:pointer;font-size:14px;" aria-label="Close">✕</button>'
    +'<div style="font-size:11px;text-transform:uppercase;letter-spacing:.18em;color:#fb7185;font-weight:800;margin-bottom:12px;">Sign in required</div>'
    +'<div style="font-size:16px;color:rgba(255,255,255,.9);font-weight:600;margin-bottom:10px;">'+msg+'</div>'
    +'<div style="font-size:13px;color:rgba(255,255,255,.55);margin-bottom:24px;">You need a Google account to view this area.</div>'
    +'<button onclick="document.getElementById(\'etieSignInModal\').remove();try{EtieCloud.signInWithGoogle();}catch(e){alert(\'Sign-in failed to load. Hard-refresh the page.\');}" class="primary" style="width:100%;padding:13px 28px;font-size:14px;font-weight:700;border-radius:12px;">Sign in with Google</button>'
    +'</div>';
    document.body.appendChild(m);
    return false;
  }catch(e){return false;}
}

function renderAlbany303Screen(){
  try{
    // Albany 303 panel, gated exactly like Profile: signed-out users see
    // the sign-in prompt in index.html (#albanySignedOut) and the story/
    // photos are never injected into the DOM. Signed-in users get the
    // story injected into #albanyContent.
    var signed=false; try{signed=isSignedIn();}catch(e){}
    var so=document.getElementById('albanySignedOut'); if(so)so.style.display=signed?'none':'';
    var ac=document.getElementById('albanyContent'); if(ac)ac.style.display=signed?'':'none';
    if(!signed){ if(ac){ac.innerHTML=''; delete ac.dataset.rendered;} return; }
    if(ac&&ac.dataset.rendered!=='1'){
    ac.innerHTML=''
      +''
      +'<div style="text-align:center;margin-bottom:18px;">'
      +'<div style="font-size:11px;text-transform:uppercase;letter-spacing:.18em;color:#fb7185;font-weight:800;margin-bottom:10px;">Albany 303</div>'
      +'<div style="font-size:16px;font-style:italic;color:rgba(255,255,255,.85);line-height:1.5;margin-bottom:4px;">"Friction is what gives life texture, flavour, meaning."</div>'
      +'</div>'
      +'<div style="font-size:13.5px;color:rgba(255,255,255,.75);line-height:1.65;margin-bottom:20px;">'
      +'<p style="margin:0 0 12px;">A wise woman said friction is what gives life texture, flavour, meaning. It made me think of my good friend Carla, the way we truly became good friends.</p>'
      +'<p style="margin:0 0 12px;">It was a spontaneous party I was doing and I just thought fuck it, let\'s ask Carla she\'ll love to see my friends. Long story short, my mate drank too much and she was there for her, all night caring for her. We still bond for that.</p>'
      +'<p style="margin:0;">Spontaneity pulled us closer, and I\'m so grateful for that. In a way I always thought it was quite poetic as well, as it was my exchange mate Capucine who had too much to drink, and we were really really good mates. One of her final gifts to me at Warwick, was introducing Carla into my life on that silly silly night, and I\'ve never been more grateful for a person like her. We all need friction. That unpredictability, that spontaneity. The kind of stuff you don\'t have to plan in advance.</p>'
      +'</div>'
      +'<div style="display:flex;justify-content:center;align-items:center;gap:0;margin-bottom:8px;padding:8px 0 16px;position:relative;min-height:170px;">'
      +'<img src="photos/albany%20carla%20spontaneity/166bcae4-a6cd-475b-94a6-60a481e65f19.JPG" style="width:110px;height:140px;object-fit:cover;border-radius:8px;border:3px solid #fff;box-shadow:0 6px 20px rgba(0,0,0,.5);transform:rotate(-6deg);position:relative;z-index:1;" alt="Albany Student Village">'
      +'<img src="photos/albany%20carla%20spontaneity/A0F21595-C434-40A7-AA41-1BFCC60345A1.JPG" style="width:110px;height:140px;object-fit:cover;border-radius:8px;border:3px solid #fff;box-shadow:0 6px 20px rgba(0,0,0,.5);transform:rotate(3deg);position:relative;z-index:2;margin-left:-20px;" alt="Albany Student Village">'
      +'<img src="photos/albany%20carla%20spontaneity/IMG_5113.jpg" style="width:110px;height:140px;object-fit:cover;border-radius:8px;border:3px solid #fff;box-shadow:0 6px 20px rgba(0,0,0,.5);transform:rotate(-2deg);position:relative;z-index:3;margin-left:-20px;" alt="Albany Student Village">'
      +'<img src="photos/albany%20carla%20spontaneity/IMG_5114.jpg" style="width:110px;height:140px;object-fit:cover;border-radius:8px;border:3px solid #fff;box-shadow:0 6px 20px rgba(0,0,0,.5);transform:rotate(5deg);position:relative;z-index:4;margin-left:-20px;" alt="Albany Student Village">'
      +'<img src="photos/albany%20carla%20spontaneity/IMG_5121.jpg" style="width:110px;height:140px;object-fit:cover;border-radius:8px;border:3px solid #fff;box-shadow:0 6px 20px rgba(0,0,0,.5);transform:rotate(-4deg);position:relative;z-index:5;margin-left:-20px;" alt="Albany Student Village">'
      +'</div>'
      +'<div style="text-align:center;font-size:12px;color:rgba(255,255,255,.5);margin-bottom:20px;letter-spacing:.05em;">📍 Albany 303 · Coventry</div>'
      +'<div style="text-align:center;">'
      +'<button class="primary" onclick="albanyFrictionContinue()" style="padding:13px 28px;font-size:14px;font-weight:700;border-radius:12px;width:100%;max-width:360px;">Find your friction... wherever you may be →</button>'
      +'</div>';
    ac.dataset.rendered='1';
    }
  }catch(e){console.error('renderAlbany303Screen error:',e);}
}

function showAlbany303(){
  try{
    // Open the Albany 303 panel. renderAlbany303Screen() (called from
    // showScreen) decides what shows: sign-in prompt when signed out,
    // the story when signed in. No content leaks to signed-out users.
    showScreen('albany');
    // Background map flies to Coventry while the story is open
    // (restores the old modal behaviour). The Albany panel is anchored
    // to the right (#albany.overlay-panel in styles.css), so offset the
    // flight by the panel width on wide screens — Coventry and its pin
    // stay visible in the uncovered map area beside the panel.
    try{if(!_map&&typeof initHKMap==='function')initHKMap();}catch(e){}
    try{if(_map)renderAlbanyLorePin(_map);}catch(e){}
    try{if(_map&&_map._albanyPin&&isSignedIn())_map._albanyPin.style.display='flex';}catch(e){}
    // GPS anchoring sets maxBounds around the home anchor; Coventry is far
    // outside them, so the camera would be clamped back to Hong Kong.
    // Clear the bounds (restored after the return flight) and teleport.
    try{if(_map){_map.stop();_map.setMaxBounds(null);}}catch(e){}
    setTimeout(function(){
      try{
        if(!_map)return;
        var padRight=(window.innerWidth>760)?512:0;
        _map.flyTo({center:[ALBANY_LNG,ALBANY_LAT],zoom:14,duration:(engineBReduceMotion()?0:2200),padding:{right:padRight}});
      }catch(e){}
    },60);
  }catch(e){console.error('showAlbany303 error:',e);}
}

function albanyFrictionContinue(){
  try{
    // Finish onboarding, then leave the Albany panel. Closing the panel
    // first matters: showScreen('map') returns early while the profile
    // gate is not open, which would otherwise leave this panel covering
    // the gate screen and make the button look dead.
    try{completeOnboarding();}catch(e){}
    try{var p=document.getElementById('albany');if(p)p.classList.remove('panel-open');}catch(e){}
    try{var mapEl=document.getElementById('map');if(mapEl)mapEl.style.pointerEvents='';}catch(e){}
    // Fly back to the user's anchor location (old button behaviour),
    // now visible because the panel is closed.
    try{if(_map){var a=getAnchor();_map.flyTo({center:[a.lng,a.lat],zoom:13,duration:(engineBReduceMotion()?0:1800)});}}catch(e){}
    // Restore the home-anchor bounds after the flight back lands.
    setTimeout(function(){try{if(_map)_map.setMaxBounds(anchorBounds(getAnchor()));}catch(e){}},2000);
    var st=''; try{st=gateState();}catch(e){}
    if(st==='profile'||st==='signin'){ try{showScreen('profile');}catch(e){} return; }
    try{showScreen('map');}catch(e){}
  }catch(e){console.error('albanyFrictionContinue error:',e);}
}

function closeIntroStory(){
  try{
    var m=document.getElementById('albanyTestModal');if(m)m.remove();
    var sp=document.getElementById('coventrySpotlight');
    if(sp)sp.classList.add('hidden');
  }catch(e){}
}

function completeOnboarding(){
  try{
    ETIE.onboardingCompleted=true;
    ETIE.cloudOnboarded=true;
    saveState();
    try{if(window.EtieCloud&&window.EtieCloud.syncProfile)window.EtieCloud.syncProfile();}catch(e){}
    var sp=document.getElementById('coventrySpotlight');
    if(sp)sp.classList.add('hidden');
    var m=document.getElementById('albanyTestModal');if(m)m.remove();
    var modal=document.getElementById('introStoryModal');
    if(modal)modal.classList.add('hidden');
    if(_map){
      try{_map.dragPan.enable();}catch(e){}
      try{_map.scrollZoom.enable();}catch(e){}
      try{_map.boxZoom.enable();}catch(e){}
      try{_map.dragRotate.enable();}catch(e){}
      try{_map.keyboard.enable();}catch(e){}
      try{_map.doubleClickZoom.enable();}catch(e){}
      try{_map.touchZoomRotate.enable();}catch(e){}
    }
    var anchor=getAnchor();
    if(_map){
      try{_map.flyTo({center:[anchor.lng,anchor.lat],zoom:13,duration:(engineBReduceMotion()?0:3000)});}catch(e){}
    }
    try{refreshGate();}catch(e){}
    toast('Welcome to ETIE!');
  }catch(e){console.error('completeOnboarding error:',e);}
}

function renderAlbanyLorePin(mapInstance){
  try{
    if(!mapInstance||!window.maplibregl)return;
    if(mapInstance._albanyPin)return; // one pin per map instance
    var el=document.createElement('div');
    el.style.cssText='width:36px;height:36px;border-radius:50%;background:linear-gradient(135deg,#06B6D4,#f43f5e);border:2px solid #fff;box-shadow:0 0 16px rgba(6,182,212,.5),0 0 8px rgba(244,63,94,.3);display:flex;align-items:center;justify-content:center;font-size:16px;cursor:pointer;';
    el.textContent='\u2728';
    el.setAttribute('aria-label','Albany Student Village - Where it all started');
    // Hidden until signed in; updateAuthHeader() shows it once Google auth lands
    if(!isSignedIn())el.style.display='none';
    el.onclick=function(e){
      try{e.stopPropagation();e.preventDefault();}catch(_){}
      showAlbany303();
    };
    mapInstance._albanyPin=el;
    new maplibregl.Marker({element:el,anchor:'center'}).setLngLat([ALBANY_LNG,ALBANY_LAT]).addTo(mapInstance);
  }catch(e){}
}

function renderGateBody(st){
  try{
    var b=document.getElementById('gateBody');if(!b)return;
    b.innerHTML='';
    if(st==='signin'){
      var p=document.createElement('p');p.className='muted';p.textContent='ETIE is a private friend network. Sign in to enter.';
      var btn=document.createElement('button');btn.className='primary';btn.textContent='Sign in with Google';btn.style.width='100%';
      btn.onclick=function(){try{window.EtieCloud.signInWithGoogle();}catch(e){}};
      b.appendChild(p);b.appendChild(btn);return;
    }
    var tr=null;try{tr=ETIE.traveller||{};}catch(e){}
    var haveNick=false,havePhoto=false,haveVerify=false,haveHook=false;
    try{
      haveNick=!!(tr.nickname||ETIE.local.displayName);
      havePhoto=!!(tr.photo||ETIE.local.photo||googleAvatar());
      haveVerify=((tr.verificationMethods||[]).length>0);
      haveHook=!!((tr.bio||'').trim());
    }catch(e){}
    var ul=document.createElement('div');ul.className='gate-checks';
    [['Nickname',haveNick],['Photo',havePhoto],['Verification',haveVerify],['Personal hook',haveHook]].forEach(function(x){
      var r=document.createElement('div');r.className='gate-check'+(x[1]?' ok':'');
      r.textContent=(x[1]?'✅ ':'○ ')+x[0];ul.appendChild(r);
    });
    var btn3=document.createElement('button');btn3.className='primary';btn3.textContent='Complete Profile';btn3.style.width='100%';btn3.style.marginTop='12px;';
    btn3.onclick=function(){var o=document.getElementById('gateOverlay');if(o)o.classList.add('hidden');try{showScreen('profile');}catch(e){}};
    b.appendChild(ul);b.appendChild(btn3);
  }catch(e){}
}
function showScreen(id){
  try{
    try{if(id==='map'&&gateState()!=='open'){refreshGate();return;}}catch(e){}
    var panels=['messages','profile','challenges','engine-b','albany'];
    var want=[id];
    panels.forEach(function(p){var el=document.getElementById(p);if(el)el.classList.toggle('panel-open',want.indexOf(p)!==-1);});
    try{syncBottomNav(id);}catch(e){}
    // Disable map pointer events when a panel is open so map doesn't block
    var mapEl=document.getElementById('map');
    if(mapEl){
      if(id==='map'||id==='engine-b'){mapEl.style.pointerEvents='';}
      else{mapEl.style.pointerEvents='none';}
    }
    if(id==='albany'){try{renderAlbany303Screen();}catch(e){}}
    if(id==='profile'){renderLiteProfile();try{addQuestionArchiveLink();}catch(e){}}
    if(id==='messages'){try{renderHookChatList();}catch(e){}}
    if(id==='challenges'){if(!requireSignIn('Sign in with Google to view Challenges.'))return;try{renderChallengesScreen();}catch(e){}}
    if(id==='engine-b'){if(!requireSignIn('Sign in with Google to play Turf.'))return;try{renderEngineBScreen();}catch(e){}}
    if(id==='map'){try{initHKMap();if(window.maplibregl&&_map){setTimeout(function(){try{_map.resize();}catch(e){}},120);}renderMapPins();renderChallengePinsOnMap();try{refreshBannerSlot();}catch(e){}}catch(e){}}
  }catch(e){}
}



// ===== Phase 1 (mobile-first refactor): bottom nav, banner slot, Activity, unified search =====
function syncBottomNav(id){
  try{
    var map={map:'bnMap',messages:'bnMessages','engine-b':'bnTurf',profile:'bnProfile'};
    Object.keys(map).forEach(function(k){
      var b=document.getElementById(map[k]);if(!b)return;
      var on=(k===id);
      b.classList.toggle('active',on);
      if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
    });
  }catch(e){}
}
function pendingRequestPins(){
  try{
    var me=myUid();if(!me)return [];
    return (allMapPins()||[]).filter(function(p){
      if(!p||p.authorId!==me)return false;
      var n=(p.requests||[]).filter(function(r){return r&&r.status==='pending';}).length;
      return n>0;
    }).map(function(p){return {pin:p,count:(p.requests||[]).filter(function(r){return r&&r.status==='pending';}).length};});
  }catch(e){return [];}
}
function wrapupPinsNeeding(){
  try{
    if(!isSignedIn()||!myUid())return [];
    var me=hookNick();var now=Date.now();
    return (allMapPins()||[]).filter(function(p){
      try{
        var st=getPinLifecycleState(p);
        if(st!=='ended'&&st!=='vanished')return false;
        if(!validTs(p.hangoutEndAt)&&!validTs(p.expires_at))return false;
        return (p.members||[]).some(function(m){return m&&m.nick===me;});
      }catch(e){return false;}
    });
  }catch(e){return [];}
}
var _bannerDismissed={},_bannerCurrent=null,_bannerTurfLoading=false,_bannerTurfText=null,_bannerTurfKey=null;
function turfStageInfo(cb){
  try{
    if(_bannerTurfText!==null){cb(_bannerTurfText,_bannerTurfKey);return;}
    var cachedSeason=null,cachedWeeks=null;
    try{cachedSeason=(typeof _ebSeason!=='undefined'&&_ebSeason)||null;}catch(e){}
    try{cachedWeeks=(typeof _ebWeeks!=='undefined'&&_ebWeeks)||null;}catch(e){}
    if(cachedSeason&&cachedWeeks&&cachedWeeks.length){cb(turfStageText(cachedSeason,cachedWeeks),turfStageKey(cachedSeason,cachedWeeks));return;}
    if(_bannerTurfLoading||typeof engineBFetchSeasons!=='function'){cb(null,null);return;}
    _bannerTurfLoading=true;
    engineBFetchSeasons(function(seasons){
      try{
        var s=(seasons||[]).find(function(x){return x.status==='active';})||(seasons||[]).find(function(x){return x.status==='lobby';})||null;
        if(!s){_bannerTurfText='';_bannerTurfLoading=false;cb(null,null);return;}
        engineBFetchWeeks(s.id,function(weeks){
          _bannerTurfLoading=false;
          _bannerTurfText=turfStageText(s,weeks||[]);
          _bannerTurfKey=turfStageKey(s,weeks||[]);
          cb(_bannerTurfText||null,_bannerTurfKey);
        });
      }catch(e){_bannerTurfLoading=false;cb(null,null);}
    });
  }catch(e){try{cb(null,null);}catch(_){}}
}
function turfStageKey(season,weeks){
  try{
    var w=(weeks||[]).find(function(x){return x.status==='entries_open';});
    if(w)return 'entries-'+w.week_number;
    w=(weeks||[]).find(function(x){return x.status==='voting';});
    if(w)return 'voting-'+w.week_number;
    if(season.status==='lobby')return 'lobby';
    var rev=(weeks||[]).slice().reverse().find(function(x){return x.status==='revealed';});
    if(rev)return 'revealed-'+rev.week_number;
    return 'season';
  }catch(e){return 'season';}
}
function turfStageText(season,weeks){
  try{
    var fmt=function(d){try{return typeof engineBFmtDate==='function'?engineBFmtDate(d):'';}catch(e){return '';}};
    var w=(weeks||[]).find(function(x){return x.status==='entries_open';});
    if(w)return 'Turf Week '+w.week_number+' entries close '+fmt(w.entries_close_at)+' — enter this round';
    w=(weeks||[]).find(function(x){return x.status==='voting';});
    if(w)return 'Turf Week '+w.week_number+' voting ends '+fmt(w.voting_closes_at);
    if(season.status==='lobby')return 'Turf lobby is open — season starts '+fmt(season.starts_at);
    var rev=(weeks||[]).slice().reverse().find(function(x){return x.status==='revealed';});
    if(rev)return 'Turf Week '+rev.week_number+' revealed — see the crowns';
    return '';
  }catch(e){return '';}
}
function refreshBannerSlot(){
  try{updateActivityBadge();}catch(e){}
  try{
    var slot=document.getElementById('bannerSlot'),txt=document.getElementById('bannerSlotText'),btn=document.getElementById('bannerSlotBtn'),dis=document.getElementById('bannerSlotDismiss');
    if(!slot||!txt||!btn)return;
    if(!btn.dataset.bound){
      btn.dataset.bound='1';
      btn.addEventListener('click',function(){try{if(_bannerCurrent&&_bannerCurrent.action)_bannerCurrent.action();}catch(e){}});
      if(dis)dis.addEventListener('click',function(e){e.stopPropagation();try{if(_bannerCurrent)_bannerDismissed[_bannerCurrent.key]=true;slot.classList.add('hidden');}catch(_){}});
    }
    var show=function(key,text,action){
      if(!text||_bannerDismissed[key]){slot.classList.add('hidden');_bannerCurrent=null;return;}
      _bannerCurrent={key:key,action:action};
      txt.textContent=text;
      slot.classList.remove('hidden');
    };
    var pend=pendingRequestPins();
    if(pend.length){
      var total=pend.reduce(function(s,x){return s+x.count;},0);
      show('pending:'+pend.map(function(x){return x.pin.id;}).join(','),total+(total===1?' pending join request':' pending join requests')+' — review',function(){showScreen('messages');});
      return;
    }
    var wrap=wrapupPinsNeeding();
    if(wrap.length){
      var p0=wrap[0];
      show('wrapup:'+p0.id,'Wrap up '+(p0.title||p0.location||'your hangout'),function(){showScreen('map');try{checkWrapupCard();}catch(e){}});
      return;
    }
    turfStageInfo(function(text,key){
      if(text)show('turf:'+(key||'season'),text,function(){showScreen('engine-b');});
      else if(!_bannerCurrent)slot.classList.add('hidden');
    });
  }catch(e){}
}
var _activityTagsLoading=false;
function buildActivityItems(){
  var items=[];
  try{
    pendingRequestPins().forEach(function(x){
      items.push({text:x.count+(x.count===1?' person asked':' people asked')+' to join '+(x.pin.title||x.pin.location||'your hook'),action:(function(id){return function(){closeActivity();showScreen('map');try{openPinDetail(id);}catch(e){}};})(x.pin.id)});
    });
    wrapupPinsNeeding().forEach(function(p){
      items.push({text:'Wrap up '+(p.title||p.location||'your hangout'),action:function(){closeActivity();showScreen('map');try{checkWrapupCard();}catch(e){}}});
    });
    try{
      var me=myUid();var logs=window._memoryLogsCache||[];
      var tagged=logs.filter(function(l){return l&&me&&l.tagged_user_id===me;});
      if(tagged.length)items.push({text:'You are tagged in '+tagged.length+(tagged.length===1?' memory':' memories'),action:function(){closeActivity();showScreen('profile');}});
    }catch(e){}
    turfStageInfo(function(text){
      if(text)items.push({text:text,action:function(){closeActivity();showScreen('engine-b');}});
    });
  }catch(e){}
  return items;
}
function updateActivityBadge(){
  try{
    var b=document.getElementById('activityBadge');if(!b)return;
    var n=buildActivityItems().length;
    b.textContent=String(n);
    b.classList.toggle('hidden',!(n>0));
    var btn=document.getElementById('activityBtn');
    if(btn)btn.setAttribute('aria-label',n>0?('Activity, '+n+' item'+(n===1?'':'s')):'Activity');
  }catch(e){}
  try{
    if(isSignedIn()&&!_activityTagsLoading&&!(window._memoryLogsCache&&window._memoryLogsCache.length)&&window.EtieCloud&&window.EtieCloud.fetchMyMemories){
      _activityTagsLoading=true;
      window.EtieCloud.fetchMyMemories(function(logs){_activityTagsLoading=false;try{window._memoryLogsCache=dedupeMemories(logs);}catch(e){}updateActivityBadge();});
    }
  }catch(e){}
}
function openActivity(){
  try{
    if(!requireSignIn('Sign in with Google to see your activity.'))return;
    var panel=document.getElementById('activityPanel');if(!panel)return;
    closeGlobalSearch();
    var list=document.getElementById('activityList');list.innerHTML='';
    var items=buildActivityItems();
    if(!items.length){
      var em=document.createElement('div');em.className='mobile-sheet-empty';em.textContent='Nothing new right now.';list.appendChild(em);
    }else{
      items.forEach(function(it){
        var b=document.createElement('button');b.type='button';b.className='activity-item';b.textContent=it.text;
        b.addEventListener('click',function(){try{it.action();}catch(e){}});
        list.appendChild(b);
      });
    }
    panel.classList.remove('hidden');
    updateActivityBadge();
  }catch(e){}
}
function closeActivity(){try{var p=document.getElementById('activityPanel');if(p)p.classList.add('hidden');}catch(e){}}
var _searchTimer=null;
function openGlobalSearch(){
  try{
    var panel=document.getElementById('globalSearchPanel');if(!panel)return;
    closeActivity();
    panel.classList.remove('hidden');
    var inp=document.getElementById('globalSearchInput');if(inp){inp.value='';if(!inp.dataset.bound){inp.dataset.bound='1';inp.addEventListener('input',function(){var v=inp.value;if(_searchTimer)clearTimeout(_searchTimer);_searchTimer=setTimeout(function(){runGlobalSearch(v);},200);});}setTimeout(function(){try{inp.focus();}catch(e){}},60);}
    runGlobalSearch('');
  }catch(e){}
}
function closeGlobalSearch(){try{var p=document.getElementById('globalSearchPanel');if(p)p.classList.add('hidden');}catch(e){}}
function globalSearchRow(text,sub,action){
  var b=document.createElement('button');b.type='button';b.className='search-row';
  var t=document.createElement('span');t.className='search-row-main';t.textContent=text;b.appendChild(t);
  if(sub){var s=document.createElement('span');s.className='search-row-sub';s.textContent=sub;b.appendChild(s);}
  b.addEventListener('click',function(){try{action();}catch(e){}});
  return b;
}
function runGlobalSearch(q){
  try{
    var box=document.getElementById('globalSearchResults');if(!box)return;
    box.innerHTML='';
    q=String(q||'').trim().toLowerCase();
    var section=function(title){
      var h=document.createElement('div');h.className='search-section';h.textContent=title;box.appendChild(h);
    };
    // Places (7 Turf places, always listed when query is empty)
    var places=window.ETIE_ENGINE_B_PLACES||[];
    var pHits=places.filter(function(p){return !q||String(p.name||'').toLowerCase().indexOf(q)>-1;});
    if(pHits.length){
      section('Places');
      pHits.forEach(function(p){
        box.appendChild(globalSearchRow(p.name,'Turf place',function(){
          closeGlobalSearch();showScreen('map');try{openPlacePanel(p.id);}catch(e){}
        }));
      });
    }
    // Activities (only hooks already visible on your map — no new visibility)
    if(q){
      var aHits=(visibleMapPins()||[]).filter(function(p){
        var hay=String(p.title||'')+' '+String(p.location||'')+' '+String(p.category||'');
        return hay.toLowerCase().indexOf(q)>-1;
      }).slice(0,8);
      if(aHits.length){
        section('Activities');
        aHits.forEach(function(p){
          box.appendChild(globalSearchRow(p.title||p.location||'Hook',p.location||'',function(){
            closeGlobalSearch();showScreen('map');try{openPinDetail(p.id);}catch(e){}
          }));
        });
      }
    }else{
      var hint=document.createElement('div');hint.className='mobile-sheet-empty';hint.textContent='Type to search activities and people.';box.appendChild(hint);
    }
    // People (existing people search; needs sign-in)
    if(q&&q.length>=2&&window.EtieCloud&&window.EtieCloud.searchPeople&&isSignedIn()){
      window.EtieCloud.searchPeople(q,function(list){
        try{
          if(!list||!list.length)return;
          section('People');
          list.slice(0,8).forEach(function(u){
            box.appendChild(globalSearchRow(u.name,u.city||'',function(){
              closeGlobalSearch();showScreen('map');
              var mine=(visibleMapPins()||[]).filter(function(p){return p.authorId===u.user_id;});
              if(mine.length){try{openPinDetail(mine[0].id);}catch(e){}}
              else toast('No visible hooks from '+u.name+' on the map right now.');
            }));
          });
        }catch(e){}
      });
    }
  }catch(e){}
}

// ===== Phase 2 (mobile-first refactor): layers sheet over existing map modes =====
var _turfOverlayOn=false,_layersMemLoading=false;
function turfSeasonExists(cb){
  try{turfStageInfo(function(text){cb(!!text);});}catch(e){try{cb(false);}catch(_){}}
}
function syncLayersSheetUI(){
  try{
    var h=document.getElementById('layerToggleHooks'),m=document.getElementById('layerToggleMemories'),t=document.getElementById('layerToggleTurf');
    if(h)h.setAttribute('aria-checked',_mapMode==='hooks'?'true':'false');
    if(m)m.setAttribute('aria-checked',_mapMode==='memories'?'true':'false');
    if(t)t.setAttribute('aria-checked',(_turfOverlayOn||_mapMode==='engine-b')?'true':'false');
    var hc=document.getElementById('layerCountHooks');if(hc)hc.textContent=String((visibleMapPins()||[]).length);
    var mc=document.getElementById('layerCountMemories');if(mc)mc.textContent=String((window._memoryLogsCache||[]).length);
    var at=document.getElementById('layersActiveText');
    if(at)at.textContent=_mapMode==='engine-b'?'Showing Turf mode':('Showing '+(_mapMode==='memories'?'Memories':'Hooks')+(_turfOverlayOn?' + Turf places':''));
    turfSeasonExists(function(exists){try{if(t)t.style.display=exists?'':'none';}catch(e){}});
  }catch(e){}
}
function openLayersSheet(){
  try{
    var panel=document.getElementById('layersPanel');if(!panel)return;
    closeActivity();closeGlobalSearch();
    panel.classList.remove('hidden');
    syncLayersSheetUI();
    try{
      if(isSignedIn()&&!_layersMemLoading&&!(window._memoryLogsCache&&window._memoryLogsCache.length)&&window.EtieCloud&&window.EtieCloud.fetchMyMemories){
        _layersMemLoading=true;
        window.EtieCloud.fetchMyMemories(function(logs){_layersMemLoading=false;try{window._memoryLogsCache=dedupeMemories(logs);}catch(e){}syncLayersSheetUI();});
      }
    }catch(e){}
  }catch(e){}
}
function closeLayersSheet(){try{var p=document.getElementById('layersPanel');if(p)p.classList.add('hidden');}catch(e){}}
function setPrimaryLayer(layer){
  try{
    setMapMode(layer==='memories'?'memories':'hooks');
    if(_turfOverlayOn){try{renderEngineBTerritories();}catch(e){}}
    syncLayersSheetUI();
    // Sheet stays open so the switch + "Showing …" feedback is visible;
    // the user dismisses it deliberately (X / backdrop / drag).
  }catch(e){}
}
function toggleTurfLayer(){
  try{
    if(_mapMode==='engine-b'&&!_turfOverlayOn){
      // Leaving Turf mode via the overlay toggle: clear rings, back to Hooks.
      _turfOverlayOn=false;
      try{clearEngineBTerritories();}catch(e){}
      setMapMode('hooks');
    }else{
      _turfOverlayOn=!_turfOverlayOn;
      if(_turfOverlayOn){try{renderEngineBTerritories();}catch(e){}}
      else{try{clearEngineBTerritories();}catch(e){}}
    }
    syncLayersSheetUI();
  }catch(e){}
}
function mapCatSvg(cat){
  try{
    var c=String(cat||'').toLowerCase();var inner='';
    if(/photo|picture|camera/.test(c))inner='<rect x="3" y="7" width="18" height="13" rx="2"/><circle cx="12" cy="13" r="3.5"/><path d="M8 7l1.5-2.5h5L16 7"/>';
    else if(/sport|ball|mbappe|lebron/.test(c))inner='<circle cx="12" cy="12" r="8"/><path d="M12 8.2 14.8 10l-1 3.2h-3.6l-1-3.2z"/>';
    else if(/headphone|walking|music|letterboxd|film|movie/.test(c))inner='<path d="M4 15v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="7" rx="2"/><rect x="17" y="14" width="4" height="7" rx="2"/>';
    else if(/night|alcohol|party|bar/.test(c))inner='<path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5z"/>';
    else if(/food|coffee|cuppa|drink|cafe|eat|hungry/.test(c))inner='<path d="M5 8h11v6a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z"/><path d="M16 10h2a2.5 2.5 0 0 1 0 5h-2"/><path d="M8 3v2M12 3v2"/>';
    else inner='<circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="8"/>';
    return '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+inner+'</svg>';
  }catch(e){return '';}
}

// ===== Phase 3 (mobile-first refactor): contextual tap sheet, first-time tip =====
var _mapTipSeen=false,_tapCtx=null;
function isTouchMap(){try{return window.matchMedia('(pointer: coarse)').matches||('ontouchstart' in window);}catch(e){return false;}}
function initMapFirstTip(){
  try{
    var tip=document.getElementById('mapFirstTip');if(!tip)return;
    if(!tip.dataset.bound){
      tip.dataset.bound='1';
      var d=document.getElementById('mapFirstTipDismiss');
      if(d)d.addEventListener('click',function(){try{localStorage.setItem('etie-map-tip-seen','1');}catch(e){}_mapTipSeen=true;tip.classList.add('hidden');});
    }
    var seen=_mapTipSeen;
    try{seen=seen||localStorage.getItem('etie-map-tip-seen')==='1';}catch(e){}
    tip.classList.toggle('hidden',!!seen);
  }catch(e){}
}
function resolveTapTurf(lat,lng,cb){
  try{
    var place=null;
    try{if(window.ETIE_ENGINE_B&&ETIE_ENGINE_B.findPlaceForPoint)place=ETIE_ENGINE_B.findPlaceForPoint(lng,lat);}catch(e){}
    if(!place){cb(null,null);return;}
    var done=function(seasonId,weeks){
      try{
        var w=(weeks||[]).find(function(x){return x.status==='entries_open';});
        if(w&&seasonId){try{_ebSeasonId=seasonId;_ebWeeks=weeks;}catch(e){}cb(place,{seasonId:seasonId,weekNumber:w.week_number});}
        else cb(place,null);
      }catch(e){cb(place,null);}
    };
    var cs=null,cw=null;
    try{cs=(typeof _ebSeasonId!=='undefined')?_ebSeasonId:null;}catch(e){}
    try{cw=(typeof _ebWeeks!=='undefined')?_ebWeeks:null;}catch(e){}
    if(cs&&cw&&cw.length){done(cs,cw);return;}
    if(typeof engineBFetchSeasons!=='function'||typeof engineBFetchWeeks!=='function'){cb(place,null);return;}
    engineBFetchSeasons(function(seasons){
      try{
        var s=(seasons||[]).find(function(x){return x.status==='active';});
        if(!s){cb(place,null);return;}
        engineBFetchWeeks(s.id,function(weeks){done(s.id,weeks||[]);});
      }catch(e){cb(place,null);}
    });
  }catch(e){try{cb(null,null);}catch(_){}}
}
function wireTapContextButtons(){
  try{
    var hook=document.getElementById('tapCtxHook'),mem=document.getElementById('tapCtxMemory'),turf=document.getElementById('tapCtxTurf');
    if(hook&&!hook.dataset.bound){hook.dataset.bound='1';hook.addEventListener('click',function(){try{if(!_tapCtx)return;closeTapContextSheet();window._pendingDropGuess='Near '+_tapCtx.label;openDropHook();}catch(e){}});}
    if(mem&&!mem.dataset.bound){mem.dataset.bound='1';mem.addEventListener('click',function(){try{if(!_tapCtx)return;var c=_tapCtx;closeTapContextSheet();openLogSheet(null,{lat:c.lat,lng:c.lng,label:c.label});}catch(e){}});}
    if(turf&&!turf.dataset.bound){turf.dataset.bound='1';turf.addEventListener('click',function(){try{if(!_tapCtx||!_tapCtx.seasonId)return;var c=_tapCtx;closeTapContextSheet();openEngineBSubmissionFromScreen(c.seasonId,c.weekNumber);}catch(e){}});}
  }catch(e){}
}
function openTapContextSheet(lat,lng){
  try{
    var panel=document.getElementById('tapContextSheet');if(!panel)return;
    closeLayersSheet();closeActivity();closeGlobalSearch();
    var label='';try{label=nearestDistrictLabel(lat,lng);}catch(e){}
    _tapCtx={lat:lat,lng:lng,label:label,seasonId:null,weekNumber:null,place:null};
    wireTapContextButtons();
    var t=document.getElementById('tapContextTitle');if(t)t.textContent=label||'This spot';
    var turfBtn=document.getElementById('tapCtxTurf');if(turfBtn)turfBtn.classList.add('hidden');
    panel.classList.remove('hidden');
    resolveTapTurf(lat,lng,function(place,info){
      try{
        if(!_tapCtx||!place||!info)return;
        _tapCtx.place=place;_tapCtx.seasonId=info.seasonId;_tapCtx.weekNumber=info.weekNumber;
        var sub=document.getElementById('tapCtxTurfSub');if(sub)sub.textContent=place.name+' · Week '+info.weekNumber;
        if(turfBtn)turfBtn.classList.remove('hidden');
      }catch(e){}
    });
  }catch(e){}
}
function closeTapContextSheet(){try{var p=document.getElementById('tapContextSheet');if(p)p.classList.add('hidden');}catch(e){}}

var ETIE_AVAIL_YM=null, ETIE_AVAIL_DRAG=null;


window.ETIE_ADMINS=['kan.ethan.cy@gmail.com'];
function debugGroupsEnabled(){try{return new URLSearchParams(window.location.search).get('debugGroups')==='1';}catch(e){return false;}}
function isEtieAdmin(){try{var s=window.EtieCloud&&window.EtieCloud.getSession&&window.EtieCloud.getSession();var em=s&&s.user&&s.user.email;if(em&&window.ETIE_ADMINS.indexOf(em.toLowerCase())!==-1)return true;}catch(e){} try{var q=new URLSearchParams(window.location.search).get('admin');if(q==='1'&&localStorage.getItem('etie-admin-unlock')==='1')return true;}catch(e){} return false;}
function canManagePin(p){try{var myId=myUid();if(myId&&p&&p.authorId&&myId===p.authorId)return true;}catch(e){}return false;}
function updateAdminVisibility(){try{var b=document.getElementById('adminBtn');if(b)b.style.display=isEtieAdmin()?'':'none';var m=document.getElementById('navAdminBtn');if(m)m.style.display=isEtieAdmin()?'':'none';if(!isEtieAdmin())closeAdmin();}catch(e){}}
function openAdmin(){if(!isEtieAdmin()){toast('Admin restricted.');return;}try{var o=document.getElementById('adminOverlay');if(o)o.classList.remove('hidden');}catch(e){} try{ refreshAdminLive(); }catch(e){} try{ renderSidequestHistory(); }catch(e){} try{ renderManageChallengesAdmin(); }catch(e){} try{ renderChallengeReportsAdmin(); }catch(e){} try{ renderBlockedUsersAdmin(); }catch(e){}}
function closeAdmin(){try{var o=document.getElementById('adminOverlay');if(o)o.classList.add('hidden');}catch(e){}}
function toggleAdmin(){if(!isEtieAdmin()){toast('Admin restricted.');return;}try{var o=document.getElementById('adminOverlay');if(!o)return;if(o.classList.contains('hidden'))openAdmin();else closeAdmin();}catch(e){}}

function wipeLocalEtie(){ try{ if(!confirm('Wipe local ETIE (requests/messages/meetups/reviews, keep profile)?')) return; ETIE.requests={}; ETIE.messages={}; ETIE.meetups={}; ETIE.reviews={}; ETIE._travStars=0; ETIE._localStars=0; saveState(); renderHookChatList(); renderMapPins(); toast('Local wiped — also run SQL wipe for cloud.'); }catch(e){} }
function wipeEverything(){
  if(!confirm('Are you sure you want to delete your data?')) return;
  if(!confirm('Yes, please proceed — permanently wipe profile, trips and chats on this device + cloud? (No = cancel)')) return;
  try{
    var client=window.EtieCloud&&window.EtieCloud.getClient&&window.EtieCloud.getClient();
    var sess=window.EtieCloud&&window.EtieCloud.getSession&&window.EtieCloud.getSession();
    var uid=sess&&sess.user&&sess.user.id;
    if(client&&uid){
      client.from('etie_messages').delete().eq('sender_id', uid).then(function(){});
      client.from('etie_meetups').delete().neq('request_id','00000000-0000-0000-0000-000000000000').then(function(){}); // RLS will scope, errors ignored
      client.from('etie_requests').delete().eq('traveller_id', uid).then(function(){});
      client.from('etie_reviews').delete().or('traveller_id.eq.'+uid+',local_id.eq.'+uid).then(function(){});
      client.from('etie_reports').delete().eq('reporter_id', uid).then(function(){});
      client.from('etie_profiles').delete().eq('user_id', uid).then(function(){});
      client.from('etie_states').delete().eq('user_id', uid).then(function(){});
    }
  }catch(e){}
  try{ localStorage.removeItem('etie-v1'); localStorage.removeItem('etie-v1-user-backup'); localStorage.setItem('etie-clean','1'); }catch(e){}
  try{ ETIE=loadState(); }catch(e){}
  setTimeout(function(){ location.reload(); }, 600);
}
(function(){ try{ var c=localStorage.getItem('etie-clean'); if(c!=='0'){ window.ETIE_CLEAN=true; localStorage.setItem('etie-clean','1'); setTimeout(function(){ var l=document.getElementById('cleanModeLine'); if(l) l.textContent='Clean mode ON (default)'; }, 600);} }catch(e){ window.ETIE_CLEAN=true; } })();
function refreshAdminLive(){
  try{
    var hint=document.getElementById('adminLiveHint');
    var uc=document.getElementById('adminUserCount'), vc=document.getElementById('adminVerifiedCount'), rc=document.getElementById('adminReportsCount'), mc=document.getElementById('adminMeetupsCount');
    var lp=document.getElementById('adminLiveProfiles'), lr=document.getElementById('adminLiveRequests');
    if(!window.EtieCloud || !window.EtieCloud.isSharedOn() || !window.EtieCloud.getClient || !window.EtieCloud.getClient()){
      if(hint) hint.textContent='Offline — sign in on both phones for live data.';
      if(uc) uc.textContent='—'; if(vc) vc.textContent='—'; if(rc) rc.textContent='—'; if(mc) mc.textContent='—';
      return;
    }
    if(hint) hint.textContent='Live · refreshing…';
    var client=window.EtieCloud.getClient();
    client.from('etie_profiles').select('*').order('updated_at',{ascending:false}).limit(20).then(function(r){
      var rows=(r&&r.data)||[];
      if(uc) uc.textContent=String(rows.length);
      var verified=rows.filter(function(x){return (x.hosted_count||0)>=3;}).length;
      if(vc) vc.textContent=String(verified);
      var isGuide=function(u){ try{ return ((u.interests||[]).length>0)||!!(u.offer)||(((u.avail_dates||[]).length)>0)||((u.hosted_count||0)>0); }catch(e){ return false; } };
      var guides=rows.filter(isGuide), travs=rows.filter(function(u){return !isGuide(u);});
      if(lp){
        lp.innerHTML='';
        if(!rows.length) lp.innerHTML='<div class="muted small">No profiles yet — complete onboarding on each phone.</div>';
        else {
          var gh=document.createElement('div'); gh.className='muted small'; gh.style.margin='4px 0'; gh.textContent='Local guides ('+guides.length+')'; lp.appendChild(gh);
          if(!guides.length){ var ge=document.createElement('div'); ge.className='muted small'; ge.textContent='None yet — a guide completes Local Steps 1–7.'; lp.appendChild(ge); }
          guides.forEach(function(u){
            var flag=''; try{ flag=flagForCountry(u.nationality||''); }catch(e){flag='🌍';}
            var name=u.display_name||String(u.user_id).slice(0,8);
            var row=document.createElement('div'); row.className='list-item';
            row.innerHTML='<div><strong></strong><br><span class="muted"></span></div><span class="status"></span>';
            row.querySelector('strong').textContent=flag+' '+name+' · '+(u.city||'—');
            row.querySelector('.muted').textContent=(u.interests||[]).slice(0,3).join(' · ')||'no interests yet';
            row.querySelector('.status').textContent='Guide · '+(u.tier||'Rookie');
            lp.appendChild(row);
          });
          var th=document.createElement('div'); th.className='muted small'; th.style.margin='10px 0 4px'; th.textContent='Travellers ('+travs.length+')'; lp.appendChild(th);
          if(!travs.length){ var te=document.createElement('div'); te.className='muted small'; te.textContent='None — signed-in users without a guide profile land here.'; lp.appendChild(te); }
          travs.forEach(function(u){
            var flag2=''; try{ flag2=flagForCountry(u.nationality||''); }catch(e){flag2='🌍';}
            var name2=u.display_name||String(u.user_id).slice(0,8);
            var row2=document.createElement('div'); row2.className='list-item';
            row2.innerHTML='<div><strong></strong><br><span class="muted"></span></div><span class="status"></span>';
            row2.querySelector('strong').textContent=flag2+' '+name2;
            row2.querySelector('.muted').textContent='Traveller — no guide profile yet';
            row2.querySelector('.status').textContent='Traveller';
            lp.appendChild(row2);
          });
        }
      }
      var vq=document.getElementById('adminVerifyQueue');
      if(vq){
        vq.innerHTML='';
        if(!rows.length) vq.innerHTML='<div class="muted small">No users yet.</div>';
        else rows.forEach(function(u){
          var ms=[]; try{ ms=((u.verification&&u.verification.methods)||[]); }catch(e){}
          var nm=u.display_name||String(u.user_id).slice(0,8);
          var row=document.createElement('div'); row.className='list-item';
          row.innerHTML='<div><strong></strong><br><span class="muted"></span></div><span class="status"></span>';
          row.querySelector('strong').textContent=nm;
          row.querySelector('.muted').textContent=ms.length?ms.join(' · '):'no verification submitted';
          row.querySelector('.status').textContent=ms.length?'Submitted':'Pending';
          vq.appendChild(row);
        });
      }
    });
    client.from('etie_reports').select('id',{count:'exact',head:true}).then(function(r){ if(rc) rc.textContent= String(r.count!=null?r.count:'—'); });
    client.from('etie_meetups').select('id',{count:'exact',head:true}).then(function(r){ if(mc) mc.textContent= String(r.count!=null?r.count:'—'); });
    client.from('etie_requests').select('id,local_mock_id,status,traveller_name,local_name,destination,updated_at').order('updated_at',{ascending:false}).limit(10).then(function(r){
      var rows=(r&&r.data)||[];
      if(!lr) return;
      if(!rows.length) lr.innerHTML='<div class="muted small">No requests yet — Fleming sends one, Ethan sees it here.</div>';
      else {
        lr.innerHTML='';
        rows.forEach(function(x){
          var row=document.createElement('div'); row.className='list-item';
          row.innerHTML='<div><strong></strong><br><span class="muted"></span></div><span class="status"></span>';
          row.querySelector('strong').textContent=(x.traveller_name||'Traveller')+' → '+(x.local_name||x.local_mock_id)+' · '+x.status;
          row.querySelector('.muted').textContent=(x.destination||'—')+' · '+(new Date(x.updated_at).toLocaleString());
          row.querySelector('.status').textContent=x.status;
          lr.appendChild(row);
        });
      }
      if(hint) hint.textContent='Live · '+new Date().toLocaleTimeString();
    });
  // Fetch reports
  try{
    if(window.EtieCloud&&window.EtieCloud.fetchReports){
      window.EtieCloud.fetchReports(function(reps){
        try{
          var rc=document.getElementById('adminReportsCount');if(rc)rc.textContent=reps?reps.length:'0';
          var rl=document.getElementById('adminReportsList');
          if(rl){
            rl.innerHTML='';
            if(!reps||!reps.length){rl.innerHTML='<div class="muted small">No pending reports.</div>';return;}
            reps.forEach(function(r){
              var row=document.createElement('div');
              row.className='list-item';
              row.innerHTML='<div><strong></strong><br><span class="muted small"></span></div><span class="status"></span>';
              row.querySelector('strong').textContent='Report: '+(r.reason||'unspecified');
              row.querySelector('span.muted').textContent=new Date(r.created_at).toLocaleString();
              row.querySelector('span.status').textContent=r.status;
              rl.appendChild(row);
            });
          }
        }catch(e){}
      });
    }
  }catch(e){}
  // Fetch reported questions
  try{
    if(window.EtieCloud&&window.EtieCloud.fetchReportedQuestions){
      window.EtieCloud.fetchReportedQuestions(function(qs){
        try{
          var rl=document.getElementById('adminReportedQuestions');
          if(rl){
            rl.innerHTML='';
            if(!qs||!qs.length){rl.innerHTML='<div class="muted small">No reported questions.</div>';return;}
            qs.forEach(function(q){
              var row=document.createElement('div');
              row.className='list-item';
              row.innerHTML='<div><strong></strong><br><span class="muted small"></span></div><span class="status"></span>';
              row.querySelector('strong').textContent='Question: '+(q.question_text||'').substring(0,40);
              row.querySelector('span.muted').textContent=new Date(q.created_at).toLocaleString()+' · '+q.status;
              row.querySelector('span.status').textContent=q.status;
              rl.appendChild(row);
            });
          }
        }catch(e){}
      });
    }
  }catch(e){}
  }catch(e){ try{ var h=document.getElementById('adminLiveHint'); if(h) h.textContent='Live refresh failed.'; }catch(e2){}}
}


// Demo personas — permanent test individuals for solo testing (same browser, no second phone).
// Cloud sync pauses while a persona is active so demo play never pollutes real tables.
function isSignedIn(){ try{ var s=window.EtieCloud&&window.EtieCloud.getSession&&window.EtieCloud.getSession(); return !!(s&&s.user); }catch(e){ return false; } }
function updateAuthHeader(){
  try{
    var in_=isSignedIn();
    var gb=document.getElementById('googleBtn'); if(gb) gb.style.display=in_?'none':'';
    try{ if(typeof renderDerivedBadge==='function')renderDerivedBadge(); }catch(e){}
    var cs=document.getElementById('cloudStatus'); if(cs) cs.style.display=in_?'none':'';
    var am=document.getElementById('avatarMenu'); if(am) am.style.display=in_?'':'none';
    // Albany 303 tab stays visible like Profile; its panel content is
    // gated in renderAlbany303Screen(). The map pin stays signed-in only.
    try{
      // Toggle via the stored pin refs: MapLibre overwrites the marker's
      // aria-label with "Map marker", so an attribute selector can't find it.
      var _pinMaps=[];
      try{if(typeof _map!=='undefined'&&_map)_pinMaps.push(_map);}catch(e){}
      try{if(typeof _memoryMapFull!=='undefined'&&_memoryMapFull)_pinMaps.push(_memoryMapFull);}catch(e){}
      _pinMaps.forEach(function(m){ try{if(m._albanyPin)m._albanyPin.style.display=in_?'flex':'none';}catch(e){} });
      document.querySelectorAll('[aria-label="Albany Student Village - Where it all started"]').forEach(function(el){el.style.display=in_?'flex':'none';});
    }catch(e){}
    try{ renderAlbany303Screen(); }catch(e){}
    if(!in_){ closeAvatarMenu(); try{var _abm=document.getElementById('albanyTestModal');if(_abm)_abm.remove();}catch(e){} }
    try{ if(typeof updateAdminVisibility==='function') updateAdminVisibility(); }catch(e){}
  }catch(e){}
}
function toggleAvatarMenu(e){ try{ if(e&&e.stopPropagation) e.stopPropagation(); var btn=document.getElementById('headerProfile'); var d=document.getElementById('avatarDropdown'); if(!d||!btn)return; var opening=d.classList.contains('hidden'); if(opening){ d.classList.remove('hidden'); btn.setAttribute('aria-expanded','true'); document.body.appendChild(d); void btn.offsetHeight; var r=btn.getBoundingClientRect(); d.style.position='fixed'; d.style.top=(r.bottom+8)+'px'; d.style.left=Math.max(8,r.right-d.offsetWidth)+'px'; d.style.right='auto'; }else{ d.classList.add('hidden'); btn.setAttribute('aria-expanded','false'); var am=document.getElementById('avatarMenu'); if(am && d.parentNode!==am) am.appendChild(d); d.style.position=''; d.style.top=''; d.style.right=''; d.style.left=''; } }catch(_){} }
function closeAvatarMenu(){ try{ var d=document.getElementById('avatarDropdown'); if(d){ d.classList.add('hidden'); var am=document.getElementById('avatarMenu'); if(am && d.parentNode!==am) am.appendChild(d); d.style.position=''; d.style.top=''; d.style.right=''; d.style.left=''; } var btn=document.getElementById('headerProfile'); if(btn) btn.setAttribute('aria-expanded','false'); }catch(_){} }
// tapping anywhere outside the profile button dismisses the header dropdown
document.addEventListener('click',function(){try{closeAvatarMenu();}catch(_){}});
function closeAllModals(){
  try{closeChatDrawer();}catch(_){}
  try{closePinDetail();}catch(_){}
  try{closeDropHook();}catch(_){}
  try{closeLogSheet();}catch(_){}
  try{closeGroupModal();}catch(_){}
  try{closeQuestDrawer();}catch(_){}
  try{closeQuestCamera();}catch(_){}
  try{closeSetQuestModal();}catch(_){}
  try{closeCustomQuestInput();}catch(_){}

  try{closeHandshakeModal();}catch(_){}
  try{closeAdmin();}catch(_){}
  try{closeEngineBSubmissionModal();}catch(_){}
  try{closePlacePanel();}catch(_){}
  try{var _abm=document.getElementById('albanyTestModal');if(_abm)_abm.remove();}catch(_){}
  try{var _sim=document.getElementById('etieSignInModal');if(_sim)_sim.remove();}catch(_){}
}
function renderHeaderProfile(){
  try{
    var box=document.getElementById('headerProfile'); if(!box)return;
    updateAuthHeader();
    if(!isSignedIn()){ box.style.display='none'; return; }
    var t=ETIE.traveller||{};
    var photo=t.photo||ETIE.local.photo||googleAvatar();
    var name=t.nickname||ETIE.local.displayName||'';
    var flag=''; try{ flag=flagForCountry(t.nationality||ETIE.local.nationality||''); }catch(e){}
    if(!name && !photo){ try{ var _s=window.EtieCloud&&window.EtieCloud.getSession&&window.EtieCloud.getSession(); var _em=_s&&_s.user&&_s.user.email; name=_em?_em.split('@')[0]:'Account'; }catch(e){ name='Account'; } }
    box.style.display='';
    var av=document.getElementById('headerAvatar');
    if(av){ if(photo) av.innerHTML='<img src="'+photo+'">'; else av.textContent=(name||'?').charAt(0).toUpperCase(); }
    var nm=document.getElementById('headerName');
    if(nm) nm.textContent=(flag?flag+' ':'')+(name||'Traveller');
  }catch(e){}
}
function addQuestionArchiveLink(){
  try{
    var view=document.getElementById('profileDrawerView');
    if(!view)return;
    if(document.getElementById('qArchiveLink'))return;
    var link=document.createElement('button');
    link.id='qArchiveLink';
    link.className='secondary';
    link.style.cssText='margin-top:16px;padding:10px 16px;width:100%;text-align:left;min-height:44px;';
    link.textContent='\ud83d\udcac Question Exchanges';
    link.onclick=function(){openQuestionArchiveFromProfile();};
    view.appendChild(link);
  }catch(e){}
}
function openQuestionArchiveFromProfile(){
  try{openQuestionArchive();}catch(e){}
}

function renderLiteProfile(){
  try{
    var signed=false; try{signed=isSignedIn();}catch(e){}
    var so=document.getElementById('liteSignedOut'); if(so)so.style.display=signed?'none':'';
    var fm=document.getElementById('liteForm'); if(fm)fm.style.display=signed?'':'none';
    if(!signed)return;
    try{var _wb=document.getElementById('wrapProfileBtn');if(_wb)_wb.style.display=engineBWrapEligible((typeof _ebSeason!=='undefined')?_ebSeason:null)?'':'none';}catch(e){}
    var tr=ETIE.traveller||{};
    var nick=tr.nickname||ETIE.local.displayName||'';
    var ni=document.getElementById('liteNick'); if(ni&&document.activeElement!==ni)ni.value=nick;
    var bi=document.getElementById('liteBio'); if(bi&&document.activeElement!==bi)bi.value=tr.bio||'';
    var ci=document.getElementById('liteCity'); if(ci&&document.activeElement!==ci&&!ci.value)ci.placeholder='Type a city, Enter to add';
    try{renderHomeCityChips();}catch(e){}
    try{fillNationalityList();var _ns=document.getElementById('liteNationality');if(_ns)_ns.value=ETIE.local.nationality||ETIE.traveller.nationality||'';}catch(e){}
    var photo=tr.photo||ETIE.local.photo||googleAvatar();
    var av=document.getElementById('liteAvatar');
    if(av){if(photo)av.innerHTML='<img src="'+photo+'">';else av.innerHTML='<span>+</span>';}
    var rl=document.getElementById('liteRoleLine');
    if(rl){var role=(ETIE.derivedRole||ETIE.activeRole||'traveller');rl.textContent=(role==='local'?'\uD83C\uDDED\uD83C\uDDF0 Local host':'\u2708\uFE0F Traveller')+' \u00B7 '+homeCitiesLabelFlags();}
    var methods=tr.verificationMethods||[];
    var lv=document.getElementById('liteVerify');
    if(lv)Array.prototype.forEach.call(lv.querySelectorAll('.list-item'),function(row){
      var on=methods.indexOf(row.getAttribute('data-method'))!==-1;
      row.classList.toggle('selected',on);
      var st=row.querySelector('.status'); if(st)st.textContent=on?'Selected':'Tap to select';
    });
    var st2=document.getElementById('liteStats');
    if(st2){var tc=tr.completedTrips||0;st2.textContent=tc?('Meetups: '+tc):'No meetups yet \u2014 complete one to build reputation.';}
    var done=isProfileComplete();
    var editing=false; try{editing=!!ETIE._editingProfile;}catch(e){}
    var showDone=done&&!editing;
    var fisrt=firstIncompleteStep();
    var maxStep=(fisrt===0)?3:fisrt;
    var step=Math.min(ETIE.profileStep||1,maxStep);
    ETIE.profileStep=step;
    var sb=document.getElementById('liteStepsBar'); if(sb)sb.style.display=showDone?'none':'';
    [1,2,3].forEach(function(n){
      var s=document.getElementById('liteStep'+n); if(s)s.style.display=(!showDone&&n===step)?'':'none';
      var d=document.getElementById('liteDot'+n);
      if(d){d.classList.toggle('active',!showDone&&n===step);d.classList.toggle('done',stepValid(n));d.classList.toggle('locked',!showDone&&n>maxStep);}
    });
    var nav=document.getElementById('liteNav'); if(nav)nav.style.display=showDone?'none':'';
    var bk=document.getElementById('liteBack'); if(bk)bk.style.display=(!showDone&&step>1)?'':'none';
    var nx=document.getElementById('liteNext');
    if(nx)nx.textContent=(step>=3)?(done?'Done — back to Map':'Complete Profile & Unlock Map'):'Continue';
    var dv=document.getElementById('liteDoneView'); if(dv)dv.style.display=showDone?'':'none';
    if(showDone){try{renderDoneView();}catch(e){}}
    var rep=document.getElementById('liteRepBlock'); if(rep)rep.style.display=done?'':'none';
    try{renderHeaderProfile();}catch(e){}
  }catch(e){}
}
function stepValid(n){
  try{
    var tr=ETIE.traveller||{};
    if(n===1)return !!((tr.nickname||ETIE.local.displayName)&&(tr.photo||ETIE.local.photo||googleAvatar()));
    if(n===2)return ((tr.verificationMethods||[]).length>0);
    if(n===3)return !!((tr.bio||'').trim());
  }catch(e){}
  return false;
}
function stepMissingMsg(n){
  if(n===1)return 'Add a nickname and a photo first.';
  if(n===2)return 'Pick at least one verification method.';
  return 'Write your personal hook first.';
}
function firstIncompleteStep(){
  try{
    var tr=ETIE.traveller||{};
    if(!(tr.nickname||ETIE.local.displayName)||!(tr.photo||ETIE.local.photo||googleAvatar()))return 1;
    if(!((tr.verificationMethods||[]).length))return 2;
    if(!((tr.bio||'').trim()))return 3;
  }catch(e){}
  return 0;
}
function isProfileComplete(){
  try{
    if(!isSignedIn())return false;
    if(ETIE.profileComplete)return true;
    return firstIncompleteStep()===0;
  }catch(e){return false;}
}
function gotoProfileStep(n){
  try{
    n=Math.min(3,Math.max(1,n));
    var fisrt=firstIncompleteStep();
    var maxStep=(fisrt===0)?3:fisrt;
    if(n>maxStep){toast('Finish step '+maxStep+' first — steps unlock one by one.');n=maxStep;}
    ETIE.profileStep=n;saveState();renderLiteProfile();
  }catch(e){}
}
function stepProfile(d){
  try{
    var step=ETIE.profileStep||1;
    if(d>0){
      // If we're on step 3 OR nothing is incomplete, complete profile
      var first=firstIncompleteStep();
      if(step>=3||first===0){
        completeProfileNow();
        return;
      }
      if(!stepValid(step)){
        toast(stepMissingMsg(step));gotoProfileStep(step);return;
      }
    }
    gotoProfileStep(step+d);
  }catch(e){}
}
function completeProfileNow(){
  try{
    var tr=ETIE.traveller||{};
    var missing=[];
    if(!(tr.nickname||ETIE.local.displayName))missing.push('nickname');
    if(!(tr.photo||ETIE.local.photo||googleAvatar()))missing.push('photo');
    if(!((tr.verificationMethods||[]).length))missing.push('verification');
    if(!((tr.bio||'').trim()))missing.push('personal hook');
    if(missing.length){
      toast('Missing: '+missing.join(', ')+'. Go back and fill them in.');
      return;
    }
    ETIE.profileComplete=true;ETIE._editingProfile=false;ETIE.profileStep=3;saveState();
    try{var go=document.getElementById('gateOverlay');if(go)go.classList.add('hidden');}catch(e){}
    try{renderLiteProfile();}catch(e){}
    try{refreshGate();}catch(e){}
    toast('Profile complete — map unlocked!');
    try{showScreen('map');}catch(e){}
  }catch(e){toast('Something went wrong. Try reloading.');}
}

function needProfile(action){
  try{
    if(!isSignedIn()){toast('Sign in to '+action+'.');try{showScreen('profile');}catch(e){}return true;}
    if(!isProfileComplete()){
      var m=firstIncompleteStep()||1;
      ETIE.profileStep=m;saveState();renderLiteProfile();
      toast('Finish your profile (step '+m+' of 3) to '+action+'.');
      try{showScreen('profile');}catch(e){}
      return true;
    }
  }catch(e){}
  return false;
}
function editProfile(){try{ETIE._editingProfile=true;ETIE.profileStep=1;saveState();renderLiteProfile();}catch(e){}}
function renderDoneView(){
  try{
    var tr=ETIE.traveller||{};
    var nick=tr.nickname||ETIE.local.displayName||'Someone';
    var photo=tr.photo||ETIE.local.photo||googleAvatar();
    var av=document.getElementById('doneAvatar');
    if(av){if(photo)av.innerHTML='<img src="'+photo+'">';else av.innerHTML='<span>+</span>';}
    var nm=document.getElementById('doneName'); if(nm)nm.textContent=nick;
    var vb=document.getElementById('doneVerified');
    if(vb){var v=(tr.verificationMethods||[]).length>0;vb.textContent=v?'✅ Verified':'';vb.style.display=v?'':'none';}
    var rl=document.getElementById('doneRole');
    if(rl){var role=(ETIE.derivedRole||ETIE.activeRole||'traveller');rl.textContent=role==='local'?'🇭🇰 Local Host':'✈️ Traveller';rl.classList.toggle('city-host',role==='local');}
    var ct=document.getElementById('doneCity'); if(ct){var _nl=nationalityLabel();ct.textContent='🏠 '+homeCitiesLabelFlags()+(_nl?' · '+_nl:'');}
    var vs=document.getElementById('doneVibes');
    if(vs){var _vp=vs.closest('.field');if(_vp)_vp.style.display='none';}
    var hk=document.getElementById('doneHook'); if(hk)hk.textContent='“'+(tr.bio||'No personal hook yet.')+'”';
    try{renderPinnedMemories();}catch(e){}
    try{renderFootprint();}catch(e){}
    try{renderLocalSpotsReadOnly();}catch(e){}
    try{renderHallOfLore();}catch(e){}
  }catch(e){}
}
function renderPinnedMemories(){
  try{
    var box=document.getElementById('pinnedMemories');if(!box)return;
    box.innerHTML='';
    var pinned=getFeaturedMemories();
    for(var i=0;i<3;i++){
      (function(idx){
        var f=pinned[idx];
        var card=document.createElement('div');
        if(f){
          card.className='polaroid-card';
          if(f.photoUrl){
            var im=document.createElement('img');im.src=f.photoUrl;im.alt='Pinned Memory';card.appendChild(im);
          }
          var cap=document.createElement('div');cap.className='polaroid-caption';cap.textContent='“'+(f.handshakeNote||f.title||'Memory')+'”';card.appendChild(cap);
          var meta=document.createElement('div');meta.className='polaroid-meta';meta.textContent=(f.location||'')+(f.timestamp?' · '+fmtWhen(f.timestamp):'');card.appendChild(meta);
          var unpin=document.createElement('button');unpin.className='polaroid-unpin';unpin.textContent='✕';unpin.title='Unpin';
          unpin.onclick=function(){unpinMemory(idx);};
          card.appendChild(unpin);
          card.onclick=function(e){if(e.target===unpin)return;try{openMemoryCard(f);}catch(e){}};
        }else{
          card.className='polaroid-card polaroid-empty';
          var plus=document.createElement('button');plus.className='polaroid-plus';plus.textContent='+';plus.title='Pin a memory';
          plus.onclick=function(){openPinMemoryPicker(idx);};
          card.appendChild(plus);
          var lab=document.createElement('span');lab.className='muted small';lab.textContent='Pin a memory';card.appendChild(lab);
        }
        box.appendChild(card);
      })(i);
    }
  }catch(e){}
}

function renderFootprint(){
  try{
    var box=document.getElementById('footprintStrip');if(!box)return;
    box.innerHTML='';
    var myId=null;try{myId=myUid();}catch(e){}
    // Cities logged: distinct locations from memories
    var cities=new Set();
    var totalMemories=0;
    if(window.EtieCloud&&window.EtieCloud.fetchMyMemories){
      window.EtieCloud.fetchMyMemories(function(rows){
        try{
          (rows||[]).forEach(function(r){
            totalMemories++;
            if(r.location)cities.add(r.location);
            else if(r.lat!=null&&r.lng!=null)cities.add(r.lat.toFixed(2)+','+r.lng.toFixed(2));
          });
          // Your rhythm: counts per time stamp (owner view)
          var stampCounts={},stampApprox=0;
          (rows||[]).forEach(function(r){
            var info=stampInfoFor(r.taken_at,r.taken_at_source,r.taken_at_offset_minutes,r.time_stamp_id);
            if(info){stampCounts[info.stamp.id]=(stampCounts[info.stamp.id]||0)+1;if(info.approx)stampApprox++;}
          });
          var rhythm=rhythmNode(stampCounts,stampApprox);
          var districtTiers=districtTierNode(rows);
          var monthlyRoll=monthlyRollNode(rows);
          var extras=[rhythm,districtTiers,monthlyRoll];
          var appendExtras=function(){try{extras.forEach(function(n){if(n&&!n.parentNode)box.appendChild(n);});}catch(e){}};
          // Sidequests joined/won from real challenge data (demo tables)
          var sidequestsJoined=0;var sidequestsWon=0;
          try{
            if(window.EtieCloud&&window.EtieCloud.fetchMySidequestEntries){
              window.EtieCloud.fetchMySidequestEntries(function(entries){
                try{
                  if(!entries||!entries.length){return;}
                  // Joined: distinct challenge_id
                  var joinedSet=new Set();
                  entries.forEach(function(e){if(e.challenge_id)joinedSet.add(e.challenge_id);});
                  sidequestsJoined=joinedSet.size;
                  // Won: check each challenge for winner
                  var challengeIds=Array.from(joinedSet);
                  var wonCount=0, checked=0;
                  if(!challengeIds.length){return;}
                  challengeIds.forEach(function(cid){
                    try{
                      window.EtieCloud.fetchChallengeEntries(cid,function(chEntries){
                        try{
                          window.EtieCloud.fetchVotesForChallenge(cid,function(chVotes){
                            try{
                              checked++;
                              var winner=getChallengeWinner(chEntries,chVotes);
                              if(winner&&winner.entries){
                                winner.entries.forEach(function(w){
                                  if(w.player_id===myId)wonCount++;
                                });
                              }
                              if(checked>=challengeIds.length){
                                sidequestsWon=wonCount;
                                // Re-render footprint with updated counts
                                var items=[
                                  {icon:'city',label:'Cities logged',value:cities.size||0},
                                  {icon:'bolt',label:'Challenges joined',value:sidequestsJoined+' joined · '+sidequestsWon+' won'},
                                  {icon:'camera',label:'Memories logged',value:totalMemories}
                                ];
                                box.innerHTML='';
                                items.forEach(function(it){
                                  var cell=document.createElement('div');cell.className='footprint-cell';
                                  var ic=document.createElement('div');ic.className='footprint-icon';ic.innerHTML=stampIconSvg(it.icon);cell.appendChild(ic);
                                  var vl=document.createElement('div');vl.className='footprint-value';vl.textContent=it.value;cell.appendChild(vl);
                                  var lb=document.createElement('div');lb.className='footprint-label';lb.textContent=it.label;cell.appendChild(lb);
                                  box.appendChild(cell);
                                });
                                appendExtras();
                              }
                            }catch(e){}
                          });
                        }catch(e){}
                      });
                    }catch(e){}
                  });
                }catch(e){}
              });
            }
          }catch(e){}
          // Render footprint
          var items=[
            {icon:'city',label:'Cities logged',value:cities.size||0},
            {icon:'bolt',label:'Sidequests joined',value:sidequestsJoined+' joined · '+sidequestsWon+' won'},
            {icon:'camera',label:'Memories logged',value:totalMemories}
          ];
          items.forEach(function(it){
            var cell=document.createElement('div');cell.className='footprint-cell';
            var ic=document.createElement('div');ic.className='footprint-icon';ic.innerHTML=stampIconSvg(it.icon);cell.appendChild(ic);
            var vl=document.createElement('div');vl.className='footprint-value';vl.textContent=it.value;cell.appendChild(vl);
            var lb=document.createElement('div');lb.className='footprint-label';lb.textContent=it.label;cell.appendChild(lb);
            box.appendChild(cell);
          });
          appendExtras();
        }catch(e){}
      });
    }else{
      // Fallback: show zeros
      var items=[
        {icon:'city',label:'Cities logged',value:0},
        {icon:'bolt',label:'Sidequests joined',value:'0 joined · 0 won'},
        {icon:'camera',label:'Memories logged',value:0}
      ];
      items.forEach(function(it){
        var cell=document.createElement('div');cell.className='footprint-cell';
        var ic=document.createElement('div');ic.className='footprint-icon';ic.innerHTML=stampIconSvg(it.icon);cell.appendChild(ic);
        var vl=document.createElement('div');vl.className='footprint-value';vl.textContent=it.value;cell.appendChild(vl);
        var lb=document.createElement('div');lb.className='footprint-label';lb.textContent=it.label;cell.appendChild(lb);
        box.appendChild(cell);
      });
    }
  }catch(e){}
}

function renderHallOfLore(){
  try{
    var box=document.getElementById('hallOfLore');if(!box)return;
    box.innerHTML='';
    if(!window.EtieCloud||!window.EtieCloud.fetchMySidequestEntries){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchMySidequestEntries(function(entries){
      try{
        if(!entries||!entries.length){box.innerHTML='<div class="muted small">No challenge wins yet. Go beat a sidequest!</div>';return;}
        var myId=null;try{myId=myUid();}catch(e){}
        var wins=[];
        var checked=0;
        var challengeIds=new Set(entries.map(function(e){return e.challenge_id;}));
        if(!challengeIds.size){box.innerHTML='<div class="muted small">No challenge wins yet.</div>';return;}
        challengeIds.forEach(function(cid){
          try{
            window.EtieCloud.fetchChallenge(cid,function(ch){
              try{
                window.EtieCloud.fetchChallengeEntries(cid,function(chEntries){
                  try{
                    window.EtieCloud.fetchVotesForChallenge(cid,function(chVotes){
                      try{
                        checked++;
                        var winner=getChallengeWinner(chEntries,chVotes);
                        if(winner&&winner.entries){
                          winner.entries.forEach(function(w){
                            if(w.player_id===myId){
                              wins.push({prompt:ch?ch.challenge_prompt||'Challenge':'Challenge',entry:w});
                            }
                          });
                        }
                        if(checked>=challengeIds.size){
                          if(!wins.length){box.innerHTML='<div class="muted small">No challenge wins yet. Go beat a sidequest!</div>';return;}
                          box.innerHTML='';
                          wins.forEach(function(w){
                            var card=document.createElement('div');
                            card.style.cssText='display:flex;gap:10px;padding:8px 12px;background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.25);border-radius:10px;margin-bottom:6px;';
                            if(w.entry&&w.entry.photo_url){
                              var im=document.createElement('img');im.src=w.entry.photo_url;im.style.cssText='width:48px;height:48px;object-fit:cover;border-radius:6px;flex-shrink:0;';
                              card.appendChild(im);
                            }
                            var info=document.createElement('div');info.style.flex='1';
                            info.innerHTML='<div style="color:#FBBF24;font-weight:700;font-size:12px;">🏆 '+logEsc(w.prompt)+'</div>'
                              +'<div class="muted small">'+(w.entry?logEsc(w.entry.caption||''):'')+'</div>';
                            card.appendChild(info);
                            box.appendChild(card);
                          });
                        }
                      }catch(e){}
                    });
                  }catch(e){}
                });
              }catch(e){}
            });
          }catch(e){}
        });
      }catch(e){}
    });
  }catch(e){}
}

function renderLocalSpotsReadOnly(){
  try{
    var box=document.getElementById('doneSpots');if(!box)return;
    var title=document.getElementById('doneSpotsTitle');
    var tr=ETIE.traveller||{};var spots=tr.spots||[];
    var editing=!!ETIE._editingProfile;
    if(title)title.textContent=spots.length?'Local Spots':'Local Spots (add up to 3)';
    box.innerHTML='';
    if(editing){
      // Edit mode: show inputs
      box.classList.remove('spot-readonly');
      for(var i=0;i<3;i++){
        (function(idx){
          var s=spots[idx];
          var card=document.createElement('div');card.className='spot-card';
          if(s&&s.name){
            var em=document.createElement('div');em.className='spot-emoji';em.textContent=s.emoji||'📍';card.appendChild(em);
            var nm=document.createElement('div');nm.className='spot-name';nm.textContent=s.name;card.appendChild(nm);
            var hd=document.createElement('div');hd.className='muted small';hd.textContent=s.hood||s.neighborhood||'';card.appendChild(hd);
            var del=document.createElement('button');del.className='mem-del';del.textContent='✕ Remove';
            del.onclick=function(){var a=getSpots();a.splice(idx,1);saveSpots(a);toast('Spot removed.');};
            card.appendChild(del);
          }else{
            card.classList.add('spot-empty');
            var nI=document.createElement('input');nI.placeholder='Venue name';nI.maxLength=40;
            var hI=document.createElement('input');hI.placeholder='Neighborhood';hI.maxLength=40;
            var eS=document.createElement('select');
            SPOT_EMOJIS.forEach(function(e){var o=document.createElement('option');o.value=e;o.textContent=e;eS.appendChild(o);});
            var add=document.createElement('button');add.className='secondary';add.textContent='Save spot';
            add.onclick=function(){
              var nm=(nI.value||'').trim();if(!nm){toast('Name the venue first.');return;}
              var a=getSpots();a[idx]={name:nm.slice(0,40),hood:(hI.value||'').trim().slice(0,40),emoji:eS.value};
              saveSpots(a);toast('Spot saved.');
            };
            card.appendChild(nI);card.appendChild(hI);card.appendChild(eS);card.appendChild(add);
          }
          box.appendChild(card);
        })(i);
      }
    }else{
      // Read-only mode
      box.classList.add('spot-readonly');
      if(!spots.length){
        var empty=document.createElement('div');empty.className='muted small';empty.style.padding='12px';empty.textContent='No local spots yet. Click Edit Profile to add.';box.appendChild(empty);
        return;
      }
      spots.forEach(function(s){
        if(!s||!s.name)return;
        var card=document.createElement('div');card.className='spot-card spot-readonly-card';
        var em=document.createElement('div');em.className='spot-emoji';em.textContent=s.emoji||'📍';card.appendChild(em);
        var info=document.createElement('div');info.style.flex='1';
        var nm=document.createElement('div');nm.className='spot-name';nm.textContent=s.name;info.appendChild(nm);
        var nb=document.createElement('div');nb.className='spot-nbhd';nb.textContent=s.hood||s.neighborhood||'';info.appendChild(nb);
        card.appendChild(info);
        box.appendChild(card);
      });
    }
  }catch(e){}
}

var _currentChallengeId=null;
function openChallengeThread(challengeId){
  try{
    if(!window.EtieCloud||!window.EtieCloud.isChallengesEnabled){toast('Challenges are not available.');return;}
    window.EtieCloud.isChallengesEnabled(function(enabled){
      if(!enabled){toast('Challenges are not available.');return;}
      window.EtieCloud.isChallengesAllowed(function(allowed){
        if(!allowed){toast('Challenges are not available.');return;}
        _currentChallengeId=challengeId;
    var o=document.getElementById('challengeThreadDrawer');if(o)o.classList.remove('hidden');
    renderChallengeThread();
      });
    });
  }catch(e){console.error('openChallengeThread error:',e);}
}
function closeChallengeThread(){
  try{
    var o=document.getElementById('challengeThreadDrawer');if(o)o.classList.add('hidden');
    _currentChallengeId=null;
  }catch(e){}
}
function renderChallengeThread(){
  try{
    if(!_currentChallengeId)return;
    var content=document.getElementById('challengeThreadContent');
    var entriesBox=document.getElementById('challengeEntriesList');
    if(!content||!entriesBox)return;
    content.innerHTML='<div class="muted small">Loading challenge…</div>';
    entriesBox.innerHTML='';
    if(!window.EtieCloud||!window.EtieCloud.fetchChallenge){content.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchChallenge(_currentChallengeId,function(ch){
      try{
        if(!ch){content.innerHTML='<div class="muted small">Challenge not found.</div>';return;}
        var prompt=ch.challenge_prompt||'Can you sidequest harder than me?';
        var expires=(ch.expires_at||ch.challenge_expires_at)?new Date((ch.expires_at||ch.challenge_expires_at)).getTime():0;
        var remaining=expires>Date.now()?Math.ceil((expires-Date.now())/86400000):0;
        var expired=expires>0&&expires<=Date.now();
        var owner=(ch.creator_nickname||ch.nickname)||'Someone';
        var isCreator=false;try{isCreator=!!ch.creator_id&&ch.creator_id===myUid();}catch(e){}
        // Show Lore Concluded screen once per user per challenge
        if(expired){
          var winner=null;
          if(window.EtieCloud&&window.EtieCloud.fetchVotesForChallenge){
            // Compute winner synchronously from already-fetched data
            // (will be fetched below, but check cached)
          }
          // Show after entries load (handled below)
        }
        var helperKey='challengeHelperShown';
    var showHelper=!localStorage.getItem(helperKey);
    if(showHelper)localStorage.setItem(helperKey,'1');
    content.innerHTML=''
      +(showHelper?'<div class="muted small" style="padding:8px 12px;margin-bottom:12px;background:rgba(255,255,255,.05);border-radius:8px;">Throw down a challenge, beat others, pick your winner. Simple.</div>':'')
      +'<div style="padding:16px;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.3);border-radius:12px;margin-bottom:12px;">'
          +'<div style="font-size:16px;font-weight:700;color:#fff;margin-bottom:6px;">'+logEsc(prompt)+'</div>'
          +'<div class="muted small">by '+logEsc(owner)+' · '+(ch.location||'Unknown location')+'</div>'
          +(expired?'<div style="color:#fbbf24;font-weight:700;margin-top:8px;">⏱ Challenge ended</div>'
            :'<div style="color:#fbbf24;font-weight:700;margin-top:8px;">⏱ '+remaining+' days left</div>')
          +((isCreator&&!expired&&ch.status!=='closed')?'<button onclick="closeChallengeFromThread(\''+ch.id+'\')" style="margin-top:10px;padding:6px 12px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:12px;">Close now</button>':'')
          +'</div>';
        // Load entries
        window.EtieCloud.fetchChallengeEntries(_currentChallengeId,function(entries){
          try{
            if(!entries||!entries.length){entriesBox.innerHTML='<div class="muted small" style="text-align:center;padding:16px;">No entries yet. Be the first to beat this sidequest!</div>';return;}
            window.EtieCloud.fetchVotesForChallenge(_currentChallengeId,function(votes){
              try{
                var voteCounts={};
                (votes||[]).forEach(function(v){var k=v.entry_id||v.entry_memory_id;voteCounts[k]=(voteCounts[k]||0)+1;});
                var myId=null;try{myId=myUid();}catch(e){}
                // Sort by votes desc, then earliest submission
                var sorted=entries.slice().sort(function(a,b){
                  var va=voteCounts[a.id]||0, vb=voteCounts[b.id]||0;
                  if(vb!==va)return vb-va;
                  return new Date(a.created_at)-new Date(b.created_at);
                });
                // Co-winners: all entries tied for top votes (at least 1 vote)
                var topVotes=voteCounts[sorted[0].id]||0;
                var coWinners=topVotes>0?sorted.filter(function(e){return (voteCounts[e.id]||0)===topVotes;}):[];
                entriesBox.innerHTML='';
                if(expired&&topVotes<1){
                  var sad=document.createElement('div');sad.style.cssText='text-align:center;padding:16px;color:rgba(255,255,255,.5);font-size:13px;';
                  sad.innerHTML='😬 tough crowd to please...<br><span style="font-size:24px;">😔</span>';
                  entriesBox.appendChild(sad);
                }
                // Show Lore Concluded screen once
                if(expired){
                  var winnerName=topVotes>0&&coWinners.length?coWinners[0].nickname||coWinners[0].user_nickname||'Someone':null;
                  setTimeout(function(){showLoreConcluded(_currentChallengeId,winnerName);},500);
                }
                sorted.forEach(function(e,idx){
                  var vc=voteCounts[e.id]||0;
                  var isTop=coWinners.indexOf(e)!==-1;
                  var card=document.createElement('div');
                  card.style.cssText='display:flex;gap:12px;padding:10px;margin-bottom:8px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);border-radius:10px;'+(isTop?'border-color:rgba(251,191,36,.5);':'');
                  var img=document.createElement('img');img.src=e.photo_url||'';img.style.cssText='width:64px;height:64px;object-fit:cover;border-radius:8px;flex-shrink:0;';
                  var info=document.createElement('div');info.style.flex='1';info.style.minWidth='0';
                  info.innerHTML='<div style="font-size:13px;font-weight:600;color:#fff;">'+logEsc(e.title||e.location||'Memory')+'</div>'
                    +'<div class="muted small">by '+logEsc(e.nickname||(e.player_id?e.player_id.substring(0,8)+'\u2026':'Someone'))+'</div>'
                    +(isTop?'<div style="color:#fbbf24;font-size:11px;font-weight:700;margin-top:4px;">🏆 Winner · '+logEsc(prompt)+'</div>':'');
                  // Report menu
                  var menuBtn=document.createElement('button');
                  menuBtn.style.cssText='position:absolute;top:6px;right:6px;padding:2px 6px;background:transparent;border:0;color:rgba(255,255,255,.4);cursor:pointer;font-size:12px;';
                  menuBtn.textContent='•••';
                  menuBtn.onclick=function(ev){
                    ev.stopPropagation();
                    var reason=prompt('Report this entry? Enter a reason (optional):');
                    if(reason===null)return; // cancelled
                    if(window.EtieCloud&&window.EtieCloud.reportChallengeEntry){
                      window.EtieCloud.reportChallengeEntry(e.id,_currentChallengeId,reason,function(ok){
                        if(ok){toast('Entry reported. Hidden from your view.');renderChallengeThread();}
                        else{toast('Report failed.');}
                      });
                    }
                  };
                  card.style.position='relative';
                  card.appendChild(menuBtn);
                  var voteBtn=document.createElement('button');
                  voteBtn.className='secondary';
                  voteBtn.style.cssText='padding:6px 12px;font-size:12px;font-weight:700;white-space:nowrap;align-self:center;';
                  var myVote=(votes||[]).some(function(v){return (v.entry_id||v.entry_memory_id)===e.id&&(v.voter_id||v.user_id)===myId;});
                  if(expired){
                    voteBtn.innerHTML='🔥 '+vc;
                    if(myVote){voteBtn.style.background='rgba(251,191,36,.3)';voteBtn.style.borderColor='rgba(251,191,36,.6)';}
                  }else{
                    voteBtn.innerHTML=myVote?'✓ Voted':'Vote';
                    if(myVote){voteBtn.style.background='rgba(251,191,36,.3)';voteBtn.style.borderColor='rgba(251,191,36,.6)';}
                  }
                  voteBtn.onclick=function(){voteEntry(e.id,_currentChallengeId);};
                  if((e.player_id||e.user_id)===myId){voteBtn.disabled=true;voteBtn.style.opacity='.5';voteBtn.title='Cannot vote for your own entry';}
                  card.appendChild(img);card.appendChild(info);card.appendChild(voteBtn);
                  entriesBox.appendChild(card);
                });
              }catch(e){}
            });
          }catch(e){}
        });
      }catch(e){content.innerHTML='<div class="muted small">Error loading challenge.</div>';}
    });
  }catch(e){}
}
function getChallengeWinner(entries,votes){
  // Returns {entries:[...], votes:N} for co-winners (at least 1 vote required)
  // Ties broken by earliest submission for ranking, but co-winners share the badge
  try{
    if(!entries||!entries.length)return null;
    var voteCounts={};
    (votes||[]).forEach(function(v){var k=v.entry_id||v.entry_memory_id;voteCounts[k]=(voteCounts[k]||0)+1;});
    var topVotes=Math.max.apply(null,entries.map(function(e){return voteCounts[e.id]||0;}));
    if(topVotes<1)return null; // at least 1 vote required
    var winners=entries.filter(function(e){return (voteCounts[e.id]||0)===topVotes;});
    return {entries:winners,votes:topVotes};
  }catch(e){return null;}
}

function voteEntry(entryId,challengeId){
  try{
    if(!window.EtieCloud||!window.EtieCloud.voteOnEntry){toast('Cloud not ready.');return;}
    window.EtieCloud.voteOnEntry(entryId,challengeId,function(ok,reason){
      if(ok){renderChallengeThread();}
      else if(reason==='own_entry'){toast('You must vote for someone else\'s entry.');}
      else{toast('Vote failed.');}
    });
  }catch(e){}
}
function closeChallengeFromThread(challengeId){
  try{
    if(!confirm('Close this challenge now? Results will be revealed.'))return;
    if(!window.EtieCloud||!window.EtieCloud.closeChallenge){toast('Cloud not ready.');return;}
    window.EtieCloud.closeChallenge(challengeId,function(ok){
      try{
        if(ok){toast('Challenge closed. Results revealed.');renderChallengeThread();}
        else{toast('Close failed.');}
      }catch(e){}
    });
  }catch(e){}
}
function beatThisSidequest(){
  try{
    if(!_currentChallengeId){toast('No challenge selected.');return;}
    var cid=_currentChallengeId;
    closeChallengeThread();
    // Show Option A/B picker
    var o=document.createElement('div');
    o.id='beatOptionPicker';
    o.style.cssText='position:fixed;inset:0;z-index:2147483647;background:rgba(10,8,18,.8);display:flex;align-items:center;justify-content:center;';
    o.innerHTML='<div style="background:rgba(20,16,28,.95);border:1px solid rgba(255,255,255,.14);border-radius:20px;padding:24px;max-width:400px;width:90%;text-align:center;">'
      +'<h3 style="color:#fff;margin:0 0 16px;font-size:18px;">⚡ Beat This Sidequest</h3>'
      +'<button class="primary" onclick="closeBeatOptionPicker();openPickMemoryModal(\''+cid+'\')" style="width:100%;padding:12px;margin-bottom:8px;background:#FBBF24;color:#000;border-color:#FBBF24;font-weight:700;">📸 Dig Through Your Archives</button>'
      +'<p class="muted small" style="margin:0 0 12px;">Select an existing memory</p>'
      +'<button class="secondary" onclick="closeBeatOptionPicker();startNewEntry(\''+cid+'\')" style="width:100%;padding:12px;">📷 Go Find One</button>'
      +'<p class="muted small" style="margin:0 0 12px;">Capture a new memory</p>'
      +'<button onclick="closeBeatOptionPicker()" style="margin-top:8px;padding:8px 16px;background:transparent;border:0;color:rgba(255,255,255,.5);cursor:pointer;font-size:12px;">Cancel</button>'
      +'</div>';
    document.body.appendChild(o);
  }catch(e){toast('Could not start entry.');}
}
function closeBeatOptionPicker(){
  try{var o=document.getElementById('beatOptionPicker');if(o)o.remove();}catch(e){}
}
function startNewEntry(cid){
  try{
    showScreen('map');
    toast('Tap the map to drop your entry!');
    var handler=function(e){
      try{
        _map.off('click',handler);
        var lat=e.lngLat.lat, lng=e.lngLat.lng;
        openLogSheet(null,{lat:lat,lng:lng,label:'Challenge entry'},cid);
      }catch(err){}
    };
    if(_map)_map.on('click',handler);
  }catch(e){}
}
function openPickMemoryModal(cid){
  try{
    window._pickMemoryChallengeId=cid;
    var o=document.getElementById('pickMemoryModal');if(o)o.classList.remove('hidden');
    renderPickMemoryGrid();
  }catch(e){}
}
function closePickMemoryModal(){
  try{
    var o=document.getElementById('pickMemoryModal');if(o)o.classList.add('hidden');
    window._pickMemoryChallengeId=null;
  }catch(e){}
}
function renderPickMemoryGrid(){
  try{
    var box=document.getElementById('pickMemoryGrid');if(!box)return;
    box.innerHTML='';
    if(!window.EtieCloud||!window.EtieCloud.fetchMyMemories){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchMyMemories(function(rows){
      try{
        if(!rows||!rows.length){box.innerHTML='<div class="muted small" style="grid-column:1/-1;text-align:center;padding:24px;">No logged memories yet. Log a memory on the map first.</div>';return;}
        rows.forEach(function(r){
          if(!r||!r.photo_url)return;
          var card=document.createElement('div');card.className='pin-memory-card';
          var im=document.createElement('img');im.src=r.photo_url;im.alt=r.title||r.location||'Memory';card.appendChild(im);
          var cap=document.createElement('div');cap.className='pin-memory-caption';cap.textContent=(r.title||r.location||'Memory').slice(0,40);card.appendChild(cap);
          card.onclick=function(){
            if(!confirm('Share this memory with the challenge audience? Its visibility will be updated to match the challenge.'))return;
            if(window.EtieCloud&&window.EtieCloud.addEntryFromMemory){
              window.EtieCloud.addEntryFromMemory(window._pickMemoryChallengeId,r.id,function(ok){
                try{
                  if(ok){toast('Entry added to challenge!');closePickMemoryModal();openChallengeThread(window._pickMemoryChallengeId);}
                  else{toast('Failed to add entry.');}
                }catch(e){}
              });
            }
          };
          box.appendChild(card);
        });
      }catch(e){}
    });
  }catch(e){}
}

function renderChallengeReportsAdmin(){
  try{
    var box=document.getElementById('challengeReportsList');if(!box)return;
    if(!window.EtieCloud||!window.EtieCloud.fetchChallengeReports){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchChallengeReports(function(rows){
      try{
        box.innerHTML='';
        if(!rows||!rows.length){box.innerHTML='<div class="muted small">No reported entries.</div>';return;}
        rows.forEach(function(r){
          var item=document.createElement('div');item.className='list-item';
          item.innerHTML='<div style="flex:1;min-width:0;"><strong>Reported entry</strong>'
            +'<div class="muted small">Challenge: '+r.challenge_id+'</div>'
            +'<div class="muted small">Reporter: '+r.reporter_id.substring(0,8)+'...</div>'
            +(r.reason?'<div class="muted small">Reason: '+r.reason+'</div>':'')
            +'</div>'
            +'<button class="secondary" style="padding:4px 8px;font-size:11px;color:#f87171;" onclick="deleteChallengeEntryAdmin(\''+r.entry_memory_id+'\')">Delete Entry</button>';
          box.appendChild(item);
        });
      }catch(e){}
    });
  }catch(e){}
}
function deleteChallengeEntryAdmin(entryId){
  try{
    if(!confirm('Delete this reported entry?'))return;
    if(window.EtieCloud&&window.EtieCloud.deleteHangoutLog){
      window.EtieCloud.deleteHangoutLog(entryId).then(function(ok){
        if(ok){toast('Entry deleted.');renderChallengeReportsAdmin();}
        else{toast('Delete failed.');}
      });
    }
  }catch(e){}
}
function renderBlockedUsersAdmin(){
  try{
    var box=document.getElementById('blockedUsersList');if(!box)return;
    if(!window.EtieCloud||!window.EtieCloud.fetchBlockedUsers){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchBlockedUsers(function(rows){
      try{
        box.innerHTML='';
        if(!rows||!rows.length){box.innerHTML='<div class="muted small">No blocked users.</div>';return;}
        var header=document.createElement('div');header.className='muted small';header.style.marginBottom='8px';
        header.textContent=rows.length+' block'+(rows.length===1?'':'s')+' total';
        box.appendChild(header);
        rows.forEach(function(r){
          var item=document.createElement('div');item.className='list-item';
          item.innerHTML='<div style="flex:1;min-width:0;font-size:12px;">'
            +'<span style="color:#fff;">'+r.blocker_id.substring(0,8)+'...</span>'
            +' <span style="color:rgba(255,255,255,.4);">→</span> '
            +'<span style="color:#f87171;">'+r.blocked_id.substring(0,8)+'...</span>'
            +'<div class="muted small">'+new Date(r.created_at).toLocaleDateString()+'</div>'
            +'</div>';
          box.appendChild(item);
        });
      }catch(e){}
    });
  }catch(e){}
}

function renderManageChallengesAdmin(){
  try{
    var box=document.getElementById('manageChallengesList');if(!box)return;
    if(!window.EtieCloud||!window.EtieCloud.fetchActiveChallenges){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchActiveChallenges(function(rows){
      try{
        box.innerHTML='';
        if(!rows||!rows.length){box.innerHTML='<div class="muted small">No active challenges.</div>';return;}
        rows.forEach(function(ch){
          var item=document.createElement('div');item.className='list-item';
          var prompt=ch.challenge_prompt||'Challenge';
          var entries=0;
          item.innerHTML='<div style="flex:1;min-width:0;"><strong>'+logEsc(prompt)+'</strong>'
            +'<div class="muted small">by '+logEsc((ch.creator_nickname||ch.nickname)||'Someone')+' · '+(ch.location||'Unknown')+'</div>'
            +'<div class="muted small">'+((ch.expires_at||ch.challenge_expires_at)?new Date((ch.expires_at||ch.challenge_expires_at)).toLocaleDateString():'No expiry')+'</div>'
            +'</div>'
            +'<button class="secondary" style="padding:4px 8px;font-size:11px;" onclick="openChallengeThread(\''+ch.id+'\')">View</button>'
            +' <button class="secondary" style="padding:4px 8px;font-size:11px;color:#f87171;" onclick="deleteChallengeAdmin(\''+ch.id+'\')">🗑 Delete</button>';
          box.appendChild(item);
        });
      }catch(e){}
    });
  }catch(e){}
}
function deleteChallengeAdmin(id){
  try{
    if(!confirm('Delete this challenge and all its entries/votes?'))return;
    if(window.EtieCloud&&window.EtieCloud.deleteHangoutLog){
      window.EtieCloud.deleteHangoutLog(id).then(function(ok){
        if(ok){toast('Challenge deleted.');renderManageChallengesAdmin();refreshWeeklyBanner();}
        else{toast('Delete failed.');}
      });
    }
  }catch(e){}
}

function showLoreConcluded(challengeId, winner){
  try{
    var key='loreConcluded_'+challengeId;
    if(localStorage.getItem(key))return; // already shown
    localStorage.setItem(key,'1');
    var content=document.getElementById('loreConcludedContent');if(!content)return;
    var prompt=challengeId?'' :'';
    // Fetch challenge details
    if(window.EtieCloud&&window.EtieCloud.fetchChallenge){
      window.EtieCloud.fetchChallenge(challengeId,function(ch){
        try{
          var p=ch?ch.challenge_prompt||'Challenge':'Challenge';
          var w=winner?winner:'';
          content.innerHTML=''
            +'<p style="color:rgba(255,255,255,.8);font-size:14px;margin:0 0 16px;">"'+logEsc(p)+'"</p>'
            +(w?'<div style="padding:16px;background:rgba(251,191,36,.15);border:1px solid rgba(251,191,36,.4);border-radius:12px;margin-bottom:12px;">'
              +'<div style="color:#FBBF24;font-weight:700;font-size:16px;">🏆 Winner</div>'
              +'<div style="color:#fff;font-size:14px;margin-top:4px;">'+logEsc(w)+'</div>'
              +'</div>':'<div style="color:rgba(255,255,255,.5);font-size:13px;">No winner — tough crowd to please... 😔</div>')
            +'<p class="muted small" style="margin-top:12px;">The challenge has ended. Entries remain as memories on the map.</p>';
        }catch(e){}
      });
    }
    var o=document.getElementById('loreConcludedModal');if(o)o.classList.remove('hidden');
  }catch(e){}
}
function closeLoreConcluded(){
  try{var o=document.getElementById('loreConcludedModal');if(o)o.classList.add('hidden');}catch(e){}
}

function resetAllChallenges(){
  try{
    if(!confirm('Delete ALL challenges, entries, votes, comments, reactions, saves, and reports? This cannot be undone.'))return;
    if(!window.EtieCloud||!window.EtieCloud.resetChallengeDemo){toast('Cloud not ready.');return;}
    window.EtieCloud.resetChallengeDemo(function(ok){
      if(ok){toast('All challenges reset.');renderManageChallengesAdmin();refreshWeeklyBanner();}
      else{toast('Reset failed.');}
    });
  }catch(e){toast('Reset failed.');}
}

function openSettingsModal(){
  try{
    var o=document.getElementById('settingsModal');if(o)o.classList.remove('hidden');
    var cb=document.getElementById('showTimeStampsToggle');
    if(cb)cb.checked=!!(ETIE.local&&ETIE.local.showTimeStamps);
  }catch(e){}
}
function toggleShowTimeStamps(on){
  try{
    ETIE.local=ETIE.local||{};
    ETIE.local.showTimeStamps=!!on;
    saveState();
    try{if(window.EtieCloud&&window.EtieCloud.syncProfile)window.EtieCloud.syncProfile();}catch(e){}
    toast(on?'Time stamps will show on your profile.':'Time stamps are private again.');
  }catch(e){}
}
function closeSettingsModal(){
  try{var o=document.getElementById('settingsModal');if(o)o.classList.add('hidden');}catch(e){}
}

function toggleEditMode(){
  try{
    var editing=!!ETIE._editingProfile;
    ETIE._editingProfile=!editing;
    saveState();renderLiteProfile();
  }catch(e){}
}

function openPinMemoryPicker(slot){
  try{
    window._pinSlot=slot;
    var o=document.getElementById('pinMemoryPickerModal');if(o)o.classList.remove('hidden');
    renderPinMemoryGrid();
  }catch(e){}
}
function closePinMemoryPicker(){
  try{
    var o=document.getElementById('pinMemoryPickerModal');if(o)o.classList.add('hidden');
    window._pinSlot=null;
  }catch(e){}
}
function renderPinMemoryGrid(){
  try{
    var box=document.getElementById('pinMemoryGrid');if(!box)return;
    box.innerHTML='';
    if(!window.EtieCloud||!window.EtieCloud.fetchMyMemories){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchMyMemories(function(rows){
      try{
        if(!rows||!rows.length){box.innerHTML='<div class="muted small" style="grid-column:1/-1;text-align:center;padding:24px;">No logged memories yet. Log a memory on the map first.</div>';return;}
        var pinned=getFeaturedMemories();
        var pinnedIds=pinned.map(function(f){return f.logId;});
        rows.forEach(function(r){
          if(!r||!r.photo_url)return;
          var isPinned=pinnedIds.indexOf(r.id)!==-1;
          var card=document.createElement('div');card.className='pin-memory-card'+(isPinned?' pinned':'');
          var im=document.createElement('img');im.src=r.photo_url;im.alt=r.title||r.location||'Memory';card.appendChild(im);
          var cap=document.createElement('div');cap.className='pin-memory-caption';cap.textContent=(r.title||r.location||'Memory').slice(0,40);card.appendChild(cap);
          if(isPinned){
            var badge=document.createElement('div');badge.className='pin-memory-badge';badge.textContent='📌 Pinned';card.appendChild(badge);
          }
          card.onclick=function(){
            if(isPinned){
              // Unpin
              var idx=pinnedIds.indexOf(r.id);
              if(idx>=0){unpinMemory(idx);renderPinMemoryGrid();}
            }else{
              // Pin
              var slot=window._pinSlot!=null?window._pinSlot:getFeaturedMemories().length;
              if(slot>=3){toast('Max 3 pinned memories. Unpin one first.');return;}
              pinMemory(r);
              renderPinMemoryGrid();
            }
          };
          box.appendChild(card);
        });
      }catch(e){}
    });
  }catch(e){}
}
function pinMemory(log){
  try{
    var featured=getFeaturedMemories();
    if(featured.length>=3){toast('Max 3 pinned memories.');return;}
    var entry={
      logId:log.id,
      photoUrl:log.photo_url,
      handshakeNote:log.title||log.location||'Memory',
      title:log.title||'',
      location:log.location||'',
      timestamp:log.taken_at||log.created_at||Date.now()
    };
    featured.unshift(entry);
    saveFeaturedMemories(featured);
    toast('Pinned to profile!');
    try{renderPinnedMemories();}catch(e){}
  }catch(e){}
}
function unpinMemory(idx){
  try{
    var featured=getFeaturedMemories();
    if(idx>=0&&idx<featured.length){
      featured.splice(idx,1);
      saveFeaturedMemories(featured);
      toast('Unpinned.');
      try{renderPinnedMemories();}catch(e){}
    }
  }catch(e){}
}

function getFeaturedMemories(){try{var m=ETIE.traveller&&ETIE.traveller.featuredMemories;return Array.isArray(m)?m.slice(0,3):[];}catch(e){return [];}}
function saveFeaturedMemories(arr){
  try{
    ETIE.traveller.featuredMemories=(arr||[]).slice(0,3);
    saveState();renderLiteProfile();
  }catch(e){}
}
function toggleFeaturedMemory(logEntry){
  try{
    var featured=getFeaturedMemories();
    var exists=featured.findIndex(function(f){return f.logId===logEntry.logId;});
    if(exists>=0){
      featured.splice(exists,1);
      toast('Removed from featured.');
    }else if(featured.length<3){
      featured.unshift(logEntry);
      toast('Pinned to featured!');
    }else{
      toast('Max 3 featured memories.');
      return;
    }
    saveFeaturedMemories(featured);
  }catch(e){}
}
// ===== Profile Segment Toggle (Map / Grid) =====
// ===== Profile Memory Map (Map segment in Profile tab) =====
// ===== Full Memory Map (Memories tab) =====
var _memoryMapFull=null;
function renderMemoryMapFull(){
  try{
    var container=document.getElementById('memoryMapFull');
    if(!container)return;
    if(_memoryMapFull){try{if(_memoryMapFull._memoryMarkers)_memoryMapFull._memoryMarkers.forEach(function(m){try{if(m._interval)clearInterval(m._interval);}catch(e){}});}catch(e){}try{_memoryMapFull.remove();}catch(e){}_memoryMapFull=null;}
    container.innerHTML='';
    if(!window.maplibregl){container.innerHTML='<div class="muted" style="padding:20px;text-align:center;">Map loading…</div>';return;}
    if(window.EtieMapStyle && typeof window.EtieMapStyle.load === 'function'){
      window.EtieMapStyle.load(function(style){
        if(!style){showMapConfigError('memoryMapFull');return;}
        _memoryMapFull = new maplibregl.Map({
          container:'memoryMapFull',
          projection:'globe',
          style:style,
          center:[HK_CENTER[1],HK_CENTER[0]],
          zoom:11,
          attributionControl:false
        });
        if(!_memoryMapFull)return;
        _memoryMapFull.addControl(new maplibregl.NavigationControl({showCompass:false}),'bottom-right');
        fetchAndRenderMemoryMarkers(_memoryMapFull, function(count){
          var el=document.getElementById('memoryMapCount');
          if(el)el.textContent=count+' memory'+(count===1?'':'s')+' mapped';
        });
      });
    } else {
      _memoryMapFull=createEtieMap('memoryMapFull',{
        center:[HK_CENTER[1],HK_CENTER[0]],
        zoom:11,
        attributionControl:false
      });
      if(!_memoryMapFull)return;
      _memoryMapFull.addControl(new maplibregl.NavigationControl({showCompass:false}),'bottom-right');
      fetchAndRenderMemoryMarkers(_memoryMapFull, function(count){
        var el=document.getElementById('memoryMapCount');
        if(el)el.textContent=count+' memory'+(count===1?'':'s')+' mapped';
      });
    }
    fetchAndRenderMemoryMarkers(_memoryMapFull, function(count){
      var el=document.getElementById('memoryMapCount');
      if(el)el.textContent=count+' memory'+(count===1?'':'s')+' mapped';
    });
    try{renderAlbanyLorePin(_memoryMapFull);}catch(e){}
  }catch(e){console.error('renderMemoryMapFull',e);}
}
// ===== Fetch hangout logs and render photo markers with clustering =====
// A hangout with N tagged people is stored as N rows (one tagged_user_id each).
// Collapse them into one entry so a single hangout never shows up N times, and
// merge everyone's names so the popup can still say who was there.
function dedupeMemories(logs){
  try{
    var map={},order=[];
    (logs||[]).forEach(function(l){
      try{
        if(!l)return;
        var k=(l.photo_url||'')+'|'+(l.taken_at||'')+'|'+(l.location||'')+'|'+l.lat+','+l.lng;
        var ex=map[k];
        if(!ex){
          ex={};for(var f in l){if(Object.prototype.hasOwnProperty.call(l,f))ex[f]=l[f];}
          ex._people=[];ex._nicknames=[];
          map[k]=ex;order.push(ex);
        }
        if(l.tagged_user_id&&ex._people.indexOf(l.tagged_user_id)<0){
          ex._people.push(l.tagged_user_id);
          if(l.tagged_nickname&&ex._nicknames.indexOf(l.tagged_nickname)<0)ex._nicknames.push(l.tagged_nickname);
        }
        if(l.status==='confirmed')ex.status='confirmed';
      }catch(e){}
    });
    return order;
  }catch(e){return logs||[];}
}

// MEMORY_GROUP_RADIUS_M: max distance (meters) for two memories to join the same group.
// Single source of truth — change here only.
var MEMORY_GROUP_RADIUS_M = 100;

// Group flat memory rows into spots (one pin per location, multiple photos).
// Greedy haversine grouping: first memory is the anchor and never moves;
// a memory within range of two anchors joins the nearer one. ~200m max span.
function groupMemoriesIntoSpots(logs){
  try{
    var groups=[]; // {anchor:{lat,lng}, spot:{...}}
    (logs||[]).forEach(function(l){
      try{
        if(!l||l.lat==null||l.lng==null||!l.photo_url)return;
        var bestIdx=-1,bestDist=Infinity;
        for(var i=0;i<groups.length;i++){
          var g=groups[i];
          var d=haversineKm(g.anchor.lat,g.anchor.lng,l.lat,l.lng)*1000;
          if(d<=MEMORY_GROUP_RADIUS_M && d<bestDist){bestDist=d;bestIdx=i;}
        }
        if(bestIdx>=0){
          groups[bestIdx].spot.photos.push({url:l.photo_url,caption:l.title||l.location||'',timestamp:l.taken_at||l.created_at||'',takenAtSource:l.taken_at_source,takenAtOffset:l.taken_at_offset_minutes,stampId:l.time_stamp_id,isSealed:l.is_sealed,unlocksAt:l.unlocks_at,visibility:l.visibility,logId:l.id,owner:l.nickname||'Someone',ownerId:l.user_id});
        }else{
          var key=l.lat.toFixed(4)+','+l.lng.toFixed(4);
          groups.push({anchor:{lat:l.lat,lng:l.lng},spot:{id:'spot-'+key,name:l.location||l.title||'Hangout',coords:{lat:l.lat,lng:l.lng},owner:l.nickname||'Someone',ownerId:l.user_id,photos:[{url:l.photo_url,caption:l.title||l.location||'',timestamp:l.taken_at||l.created_at||'',takenAtSource:l.taken_at_source,takenAtOffset:l.taken_at_offset_minutes,stampId:l.time_stamp_id,isSealed:l.is_sealed,unlocksAt:l.unlocks_at,visibility:l.visibility,logId:l.id,owner:l.nickname||'Someone',ownerId:l.user_id}]}});
        }
      }catch(e){}
    });
    return groups.map(function(g){return g.spot;});
  }catch(e){return [];}
}

// Rotating square memory marker with neon glow
function createMemorySpotMarker(spot,mapInstance){
  try{
    var el=document.createElement('div');
    el.className='memory-spot-marker';
    el.style.width='64px';
    el.style.height='64px';
    el.style.borderRadius='8px';
    el.style.overflow='visible';
    el.style.position='relative';
    el.style.cursor='pointer';
    // Paper-offset border for multi-photo stacks
    if(spot.photos.length>1){
      var offset1=document.createElement('div');
      offset1.style.cssText='position:absolute;top:2px;left:2px;width:100%;height:100%;border-radius:8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.15);transform:rotate(3deg);z-index:0;';
      el.appendChild(offset1);
      var offset2=document.createElement('div');
      offset2.style.cssText='position:absolute;top:1px;left:1px;width:100%;height:100%;border-radius:8px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);transform:rotate(-2deg);z-index:1;';
      el.appendChild(offset2);
    }
    var photoWrap=document.createElement('div');
    photoWrap.style.cssText='position:relative;width:100%;height:100%;border-radius:8px;overflow:hidden;z-index:2;';
    
    var img=document.createElement('img');
    img.src=spot.photos[0]?.url||'';
    img.style.width='100%';
    img.style.height='100%';
    img.style.objectFit='cover';
    img.style.transition='opacity 0.5s ease';
    photoWrap.appendChild(img);
    var sealedPhoto=spot.photos[0]||{};
    if(sealedPendingFor(sealedPhoto)){
      img.style.visibility='hidden';
      var can=document.createElement('div');
      can.style.cssText='position:absolute;inset:0;z-index:4;';
      can.innerHTML=canisterMarkup(sealedPhoto.unlocksAt,true);
      photoWrap.appendChild(can);
    }else if(sealedReadyFor(sealedPhoto)){
      var ready=document.createElement('div');
      ready.style.cssText='position:absolute;bottom:-6px;left:-4px;z-index:4;padding:2px 6px;border-radius:999px;background:rgba(251,191,36,.95);color:#0B0612;font-size:8px;font-weight:800;';
      ready.textContent='Ready';
      el.appendChild(ready);
    }
    el.appendChild(photoWrap);
    
    // Challenge styling: will be applied after fetching challenge data (async)
    // For now, check if this spot's photo is a known challenge/entry
    // This is handled by a separate fetchChallengesForMap() call
    
    // Count badge for multi-photo stacks
    if(spot.photos.length>1){
      var badge=document.createElement('div');
      badge.style.cssText='position:absolute;bottom:-4px;right:-4px;background:rgba(251,191,36,.9);color:#000;font-size:9px;font-weight:800;padding:1px 5px;border-radius:999px;z-index:3;box-shadow:0 2px 6px rgba(0,0,0,.3);';
      badge.textContent='\ud83d\udcf8 '+spot.photos.length;
      el.appendChild(badge);
    }
    // Photo cycling if multiple
    if(spot.photos.length>1){
      var idx=0;
      var interval=setInterval(function(){
        try{
          idx=(idx+1)%spot.photos.length;
          img.style.opacity='0';
          setTimeout(function(){
            img.src=spot.photos[idx].url;
            img.style.opacity='1';
          },250);
        }catch(e){}
      },3500);
      // Store interval for cleanup
      el._interval=interval;
    }
    
    el.addEventListener('click',function(e){
      try{e.stopPropagation();e.preventDefault();}catch(_){}
      _pinJustClicked=true;
      setTimeout(function(){_pinJustClicked=false;},300);
      console.log('Memory marker clicked, spot:', spot.name, 'photos:', spot.photos.length);
      if(sealedPendingFor(spot.photos[0])){openSealedMemoryView(spot.photos[0],spot);return;}
      if(spot.isSidequest||spot.parentChallengeId){
        var challengeId=spot.isSidequest?(spot.photos[0]&&spot.photos[0].logId):spot.parentChallengeId;
        if(challengeId){openChallengeThread(challengeId);return;}
      }
      if(spot.photos.length<=1){
        window._memGroupPhotos=spot.photos;
        openMemorySingleView(0, spot);
      }else{
        openMemorySpotCard(spot);
      }
    });
    
    var mk=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat([spot.coords.lng,spot.coords.lat]).addTo(mapInstance);
    mk._spot=spot;
    mk._interval=el._interval;
    return mk;
  }catch(e){console.error('createMemorySpotMarker error:',e);return null;}
}

// Open memory card for a spot (shows all photos)
// ===== Deep-question exchange (Q2) =====
var _wrapupPinId=null;
var _wrapupDismissed=false;
var _wrapupCollapsed={}; // hangout_id -> true

// Check for ended hangouts that need wrap-up
function checkWrapupCard(){
  try{
    if(!isSignedIn())return;
    var pins=allMapPins()||[];
    var now=Date.now();
    var myId=null;try{myId=myUid();}catch(e){}
    if(!myId)return;
    var needingWrapup=[];
    pins.forEach(function(p){
      try{
        var state=getPinLifecycleState(p);
        if(state!=='ended'&&state!=='vanished')return;
        var endAt=validTs(p.hangoutEndAt)||validTs(p.expires_at);
        if(!endAt)return;
        var me=hookNick();
        var isMember=(p.members||[]).some(function(m){return m.nick===me;});
        if(!isMember)return;
        needingWrapup.push(p);
      }catch(e){}
    });
    // Sort newest first
    needingWrapup.sort(function(a,b){
      var ea=validTs(a.hangoutEndAt)||validTs(a.expires_at)||0;
      var eb=validTs(b.hangoutEndAt)||validTs(b.expires_at)||0;
      return eb-ea;
    });
    if(needingWrapup.length){
      showWrapupCards(needingWrapup);
      // One-time popup
      if(!_wrapupDismissed){
        showWrapupPopup(needingWrapup[0]);
        _wrapupDismissed=true;
      }
    }else{
      hideWrapupCards();
    }
  }catch(e){}
}

function showWrapupCards(pins){
  try{
    hideWrapupCards();
    var container=document.getElementById('wrapupCardsContainer');
    if(!container){
      container=document.createElement('div');
      container.id='wrapupCardsContainer';
      container.style.cssText='position:fixed;top:64px;right:16px;width:min(380px,calc(100vw - 32px));z-index:9997;display:flex;flex-direction:column;gap:8px;';
      document.body.appendChild(container);
    }
    pins.forEach(function(p){
      try{
        if(_wrapupCollapsed[p.id])return;
        var card=createWrapupCard(p);
        container.appendChild(card);
      }catch(e){}
    });
  }catch(e){}
}

function hideWrapupCards(){
  try{var c=document.getElementById('wrapupCardsContainer');if(c)c.remove();}catch(e){}
}

function createWrapupCard(p){
  var card=document.createElement('div');
  card.id='wrapupCard-'+p.id;
  card.style.cssText='background:rgba(20,16,28,.95);border:1px solid rgba(244,63,94,.4);border-radius:14px;padding:14px;color:#fff;box-shadow:0 0 16px rgba(244,63,94,.15),0 8px 24px rgba(0,0,0,.4);';
  var endAt=validTs(p.hangoutEndAt)||validTs(p.expires_at)||Date.now();
  var minsAgo=Math.max(0,Math.round((Date.now()-endAt)/60000));
  var otherMembers=(p.members||[]).filter(function(m){return m.nick!==hookNick();});
  var otherName=otherMembers.length?otherMembers[0].nick:'someone';
  var place=p.title||p.location||'Hangout';

  var html='<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">'
    +'<strong style="font-size:13px;color:#f43f5e;">'+place+' with '+otherName+'</strong>'
    +'<button onclick="collapseWrapupCard(\''+p.id+'\')" style="background:transparent;border:0;color:rgba(255,255,255,.5);cursor:pointer;font-size:14px;padding:4px;min-height:32px;min-width:32px;" aria-label="Collapse wrap-up card">\u25BC</button>'
    +'</div>'
    +'<div style="font-size:11px;color:rgba(255,255,255,.5);margin-bottom:10px;">Hangout ended '+minsAgo+' min ago</div>'
    +'<div style="font-size:12px;color:rgba(255,255,255,.7);margin-bottom:10px;">'
    +'<div style="margin-bottom:4px;">1. Did the hangout happen? '
    +'<button onclick="wrapupDidHappen(\''+p.id+'\',true)" style="padding:2px 8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:4px;cursor:pointer;font-size:11px;margin-left:4px;">Yes</button> '
    +'<button onclick="wrapupDidHappen(\''+p.id+'\',false)" style="padding:2px 8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:4px;cursor:pointer;font-size:11px;">No</button></div>'
    +'<div style="margin-bottom:4px;">2. Log hangout <button onclick="wrapupLogHangout(\''+p.id+'\')" style="padding:2px 8px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:4px;cursor:pointer;font-size:11px;margin-left:4px;">Log</button></div>'
    +'<div style="margin-bottom:4px;">3. Ask your question <button onclick="wrapupAskQuestion(\''+p.id+'\')" style="padding:2px 8px;background:#f43f5e;color:#fff;border:0;border-radius:4px;cursor:pointer;font-size:11px;margin-left:4px;">Ask</button></div>'
    +'<div style="margin-bottom:4px;color:rgba(255,255,255,.4);">4. Answer <name>\'s question <span style="font-size:10px;">(Appears when they ask)</span></div>'
    +'</div>'
    +'<div style="font-size:10px;color:rgba(255,255,255,.4);border-top:1px solid rgba(255,255,255,.08);padding-top:6px;">New hangout requests unlock after steps 3 and 4.</div>';
  card.innerHTML=html;
  window._wrapupPin=p;
  return card;
}

function collapseWrapupCard(pinId){
  try{
    _wrapupCollapsed[pinId]=true;
    var c=document.getElementById('wrapupCard-'+pinId);if(c)c.remove();
  }catch(e){}
}

function showWrapupPopup(p){
  try{
    var overlay=document.createElement('div');
    overlay.id='wrapupPopupOverlay';
    overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6);';
    var otherMembers=(p.members||[]).filter(function(m){return m.nick!==hookNick();});
    var otherName=otherMembers.length?otherMembers[0].nick:'someone';
    var place=p.title||p.location||'Hangout';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(244,63,94,.3);border-radius:16px;padding:24px;max-width:440px;width:90%;color:#fff;text-align:center;';
    card.innerHTML='<h3 style="margin:0 0 12px;color:#f43f5e;">Did '+place+' with '+otherName+' happen?</h3>'
      +'<div style="display:flex;gap:8px;justify-content:center;margin-top:16px;">'
      +'<button onclick="wrapupDidHappen(\''+p.id+'\',true);closeWrapupPopup();" style="padding:10px 20px;background:#f43f5e;color:#fff;border:0;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;">Yes, it did</button>'
      +'<button onclick="wrapupDidHappen(\''+p.id+'\',false);closeWrapupPopup();" style="padding:10px 20px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:13px;">No</button>'
      +'<button onclick="closeWrapupPopup();" style="padding:10px 20px;background:transparent;border:0;color:rgba(255,255,255,.5);cursor:pointer;font-size:13px;">Later</button>'
      +'</div>';
    overlay.appendChild(card);
    overlay.onclick=function(e){if(e.target===overlay)closeWrapupPopup();};
    document.body.appendChild(overlay);
    // Mark popup as seen
    if(window.EtieCloud&&window.EtieCloud.markPopupSeen){
      window.EtieCloud.markPopupSeen(p.id, function(){});
    }
  }catch(e){}
}

function closeWrapupPopup(){
  try{var o=document.getElementById('wrapupPopupOverlay');if(o)o.remove();}catch(e){}
}

function wrapupDidHappen(pinId, yes){
  try{
    var p=null;
    (allMapPins()||[]).forEach(function(x){if(x&&(x.id===pinId||x.cloudId===pinId))p=x;});
    if(!p)return;
    if(window.EtieCloud&&window.EtieCloud.confirmHangout){
      window.EtieCloud.confirmHangout(pinId, yes, function(ok){
        try{
          if(!ok){toast('Confirmation failed.');return;}
          if(!yes){
            // No response
            var overlay=document.createElement('div');
            overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6);';
            var card=document.createElement('div');
            card.style.cssText='background:#1a1428;border:1px solid rgba(255,60,60,.3);border-radius:16px;padding:24px;max-width:400px;width:90%;color:#fff;text-align:center;';
            card.innerHTML='<h3 style="margin:0 0 12px;color:#f87171;">Sorry it didn\'t work out</h3>'
              +'<p style="font-size:13px;color:rgba(255,255,255,.6);margin-bottom:16px;">No questions will be exchanged for this hangout.</p>'
              +'<div style="display:flex;gap:8px;justify-content:center;">'
              +'<button onclick="toast(\'Report submitted.\');this.parentElement.parentElement.parentElement.remove();" style="padding:8px 16px;background:rgba(255,60,60,.15);border:1px solid rgba(255,60,60,.3);color:#f87171;border-radius:8px;cursor:pointer;font-size:12px;">Report a problem</button>'
              +'<button onclick="this.parentElement.parentElement.parentElement.remove();" style="padding:8px 16px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:12px;">Close</button>'
              +'</div>';
            overlay.appendChild(card);
            document.body.appendChild(overlay);
            hideWrapupCards();
          }else{
            toast('Confirmed! Now log and ask your question.');
          }
        }catch(e){}
      });
    }
  }catch(e){}
}

function wrapupLogHangout(pinId){
  try{
    var p=null;
    (allMapPins()||[]).forEach(function(x){if(x&&(x.id===pinId||x.cloudId===pinId))p=x;});
    hideWrapupCards();
    if(p)openLogSheet(p.id);
  }catch(e){}
}

function wrapupAskQuestion(pinId){
  try{
    var p=null;
    (allMapPins()||[]).forEach(function(x){if(x&&(x.id===pinId||x.cloudId===pinId))p=x;});
    if(!p){p=window._wrapupPin;}
    if(!p)return;
    window._wrapupPin=p;
    // Show picker
    var others=(p.members||[]).filter(function(m){return m.nick!==hookNick()&&m.uid;});
    if(!others.length){toast('No one else to ask.');return;}
    var old=document.getElementById('askPickerOverlay');if(old)old.remove();
    var overlay=document.createElement('div');
    overlay.id='askPickerOverlay';
    overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:20px;max-width:400px;width:90%;color:#fff;';
    var html='<h3 style="margin:0 0 12px;color:#f43f5e;">Who do you want to ask first?</h3>';
    html+='<p style="font-size:12px;color:rgba(255,255,255,.5);margin-bottom:12px;">You need to ask everyone. Pick who to start with.</p>';
    others.forEach(function(m){
      html+='<button onclick="askPickedMember(\''+m.uid+'\',\''+m.nick+'\')" style="display:block;width:100%;padding:10px 14px;margin-bottom:6px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:13px;text-align:left;min-height:44px;">Ask '+(m.nick||'Someone')+'</button>';
    });
    html+='<button onclick="document.getElementById(\'askPickerOverlay\').remove()" style="margin-top:8px;padding:8px 16px;background:transparent;border:0;color:rgba(255,255,255,.5);cursor:pointer;font-size:12px;">Cancel</button>';
    card.innerHTML=html;
    overlay.appendChild(card);
    overlay.onclick=function(e){if(e.target===overlay)overlay.remove();};
    document.body.appendChild(overlay);
  }catch(e){}
}

function askPickedMember(uid, nick){
  try{
    var overlay=document.getElementById('askPickerOverlay');if(overlay)overlay.remove();
    var p=window._wrapupPin;
    if(!p)return;
    var myId=null;try{myId=myUid();}catch(e){}
    if(!myId)return;
    var askOverlay=document.createElement('div');
    askOverlay.id='askFormOverlay';
    askOverlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:20px;max-width:480px;width:90%;color:#fff;';
    card.innerHTML='<h3 style="margin:0 0 4px;color:#f43f5e;">Ask '+(nick||'them')+'</h3>'
      +'<p style="font-size:12px;color:rgba(255,255,255,.5);margin-bottom:12px;">Ask something you\'d genuinely want to know</p>'
      +'<textarea id="askFormText" maxlength="250" placeholder="Ask something you\'d genuinely want to know" style="width:100%;min-height:80px;padding:10px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.08);color:#fff;font-size:13px;resize:vertical;box-sizing:border-box;"></textarea>'
      +'<div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;">'
      +'<span id="askFormCount" style="font-size:11px;color:rgba(255,255,255,.4);">0 / 250</span>'
      +'<div style="display:flex;gap:8px;">'
      +'<button onclick="document.getElementById(\'askFormOverlay\').remove()" style="padding:8px 16px;background:transparent;border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:12px;">Cancel</button>'
      +'<button onclick="submitAskForm(\''+uid+'\',\''+nick+'\')" style="padding:8px 16px;background:#f43f5e;color:#fff;border:0;border-radius:8px;cursor:pointer;font-size:12px;font-weight:600;">Send question</button>'
      +'</div></div>';
    askOverlay.appendChild(card);
    askOverlay.onclick=function(e){if(e.target===askOverlay)askOverlay.remove();};
    document.body.appendChild(askOverlay);
    var ta=document.getElementById('askFormText');
    var cnt=document.getElementById('askFormCount');
    if(ta&&cnt){
      ta.oninput=function(){cnt.textContent=ta.value.length+' / 250';};
    }
    if(ta)setTimeout(function(){ta.focus();},100);
  }catch(e){}
}

function submitAskForm(uid, nick){
  try{
    var ta=document.getElementById('askFormText');
    if(!ta)return;
    var question=ta.value.trim().slice(0,250);
    if(question.length<1){toast('Question is required.');return;}
    var p=window._wrapupPin;
    if(!p)return;
    var myId=null;try{myId=myUid();}catch(e){}
    if(!myId)return;
    var endAt=validTs(p.hangoutEndAt)||validTs(p.expires_at)||new Date().toISOString();
    if(window.EtieCloud&&window.EtieCloud.createQuestion){
      window.EtieCloud.createQuestion(p.id, myId, uid, question, endAt, function(res){
        try{
          if(res&&res.ok){
            ETIE.questionBank=ETIE.questionBank||[];
            ETIE.questionBank.push({hangout_id:p.id, asker:myId, answerer:uid, answerer_nick:nick, question:question, asked_at:new Date().toISOString(), order:ETIE.questionBank.length+1});
            saveState();
            var overlay=document.getElementById('askFormOverlay');if(overlay)overlay.remove();
            toast('Question sent to '+(nick||'them')+'!');
            window._wrapupAskStep=1;
            checkWrapupCard();
          }else{
            toast('Failed: '+(res&&res.error||'unknown'));
          }
        }catch(e){}
      });
    }
  }catch(e){}
}

function checkQuestionGate(){
  try{
    if(!isSignedIn())return true;
    // Check if there's a pending wrap-up card
    var card=document.getElementById('wrapupCardsContainer');
    if(card&&card.children.length>0){
      // User has pending wrap-up — check if they've asked at least one question
      var p=window._wrapupPin;
      if(p){
        var myId=null;try{myId=myUid();}catch(e){}
        if(myId){
          // Check if user has asked for this hangout
          if(window.EtieCloud&&window.EtieCloud.fetchMyQuestions){
            // Sync check — if _wrapupAskStep is 0, they haven't asked
            if(window._wrapupAskStep===0)return false;
          }
        }
      }
    }
    return true;
  }catch(e){return true;}
}

// ===== Q3: Reveal and Archive =====
var _questionArchiveOpen=false;
var _hiddenExchanges={}; // question_id -> true (user hid this exchange)

function openQuestionArchive(){
  try{
    var old=document.getElementById('questionArchiveOverlay');if(old)old.remove();
    var overlay=document.createElement('div');
    overlay.id='questionArchiveOverlay';
    overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:20px;max-width:640px;width:90%;max-height:85vh;overflow-y:auto;color:#fff;';
    card.innerHTML='<h3 style="margin:0 0 16px;color:#f43f5e;">Question Exchanges</h3><div id="questionArchiveList"><div class="muted small">Loading...</div></div>'
      +'<button onclick="document.getElementById(\'questionArchiveOverlay\').remove()" style="margin-top:16px;padding:8px 16px;background:rgba(255,255,255,.08);color:#fff;border:0;border-radius:8px;cursor:pointer;font-size:12px;">Close</button>';
    overlay.appendChild(card);
    overlay.onclick=function(e){if(e.target===overlay)overlay.remove();};
    document.body.appendChild(overlay);
    loadQuestionArchive();
  }catch(e){}
}

function loadQuestionArchive(){
  try{
    var list=document.getElementById('questionArchiveList');
    if(!list)return;
    if(!window.EtieCloud||!window.EtieCloud.fetchMyQuestions){list.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchMyQuestions(function(questions){
      try{
        if(!questions||!questions.length){list.innerHTML='<div class="muted small">No question exchanges yet.</div>';return;}
        // Filter out hidden exchanges
        var visible=questions.filter(function(q){return !_hiddenExchanges[q.id];});
        if(!visible.length){list.innerHTML='<div class="muted small">All exchanges hidden.</div>';return;}
        // Group by person
        var myId=null;try{myId=myUid();}catch(e){}
        var byPerson={};
        visible.forEach(function(q){
          var other=q.asker_id===myId?q.answerer_id:q.asker_id;
          if(!byPerson[other])byPerson[other]=[];
          byPerson[other].push(q);
        });
        // Fetch display names
        var otherIds=Object.keys(byPerson);
        var renderArchive=function(nameMap){
          try{
            list.innerHTML='';
            otherIds.forEach(function(otherId){
              var personName=(nameMap&&nameMap[otherId])||otherId.substring(0,8)+'...';
              var header=document.createElement('div');
              header.style.cssText='font-size:14px;font-weight:700;color:#fff;margin-top:16px;margin-bottom:8px;padding-bottom:4px;border-bottom:1px solid rgba(255,255,255,.1);';
              header.textContent=personName;
              list.appendChild(header);
              byPerson[otherId].forEach(function(q){
                var row=document.createElement('div');
                row.style.cssText='padding:10px;background:rgba(255,255,255,.05);border-radius:8px;margin-bottom:8px;';
                var now=Date.now();
                var revealTime=q.reveal_at?new Date(q.reveal_at).getTime():0;
                var isRevealed=now>=revealTime;
                var state='';
                var stateColor='';
                if(q.status==='reported'){
                  state='Reported';stateColor='#f87171';
                }else if(!isRevealed){
                  if(q.answerer_id===myId&&q.status==='asked'){
                    state='Needs your answer';stateColor='#fbbf24';
                  }else{
                    state='Sealed';stateColor='#a78bfa';
                  }
                }else{
                  if(q.status==='asked'){
                    state='Your turn to ask';stateColor='#f43f5e';
                  }else if(q.status==='answered'){
                    state='Unlocked';stateColor='#4ade80';
                  }
                }
                var hrsLeft=Math.max(0,Math.ceil((revealTime-now)/3600000));
                row.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;">'
                  +'<div style="flex:1;min-width:0;">'
                  +'<div style="font-size:12px;color:#fff;margin-bottom:2px;">'+(q.question_text||'').substring(0,60)+(q.question_text&&q.question_text.length>60?'...':'')+'</div>'
                  +'<div style="font-size:11px;color:rgba(255,255,255,.5);">'+(q.status==='answered'?'Answered':'Asked')+'</div>'
                  +'</div>'
                  +'<div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">'
                  +'<span style="font-size:11px;color:'+stateColor+';font-weight:700;">'+state+'</span>'
                  +(state==='Sealed'?'<span style="font-size:10px;color:rgba(255,255,255,.5);">Unlocks in '+hrsLeft+'h</span>':'')
                  +'<button onclick="openRevealScreen(\''+q.id+'\')" style="padding:4px 10px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:4px;cursor:pointer;font-size:11px;">View</button>'
                  +'<button onclick="hideExchange(\''+q.id+'\')" style="padding:2px 6px;background:transparent;border:0;color:rgba(255,255,255,.4);cursor:pointer;font-size:11px;" title="Remove from view">Hide</button>'
                  +'</div>'
                  +'</div>';
                list.appendChild(row);
              });
            });
          }catch(e){}
        };
        if(window.EtieCloud&&window.EtieCloud.fetchDisplayNames&&otherIds.length){
          window.EtieCloud.fetchDisplayNames(otherIds, renderArchive);
        }else{
          renderArchive({});
        }
      }catch(e){list.innerHTML='<div class="muted small">Error loading.</div>';}
    });
  }catch(e){}
}

function readItBack(questionId){
  try{
    // Show the answerer's own version (they can always see their own)
    if(window.EtieCloud&&window.EtieCloud.fetchMyVersions){
      window.EtieCloud.fetchMyVersions(questionId, function(versions){
        try{
          var box=document.getElementById('revealContent');
          if(!box)return;
          if(!versions||!versions.length){box.innerHTML='<div class="muted small">No versions yet.</div>';return;}
          var latest=versions[0];
          box.innerHTML='<div style="margin-bottom:16px;">'
            +'<div style="font-size:14px;color:#22d3ee;font-weight:700;margin-bottom:8px;">Your answer (as they\'ll see it)</div>'
            +'<div style="font-size:15px;color:#fff;background:rgba(255,255,255,.05);padding:12px;border-radius:8px;">'+(latest.answer_text||'')+'</div>'
            +'<div style="font-size:11px;color:rgba(255,255,255,.4);margin-top:8px;">This is how your answer will appear after reveal. You can still edit until the reveal time.</div>'
            +'</div>';
        }catch(e){}
      });
    }
  }catch(e){}
}

function showAnswerHistory(questionId){
  try{
    // Track metadata: history was opened
    try{ETIE.questionMetrics=ETIE.questionMetrics||{};ETIE.questionMetrics[questionId]=ETIE.questionMetrics[questionId]||{};ETIE.questionMetrics[questionId].historyOpened=true;ETIE.questionMetrics[questionId].historyOpenedAt=new Date().toISOString();saveState();}catch(e){}
    if(!window.EtieCloud||!window.EtieCloud.fetchMyVersions){toast('Cloud not ready.');return;}
    window.EtieCloud.fetchMyVersions(questionId, function(versions){
      try{
        var box=document.getElementById('revealContent');
        if(!box)return;
        if(!versions||!versions.length){box.innerHTML='<div class="muted small">No versions yet.</div>';return;}
        var html='<div style="margin-bottom:16px;">'
          +'<div style="font-size:14px;color:#22d3ee;font-weight:700;margin-bottom:8px;">Your answer history ('+versions.length+' version'+(versions.length===1?'':'s')+')</div>';
        versions.forEach(function(v,i){
          html+='<div style="background:rgba(255,255,255,.05);padding:10px;border-radius:8px;margin-bottom:6px;">'
            +'<div style="font-size:10px;color:rgba(255,255,255,.4);margin-bottom:4px;">Version '+(versions.length-i)+' \u00b7 '+new Date(v.created_at).toLocaleString()+'</div>'
            +'<div style="font-size:13px;color:#fff;">'+(v.answer_text||'')+'</div>'
            +'</div>';
        });
        html+='</div>';
        box.innerHTML=html;
      }catch(e){}
    });
  }catch(e){}
}

function hideExchange(questionId){
  try{
    _hiddenExchanges[questionId]=true;
    loadQuestionArchive();
    toast('Exchange hidden.');
  }catch(e){}
}

function openRevealScreen(questionId){
  try{
    var old=document.getElementById('revealOverlay');if(old)old.remove();
    var overlay=document.createElement('div');
    overlay.id='revealOverlay';
    overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:20px;max-width:520px;width:90%;max-height:85vh;overflow-y:auto;color:#fff;';
    card.innerHTML='<div id="revealContent"><div class="muted small">Loading...</div></div>'
      +'<button onclick="document.getElementById(\'revealOverlay\').remove()" style="margin-top:16px;padding:8px 16px;background:rgba(255,255,255,.08);color:#fff;border:0;border-radius:8px;cursor:pointer;font-size:12px;">Close</button>';
    overlay.appendChild(card);
    overlay.onclick=function(e){if(e.target===overlay)overlay.remove();};
    document.body.appendChild(overlay);
    loadRevealContent(questionId);
  }catch(e){}
}

function loadRevealContent(questionId){
  try{
    var box=document.getElementById('revealContent');
    if(!box)return;
    if(!window.EtieCloud||!window.EtieCloud.getLatestAnswer){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.getLatestAnswer(questionId, function(res){
      try{
        if(!res||!res.ok){
          if(res&&res.error==='sealed'){
            var hrs=Math.max(0,Math.ceil((new Date(res.reveal_at).getTime()-Date.now())/3600000));
            box.innerHTML='<div style="text-align:center;padding:20px;">'
              +'<div style="font-size:16px;color:#a78bfa;margin-bottom:8px;">Answered. Unlocks in '+hrs+'h.</div>'
              +'<div style="font-size:12px;color:rgba(255,255,255,.5);margin-bottom:12px;">The answer is sealed until the reveal time.</div>'
              +'<div style="font-size:10px;color:rgba(255,255,255,.3);margin-top:8px;margin-bottom:12px;">We track edit counts and timing for quality. Never your words.</div>'
              +'<button onclick="readItBack(\''+questionId+'\')" style="padding:8px 16px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:12px;margin-right:8px;">Read it back as they\'ll see it</button>'
              +'<button onclick="showAnswerHistory(\''+questionId+'\')" style="padding:8px 16px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:12px;">Your history</button>'
              +'</div>';
          }else{
            box.innerHTML='<div class="muted small">Cannot load: '+(res&&res.error||'unknown')+'</div>';
          }
          return;
        }
        // Revealed — show answer
        box.innerHTML='<div style="margin-bottom:16px;">'
          +'<div style="font-size:14px;color:#f43f5e;font-weight:700;margin-bottom:8px;">Question</div>'
          +'<div style="font-size:15px;color:#fff;margin-bottom:16px;">'+(res.question_text||'(question not shown)')+'</div>'
          +'<div style="font-size:14px;color:#22d3ee;font-weight:700;margin-bottom:8px;">Answer</div>'
          +'<div style="font-size:15px;color:#fff;background:rgba(255,255,255,.05);padding:12px;border-radius:8px;">'+(res.answer_text||'(no answer yet)')+'</div>'
          +'</div>'
          +'<div style="margin-top:12px;"><button onclick="reportQuestionPrompt(\''+questionId+'\')" style="padding:6px 12px;background:rgba(255,60,60,.1);border:1px solid rgba(255,60,60,.2);color:#f87171;border-radius:6px;cursor:pointer;font-size:12px;">🚩 Report question</button></div>';
      }catch(e){box.innerHTML='<div class="muted small">Error loading reveal.</div>';}
    });
  }catch(e){}
}

// Report a question (Q4 stub — will be expanded in Q4)
function reportQuestionPrompt(questionId){
  try{
    if(!confirm('Report this question? It will be removed from your obligations and flagged for admin review.'))return;
    if(window.EtieCloud&&window.EtieCloud.reportQuestion){
      window.EtieCloud.reportQuestion(questionId, function(ok){
        try{
          if(ok){toast('Question reported.');loadQuestionArchive();}
          else{toast('Report failed.');}
        }catch(e){}
      });
    }
  }catch(e){}
}

function openMemorySpotCard(spot){
  try{
    if(!spot||!spot.photos||!spot.photos.length)return;
    // Remove any existing overlay
    var old=document.getElementById('memGroupOverlay');if(old)old.remove();
    var old2=document.getElementById('memSingleOverlay');if(old2)old2.remove();
    window._openMemorySpot=spot;
    window._memGroupIndex=0;

    // Count unique people
    var peopleSet={};
    spot.photos.forEach(function(p){if(p.owner)peopleSet[p.owner]=1;});
    var peopleCount=Object.keys(peopleSet).length;

    // Create overlay
    var overlay=document.createElement('div');
    overlay.id='memGroupOverlay';
    overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:9999999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:20px;max-width:560px;width:90%;max-height:85vh;display:flex;flex-direction:column;color:#fff;overflow:hidden;';
    // Header
    var header=document.createElement('div');
    header.style.cssText='display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;flex-shrink:0;';
    var headerLeft=document.createElement('div');
    var label=document.createElement('div');
    label.style.cssText='font-size:10px;text-transform:uppercase;letter-spacing:.15em;color:rgba(255,255,255,.6);font-weight:800;margin-bottom:4px;';
    label.textContent='MEMORIES HERE';
    headerLeft.appendChild(label);
    var title=document.createElement('div');
    title.style.cssText='font-family:var(--font-logo, Syne),sans-serif;font-size:20px;font-weight:800;color:#fff;margin-bottom:2px;';
    title.textContent=spot.name||'Hangout Memory';
    headerLeft.appendChild(title);
    var sub=document.createElement('div');
    sub.style.cssText='font-size:12px;color:rgba(255,255,255,.6);';
    sub.textContent=spot.photos.length+' memor'+(spot.photos.length===1?'y':'ies')+' \u00b7 '+peopleCount+' '+(peopleCount===1?'person':'people');
    headerLeft.appendChild(sub);
    header.appendChild(headerLeft);
    var closeBtn=document.createElement('button');
    closeBtn.setAttribute('aria-label','Close');
    closeBtn.style.cssText='padding:8px 12px;min-height:44px;min-width:44px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:16px;flex-shrink:0;';
    closeBtn.textContent='\u2715';
    closeBtn.onclick=function(){overlay.remove();};
    header.appendChild(closeBtn);
    card.appendChild(header);

    // Grid container (scrollable)
    var gridWrap=document.createElement('div');
    gridWrap.style.cssText='flex:1;overflow-y:auto;min-height:0;';

    // Date sections only if >6 memories
    var useSections = spot.photos.length > 6;

    // Sort photos newest first
    var photos = spot.photos.slice().sort(function(a,b){
      var ta=a.timestamp?new Date(a.timestamp).getTime():0;
      var tb=b.timestamp?new Date(b.timestamp).getTime():0;
      return tb-ta;
    });

    // Group by date section if needed
    function dateSection(ts){
      var now=new Date();
      var d=new Date(ts);
      var today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
      var weekAgo=new Date(today.getTime()-7*86400000);
      if(d>=today) return 'Tonight';
      if(d>=weekAgo) return 'This week';
      return 'Earlier';
    }

    if(useSections){
      var sections={};
      var sectionOrder=[];
      photos.forEach(function(p,i){
        var sec=dateSection(p.timestamp||new Date().toISOString());
        if(!sections[sec]){sections[sec]=[];sectionOrder.push(sec);}
        sections[sec].push({photo:p,idx:i});
      });
      sectionOrder.forEach(function(sec){
        var h=document.createElement('div');
        h.style.cssText='font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:rgba(255,255,255,.6);font-weight:700;margin:12px 0 6px;';
        h.textContent=sec;
        gridWrap.appendChild(h);
        var grid=document.createElement('div');
        grid.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:8px;';
        sections[sec].forEach(function(item){grid.appendChild(makeTile(item.photo, item.idx, spot));});
        gridWrap.appendChild(grid);
      });
    } else {
      var grid=document.createElement('div');
      grid.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:8px;';
      photos.forEach(function(p,i){grid.appendChild(makeTile(p, i, spot));});
      gridWrap.appendChild(grid);
    }

    card.appendChild(gridWrap);

    // Add a memory here button
    var addBtn=document.createElement('button');
    addBtn.style.cssText='margin-top:12px;padding:10px 16px;background:#f43f5e;color:#fff;border:0;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;flex-shrink:0;min-height:44px;';
    addBtn.textContent='Add a memory here';
    addBtn.onclick=function(){
      overlay.remove();
      try{openLogSheet(null,{lat:spot.coords.lat,lng:spot.coords.lng,label:spot.name});}catch(e){}
    };
    card.appendChild(addBtn);

    overlay.appendChild(card);
    overlay.onclick=function(e){if(e.target===overlay)overlay.remove();};

    document.body.appendChild(overlay);
    window._openMemorySpot=spot;
    window._memSingleIdx=0;

    // Tagging happens in single memory view only

    // Esc to close
    var escHandler=function(e){if(e.key==='Escape'){overlay.remove();document.removeEventListener('keydown',escHandler);}};
    document.addEventListener('keydown',escHandler);

    // Store for single view navigation
    window._memGroupPhotos=photos;
  }catch(e){console.error('openMemorySpotCard error:',e);}
}
function cancelPendingTag(memoryId, taggedUserId){
  try{
    if(!confirm('Cancel this pending tag?'))return;
    if(window.EtieCloud&&window.EtieCloud.cancelTag){
      window.EtieCloud.cancelTag(memoryId, taggedUserId, function(ok){
        try{
          if(ok){toast('Tag cancelled.');loadMemTagSection(window._openMemorySpot, window._memSingleIdx||0);}
          else{toast('Cancel failed. (Needs cancel_tag RPC in Supabase)');}
        }catch(e){}
      });
    }else{
      toast('Cancel not available.');
    }
  }catch(e){}
}

function makeTile(photo, idx, spot){
  var tile=document.createElement('div');
  tile.style.cssText='position:relative;border-radius:10px;overflow:hidden;cursor:pointer;aspect-ratio:3/4;background:#0b0b0e;';
  tile.onclick=function(){openMemorySingleView(idx, spot);};

  var img=document.createElement('img');
  img.src=photo.url;
  img.loading='lazy';
  img.alt='';
  img.style.cssText='width:100%;height:100%;object-fit:cover;display:block;';
  img.onerror=function(){try{img.remove();var fb=document.createElement('div');fb.style.cssText='position:absolute;inset:0;display:flex;flex-direction:column;gap:8px;align-items:center;justify-content:center;color:rgba(255,255,255,.55);font-size:12px;padding:12px;text-align:center;';fb.innerHTML='\u003csvg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"\u003e\u003crect x="3" y="7" width="18" height="13" rx="2"/\u003e\u003ccircle cx="12" cy="13" r="3.5"/\u003e\u003cpath d="M8 7l1.5-2.5h5L16 7"/\u003e\u003c/svg\u003e\u003cspan\u003ePhoto unavailable\u003c/span\u003e';tile.insertBefore(fb,img);}catch(e){}};
  tile.appendChild(img);

  var sealedPending=sealedPendingFor(photo);
  var ts=photo.timestamp||new Date().toISOString();
  var d=new Date(ts);
  if(sealedPending){
    img.style.visibility='hidden';
    var can=document.createElement('div');
    can.style.cssText='position:absolute;inset:0;z-index:2;';
    can.innerHTML=canisterMarkup(photo.unlocksAt,false);
    tile.appendChild(can);
  }

  if(!sealedPending){
    // On-photo date stamp: same orange monospace on every photo in the app
    var months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var dateStr=d.getDate()+' '+months[d.getMonth()]+' \u2019'+String(d.getFullYear()).slice(2);
    var stamp=document.createElement('div');
    stamp.className='film-date-stamp';
    stamp.textContent=dateStr;
    tile.appendChild(stamp);

    // Time stamp chip (owner only, short label on small surfaces)
    try{
      if(photo.ownerId&&photo.ownerId===myUid()){
        var info=stampInfoFor(photo.timestamp,photo.takenAtSource,photo.takenAtOffset,photo.stampId);
        if(info){
          var chip=document.createElement('div');
          chip.style.cssText='position:absolute;left:6px;top:6px;max-width:52%;';
          chip.innerHTML=stampPillHtml(info,false);
          tile.appendChild(chip);
          tile.classList.add('tile-has-chip');
        }
      }
    }catch(e){}
  }

  // Bottom gradient with caption + avatar + name/time
  var bottom=document.createElement('div');
  bottom.style.cssText='position:absolute;bottom:0;left:0;right:0;padding:8px;background:linear-gradient(transparent,rgba(0,0,0,.85));';
  if(photo.caption){
    var cap=document.createElement('div');
    cap.style.cssText='font-size:12px;font-weight:700;color:#fff;margin-bottom:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    cap.textContent=photo.caption;
    bottom.appendChild(cap);
  }
  var metaRow=document.createElement('div');
  metaRow.style.cssText='display:flex;align-items:center;gap:4px;';
  var avatar=document.createElement('div');
  avatar.style.cssText='width:16px;height:16px;border-radius:50%;background:rgba(255,255,255,.2);display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;color:#fff;flex-shrink:0;';
  avatar.textContent=(photo.owner||'?').charAt(0).toUpperCase();
  metaRow.appendChild(avatar);
  var metaText=document.createElement('div');
  metaText.style.cssText='font-size:10px;color:rgba(255,255,255,.7);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  var dayNames=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  var timeStr=dayNames[d.getDay()]+' '+d.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  metaText.textContent=(photo.owner||'Someone')+' \u00b7 '+timeStr;
  metaRow.appendChild(metaText);
  bottom.appendChild(metaRow);
  tile.appendChild(bottom);

  return tile;
}

function openMemorySingleView(idx, spot){
  try{
    var photos=window._memGroupPhotos||spot.photos;
    if(!photos||!photos.length)return;
    if(idx<0)idx=0;
    if(idx>=photos.length)idx=photos.length-1;
    window._memSingleIdx=idx;
    window._memSingleSpot=spot;
    var photo=photos[idx];
    if(sealedPendingFor(photo)){openSealedMemoryView(photo,spot);return;}

    var old=document.getElementById('memSingleOverlay');if(old)old.remove();
    var overlay=document.createElement('div');
    overlay.id='memSingleOverlay';
    overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:9999999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:20px;max-width:640px;width:90%;max-height:85vh;overflow-y:auto;color:#fff;';
    // Unified glassmorphic toolbar
    var nav=document.createElement('div');
    nav.style.cssText='display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;padding:8px 12px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:12px;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);flex-shrink:0;position:sticky;top:0;z-index:1;';
    var backBtn=document.createElement('button');
    backBtn.setAttribute('aria-label','Back to group');
    backBtn.style.cssText='padding:6px 12px;min-height:40px;background:transparent;border:0;color:#fff;cursor:pointer;font-size:13px;border-radius:6px;';
    backBtn.textContent='\u2190 Back';
    backBtn.onclick=function(){overlay.remove();};
    nav.appendChild(backBtn);
    var counter=document.createElement('div');
    counter.style.cssText='font-size:13px;color:rgba(255,255,255,.6);font-weight:600;';
    counter.textContent=(idx+1)+' of '+photos.length;
    nav.appendChild(counter);
    var navBtns=document.createElement('div');
    navBtns.style.cssText='display:flex;gap:4px;';
    var prevBtn=document.createElement('button');
    prevBtn.setAttribute('aria-label','Previous memory');
    prevBtn.style.cssText='padding:6px 10px;min-height:40px;min-width:40px;background:transparent;border:0;color:#fff;border-radius:6px;cursor:pointer;font-size:16px;';
    prevBtn.textContent='\u2190';
    prevBtn.disabled=idx===0;
    prevBtn.onclick=function(){if(idx>0)openMemorySingleView(idx-1,spot);};
    navBtns.appendChild(prevBtn);
    var nextBtn=document.createElement('button');
    nextBtn.setAttribute('aria-label','Next memory');
    nextBtn.style.cssText='padding:6px 10px;min-height:40px;min-width:40px;background:transparent;border:0;color:#fff;border-radius:6px;cursor:pointer;font-size:16px;';
    nextBtn.textContent='\u2192';
    nextBtn.disabled=idx===photos.length-1;
    nextBtn.onclick=function(){if(idx<photos.length-1)openMemorySingleView(idx+1,spot);};
    navBtns.appendChild(nextBtn);
    nav.appendChild(navBtns);
    card.appendChild(nav);

    // Content: photo left, details right
    var content=document.createElement('div');
    content.style.cssText='display:flex;gap:16px;flex-wrap:wrap;';
    var photoDiv=document.createElement('div');
    photoDiv.style.cssText='flex:1;min-width:200px;';
    var img=document.createElement('img');
    img.src=photo.url;
    img.style.cssText='width:100%;border-radius:12px;object-fit:cover;';
    photoDiv.appendChild(img);
    if(sealedReadyFor(photo)){
      var readyPill=document.createElement('div');
      readyPill.style.marginTop='8px';
      readyPill.innerHTML='<span class="stamp-pill stamp-pill--4" role="note">Ready to develop</span>';
      photoDiv.appendChild(readyPill);
      attachHoldReveal(photoDiv);
    }
    content.appendChild(photoDiv);

    var details=document.createElement('div');
    details.style.cssText='flex:1;min-width:200px;display:flex;flex-direction:column;gap:8px;';
    // Avatar + author
    var authorRow=document.createElement('div');
    authorRow.style.cssText='display:flex;align-items:center;gap:8px;';
    var av=document.createElement('div');
    av.style.cssText='width:32px;height:32px;border-radius:50%;background:rgba(255,255,255,.2);display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:#fff;';
    av.textContent=(photo.owner||'?').charAt(0).toUpperCase();
    authorRow.appendChild(av);
    var authorName=document.createElement('strong');
    authorName.style.cssText='font-size:15px;color:#fff;';
    authorName.textContent=photo.owner||'Someone';
    authorRow.appendChild(authorName);
    details.appendChild(authorRow);

    // Full date and time
    var ts=photo.timestamp||new Date().toISOString();
    var d=new Date(ts);
    var fullDate=document.createElement('div');
    fullDate.style.cssText='font-size:13px;color:rgba(255,255,255,.6);';
    fullDate.textContent=d.toLocaleString(undefined,{weekday:'long',year:'numeric',month:'long',day:'numeric',hour:'numeric',minute:'2-digit'});
    details.appendChild(fullDate);

    // Time stamp (full label on the memory card, owner only)
    try{
      if(photo.ownerId&&photo.ownerId===myUid()){
        var sinfo=stampInfoFor(photo.timestamp,photo.takenAtSource,photo.takenAtOffset,photo.stampId);
        if(sinfo){var sp=document.createElement('div');sp.innerHTML=stampPillHtml(sinfo,true);details.appendChild(sp);}
      }
    }catch(e){}

    // Caption in Syne (with class for edit mode)
    if(photo.caption){
      var caption=document.createElement('div');
      caption.className='mem-caption-display';
      caption.style.cssText='font-family:var(--font-logo, Syne),sans-serif;font-size:16px;font-weight:700;color:#fff;margin-top:4px;';
      caption.textContent=photo.caption;
      details.appendChild(caption);
    }else{
      var caption=document.createElement('div');
      caption.className='mem-caption-display';
      caption.style.cssText='font-family:var(--font-logo, Syne),sans-serif;font-size:16px;font-weight:700;color:rgba(255,255,255,.3);margin-top:4px;';
      caption.textContent='(no caption)';
      details.appendChild(caption);
    }

    // Place name muted
    var place=document.createElement('div');
    place.style.cssText='font-size:12px;color:rgba(255,255,255,.4);';
    place.textContent=spot.name||'';
    details.appendChild(place);

    // Note to future you: only readable after the film develops (RLS)
    if(sealedReadyFor(photo)&&window.EtieCloud&&window.EtieCloud.fetchFutureNote){
      window.EtieCloud.fetchFutureNote(photo.logId,function(note){
        try{
          if(!note)return;
          var nb=document.createElement('div');
          nb.style.cssText='margin-top:8px;padding:10px 12px;border-radius:10px;background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.25);color:#FBBF24;font-size:12px;';
          nb.textContent='Note to future you: '+note;
          details.appendChild(nb);
        }catch(e){}
      });
    }

    // With: chips (if tag data exists)
    if(window.EtieCloud&&window.EtieCloud.fetchMemoryTags){
      window.EtieCloud.fetchMemoryTags(photo.logId, function(tags){
        try{
          if(!tags||!tags.length)return;
          var approved=tags.filter(function(t){return t.status==='approved';});
          if(!approved.length)return;
          var withLabel=document.createElement('div');
          withLabel.style.cssText='font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:rgba(255,255,255,.6);font-weight:700;margin-top:4px;';
          withLabel.textContent='With:';
          details.appendChild(withLabel);
          var chips=document.createElement('div');
          chips.style.cssText='display:flex;flex-wrap:wrap;gap:4px;margin-top:2px;';
          // Fetch names for tagged users
          var taggedIds=approved.map(function(t){return t.tagged_user_id;}).filter(Boolean);
          var renderChips=function(nameMap){
            try{
              approved.forEach(function(t){
                var chip=document.createElement('span');
                chip.style.cssText='padding:4px 8px;border-radius:999px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;font-size:11px;';
                var name=(nameMap&&nameMap[t.tagged_user_id])||t.tagged_user_id.substring(0,8)+'\u2026';
                chip.textContent=name;
                chips.appendChild(chip);
              });
            }catch(e){}
          };
          if(window.EtieCloud&&window.EtieCloud.fetchDisplayNames&&taggedIds.length){
            window.EtieCloud.fetchDisplayNames(taggedIds, renderChips);
          }else{
            renderChips({});
          }
          details.appendChild(chips);
        }catch(e){}
      });
    }

    // Message privately (owner + approved tagged)
    var myId=null;try{myId=myUid();}catch(e){}
    var isOwner = myId && photo.ownerId && myId===photo.ownerId;
    var showMsg = isOwner;
    // Check if current user is an approved tagged person
    if(!isOwner && myId && window.EtieCloud&&window.EtieCloud.fetchMemoryTags){
      window.EtieCloud.fetchMemoryTags(photo.logId, function(tags){
        try{
          if(!tags||!tags.length)return;
          var approved=tags.some(function(tg){return tg.tagged_user_id===myId && tg.status==='approved';});
          if(approved){
            // Add message button
            var msgBtn=document.createElement('button');
            msgBtn.style.cssText='margin-top:8px;padding:8px 16px;background:rgba(34,211,238,.15);border:1px solid rgba(34,211,238,.3);color:#22d3ee;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;min-height:44px;';
            msgBtn.textContent='\ud83d\udcac Message privately';
            msgBtn.onclick=function(){overlay.remove();openDirectChatFromMemory(photo.logId, photo.owner);};
            details.appendChild(msgBtn);
          }
        }catch(e){}
      });
    }
    if(showMsg){
      var msgBtn=document.createElement('button');
      msgBtn.style.cssText='margin-top:8px;padding:8px 16px;background:rgba(34,211,238,.15);border:1px solid rgba(34,211,238,.3);color:#22d3ee;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;min-height:44px;';
      msgBtn.textContent='\ud83d\udcac Message privately';
      msgBtn.onclick=function(){overlay.remove();openDirectChatFromMemory(photo.logId, photo.owner);};
      details.appendChild(msgBtn);
    }

    // Edit + Delete (author only)
    var myId2=null;try{myId2=myUid();}catch(e){}
    var isAuthor = myId2 && photo.ownerId && myId2===photo.ownerId;
    if(isAuthor){
      var actionRow=document.createElement('div');
      actionRow.style.cssText='display:flex;gap:8px;margin-top:12px;';
      // Edit button
      var editBtn=document.createElement('button');
      editBtn.style.cssText='padding:8px 14px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:12px;min-height:40px;';
      editBtn.textContent='\u270f\ufe0f Edit';
      editBtn.setAttribute('aria-label','Edit memory');
      editBtn.onclick=function(){
        // Toggle edit mode for caption
        var captionEl=details.querySelector('.mem-caption-edit');
        if(captionEl){
          // Save
          var newCaption=captionEl.value.trim().slice(0,120);
          photo.caption=newCaption;
          // Update in state
          if(window._openMemorySpot){
            var spot=window._openMemorySpot;
            spot.photos.forEach(function(p){if(p.logId===photo.logId)p.caption=newCaption;});
          }
          // Update in DB
          if(photo.logId && window.EtieCloud&&window.EtieCloud.updateHangoutLog){
            window.EtieCloud.updateHangoutLog(photo.logId, {title:newCaption});
          }
          toast('Caption updated.');
          overlay.remove();
          openMemorySingleView(idx, spot);
        }else{
          // Enter edit mode
          var capDiv=details.querySelector('.mem-caption-display');
          if(capDiv){
            var input=document.createElement('textarea');
            input.className='mem-caption-edit';
            input.value=photo.caption||'';
            input.style.cssText='width:100%;min-height:60px;padding:8px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.08);color:#fff;font-size:13px;resize:vertical;box-sizing:border-box;';
            capDiv.parentNode.replaceChild(input, capDiv);
            editBtn.textContent='\ud83d\udcbe Save';
          }
        }
      };
      actionRow.appendChild(editBtn);
      // Delete button
      var delBtn=document.createElement('button');
      delBtn.style.cssText='padding:8px 14px;background:rgba(255,60,60,.1);border:1px solid rgba(255,60,60,.2);color:#f87171;border-radius:8px;cursor:pointer;font-size:12px;min-height:40px;';
      delBtn.textContent='\ud83d\uddd1 Delete';
      delBtn.setAttribute('aria-label','Delete memory');
      delBtn.onclick=function(){
        if(!confirm('Are you sure you want to permanently delete this memory?'))return;
        deleteMemoryPhoto(photo, spot, idx, photos.length);
        overlay.remove();
      };
      actionRow.appendChild(delBtn);
      details.appendChild(actionRow);
    }

    content.appendChild(details);
    card.appendChild(content);

    // Tag section (available to all, RPC enforces owner-only)
    var tagSec=document.createElement('div');
    tagSec.id='memTagSection';
    tagSec.style.cssText='margin-top:16px;padding-top:12px;border-top:1px solid rgba(255,255,255,.1);';
    card.appendChild(tagSec);

    overlay.appendChild(card);
    overlay.onclick=function(e){if(e.target===overlay)overlay.remove();};
    document.body.appendChild(overlay);
    // Load tag section AFTER overlay is in DOM
    try{loadMemTagSection(spot, idx);}catch(e){console.error('tag section load error:',e);}



    // Keyboard navigation
    var keyHandler=function(e){
      if(e.key==='ArrowLeft'&&idx>0){overlay.remove();openMemorySingleView(idx-1,spot);}
      if(e.key==='ArrowRight'&&idx<photos.length-1){overlay.remove();openMemorySingleView(idx+1,spot);}
      if(e.key==='Escape'){overlay.remove();document.removeEventListener('keydown',keyHandler);}
    };
    document.addEventListener('keydown',keyHandler);

    // Store photos for navigation
    window._memGroupPhotos=photos;
  }catch(e){console.error('openMemorySingleView error:',e);}
}

function loadMemTagSection(spot, photoIdx){
  try{
    var section=document.getElementById('memTagSection');
    if(!section){console.log('loadMemTagSection: section not found');return;}
    // Use the sorted photos array if available
    var photos=window._memGroupPhotos||(spot&&spot.photos)||[];
    if(!photos||!photos.length){console.log('loadMemTagSection: no photos');return;}
    if(photoIdx==null)photoIdx=0;
    if(photoIdx>=photos.length)photoIdx=0;
    // Use the specific photo's logId as the memory ID for tagging
    var memoryId=photos[photoIdx].logId;
    console.log('loadMemTagSection: memoryId=',memoryId,'photoIdx=',photoIdx);
    if(!memoryId){section.innerHTML='<div style="font-size:12px;color:rgba(255,255,255,.4);">Tagging requires cloud sync. (No memory ID)</div>';return;}
    // Check if signed in
    var myId=null;try{myId=myUid();}catch(e){}
    if(!myId){section.innerHTML='<div style="font-size:12px;color:rgba(255,255,255,.4);">Sign in to tag people.</div>';return;}
    // Check DB readiness
    if(!window.EtieCloud||!window.EtieCloud.tagUser){
      section.innerHTML='<div style="font-size:12px;color:rgba(255,60,60,.8);">Tagging unavailable (cloud not ready).</div>';return;
    }
    // Check if current user is the owner
    var myId=null;try{myId=myUid();}catch(e){}
    // We'll show tag UI for the owner. For simplicity, show for all (owner check via RPC).
    section.innerHTML='<div style="font-size:13px;font-weight:700;color:#fff;margin-bottom:8px;">Tag people in this memory</div>'
      +'<div style="font-size:11px;color:rgba(255,255,255,.4);margin-bottom:8px;">Memory: '+(photos[photoIdx].caption||'Untitled')+'</div>'
      +'<div id="memTagConnections" style="margin-bottom:8px;"></div>'
      +'<div style="display:flex;gap:8px;margin-bottom:8px;">'
      +'<div style="position:relative;flex:1;">'
      +'<input id="memTagInput" placeholder="Or type a name" style="width:100%;padding:8px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.08);color:#fff;font-size:13px;box-sizing:border-box;" oninput="suggestTagUsers(this.value,\''+memoryId+'\')">'
      +'<div id="memTagSuggestions" style="position:absolute;top:100%;left:0;right:0;background:rgba(20,16,28,.98);border:1px solid rgba(255,255,255,.16);border-radius:8px;margin-top:2px;max-height:160px;overflow-y:auto;z-index:10;display:none;"></div>'
      +'</div>'
      +'<button onclick="submitMemTag(\''+memoryId+'\')" style="padding:8px 14px;min-height:44px;background:#f43f5e;color:#fff;border:0;border-radius:8px;cursor:pointer;font-size:13px;">Tag</button>'
      +'</div>'
      +'<div id="memTagStatus" style="font-size:12px;color:rgba(255,255,255,.6);"></div>'
      +'<div id="memTagList" style="margin-top:8px;"></div>';
    // Load existing tags
    if(window.EtieCloud&&window.EtieCloud.fetchMemoryTags){
      window.EtieCloud.fetchMemoryTags(memoryId, function(tags){
        try{
          var list=document.getElementById('memTagList');
          if(!list)return;
          if(!tags||!tags.length){list.innerHTML='<div style="font-size:11px;color:rgba(255,255,255,.3);">No tagged friends on this photo.</div>';return;}
          // Fetch display names for tagged users
          var userIds=tags.map(function(t){return t.tagged_user_id;}).filter(Boolean);
          var renderTags=function(nameMap){
            try{
              list.innerHTML=tags.map(function(t){
                var status=t.status==='approved'?'on their map':t.status==='pending'?'pending':'sat this one out';
                var color=t.status==='approved'?'#4ade80':t.status==='pending'?'#fbbf24':'#f87171';
                var name=(nameMap&&nameMap[t.tagged_user_id])||t.tagged_user_id.substring(0,8)+'…';
                var cancelBtn=t.status==='pending'
                  ? ' <button onclick="cancelPendingTag(\''+memoryId+'\',\''+t.tagged_user_id+'\')" style="margin-left:6px;padding:4px 8px;min-height:32px;background:rgba(255,60,60,.15);border:1px solid rgba(255,60,60,.3);color:#f87171;border-radius:3px;cursor:pointer;font-size:10px;" title="Cancel tag" aria-label="Cancel tag">\u2715</button>'
                  : '';
                return '<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06);">'
                  +'<span style="font-size:13px;color:#fff;">'+name+cancelBtn+'</span>'
                  +'<span style="font-size:11px;color:'+color+';">'+status+'</span>'
                  +'</div>';
              }).join('');
            }catch(e){}
          };
          if(window.EtieCloud&&window.EtieCloud.fetchDisplayNames){
            window.EtieCloud.fetchDisplayNames(userIds, renderTags);
          }else{
            renderTags({});
          }
        }catch(e){}
      });
    }
    // Load connections as clickable tag buttons
    if(window.EtieCloud&&window.EtieCloud.fetchConnections){
      window.EtieCloud.fetchConnections(function(conns){
        try{
          if(!conns||!conns.length){
            var connBox=document.getElementById('memTagConnections');
            if(connBox){
              var hint=document.createElement('div');
              hint.style.cssText='font-size:11px;color:rgba(255,255,255,.4);margin-bottom:4px;';
              hint.textContent='No tagged friends on this photo.';
              connBox.appendChild(hint);
            }
            return;
          }
          var connBox=document.getElementById('memTagConnections');
          if(!connBox)return;
          var label=document.createElement('div');
          label.style.cssText='font-size:11px;color:rgba(255,255,255,.4);margin-bottom:4px;';
          label.textContent='Your connections (tap to tag):';
          connBox.appendChild(label);
          var btnRow=document.createElement('div');
          btnRow.style.cssText='display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;';
          // Fetch display names for connections
          var connIds=conns.map(function(c){return c.user_id;}).filter(Boolean);
          var renderConnButtons=function(nameMap){
            try{
              conns.forEach(function(c){
                try{
                  var name=(nameMap&&nameMap[c.user_id])||c.user_id.substring(0,8)+'...';
                  var btn=document.createElement('button');
                  btn.style.cssText='padding:6px 12px;min-height:36px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:6px;cursor:pointer;font-size:12px;';
                  btn.textContent=name;
                  btn.onclick=function(){
                    if(status)status.textContent='Tagging '+name+'...';
                    if(window.EtieCloud&&window.EtieCloud.tagUser){
                      window.EtieCloud.tagUser(memoryId, c.user_id, function(res){
                        try{
                          console.log('tagUser (conn) result:', JSON.stringify(res));
                          if(res&&res.ok){
                            if(status)status.textContent='Tagged '+name+'! They\'ll see an invite.';
                            loadMemTagSection(window._openMemorySpot, window._memSingleIdx||0);
                          }else if(res&&res.error==='cooldown'){
                            var hrs=Math.ceil(res.hours_remaining||72);
                            if(status)status.textContent='You can tag '+name+' again in '+hrs+' hours.';
                          }else if(res&&res.error==='not owner'){
                            if(status)status.textContent='Only the memory owner can tag people.';
                          }else{
                            if(status)status.textContent='Tag failed: '+(res&&res.error||'unknown')+'. (Check M2 SQL)';
                          }
                        }catch(e){console.error('tagUser conn callback error:',e);}
                      });
                    }
                  };
                  btnRow.appendChild(btn);
                }catch(e){}
              });
              connBox.appendChild(btnRow);
            }catch(e){}
          };
          if(window.EtieCloud&&window.EtieCloud.fetchDisplayNames){
            window.EtieCloud.fetchDisplayNames(connIds, renderConnButtons);
          }else{
            renderConnButtons({});
          }
        }catch(e){}
      });
    }
  }catch(e){console.error('loadMemTagSection error:',e);}
}
function suggestTagUsers(query, memoryId){
  try{
    var box=document.getElementById('memTagSuggestions');
    if(!box)return;
    var q=(query||'').trim();
    if(!q){box.style.display='none';box.innerHTML='';return;}
    if(!window.EtieCloud||!window.EtieCloud.searchProfiles){box.style.display='none';return;}
    window.EtieCloud.searchProfiles(q, function(results){
      try{
        if(!results||!results.length){box.style.display='none';box.innerHTML='';return;}
        box.innerHTML='';
        results.forEach(function(u){
          var item=document.createElement('div');
          item.style.cssText='padding:8px 12px;cursor:pointer;font-size:13px;color:#fff;border-bottom:1px solid rgba(255,255,255,.06);';
          item.textContent=u.name+(u.city?' ('+u.city+')':'');
          item.onmouseenter=function(){item.style.background='rgba(255,255,255,.1)';};
          item.onmouseleave=function(){item.style.background='';};
          item.onclick=function(){
            var input=document.getElementById('memTagInput');
            if(input)input.value=u.name;
            box.style.display='none';
            // Tag immediately
            var status=document.getElementById('memTagStatus');
            if(status)status.textContent='Tagging '+u.name+'...';
            if(window.EtieCloud&&window.EtieCloud.tagUser){
              window.EtieCloud.tagUser(memoryId, u.user_id, function(res){
                try{
                  if(res&&res.ok){
                    if(status)status.textContent='Tagged '+u.name+'! They\'ll see an invite.';
                    var inp=document.getElementById('memTagInput');if(inp)inp.value='';
                    loadMemTagSection(window._openMemorySpot, window._memSingleIdx||0);
                  }else if(res&&res.error==='cooldown'){
                    var hrs=Math.ceil(res.hours_remaining||72);
                    if(status)status.textContent='You can tag '+u.name+' again in '+hrs+' hours.';
                  }else{
                    if(status)status.textContent='Tag failed: '+(res&&res.error||'unknown');
                  }
                }catch(e){}
              });
            }
          };
          box.appendChild(item);
        });
        box.style.display='block';
      }catch(e){}
    });
  }catch(e){}
}

function submitMemTag(memoryId){
  try{
    var input=document.getElementById('memTagInput');
    var status=document.getElementById('memTagStatus');
    if(!input||!memoryId)return;
    var name=input.value.trim();
    if(!name){if(status)status.textContent='Type a name first.';return;}
    if(status)status.textContent='Looking up...';
    if(window.EtieCloud&&window.EtieCloud.exactMatchUser){
      window.EtieCloud.exactMatchUser(name, function(user){
        try{
          if(!user){if(status)status.textContent='No exact match found. Check spelling.';return;}
          if(status)status.textContent='Tagging '+user.name+'...';
          if(window.EtieCloud&&window.EtieCloud.tagUser){
            window.EtieCloud.tagUser(memoryId, user.user_id, function(res){
              try{
                console.log('tagUser result:', JSON.stringify(res));
                if(res&&res.ok){
                  if(status)status.textContent='Tagged '+user.name+'! They\'ll see an invite.';
                  input.value='';
                  loadMemTagSection(window._openMemorySpot, window._memSingleIdx||0);
                }else if(res&&res.error==='cooldown'){
                  var hrs=Math.ceil(res.hours_remaining||72);
                  if(status)status.textContent='You can tag '+user.name+' again in '+hrs+' hours.';
                }else if(res&&res.error==='not owner'){
                  if(status)status.textContent='Only the memory owner can tag people.';
                }else if(res&&res.error==='blocked'){
                  if(status)status.textContent='Cannot tag: users are blocked.';
                }else{
                  if(status)status.textContent='Tag failed: '+(res&&res.error||'unknown')+'. (Check M2 SQL is run)';
                }
              }catch(e){console.error('tagUser callback error:',e);}
            });
          }
        }catch(e){}
      });
    }
  }catch(e){console.error('submitMemTag error:',e);}
}
function getMemFeedPhotos(spot){
  try{
    var photos=(spot&&spot.photos)||[];
    var filter=window._memFeedFilter||'all';
    var me=null;try{me=myUid();}catch(e){}
    if(filter==='mine'){
      photos=photos.filter(function(p){return p.owner && me && p.owner===me;});
    }
    // Sort newest first
    photos=photos.slice().sort(function(a,b){
      var ta=a.timestamp?new Date(a.timestamp).getTime():0;
      var tb=b.timestamp?new Date(b.timestamp).getTime():0;
      return tb-ta;
    });
    return photos;
  }catch(e){return (spot&&spot.photos)||[];}
}
function renderMemoryFeed(spot){
  try{
    if(!spot)spot=window._openMemorySpot;
    if(!spot)return;
    var feed=document.getElementById('memoryFeed');
    if(!feed)return;
    var photos=getMemFeedPhotos(spot);
    var page=window._memFeedPage||0;
    var pageSize=window._memFeedPageSize||20;
    var end=(page+1)*pageSize;
    var visible=photos.slice(0,end);
    var view=window._memFeedView||'list';
    feed.innerHTML='';
    if(view==='grid'){
      feed.style.display='grid';
      feed.style.gridTemplateColumns='repeat(2,1fr)';
      feed.style.gap='8px';
    }else{
      feed.style.display='flex';
      feed.style.flexDirection='column';
      feed.style.gap='12px';
    }
    visible.forEach(function(photo, idx){
      var item=document.createElement('div');
      if(view==='grid'){
        item.style.cssText='background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);border-radius:10px;overflow:hidden;cursor:pointer;';
        var img=document.createElement('img');
        img.src=photo.url;
        img.loading='lazy';
        img.style.cssText='width:100%;height:120px;object-fit:cover;display:block;';
        item.appendChild(img);
        var cap=document.createElement('div');
        cap.style.cssText='padding:6px 8px;font-size:11px;color:rgba(255,255,255,.7);';
        cap.textContent=(photo.caption||'').slice(0,40);
        item.appendChild(cap);
      }else{
        item.style.cssText='background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);border-radius:12px;overflow:hidden;';
        var img=document.createElement('img');
        img.src=photo.url;
        img.loading='lazy';
        img.style.cssText='width:100%;height:180px;object-fit:cover;display:block;';
        item.appendChild(img);
        var caption=document.createElement('div');
        caption.style.cssText='padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;';
        var left=document.createElement('div');
        if(photo.caption){
          var cap=document.createElement('div');
          cap.style.cssText='font-size:13px;font-weight:600;color:#fff;margin-bottom:2px;';
          cap.textContent=photo.caption;
          left.appendChild(cap);
        }
        if(photo.timestamp){
          var date=document.createElement('div');
          date.style.cssText='font-size:11px;color:rgba(255,255,255,.6);';
          try{date.textContent=new Date(photo.timestamp).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});}catch(e){date.textContent=photo.timestamp;}
          left.appendChild(date);
        }
        if(photo.owner){
          var owner=document.createElement('div');
          owner.style.cssText='font-size:11px;color:rgba(255,255,255,.4);margin-top:2px;';
          owner.textContent='by '+photo.owner;
          left.appendChild(owner);
        }
        // Time stamp chip (owner only)
        try{
          if(photo.ownerId&&photo.ownerId===myUid()){
            var info=stampInfoFor(photo.timestamp,photo.takenAtSource,photo.takenAtOffset,photo.stampId);
            if(info){var chip=document.createElement('div');chip.style.marginTop='4px';chip.innerHTML=stampPillHtml(info,false);left.appendChild(chip);}
          }
        }catch(e){}
        caption.appendChild(left);
        var delBtn=document.createElement('button');
        delBtn.textContent='🗑';
        delBtn.setAttribute('aria-label','Delete photo');
        delBtn.style.cssText='background:rgba(255,60,60,.15);border:1px solid rgba(255,60,60,.3);color:#ff6b6b;border-radius:8px;padding:6px 10px;font-size:14px;cursor:pointer;flex-shrink:0;min-height:44px;';
        delBtn.onclick=function(){
          if(!confirm('Delete this photo?'))return;
          deleteMemoryPhoto(photo, spot);
        };
        caption.appendChild(delBtn);
        item.appendChild(caption);
      }
      item.onclick=(function(p){return function(){openMemoryCardFromFeed(p,spot);};})(photo);
      feed.appendChild(item);
    });
    // Load more button
    var lm=document.getElementById('memoryLoadMore');
    if(lm){
      if(end<photos.length){lm.style.display='';}else{lm.style.display='none';}
    }
  }catch(e){console.error('renderMemoryFeed error:',e);}
}
function setMemFilter(f){
  try{
    window._memFeedFilter=f||'all';
    window._memFeedPage=0;
    var a=document.getElementById('memFilterAll'),b=document.getElementById('memFilterMine');
    if(a)a.classList.toggle('active',f==='all');
    if(b)b.classList.toggle('active',f==='mine');
    renderMemoryFeed(window._openMemorySpot);
  }catch(e){}
}
function setMemView(v){
  try{
    window._memFeedView=v||'list';
    var g=document.getElementById('memViewGrid'),l=document.getElementById('memViewList');
    if(g)g.classList.toggle('active',v==='grid');
    if(l)l.classList.toggle('active',v==='list');
    renderMemoryFeed(window._openMemorySpot);
  }catch(e){}
}
function loadMoreMemories(){
  try{
    window._memFeedPage=(window._memFeedPage||0)+1;
    renderMemoryFeed(window._openMemorySpot);
  }catch(e){}
}
function openMemoryCardFromFeed(photo, spot){
  try{
    // Build a log-like object for openMemoryCard
    var log={photo_url:photo.url,title:photo.caption,location:spot.name,taken_at:photo.timestamp};
    openMemoryCard(log);
  }catch(e){}
}
function deleteMemoryPhoto(photo, spot, idx, totalPhotos){
  try{
    if(!photo||!photo.url){toast('No photo to delete.');return;}
    // Confirm already done by caller, but double-check
    // Delete from storage
    if(window.EtieCloud&&window.EtieCloud.deletePhoto){
      window.EtieCloud.deletePhoto(photo.url).catch(function(){});
    }
    // Delete from database
    if(photo.logId && window.EtieCloud&&window.EtieCloud.deleteHangoutLog){
      window.EtieCloud.deleteHangoutLog(photo.logId).then(function(){
        toast('Photo deleted.');
        // Remove from spot's photos
        if(spot && spot.photos){
          spot.photos=spot.photos.filter(function(p){return p.logId!==photo.logId;});
        }
        // If last photo in group, remove map pin marker
        if(spot && (!spot.photos || spot.photos.length===0)){
          try{
            // Find and remove the marker
            _mainMemoryMarkers.forEach(function(m){
              try{if(m._spot && m._spot.id===spot.id){if(m._interval)clearInterval(m._interval);m.remove();}}catch(e){}
            });
            _mainMemoryMarkers=_mainMemoryMarkers.filter(function(m){return !(m._spot&&m._spot.id===spot.id);});
          }catch(e){}
        }
        // Refresh memory markers
        try{if(typeof loadMainMemoryMarkers==='function')loadMainMemoryMarkers();}catch(e){}
      }).catch(function(){toast('Deleted from storage, DB update failed.');});
    }else{
      toast('Photo deleted from storage.');
      try{if(typeof loadMainMemoryMarkers==='function')loadMainMemoryMarkers();}catch(e){}
    }
  }catch(e){console.error('deleteMemoryPhoto error:',e);toast('Delete failed.');}
}

// Add memory to an existing spot
function addMemoryToSpot(){
  try{
    var spot=window._openMemorySpot;
    if(!spot){toast('No spot selected.');return;}
    closeMemoryCard();
    openLogSheet(null,{lat:spot.coords.lat,lng:spot.coords.lng,label:spot.name});
  }catch(e){console.error('addMemoryToSpot error:',e);}
}

var _popupMemories=[];
function fetchAndRenderMemoryMarkers(mapInstance,onDone){
  try{
    if(!window.EtieCloud||!window.EtieCloud.fetchMyMemories){if(onDone)onDone(0);return;}
    var myId=null;try{myId=myUid();}catch(e){}
    if(!myId){if(onDone)onDone(0);return;}
    window.EtieCloud.fetchMyMemories(function(logs){
      try{
        var photoLogs=(logs||[]).filter(function(l){return l&&l.lat!=null&&l.lng!=null&&l.photo_url;});
        if(!photoLogs.length){if(onDone)onDone(0);return;}
        var spots=groupMemoriesIntoSpots(photoLogs);
        var markers=[];
        spots.forEach(function(spot){
          try{
            var mk=createMemorySpotMarker(spot,mapInstance);
            if(mk)markers.push(mk);
          }catch(e){console.error('spot marker error:',e);}
        });
        mapInstance._memoryMarkers=markers;
        // Debug: draw radius circles
        if(debugGroupsEnabled() && mapInstance && mapInstance.addSource){
          try{
            spots.forEach(function(spot){
              var c=spot.coords;
              // Draw a circle using a geojson source
              var pts=[];
              var r=MEMORY_GROUP_RADIUS_M/111320; // approx degrees
              for(var i=0;i<=64;i++){
                var a=(i/64)*2*Math.PI;
                pts.push([c.lng+Math.cos(a)*r/Math.cos(c.lat*Math.PI/180), c.lat+Math.sin(a)*r]);
              }
              var srcId='dbg-'+spot.id;
              if(mapInstance.getSource(srcId))mapInstance.removeSource(srcId);
              mapInstance.addSource(srcId,{type:'geojson',data:{type:'Feature',geometry:{type:'Polygon',coordinates:[pts]}}});
              mapInstance.addLayer({id:srcId,type:'fill',source:srcId,paint:{'fill-color':'#f43f5e','fill-opacity':0.08}});
              mapInstance.addLayer({id:srcId+'-line',type:'line',source:srcId,paint:{'line-color':'#f43f5e','line-opacity':0.3,'line-width':1}});
            });
          }catch(e){}
        }
        if(onDone)onDone(spots.length);
      }catch(e){console.error('fetchAndRenderMemoryMarkers',e);if(onDone)onDone(0);}
    });
  }catch(e){console.error('fetchAndRenderMemoryMarkers outer',e);if(onDone)onDone(0);}
}
function renderFeaturedMemories(){
  try{
    var box=document.getElementById('featuredMemories');if(!box)return;
    box.innerHTML='';
    var featured=getFeaturedMemories();
    if(!featured.length){
      box.innerHTML='<div class="mem-card mem-empty" style="grid-column:1/-1;text-align:center;padding:24px;"><div class="muted small">No featured memories yet.<br>Confirm a handshake to unlock pinning.</div></div>';
      return;
    }
    featured.forEach(function(f){
      var card=document.createElement('div');card.className='featured-card';
      if(f.photoUrl){
        var im=document.createElement('img');im.src=f.photoUrl;im.alt='Featured Memory';card.appendChild(im);
      }
      var cap=document.createElement('div');cap.className='featured-caption';cap.textContent='“'+(f.handshakeNote||'')+'”';card.appendChild(cap);
      var meta=document.createElement('div');meta.className='featured-meta';
      meta.innerHTML='<span>'+(f.activity||'Hangout')+'</span><span>'+(f.guestNick||'Co-signer')+'</span><span>'+fmtWhen(f.timestamp)+'</span>';
      card.appendChild(meta);
      var pin=document.createElement('div');pin.className='featured-pin';
      var isPinned=true;
      var btn=document.createElement('button');btn.textContent='★';btn.className=isPinned?'pinned':'';btn.title='Unpin from featured';
      btn.onclick=function(){toggleFeaturedMemory(f);};
      pin.appendChild(btn);card.appendChild(pin);
      box.appendChild(card);
    });
    // Empty slots
    var remaining=3-featured.length;
    for(var i=0;i<remaining;i++){
      var empty=document.createElement('div');empty.className='mem-card mem-empty';
      empty.innerHTML='<button class="mem-plus" style="opacity:.4;" disabled>+</button><span class="muted small">Pin a memory</span>';
      box.appendChild(empty);
    }
  }catch(e){}
}
function renderPassport(){
  try{
    var visitsBox=document.getElementById('passportVisits');
    var connBox=document.getElementById('passportConnections');
    if(!visitsBox || !connBox) return;
    visitsBox.innerHTML='';
    connBox.innerHTML='';
    var tr=ETIE.traveller||{};
    var diary=tr.activityDiary||[];
    // Neighborhood Visit Log
    var visits={};
    diary.forEach(function(e){
      if(e.neighborhood){
        var key=e.neighborhood;
        if(!visits[key]) visits[key]={count:0,last:0,icon:'🏙️'};
        visits[key].count++;
        if(e.timestamp>visits[key].last) visits[key].last=e.timestamp;
      }
    });
    if(Object.keys(visits).length===0){
      visitsBox.innerHTML='<div class="muted small" style="text-align:center;padding:24px;">No neighborhood visits yet.<br>Complete a verified hangout to log your first visit.</div>';
    }else{
      Object.entries(visits).sort(function(a,b){return b[1].last-a[1].last;}).forEach(function(entry){
        var name=entry[0], data=entry[1];
        var item=document.createElement('div');item.className='visit-item';
        item.innerHTML='<div class="visit-icon">🏙️</div>'
          +'<div class="visit-info"><div class="visit-name">'+name+'</div>'
          +'<div class="visit-meta">'+data.count+' visit'+(data.count===1?'':'s')+' · Last: '+fmtWhen(data.last)+'</div></div>';
        visitsBox.appendChild(item);
      });
    }
    // Co-Signed Connections
    var connections=diary.filter(function(e){return e.handshakeNote;});
    if(connections.length===0){
      connBox.innerHTML='<div class="muted small" style="text-align:center;padding:24px;">No co-signed connections yet.<br>Tag a friend in a memory to start a handshake.</div>';
    }else{
      connections.forEach(function(c){
        var item=document.createElement('div');item.className='connection-card';
        var initials=c.guestNick?c.guestNick.charAt(0).toUpperCase():'?';
        item.innerHTML='<div class="connection-avatars">'
          +'<div class="avatar" style="background:linear-gradient(135deg,#f43f5e,#fb7185);">'+initials+'</div>'
          +'<div class="avatar" style="background:linear-gradient(135deg,#0ea5e9,#22d3ee);">'+(hookNick()||'?').charAt(0).toUpperCase()+'</div>'
          +'</div>'
          +'<div class="connection-info">'
          +'<div class="connection-note">“'+c.handshakeNote+'”</div>'
          +'<div class="connection-meta">with '+c.guestNick+' · '+fmtWhen(c.timestamp)+'</div>'
          +'</div>';
        connBox.appendChild(item);
      });
    }
  }catch(e){}
}
function getMemories(){try{var m=ETIE.traveller&&ETIE.traveller.memories;return Array.isArray(m)?m.slice(0,3):[];}catch(e){return [];}}
function saveMemories(arr){
  try{
    ETIE.traveller.memories=(arr||[]).slice(0,3);
    if(ETIE.profileComplete&&!isProfileComplete())ETIE.profileComplete=false;
    saveState();renderLiteProfile();
  }catch(e){}
}
function renderMemories(){
  try{
    var box=document.getElementById('liteMemories');if(!box)return;
    box.innerHTML='';
    var mems=getMemories();
    for(var i=0;i<3;i++){
      (function(idx){
        var m=mems[idx];
        var card=document.createElement('div');card.className='mem-card';
        if(m&&m.image_url){
          var im=document.createElement('img');im.src=m.image_url;im.alt='Memory '+(idx+1);card.appendChild(im);
          var cap=document.createElement('input');cap.className='mem-cap';cap.maxLength=80;cap.placeholder='Add a caption…';cap.value=m.caption||'';
          cap.onchange=function(){var a=getMemories();if(a[idx]){a[idx].caption=cap.value.slice(0,80);saveMemories(a);}};
          card.appendChild(cap);
          var del=document.createElement('button');del.className='mem-del';del.textContent='✕ Remove';
          del.onclick=function(){var a=getMemories();a.splice(idx,1);saveMemories(a);toast('Memory removed.');};
          card.appendChild(del);
        }else{
          card.className='mem-card mem-empty';
          var plus=document.createElement('button');plus.className='mem-plus';plus.textContent='+';plus.title='Add Memory Photo';
          plus.onclick=function(){pickMemoryFile(idx);};
          card.appendChild(plus);
          var lab=document.createElement('span');lab.className='muted small';lab.textContent='Add Memory Photo';card.appendChild(lab);
          var urlrow=document.createElement('div');urlrow.className='mem-urlrow';
          var ui=document.createElement('input');ui.placeholder='or paste image URL…';
          var ub=document.createElement('button');ub.className='secondary';ub.textContent='Add';
          ub.onclick=function(){var u=(ui.value||'').trim();if(!u){toast('Paste an image URL first.');return;}var a=getMemories();a[idx]={id:Date.now(),image_url:u,caption:''};saveMemories(a);toast('Memory added.');};
          urlrow.appendChild(ui);urlrow.appendChild(ub);card.appendChild(urlrow);
        }
        box.appendChild(card);
      })(i);
    }
    try{
      if(window.EtieCloud&&window.EtieCloud.fetchMyMemories){
          window.EtieCloud.fetchMyMemories(function(rows){
          try{
            var urls={};
            (rows||[]).forEach(function(r){if(r&&r.is_live_verified&&r.photo_url)urls[r.photo_url]=1;});
            if(!Object.keys(urls).length)return;
            var cur=document.getElementById('liteMemories');
            if(!cur||cur!==box)return;
            Array.prototype.forEach.call(box.querySelectorAll('.mem-card'),function(card){
              try{
                var im=card.querySelector('img');if(!im||!urls[im.getAttribute('src')]||card.querySelector('.live-badge'))return;
                var bdg=document.createElement('div');bdg.className='live-badge';bdg.textContent='⚡ Verified Live';card.appendChild(bdg);
              }catch(e){}
            });
          }catch(e){}
        });
      }
    }catch(e){}
  }catch(e){}
}
function pickMemoryFile(idx){
  try{
    window._memSlot=idx;
    var f=document.getElementById('memFileInput');
    if(!f){f=document.createElement('input');f.type='file';f.id='memFileInput';f.accept='image/*';f.style.display='none';f.onchange=function(){handleMemoryFile(f);};document.body.appendChild(f);}
    f.click();
  }catch(e){}
}
function handleMemoryFile(input){
  try{
    var file=input.files&&input.files[0];if(!file)return;
    var idx=(window._memSlot==null?0:window._memSlot);window._memSlot=null;
    try{input.value='';}catch(e){}
    var done=function(url){
      try{var a=getMemories();a[idx]={id:Date.now(),image_url:url,caption:(a[idx]&&a[idx].caption)||''};saveMemories(a);toast('Memory added.');}catch(e){}
    };
    if(window.EtieCloud&&window.EtieCloud.uploadPhoto){
      window.EtieCloud.uploadPhoto(file,'memory').then(done).catch(function(){readLocal();});
    }else readLocal();
    function readLocal(){
      try{
        var r=new FileReader();
        r.onload=function(e){done(e.target.result);};
        r.readAsDataURL(file);
      }catch(e){toast('Could not read photo.');}
    }
  }catch(e){}
}
function getSpots(){try{var s=ETIE.traveller&&ETIE.traveller.spots;return Array.isArray(s)?s.slice(0,3):[];}catch(e){return [];}}
function saveSpots(arr){
  try{
    ETIE.traveller.spots=(arr||[]).slice(0,3);
    saveState();renderDoneView();
  }catch(e){}
}
var SPOT_EMOJIS=['🥟','🍺','📸','⚽','☕','🍸','🍜','🎵','🛍️','🌿'];
function renderSpots(){
  try{
    var box=document.getElementById('doneSpots');if(!box)return;
    box.innerHTML='';
    var spots=getSpots();
    var title=document.getElementById('doneSpotsTitle');
    var nick='';try{nick=ETIE.traveller.nickname||'Your';}catch(e){}
    if(title)title.textContent=(nick||'Your').toUpperCase()+"'S LOCAL SPOTS (UP TO 3)";
    for(var i=0;i<3;i++){
      (function(idx){
        var s=spots[idx];
        var card=document.createElement('div');card.className='spot-card';
        if(s&&s.name){
          var em=document.createElement('div');em.className='spot-emoji';em.textContent=s.emoji||'📍';card.appendChild(em);
          var nm=document.createElement('div');nm.className='spot-name';nm.textContent=s.name;card.appendChild(nm);
          var hd=document.createElement('div');hd.className='muted small';hd.textContent=s.hood||'';card.appendChild(hd);
          var del=document.createElement('button');del.className='mem-del';del.textContent='✕ Remove';
          del.onclick=function(){var a=getSpots();a.splice(idx,1);saveSpots(a);toast('Spot removed.');};
          card.appendChild(del);
        }else{
          card.classList.add('spot-empty');
          var nI=document.createElement('input');nI.placeholder='Venue name';nI.maxLength=40;
          var hI=document.createElement('input');hI.placeholder='Neighborhood';hI.maxLength=40;
          var eS=document.createElement('select');
          SPOT_EMOJIS.forEach(function(e){var o=document.createElement('option');o.value=e;o.textContent=e;eS.appendChild(o);});
          var add=document.createElement('button');add.className='secondary';add.textContent='Save spot';
          add.onclick=function(){
            var nm=(nI.value||'').trim();if(!nm){toast('Name the venue first.');return;}
            var a=getSpots();a[idx]={name:nm.slice(0,40),hood:(hI.value||'').trim().slice(0,40),emoji:eS.value};
            saveSpots(a);toast('Spot saved.');
          };
          card.appendChild(nI);card.appendChild(hI);card.appendChild(eS);card.appendChild(add);
        }
        box.appendChild(card);
      })(i);
    }
  }catch(e){}
}
function hostHereSpot(name){
  try{
    closePinDetail();
    openDropHook();
    var li=document.getElementById('hookLocation');if(li&&name)li.value=name.slice(0,80);
  }catch(e){}
}
function fillSpotsStrip(boxId,userId){
  try{
    var box=document.getElementById(boxId);if(!box)return;
    box.innerHTML='';box.style.display='none';
    if(!userId||!window.EtieCloud||!window.EtieCloud.fetchProfile)return;
    window.EtieCloud.fetchProfile(userId,function(row){
      try{
        var spots=row&&Array.isArray(row.recommended_spots)?row.recommended_spots.slice(0,3):[];
        if(!spots.length)return;
        spots.forEach(function(s){
          if(!s||!s.name)return;
          var c=document.createElement('div');c.className='spot-chip';c.title='Host here';
          c.innerHTML='<div></div><div class="muted small"></div>';
          c.querySelector('div').textContent=(s.emoji||'📍')+' '+s.name;
          c.querySelector('div.muted').textContent=s.hood||'';
          c.onclick=(function(n){return function(){hostHereSpot(n);};})(s.name);
          box.appendChild(c);
        });
        if(box.children.length)box.style.display='';
      }catch(e){}
    });
  }catch(e){}
}
function fillMemoryStrip(boxId,userId){
  try{
    var box=document.getElementById(boxId);if(!box)return;
    box.innerHTML='';box.style.display='none';
    if(!userId||!window.EtieCloud||!window.EtieCloud.fetchProfile)return;
    window.EtieCloud.fetchProfile(userId,function(row){
      try{
        var mems=row&&Array.isArray(row.memories)?row.memories.slice(0,3):[];
        if(!mems.length)return;
        mems.forEach(function(m){
          if(!m||!m.image_url)return;
          var im=document.createElement('img');im.src=m.image_url;im.title=m.caption||'Memory';im.alt='Memory';
          box.appendChild(im);
        });
        if(box.children.length)box.style.display='';
      }catch(e){}
    });
  }catch(e){}
}
function addToMemoryLog(nick,pin){
  // Called when a pin auto-archives — adds a memory entry for each member
  try{
    if(!window.EtieCloud||!window.EtieCloud.getSession)return;
    var session=window.EtieCloud.getSession();
    if(!session||!session.user)return;
    var userId=session.user.id;
    var mem={image_url:pin.photos?pin.photos[0]:null,caption:pin.title||pin.location||'Hangout',hook_id:pin.id,location:pin.location,taken_at:new Date().toISOString(),participants:(pin.members||[]).map(function(m){return m.nick;})};
    window.EtieCloud.fetchProfile(userId,function(row){
      try{
        var mems=row&&Array.isArray(row.memories)?row.memories:[];
        mems.unshift(mem);
        if(mems.length>50)mems=mems.slice(0,50);
        window.EtieCloud.getClient().from('etie_profiles').update({memories:mems}).eq('user_id',userId).then(function(){}).catch(function(){});
      }catch(e){}
    });
  }catch(e){}
}
function googleAvatar(){
  try{
    var c=window.EtieCloud&&window.EtieCloud.getClient?window.EtieCloud.getClient():null;
    var s=window.EtieCloud&&window.EtieCloud.getSession?window.EtieCloud.getSession():null;
    var m=s&&s.user&&s.user.user_metadata;
    return (m&&(m.avatar_url||m.picture))||null;
  }catch(e){return null;}
}
var _cityListDone=false;
function fillCityList(){
  // searchable major-city suggestions for Home city (free text still allowed)
  try{
    if(_cityListDone)return;_cityListDone=true;
    var dl=document.getElementById('cityList');if(!dl)return;
    var seen={},html='';
    var add=function(name){if(!name||seen[name])return;seen[name]=1;html+='<option value="'+String(name).replace(/"/g,'')+'">';};
    add('Hong Kong');
    (window.ETIE_CITIES||[]).forEach(function(c){if(c&&c.city)add(c.city);});
    dl.innerHTML=html;
  }catch(e){}
}
function homeCities(){
  // multi home cities, newest first, max 5. Migrates the legacy single city string.
  try{
    if(Array.isArray(ETIE.local.cities)&&ETIE.local.cities.length)return ETIE.local.cities.filter(Boolean).slice(0,5);
    if(ETIE.local.city)return [ETIE.local.city];
  }catch(e){}
  return ['Hong Kong'];
}
function homeCitiesLabel(){try{return homeCities().join(', ');}catch(e){return 'Hong Kong';}}
function homeCitiesLabelFlags(){try{return homeCities().map(function(c){var f=flagForCity(c);return (f?f+' ':'')+c;}).join(', ');}catch(e){return homeCitiesLabel();}}
function renderHomeCityChips(){
  try{
    var box=document.getElementById('homeCityChips');if(!box)return;
    box.innerHTML='';
    homeCities().forEach(function(name,idx){
      var s=document.createElement('span');s.className='chip active';s.style.margin='0 6px 6px 0';
      s.textContent=name+' ✕';s.title='Remove';
      s.onclick=(function(i){return function(){removeHomeCity(i);};})(idx);
      box.appendChild(s);
    });
  }catch(e){}
}
function addHomeCity(){
  try{
    var inp=document.getElementById('liteCity');if(!inp)return;
    var name=(inp.value||'').trim().slice(0,60);if(!name)return;
    var arr=homeCities();
    var dup=arr.some(function(c){return c.toLowerCase()===name.toLowerCase();});
    if(dup){inp.value='';return;}
    arr.unshift(name);arr=arr.slice(0,5);
    ETIE.local.cities=arr;ETIE.local.city=arr[0];
    // Clear old anchor so it gets re-geocoded
    ETIE.anchor=null;
    inp.value='';saveState();renderHomeCityChips();
    // Geocode the new home city and set as anchor
    geocodeCity(name,function(lat,lng){
      if(lat!=null&&lng!=null){
        ETIE.anchor={lat:lat,lng:lng,label:name};
        saveState();
        // Re-center map if it exists
        try{if(_map)_map.flyTo({center:[lng,lat],zoom:HK_ZOOM,duration:1500});}catch(e){}
        toast('Home city set to '+name);
      }else{
        toast('Could not find '+name+' on the map.');
      }
    });
    try{if(ETIE.profileComplete&&!isProfileComplete())ETIE.profileComplete=false;}catch(e){}
  }catch(e){}
}
function removeHomeCity(idx){
  try{
    var arr=homeCities();arr.splice(idx,1);
    if(!arr.length)arr=['Hong Kong'];
    ETIE.local.cities=arr;ETIE.local.city=arr[0];
    saveState();renderHomeCityChips();
  }catch(e){}
}
function saveNationality(){
  // explicit user pick, kept separate from home cities (live in HK ≠ HK national)
  try{
    var s=document.getElementById('liteNationality');
    var code=s?(s.value||''):''; 
    ETIE.local.nationality=code;ETIE.traveller.nationality=code;
    saveState();
    try{renderHeaderProfile();}catch(e){}
    try{refreshGate();}catch(e){}
  }catch(e){}
}
function fillNationalityList(){
  try{
    var s=document.getElementById('liteNationality');if(!s)return;
    if(s.options&&s.options.length>1)return; // already populated
    (window.ETIE_COUNTRIES||[]).forEach(function(c){
      if(!c||!c.code)return;
      var o=document.createElement('option');o.value=c.code;o.textContent=c.name;
      s.appendChild(o);
    });
    var cur='';try{cur=ETIE.local.nationality||ETIE.traveller.nationality||'';}catch(e){}
    if(cur)s.value=cur;
  }catch(e){}
}
function nationalityLabel(){
  try{
    var code=(ETIE.local.nationality||ETIE.traveller.nationality||'');
    if(!code)return '';
    var name=code;
    (window.ETIE_COUNTRIES||[]).forEach(function(c){if(c&&c.code===code)name=c.name;});
    return flagForCountry(code)+' '+name;
  }catch(e){return '';}
}
function saveLiteProfile(){  try{
    var ni=document.getElementById('liteNick'), bi=document.getElementById('liteBio');
    var nick=ni?ni.value.trim().slice(0,24):'';
    ETIE.traveller.nickname=nick; ETIE.local.displayName=nick;
    if(bi)ETIE.traveller.bio=bi.value.slice(0,140);
    if(!Array.isArray(ETIE.local.cities)||!ETIE.local.cities.length){ETIE.local.cities=[(ETIE.local.city||'Hong Kong')];}
    if(ETIE.profileComplete&&!isProfileComplete())ETIE.profileComplete=false;
    saveState();
    try{renderHeaderProfile();}catch(e){}
    // Don't call refreshGate here — it can show #gateOverlay on top of profile form
  }catch(e){}
}
function toggleLiteVerify(el){
  try{
    el.classList.toggle('selected');
    var c=document.getElementById('liteVerify');if(!c)return;
    var methods=Array.prototype.map.call(c.querySelectorAll('.list-item.selected'),function(row){return row.getAttribute('data-method');});
    ETIE.traveller.verificationMethods=methods.slice();
    ETIE.local.verificationMethods=methods.slice();
    saveState();renderLiteProfile();
  }catch(e){}
}
function handleLitePhoto(input){
  try{
    var file=input.files&&input.files[0];if(!file)return;
    var reader=new FileReader();
    reader.onload=function(e){
      try{
        ETIE.traveller.photo=e.target.result; ETIE.local.photo=e.target.result;
        saveState();renderLiteProfile();
        // persist to cloud storage so it survives sign-out (base64 never leaves the device)
        try{
          if(window.EtieCloud&&window.EtieCloud.uploadPhoto){
            window.EtieCloud.uploadPhoto(file,'avatar').then(function(url){
              try{
                if(url&&url.indexOf('http')===0){
                  ETIE.traveller.photo=url; ETIE.local.photo=url;
                  saveState();renderLiteProfile();
                }
              }catch(err){}
            }).catch(function(err){
              try{console.warn('Etie avatar upload failed:',err);}catch(_){}
              toast('Photo kept on this device — cloud upload failed.');
            });
          }
        }catch(err){}
      }catch(err){}
    };
    reader.readAsDataURL(file);
  }catch(e){}
}

var ETIE_MATCH_INDEX=0;

function myUid(){ try{ var s=window.EtieCloud&&window.EtieCloud.getSession&&window.EtieCloud.getSession(); return (s&&s.user&&s.user.id)||null; }catch(e){ return null; } }
// Guard against bogus timestamps: new Date(null) yields 1970-01-01, which would make
// "no expiry" hooks look long-expired. Anything before 2000-01-01 is treated as unset.
function validTs(v){
  if(v===null||v===undefined||v==='')return null;
  var t=(typeof v==='number')?v:new Date(v).getTime();
  if(!t||isNaN(t))return null;
  if(t<946684800000)return null; // 2000-01-01
  return t;
}
function isoOrNull(ms){ var t=validTs(ms); return t===null?null:new Date(t).toISOString(); }
// Incoming request addressed to me (live local): requests are keyed by local id, so my own id as key = inbox
// Chat/request key honouring side: locals read their inbox, travellers read the match
// Chat popup (mini overlay) — was called from HTML but never defined, so traveller chat never opened



function restoreAll(){
  try{
    renderLiteProfile();
  }catch(e){}
}
// ---- Friend in Every City — map-first hooks (MapLibre GL, Hong Kong) ----
// Pins render ONLY from live hooks: Supabase etie_pins (origin 'cloud') + local testing state.
// No seed/demo/guide-presence pins. Empty map shows the first-pin banner.
var MAP_CATS=[{id:'project mbappe, lebron or sth',emoji:'⚽'},{id:'letterboxd date',emoji:'🍿'},{id:'are you a fellow alcoholic?',emoji:'🍺'},{id:'time for a cuppa tea / coffee!',emoji:'☕'},{id:'walking around the city sharing headphones tgt',emoji:'🎧'},{id:'dubious quests and giggles',emoji:'⚡'},{id:'something else on your mind?',emoji:'💡'},{id:'Food',emoji:'🥟'},{id:'Nightlife',emoji:'🍺'},{id:'Photo',emoji:'📸'},{id:'Sports',emoji:'⚽'},{id:'Cafe',emoji:'☕'}];
var MAP_INTENTS=[{id:'All',label:'All Pins',emoji:''},{id:'traveller',label:'Visiting Now',emoji:''},{id:'local',label:'Hosted by Locals',emoji:''}];
var MAP_VIBES=[{id:'project mbappe, lebron or sth',emoji:'⚽'},{id:'letterboxd date',emoji:'🍿'},{id:'are you a fellow alcoholic?',emoji:'🍺'},{id:'time for a cuppa tea / coffee!',emoji:'☕'},{id:'walking around the city sharing headphones tgt',emoji:'🎧'},{id:'dubious quests and giggles',emoji:'⚡'},{id:'something else on your mind?',emoji:'💡'}];
var MAP_DISTRICT_LATLNG={'Central and Western':[22.2840,114.1520],'Wan Chai':[22.2770,114.1730],'Eastern':[22.2730,114.2220],'Southern':[22.2380,114.1650],'Yau Tsim Mong':[22.3100,114.1700],'Sham Shui Po':[22.3307,114.1625],'Kowloon City':[22.3280,114.1900],'Wong Tai Sin':[22.3420,114.1980],'Kwun Tong':[22.3080,114.2280],'Tsuen Wan':[22.3700,114.1150],'Tuen Mun':[22.3900,113.9750],'Yuen Long':[22.4450,114.0300],'North':[22.4950,114.1450],'Tai Po':[22.4500,114.1650],'Sha Tin':[22.3850,114.1950],'Sai Kung':[22.3800,114.2700],'Islands':[22.2900,113.9500],'Kwai Tsing':[22.3550,114.1150]};
var HK_CENTER=[22.2819,114.1581],HK_ZOOM=13;
var ETIE_MAP_STYLE_ID='outdoor-v2';
function mapTilerApiKey(){
  try{
    if(window.ETIE_CONFIG&&Object.prototype.hasOwnProperty.call(window.ETIE_CONFIG,'MAPTILER_API_KEY')){
      return String(window.ETIE_CONFIG.MAPTILER_API_KEY||'').trim();
    }
  }catch(e){}
  return '';
}
function mapTilerStyleUrl(){
  var key=mapTilerApiKey();
  return key?('https://api.maptiler.com/maps/'+ETIE_MAP_STYLE_ID+'/style.json?key='+encodeURIComponent(key)):null;
}
function showMapConfigError(container){
  var el=(typeof container==='string')?document.getElementById(container):container;
  var message='Map unavailable: API key missing or rejected. Set MAPTILER_API_KEY in your deployment environment.';
  if(el)el.innerHTML='<div class="map-config-error" role="alert"><strong>Map unavailable</strong><br>API key missing or rejected.<br>Set MAPTILER_API_KEY in your deployment environment.</div>';
  try{console.error(message);}catch(e){}
}
function createEtieMap(container,options){
  var style=mapTilerStyleUrl();
  if(!style){showMapConfigError(container);return null;}
  var opts={};for(var k in options){if(Object.prototype.hasOwnProperty.call(options,k))opts[k]=options[k];}
  opts.container=container;opts.style=style;
  if(!opts.projection)opts.projection='globe';
  return new maplibregl.Map(opts);
}
var MAP_FILTER='All',MAP_ROLE='All';
var _map=null,_mapLayer=null,_openPinId=null,_pinMarkers=[];
var _dropPoint=null; // {lat,lng} set by tapping the map
var _dropMarker=null;
var _hookDraft={category:'Food',role:'traveller'};
function mapCatEmoji(cat){for(var i=0;i<MAP_CATS.length;i++)if(MAP_CATS[i].id===cat||MAP_CATS[i].label===cat)return MAP_CATS[i].emoji;return '📍';}
function nearestDistrictLabel(lat,lng){
  var best='Central and Western',bd=1e18;
  try{
    for(var k in MAP_DISTRICT_LATLNG){
      var c=MAP_DISTRICT_LATLNG[k];
      var d=haversineKm(lat,lng,c[0],c[1]);
      if(d<bd){bd=d;best=k;}
    }
  }catch(e){}
  return best;
}
function hookNick(){try{return ETIE.traveller.nickname||ETIE.local.displayName||'You';}catch(e){return 'You';}}
function hookVerified(){try{return ((ETIE.traveller.verificationMethods||[]).length+(ETIE.local.verificationMethods||[]).length)>0;}catch(e){return false;}}
// ---- Automated location-based role derivation (GPS vs home city, 50km) ----
var HK_HOME=[22.3193,114.1694];
function haversineKm(lat1,lng1,lat2,lng2){
  try{
    var R=6371,dLa=(lat2-lat1)*Math.PI/180,dLn=(lng2-lng1)*Math.PI/180;
    var a=Math.sin(dLa/2)*Math.sin(dLa/2)+Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLn/2)*Math.sin(dLn/2);
    return 2*R*Math.asin(Math.sqrt(a));
  }catch(e){return 99999;}
}
function applyDerivedRole(role,why){
  try{
    var signed=false;try{signed=isSignedIn();}catch(e){}
    if(why==='gps'&&role){
      ETIE.derivedRole=role; ETIE.locDenied=false;
      if(signed&&!ETIE.activeRole)ETIE.activeRole=role; // first fix wins; manual roleSwitch picks stick after
      try{
        var fx=ETIE.lastFix;
        if(fx&&fx.lat!=null){
          ETIE.anchor={lat:fx.lat,lng:fx.lng,label:areaLabel(fx.lat,fx.lng)};
          var _albanyOpen=false; try{var _ap=document.getElementById('albany');_albanyOpen=!(!_ap||!_ap.classList.contains('panel-open'));}catch(e){}
          if(!ETIE._anchored&&_map&&!_albanyOpen){
            ETIE._anchored=true;
            try{_map.setMaxBounds(anchorBounds(ETIE.anchor));}catch(e){}
            try{_map.flyTo({center:[fx.lng,fx.lat],zoom:13,duration:1200});}catch(e){}
          }
          try{
            reverseLabel(fx.lat,fx.lng,function(lbl){
              if(!lbl)return;
              try{
                if(ETIE.anchor&&Math.abs(ETIE.anchor.lat-fx.lat)<0.01){ETIE.anchor.label=lbl;saveState();renderAreaSidebar();}
              }catch(e){}
            });
          }catch(e){}
        }
      }catch(e){}
    }else{
      ETIE.derivedRole=null; ETIE.locDenied=true; // never claim a role without a real GPS comparison
    }
    saveState();renderDerivedBadge();
    if(!signed)return;
    if(why==='gps')toast((role==='local'?'🇭🇰 Local detected — ':'✈️ Traveller detected — ')+'role set from your location.');
    else toast('Location unavailable — tap the 📍 badge to retry. No role assumed.');
  }catch(e){}
}
function renderDerivedBadge(){
  try{
    var b=document.getElementById('derivedBadge');if(!b)return;
    var signed=false;try{signed=isSignedIn();}catch(e){}
    if(!signed){b.style.display='none';return;}
    b.style.display='';
    var r=null;try{r=ETIE.derivedRole;}catch(e){}
    if(r==='local'){b.textContent='🇭🇰 Local';b.className='derived-badge derived-local';}
    else if(r==='traveller'){b.textContent='✈️ Traveller';b.className='derived-badge derived-traveller';}
    else{var denied=false;try{denied=!!ETIE.locDenied;}catch(e){}b.innerHTML=denied?'📍 Share location <span class="loc-pill loc-off">Off</span>':'📍 Share location <span class="loc-pill loc-on">On</span>';b.className='derived-badge';}
  }catch(e){}
}
function geocodeCity(cityName, cb){
  try{
    ETIE.geoCache=ETIE.geoCache||{};
    var key='city:'+cityName.toLowerCase();
    if(ETIE.geoCache[key]){
      var c=ETIE.geoCache[key];
      try{cb(c.lat,c.lng);}catch(e){}
      return;
    }
    fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&q='+encodeURIComponent(cityName)+'&limit=1').then(function(r){return r.json();}).then(function(j){
      try{
        if(j&&j.length&&j[0].lat&&j[0].lon){
          var lat=parseFloat(j[0].lat),lng=parseFloat(j[0].lon);
          ETIE.geoCache[key]={lat:lat,lng:lng};
          try{saveState();}catch(e){}
          try{cb(lat,lng);}catch(e){}
        }else{try{cb(null,null);}catch(e){}}
      }catch(e){try{cb(null,null);}catch(e2){}}
    }).catch(function(){try{cb(null,null);}catch(e){}});
  }catch(e){try{cb(null,null);}catch(e2){}}
}

function getAnchor(){
  try{
    var hc=homeCities()[0]||'Hong Kong';
    // If anchor exists and matches current home city, use it
    if(ETIE.anchor&&ETIE.anchor.lat!=null&&ETIE.anchor.label===hc)return ETIE.anchor;
    // If home city is Hong Kong, use HK center
    if(hc==='Hong Kong')return {lat:HK_CENTER[0],lng:HK_CENTER[1],label:'Hong Kong'};
    // Otherwise, anchor is stale or missing — will be geocoded
  }catch(e){}
  return {lat:HK_CENTER[0],lng:HK_CENTER[1],label:'Hong Kong'};
}
function anchorBounds(a){
  try{return [[a.lat-1.1,a.lng-1.8],[a.lat+1.1,a.lng+1.8]];}catch(e){return [[22.10,113.80],[22.60,114.50]];}
}
function areaLabel(lat,lng){
  try{
    if(haversineKm(lat,lng,HK_CENTER[0],HK_CENTER[1])<=60)return nearestDistrictLabel(lat,lng);
  }catch(e){}
  try{return homeCities()[0]||'Around you';}catch(e){return 'Around you';}
}
function reverseLabel(lat,lng,cb){
  try{
    ETIE.geoCache=ETIE.geoCache||{};
    var key=lat.toFixed(1)+','+lng.toFixed(1);
    if(ETIE.geoCache[key]){cb(ETIE.geoCache[key]);return;}
    fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat='+lat+'&lon='+lng+'&zoom=10').then(function(r){return r.json();}).then(function(j){
      try{
        var a=j&&j.address||{};
        var city=a.city||a.town||a.village||a.municipality||a.state||null;
        var cc=(a.country_code||'').toUpperCase();
        var label=city?city+(cc?' '+flagEmoji(cc):''):(j.display_name||'').split(',').slice(0,2).join(',');
        if(label){ETIE.geoCache[key]=label;try{saveState();}catch(e){}cb(label);}else cb(null);
      }catch(e){cb(null);}
    }).catch(function(){cb(null);});
  }catch(e){cb(null);}
}
function locateMe(){
  try{
    if(!_map){toast('Map not ready yet.');return;}
    if(!navigator.geolocation){toast('Location unavailable on this device.');return;}
    navigator.geolocation.getCurrentPosition(function(pos){
      try{
        var lat=pos.coords.latitude,lng=pos.coords.longitude;
        try{ETIE.lastFix={lat:lat,lng:lng};}catch(e){}
        try{var d=haversineKm(lat,lng,HK_HOME[0],HK_HOME[1]);applyDerivedRole(d<=50?'local':'traveller','gps');}catch(e){}
        try{_map.flyTo({center:[lng,lat],zoom:15,duration:(typeof engineBReduceMotion==='function'&&engineBReduceMotion())?0:1000});}catch(e){}
      }catch(e){}
    },function(){toast('Could not get your location — check Safari Settings > Privacy > Location Services for this site.');},{timeout:9000,maximumAge:60000});
  }catch(e){toast('Could not get your location.');}
}
function locateUser(){
  try{
    if(!navigator.geolocation){applyDerivedRole(null,'unavailable');return;}
    navigator.geolocation.getCurrentPosition(function(pos){
      try{
        var lat=pos.coords.latitude,lng=pos.coords.longitude;
        try{ETIE.lastFix={lat:lat,lng:lng};}catch(e){}
        var d=haversineKm(lat,lng,HK_HOME[0],HK_HOME[1]);
        applyDerivedRole(d<=50?'local':'traveller','gps');
      }catch(e){}
    },function(err){applyDerivedRole(null,'denied');},{timeout:9000,maximumAge:300000});
  }catch(e){}
}
function normHookPin(p){
  // normalize legacy user pins into the hook shape; drop anything without real coords.
  // CRITICAL: start from a copy of the original so nothing is silently dropped —
  // a whitelist here previously discarded chat, requests, lifecycle and region fields.
  if(!p||p.lat==null||p.lng==null)return null;
  var n={};
  for(var k in p){if(Object.prototype.hasOwnProperty.call(p,k))n[k]=p[k];}
  var role=(p.role==='local')?'local':'traveller';
  n.id=String(p.id);
  n.kind='hook';
  n.title=String(p.title||p.location||'Hook').slice(0,60);
  n.category=p.category||p.interest||'something else on your mind?';
  n.role=role;
  n.derivedRole=p.derivedRole||role;
  n.authorId=p.authorId||null;
  n.capacity=Math.min(4,Math.max(2,parseInt(p.capacity,10)||3));
  n.expires_at=p.expires_at||p.ends_at||null;
  n.name=p.name||'Someone';
  n.verified=!!p.verified;
  n.location=p.location||nearestDistrictLabel(p.lat,p.lng);
  n.lat=p.lat;n.lng=p.lng;
  n.hook=String(p.hook||'').slice(0,140);
  n.members=p.members||[{nick:(p.name||'Someone'),role:role,verified:!!p.verified}];
  n.pending=p.pending||[];
  n.requests=p.requests||[];   // join requests must survive normalization
  n.chat=p.chat||[];           // group chat history must survive normalization
  n.status=p.status||'open';
  n.ts=p.ts||Date.now();
  n.origin=p.origin||'local';
  n.cloudId=p.cloudId||null;
  return n;
}
function allMapPins(){
  var out=[];
  try{
    (ETIE.mapPins||[]).forEach(function(p){
      if(!p||!p.id)return;
      if(String(p.id).indexOf('seed-')===0)return;
      if(p.kind==='guide')return;
      var n=normHookPin(p);
      if(n)out.push(n);
    });
  }catch(e){}
  return out;
}
function pinLatLng(p){return [p.lat,p.lng];}
function visibleMapPins(){
  var all=allMapPins();
  if(MAP_FILTER!=='All')all=all.filter(function(p){return p.category===MAP_FILTER;});
  if(MAP_ROLE!=='All')all=all.filter(function(p){return ((p.derivedRole||p.role)==='local'?'local':'traveller')===MAP_ROLE;});
  var nowTs=Date.now();
  // Hide pins that have vanished (past hangoutEndAt + 2hr buffer)
  all=all.filter(function(p){
    try{
      if(validTs(p.pinVanishAt)!==null && validTs(p.pinVanishAt)<nowTs) return false;
      return true;
    }catch(e){return true;}
  });
  return all;
}
function initHKMap(){
  try{
    if(_map||!window.maplibregl)return;
    var el=document.getElementById('hkMap');if(!el)return;
    var _anchor=getAnchor();
    // Geocode home city if anchor doesn't match
    try{
      var hc=homeCities()[0];
      if(hc && hc!=='Hong Kong' && (!_anchor || _anchor.label!=='Hong Kong' && _anchor.label!==hc || _anchor.label==='Hong Kong')){
        geocodeCity(hc,function(lat,lng){
          if(lat!=null&&lng!=null){
            ETIE.anchor={lat:lat,lng:lng,label:hc};
            saveState();
            try{if(_map)_map.flyTo({center:[lng,lat],zoom:HK_ZOOM,duration:1500});}catch(e){}
          }
        });
      }
    }catch(e){}
    var styleUrl = (window.EtieMapStyle && typeof window.EtieMapStyle.load === 'function') ? null : null;
    var opts = {
      container:'hkMap',
      center:[_anchor.lng,_anchor.lat],
      zoom:HK_ZOOM,
      minZoom:2,
      maxZoom:20,
      attributionControl:false,
      projection:'globe',
      dragRotate:true,
      pitchWithRotate:true
    };
    if(window.EtieMapStyle && typeof window.EtieMapStyle.load === 'function'){
      window.EtieMapStyle.load(function(style){
        if(!style){showMapConfigError('hkMap');return;}
        if(_map){return;}
        opts.style = style;
        _map = new maplibregl.Map(opts);
        if(!_map)return;
        _map.addControl(new maplibregl.NavigationControl({showCompass:false,showZoom:!isTouchMap()}),'bottom-right');
        _map.on('click',onMapTap);
        _map.on('load',function(){
          renderMapFilter();
          try{renderMapPins();}catch(e){}
          try{renderAlbanyLorePin(_map);}catch(e){}
        try{initMapFirstTip();}catch(e){}
        });
      });
    } else {
      opts.style = mapTilerStyleUrl();
      if(!opts.style){showMapConfigError('hkMap');return;}
      _map = new maplibregl.Map(opts);
      if(!_map)return;
      _map.addControl(new maplibregl.NavigationControl({showCompass:false,showZoom:!isTouchMap()}),'bottom-right');
      _map.on('click',onMapTap);
      _map.on('load',function(){
        renderMapFilter();
        try{renderMapPins();}catch(e){}
        try{renderAlbanyLorePin(_map);}catch(e){}
        try{initMapFirstTip();}catch(e){}
      });
    }
  }catch(e){}
}
var _pickMode=null; // legacy map-tap mode flag (kept for compat)
var _pinJustClicked=false;
function onMapTap(e){
  try{
    if(_pinJustClicked){_pinJustClicked=false;return;}
    var lngLat=e.lngLat;
    var lat=lngLat.lat,lng=lngLat.lng;
    _dropPoint={lat:lat,lng:lng};
    if(_dropMarker){try{_dropMarker.remove();}catch(_){}}
    _dropMarker=new maplibregl.Marker({color:'#3ddc97'}).setLngLat([lng,lat]).addTo(_map);
    _pickMode=null;
    if(_mapMode==='engine-b'){
      // Engine B: tap a territory to open its place panel
      var place=ETIE_ENGINE_B.findPlaceForPoint(lng,lat);
      if(place){openPlacePanel(place.id);return;}
      toast('Tap a coloured territory to open its panel.');
      return;
    }
    try{openTapContextSheet(lat,lng);}catch(_){}
    return;
  }catch(err){}
}
function renderMapFilter(){
  try{
    var bar=document.getElementById('mapFilterBar');if(!bar)return;
    bar.innerHTML='';
    
    // Status switch group (glowing dots, no emojis)
    var statusGroup=document.createElement('div');
    statusGroup.className='filter-status-group';
    statusGroup.style.display='flex';
    statusGroup.style.gap='6px';
    statusGroup.style.alignItems='center';
    
    var statusLabels={'All':'All pins','traveller':'Visiting Now','local':'Hosted by Locals'};
    var statusColors={'All':'var(--blue)','traveller':'var(--amber)','local':'var(--red)'};
    
    MAP_INTENTS.forEach(function(c){
      var on=(c.id==='All')?(MAP_ROLE==='All'&&MAP_FILTER==='All'):(MAP_ROLE===c.id);
      var b=document.createElement('button');
      b.className='chip filter-status-chip'+(on?' active':'');
      b.style.padding='7px 12px';
      b.style.display='flex';
      b.style.alignItems='center';
      b.style.gap='6px';
      var dot=document.createElement('span');
      dot.className='status-dot';
      dot.style.display='inline-block';
      dot.style.width='8px';
      dot.style.height='8px';
      dot.style.borderRadius='50%';
      dot.style.background=statusColors[c.id]||'var(--muted)';
      dot.style.boxShadow='0 0 6px '+(statusColors[c.id]||'var(--muted)');
      b.appendChild(dot);
      var label=document.createElement('span');
      label.textContent=statusLabels[c.id]||c.label;
      b.appendChild(label);
      b.onclick=(function(id){return function(){selectIntent(id);};})(c.id);
      statusGroup.appendChild(b);
    });
    
    bar.appendChild(statusGroup);
    
    // TOPICS label
    var topicsLabel=document.createElement('span');
    topicsLabel.className='filter-topics-label';
    topicsLabel.textContent='TOPICS';
    topicsLabel.style.fontSize='10px';
    topicsLabel.style.fontWeight='800';
    topicsLabel.style.letterSpacing='.12em';
    topicsLabel.style.color='var(--muted)';
    topicsLabel.style.marginLeft='12px';
    topicsLabel.style.marginRight='4px';
    topicsLabel.style.alignSelf='center';
    bar.appendChild(topicsLabel);
    
    // Topic chips row with scroll container
    var topicScroll=document.createElement('div');
    topicScroll.className='filter-topic-scroll';
    topicScroll.style.display='flex';
    topicScroll.style.gap='6px';
    topicScroll.style.overflowX='auto';
    topicScroll.style.scrollbarWidth='none';
    topicScroll.style.flex='1';
    topicScroll.style.minWidth='0';
    topicScroll.style.position='relative';
    
    MAP_VIBES.forEach(function(c){
      var b=document.createElement('button');
      b.className='chip filter-topic-chip'+(MAP_FILTER===c.id?' active':'');
      b.style.padding='7px 12px';
      b.style.flexShrink='0';
      b.style.display='flex';
      b.style.alignItems='center';
      b.style.gap='6px';
      var dot=document.createElement('span');
      dot.style.display='inline-block';
      dot.style.width='6px';
      dot.style.height='6px';
      dot.style.borderRadius='50%';
      dot.style.background='var(--violet)';
      dot.style.boxShadow='0 0 4px var(--violet)';
      b.appendChild(dot);
      var label=document.createElement('span');
      label.textContent=(c.label||c.id);
      b.appendChild(label);
      b.onclick=(function(id){return function(){setMapFilter(id);};})(c.id);
      topicScroll.appendChild(b);
    });
    
    bar.appendChild(topicScroll);
    
    // Arrow button for scrolling
    var arrowBtn=document.createElement('button');
    arrowBtn.className='filter-scroll-arrow';
    arrowBtn.textContent='→';
    arrowBtn.style.padding='7px 10px';
    arrowBtn.style.flexShrink='0';
    arrowBtn.style.background='rgba(255,255,255,.08)';
    arrowBtn.style.border='1px solid rgba(255,255,255,.12)';
    arrowBtn.style.borderRadius='999px';
    arrowBtn.style.color='var(--text)';
    arrowBtn.style.cursor='pointer';
    arrowBtn.style.fontSize='14px';
    arrowBtn.style.fontWeight='700';
    arrowBtn.setAttribute('aria-label','Scroll topics');
    arrowBtn.onclick=function(){
      topicScroll.scrollBy({left:200,behavior:'smooth'});
    };
    bar.appendChild(arrowBtn);
    
    // Right-edge fade
    var fade=document.createElement('div');
    fade.className='filter-topic-fade';
    fade.style.position='absolute';
    fade.style.right='0';
    fade.style.top='0';
    fade.style.bottom='0';
    fade.style.width='40px';
    fade.style.background='linear-gradient(to right,transparent,var(--ink))';
    fade.style.pointerEvents='none';
    fade.style.zIndex='1';
    topicScroll.style.position='relative';
    topicScroll.appendChild(fade);
    
    var rb=document.getElementById('mapRoleBar');
    if(rb)rb.style.display='none';
  }catch(e){}
}
function setMemoryFilter(f){
  try{
    window._memFilter=f||'all';
    renderMemoryFilters();
    applyMapMode();
  }catch(e){}
}

function renderMemoryFilters(){
  try{
    var bar=document.getElementById('mapFilterBar');if(!bar)return;
    bar.innerHTML='';
    var filters=[
      {id:'all',label:'All'},
      {id:'mine',label:'Mine'},
      {id:'tagged',label:'Tagged with me'},
      {id:'challenges',label:'Challenges'}
    ];
    var active=window._memFilter||'all';
    var group=document.createElement('div');
    group.style.display='flex';
    group.style.gap='6px';
    group.style.alignItems='center';
    filters.forEach(function(f){
      var b=document.createElement('button');
      b.className='chip filter-status-chip'+(active===f.id?' active':'');
      b.style.padding='7px 12px';
      b.style.display='flex';
      b.style.alignItems='center';
      b.style.gap='6px';
      var dot=document.createElement('span');
      dot.style.display='inline-block';
      dot.style.width='8px';
      dot.style.height='8px';
      dot.style.borderRadius='50%';
      dot.style.background=f.id==='all'?'var(--blue)':f.id==='mine'?'var(--amber)':'var(--red)';
      dot.style.boxShadow='0 0 6px '+(f.id==='all'?'var(--blue)':f.id==='mine'?'var(--amber)':'var(--red)');
      b.appendChild(dot);
      var label=document.createElement('span');
      label.textContent=f.label;
      b.appendChild(label);
      b.onclick=(function(id){return function(){setMemoryFilter(id);};})(f.id);
      group.appendChild(b);
    });
    // Footprint sub-toggle (inside Memories mode, never a third mode)
    var fp=document.createElement('button');
    fp.id='footprintToggle';
    fp.className='chip filter-status-chip'+(_footprintOn?' active':'');
    fp.style.padding='7px 12px';
    fp.style.display='flex';
    fp.style.alignItems='center';
    fp.style.gap='6px';
    fp.setAttribute('aria-pressed',_footprintOn?'true':'false');
    fp.setAttribute('aria-label','Toggle my footprint view');
    fp.innerHTML='<svg class="stamp-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false" style="width:14px;height:14px;"><path d="M12 21s7-5.3 7-11a7 7 0 1 0-14 0c0 5.7 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg><span>Footprint</span>';
    fp.onclick=function(){footprintToggle();};
    group.appendChild(fp);
    bar.appendChild(group);

    // Hide role bar
    var rb=document.getElementById('mapRoleBar');
    if(rb)rb.style.display='none';

    // Empty state check
    checkMemoryEmptyState();
  }catch(e){}
}

function checkMemoryEmptyState(){
  try{
    if(_mapMode!=='memories')return;
    if(!window.EtieCloud||!window.EtieCloud.fetchMyMemories)return;
    window.EtieCloud.fetchMyMemories(function(logs){
      try{
        var photoLogs=(logs||[]).filter(function(l){return l&&l.lat!=null&&l.lng!=null&&l.photo_url;});
        // Apply filter
        var filter=window._memFilter||'all';
        var myId=null;try{myId=myUid();}catch(e){}
        if(filter==='mine'){
          photoLogs=photoLogs.filter(function(l){return l.user_id===myId;});
        }else if(filter==='tagged'){
          photoLogs=photoLogs.filter(function(l){return l.tagged_user_id===myId;});
        }
        if(!photoLogs.length){
          // Show empty state
          var empty=document.getElementById('mapEmptyBanner');
          if(empty){
            empty.classList.remove('hidden');
            empty.innerHTML='No memories yet. Add your first. <button onclick="openStandaloneLog()" style="margin-left:8px;padding:8px 16px;min-height:44px;background:#f43f5e;color:#fff;border:0;border-radius:8px;cursor:pointer;font-size:12px;font-weight:600;">+ Add</button>';
          }
        }else{
          var empty=document.getElementById('mapEmptyBanner');
          if(empty)empty.classList.add('hidden');
        }
      }catch(e){}
    });
  }catch(e){}
}

function setMapFilter(cat){MAP_FILTER=(MAP_FILTER===cat)?'All':cat;renderMapFilter();renderMapPins();}
function selectIntent(id){if(id==='All'){MAP_ROLE='All';MAP_FILTER='All';}else{MAP_ROLE=id;}renderMapFilter();renderMapPins();}
function renderChallengePinsOnMap(){
  try{
    if(!window.EtieCloud||!window.EtieCloud.isChallengesEnabled)return;
    window.EtieCloud.isChallengesEnabled(function(enabled){
      if(!enabled){return;}
      window.EtieCloud.isChallengesAllowed(function(allowed){
        if(!allowed){return;}
        if(!window.EtieCloud.fetchActiveChallenges||!_map)return;
    // Remove old challenge markers
    if(_map._challengeMarkers){_map._challengeMarkers.forEach(function(m){try{m.remove();}catch(e){}});}
    _map._challengeMarkers=[];
    window.EtieCloud.fetchActiveChallenges(function(chs){
      try{
        if(!chs||!chs.length)return;
        chs.forEach(function(ch){
          if(ch.lat==null||ch.lng==null)return;
          var el=document.createElement('div');
          el.style.cssText='width:48px;height:48px;border-radius:50%;background:linear-gradient(135deg,#FBBF24,#f59e0b);border:3px solid #fff;box-shadow:0 0 16px rgba(251,191,36,.6),0 4px 12px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;font-size:18px;cursor:pointer;position:relative;';
          el.textContent='⚡';
          var badge=document.createElement('div');
          badge.style.cssText='position:absolute;bottom:-4px;right:-4px;background:#FBBF24;color:#000;font-size:7px;font-weight:900;padding:1px 4px;border-radius:999px;white-space:nowrap;';
          badge.textContent='CHALLENGE';
          el.appendChild(badge);
          el.onclick=function(e){try{e.stopPropagation();e.preventDefault();}catch(_){} openChallengeThread(ch.id);};
          var mk=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat([ch.lng,ch.lat]).addTo(_map);
          _map._challengeMarkers.push(mk);
        });
      }catch(e){console.error('renderChallengePinsOnMap',e);}
    });
      });
    });
  }catch(e){}
}

function renderMapPins(){
  try{
    if(!window.maplibregl||!document.getElementById('hkMap'))return;
    initHKMap();if(!_map)return;
    _pinMarkers.forEach(function(m){try{m.remove();}catch(e){}});
    _pinMarkers=[];
    // Clear existing pin layers
    ['pins','pin-clusters'].forEach(function(id){
      if(_map.getLayer(id))_map.removeLayer(id);
      if(_map.getSource(id))_map.removeSource(id);
    });
    var pins=visibleMapPins();
    // Group pins by rounded coordinates to detect overlaps
    var pinGroups={};
    pins.forEach(function(p){
      var key=Math.round(p.lat*1000)+','+Math.round(p.lng*1000); // ~100m precision
      if(!pinGroups[key])pinGroups[key]=[];
      pinGroups[key].push(p);
    });
    // Render each group with spread for overlapping pins
    Object.keys(pinGroups).forEach(function(key){
      var group=pinGroups[key];
      if(group.length===1){
        renderSinglePin(group[0]);
      }else{
        renderPinCluster(group);
      }
    });
    // Render 24h Echoes (ended hooks within 24h)
    try{
      var now=Date.now();
      pins.forEach(function(p){
        try{
          var state=getPinLifecycleState(p);
          if(state!=='ended')return;
          var endAt=validTs(p.hangoutEndAt)||validTs(p.expires_at);
          if(!endAt)return;
          var hoursSinceEnd=(now-endAt)/3600000;
          if(hoursSinceEnd>24||hoursSinceEnd<0)return;
          // Don't render echo if already rendered as a pin
          var coords=pinLatLng(p);
          var el=document.createElement('div');
          el.className='echo-marker';
          el.style.cssText='width:32px;height:32px;border-radius:50%;background:rgba(139,92,246,.2);border:2px solid #8b5cf6;display:flex;align-items:center;justify-content:center;font-size:14px;cursor:pointer;animation:echoPulse 2s ease-in-out infinite;';
          el.innerHTML='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--violet)" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
          var mk=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat([coords[1],coords[0]]).addTo(_map);
          mk.getElement().addEventListener('click',function(e){try{e.stopPropagation();}catch(_){} _pinJustClicked=true;setTimeout(function(){_pinJustClicked=false;},300); openPinDetail(p.id);});
          _pinMarkers.push(mk);
        }catch(e){}
      });
    }catch(e){}
    function renderSinglePin(p){
      try{
        var coords=pinLatLng(p);
        var fresh=(Date.now()-(p.ts||0))<3600*1000?' sq-pin-fresh':'';
        var expired=isPinExpired(p)?' sq-pin-expired':'';
        var prole=((p.derivedRole||p.role)==='local')?'local':'traveller';
        // Determine color: red=local, amber=traveller, pink=other, blue=me (when Share location On)
        var isMe=false;
        try{var myId=myUid();isMe=!!(myId&&p.authorId&&myId===p.authorId);}catch(e){}
        var colorClass=isMe?'me':prole;
        var el=document.createElement('div');
        el.className='sq-pin sq-pin-'+colorClass+(fresh||'')+(expired||'');
        el.innerHTML=mapCatSvg(p.category);
        el.style.width='36px';el.style.height='36px';el.style.display='flex';el.style.alignItems='center';el.style.justifyContent='center';el.style.fontSize='18px';
        var mk=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat([coords[1],coords[0]]).addTo(_map);
        mk.getElement().addEventListener('click',function(e){try{e.stopPropagation();}catch(_){} _pinJustClicked=true;setTimeout(function(){_pinJustClicked=false;},300); (function(id){return function(){openPinDetail(id);};})(p.id)();});
        _pinMarkers.push(mk);
        // Store selected state for later
        mk._pinId=p.id;
      }catch(e){}
    }
    function renderPinCluster(group){
      var center=pinLatLng(group[0]);
      var count=group.length;
      var radius=30; // pixels from center
      // Render cluster circle at center
      var clusterEl=document.createElement('div');
      clusterEl.className='sq-cluster';
      clusterEl.innerHTML='<span>'+count+'</span>';
      clusterEl.style.width='44px';clusterEl.style.height='44px';clusterEl.style.display='flex';clusterEl.style.alignItems='center';clusterEl.style.justifyContent='center';clusterEl.style.fontSize='14px';clusterEl.style.fontWeight='800';
      var clusterMarker=new maplibregl.Marker({element:clusterEl,anchor:'center'}).setLngLat([center[1],center[0]]).addTo(_map);
      clusterMarker.getElement().addEventListener('click',function(e){try{e.stopPropagation();}catch(_){} _pinJustClicked=true;setTimeout(function(){_pinJustClicked=false;},300); _map.flyTo({center:[center[1],center[0]],zoom:Math.min(_map.getZoom()+2,16),duration:500});});
      _pinMarkers.push(clusterMarker);
      // Render individual pins spread around center
      group.forEach(function(p,i){
        var angle=(i/group.length)*2*Math.PI;
        try{
          var fresh=(Date.now()-(p.ts||0))<3600*1000?' sq-pin-fresh':'';
          var expired=isPinExpired(p)?' sq-pin-expired':'';
          var prole=((p.derivedRole||p.role)==='local')?'local':'traveller';
          var isMe=false;
          try{var myId=myUid();isMe=!!(myId&&p.authorId&&myId===p.authorId);}catch(e){}
          var colorClass=isMe?'me':prole;
          var el=document.createElement('div');
          el.className='sq-pin sq-pin-'+colorClass+(fresh||'')+(expired||'');
          el.innerHTML=mapCatSvg(p.category);
          el.style.width='36px';el.style.height='36px';el.style.display='flex';el.style.alignItems='center';el.style.justifyContent='center';el.style.fontSize='18px';
          var offsetLat=center[0]+(radius/111000)*Math.cos(angle);
          var offsetLng=center[1]+(radius/111000)*Math.sin(angle)/Math.cos(center[0]*Math.PI/180);
          var mk=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat([offsetLng,offsetLat]).addTo(_map);
          mk.getElement().addEventListener('click',function(e){try{e.stopPropagation();}catch(_){} _pinJustClicked=true;setTimeout(function(){_pinJustClicked=false;},300); (function(id){return function(){openPinDetail(id);};})(p.id)();});
          _pinMarkers.push(mk);
        }catch(e){}
      });
    }
    // Auto-fit once on initial load
    if(!_map._autoFitted && _pinMarkers.length > 0){
      _map._autoFitted = true;
      try{
        var coords = _pinMarkers.map(function(m){return m.getLngLat();});
        if(coords.length === 1){
          _map.flyTo({center:[coords[0].lng, coords[0].lat], zoom:14, duration:800});
        } else {
          var bounds = coords.reduce(function(b,c){return b.extend(c);}, new maplibregl.LngLatBounds(coords[0], coords[0]));
          _map.fitBounds(bounds, {padding:{top:80,bottom:80,left:260,right:80}, maxZoom:14, duration:800});
        }
      }catch(e){}
    }
  }catch(e){}
}
function selectHookCategory(el,v){try{var c=document.getElementById('hookInterestPills');if(c)Array.prototype.forEach.call(c.querySelectorAll('.chip'),function(x){x.classList.remove('active');});if(el)el.classList.add('active');_hookDraft.category=v;_hookDraft.categoryTouched=true;}catch(e){try{_hookDraft.category=v;_hookDraft.categoryTouched=true;}catch(_){}}}
function setHookRole(v){
  try{
    _hookDraft.role=(v==='local')?'local':'traveller';
    var t=document.getElementById('hookRoleTrav'),l=document.getElementById('hookRoleLocal');
    if(t)t.classList.toggle('active',_hookDraft.role==='traveller');
    if(l)l.classList.toggle('active',_hookDraft.role==='local');
    try{renderHookRoleLine();}catch(e){}
  }catch(e){}
}
var HOOK_PRESETS=[
  {cat:'dubious quests and giggles',emoji:'💃',label:'dance? or even better... salsa?',title:'Salsa & Bachata night — down for a dance?'},
  {cat:'time for a cuppa tea / coffee!',emoji:'🥟',label:'foodie time?',title:'Foodie run — hunting for hidden local gems'},
  {cat:'are you a fellow alcoholic?',emoji:'🍸',label:'drinks in soho?',title:'Casual drinks & speakeasy in Soho'},
  {cat:'letterboxd date',emoji:'🎬',label:'letterboxd? sounds like movie movie',title:'Movie night for film heads'}
];
function applyHookPreset(i){
  try{
    var p=HOOK_PRESETS[i];if(!p)return;
    _hookDraft.category=p.cat;_hookDraft.categoryTouched=true;
    try{var c=document.getElementById('hookInterestPills');if(c)Array.prototype.forEach.call(c.querySelectorAll('.chip'),function(x){var oc=x.getAttribute('onclick')||'';x.classList.toggle('active',oc.indexOf("'"+p.cat+"'")!==-1);});}catch(e){}
    var ht0=document.getElementById('hookTitle');if(ht0)ht0.value=p.title.slice(0,60);
    hookCountTick();
  }catch(e){}
}
function selectHookWindow(el,v){
  try{
    _hookDraft.window='custom';
    var c=document.getElementById('hookWindowPills');
    if(c)Array.prototype.forEach.call(c.querySelectorAll('.chip'),function(x){x.classList.remove('active');});
    if(el)el.classList.add('active');
    var drawer=document.getElementById('customTimeDrawer');
    if(drawer)drawer.classList.remove('hidden');
  }catch(e){_hookDraft.window='custom';}
}
function selectHookDuration(el){
  try{
    if(!el)return;
    var c=document.getElementById('hookDurationPills');
    if(c)Array.prototype.forEach.call(c.querySelectorAll('.chip'),function(x){x.classList.remove('active');});
    el.classList.add('active');
    var dur=el.getAttribute('data-duration');
    _hookDraft.duration=dur;
    var endRow=document.getElementById('customEndTimeRow');
    var endInput=document.getElementById('customEndTime');
    if(dur==='none'){
      if(endRow)endRow.style.display='none';
      if(endInput){endInput.value='';endInput.removeAttribute('readonly');endInput.placeholder='No expiry — pin stays until you log it';}
    }else{
      if(endRow)endRow.style.display='';
      if(endInput){endInput.setAttribute('readonly','true');}
      updateEndTimeFromDuration();
    }
  }catch(e){}
}
function updateEndTimeFromDuration(){
  try{
    var dateStr=document.getElementById('customDate')?.value;
    var startStr=document.getElementById('customStartTime')?.value;
    var dur=_hookDraft.duration||'3h';
    var endInput=document.getElementById('customEndTime');
    if(!dateStr || !startStr || !endInput || dur==='none') return;
    var start=new Date(dateStr+'T'+startStr).getTime();
    var ms=parseDurationMs(dur);
    var end=new Date(start+ms);
    var hh=String(end.getHours()).padStart(2,'0');
    var mm=String(end.getMinutes()).padStart(2,'0');
    endInput.value=hh+':'+mm;
  }catch(e){}
}
function parseDurationMs(dur){
  var m=dur.match(/^(\d+)([hd])$/);
  if(!m) return 3*3600*1000;
  var n=parseInt(m[1],10);
  return m[2]==='h'?n*3600*1000:n*24*3600*1000;
}
function hookCap(d){
  try{
    _hookDraft.capacity=Math.min(4,Math.max(2,(_hookDraft.capacity||3)+d));
    var v=document.getElementById('hookCapVal');if(v)v.textContent=_hookDraft.capacity;
    var h=document.getElementById('hookCapHint');
    if(h){
      var cap=_hookDraft.capacity;
      h.textContent=cap===2?'You + 1 guest (1-on-1)':(cap===3?'You + 2 guests (Trio)':'You + 3 guests (Group Max)');
    }
  }catch(e){}
}
function toggleHookRole(){try{setHookRole(_hookDraft.role==='local'?'traveller':'local');renderHookRoleLine();}catch(e){}}
function renderHookRoleLine(){
  try{
    var r=document.getElementById('hookRolePill');
    if(r)r.textContent=_hookDraft.role==='local'?'🇭🇰 Local Host':'✈️ Traveller';
  }catch(e){}
}
function windowExpires(w,nowTs){
  try{
    if(_hookDraft && _hookDraft.duration && _hookDraft.duration!=='none'){
      var dateStr=document.getElementById('customDate')?.value;
      var startStr=document.getElementById('customStartTime')?.value;
      if(dateStr && startStr){
        var start=new Date(dateStr+'T'+startStr).getTime();
        var ms=parseDurationMs(_hookDraft.duration);
        var end=start+ms;
        return {s:start,e:end};
      }
    }
    if(_hookDraft && _hookDraft.duration==='none'){
      return {s:nowTs,e:null}; // no expiry
    }
    var dateStr=document.getElementById('customDate')?.value;
    var startStr=document.getElementById('customStartTime')?.value;
    var endStr=document.getElementById('customEndTime')?.value;
    if(!dateStr || !startStr){
      return {s:nowTs,e:nowTs+3*3600*1000};
    }
    var start=new Date(dateStr+'T'+startStr).getTime();
    var end=endStr ? new Date(dateStr+'T'+endStr).getTime() : start+3*3600*1000;
    if(end<=start) end=start+3*3600*1000;
    return {s:start,e:end};
  }catch(e){return {s:nowTs,e:nowTs+3*3600*1000};}
}
function hookCountTick(){
  try{
    var t=document.getElementById('hookText');var c=document.getElementById('hookCount');
    if(t&&c)c.textContent=(t.value||'').length+' / 140';
  }catch(e){}
}
function renderHookPresets(){
  try{
    var box=document.getElementById('hookPresets');
    if(!box) return;
    box.innerHTML='';
    HOOK_PRESETS.forEach(function(p,i){
      var btn=document.createElement('button');
      btn.className='chip preset-chip';
      btn.textContent=p.emoji+' '+p.label;
      btn.onclick=function(){applyHookPreset(i);};
      box.appendChild(btn);
    });
  }catch(e){}
}
function openDropHook(){
  try{
    if(needProfile('drop a hook'))return;
    var startRole='traveller';
    try{startRole=(ETIE.derivedRole||ETIE.activeRole)==='local'?'local':'traveller';}catch(e){}
    _hookDraft={category:'general',categoryTouched:false,role:startRole,window:'custom',capacity:3,customStart:null,customEnd:null,photos:[]};
    var _lh={};try{_lh=ETIE.lastHook||{};}catch(e){}
    var ht0=document.getElementById('hookTitle');if(ht0)ht0.value=_lh.title||'';
    _hookDraft.capacity=3;hookCap((Math.min(4,Math.max(2,parseInt(_lh.capacity,10)||3)))-3);renderHookRoleLine();
    renderHookPresets();
    try{
      var pc=document.getElementById('hookInterestPills');
      if(pc)Array.prototype.forEach.call(pc.querySelectorAll('.chip'),function(x){
        var oc=x.getAttribute('onclick')||'';
        x.classList.toggle('active',!!(_lh.category&&oc.indexOf("'"+_lh.category+"'")!==-1));
      });
      if(_lh.category)_hookDraft.category=_lh.category;
      if(_lh.category)_hookDraft.categoryTouched=true;
    }catch(e){}
    var _now=new Date();
    var _p2=function(n){return (n<10?'0':'')+n;};
    var _start=new Date(_now.getTime()+60*60*1000); // default start 1h out so fresh pins open Accepting
    var _today=_start.getFullYear()+'-'+_p2(_start.getMonth()+1)+'-'+_p2(_start.getDate());
    var cd=document.getElementById('customDate'); if(cd) cd.value=_today;
    var cst=document.getElementById('customStartTime'); if(cst) cst.value=_p2(_start.getHours())+':'+_p2(_start.getMinutes());
    var cet=document.getElementById('customEndTime'); if(cet) cet.value='';
    var pv=document.getElementById('hookPhotoPreview'); if(pv) pv.innerHTML='';
    _hookDraft.duration='3h';
    try{
      var _dp=document.querySelector('#hookDurationPills [data-duration="'+((_lh&&_lh.duration)||'3h')+'"]');
      if(!_dp)_dp=document.querySelector('#hookDurationPills [data-duration="3h"]');
      selectHookDuration(_dp);
    }catch(e){selectHookDuration(document.querySelector('#hookDurationPills [data-duration="3h"]'));}
    try{var _hr=document.getElementById('hookRegion');if(_hr&&_lh&&_lh.region)_hr.value=_lh.region;}catch(e){}
    var cd=document.getElementById('customDate');
    var cst=document.getElementById('customStartTime');
    if(cd)cd.onchange=updateEndTimeFromDuration;
    if(cst)cst.onchange=updateEndTimeFromDuration;
    // no tap yet → no coords, no guess; Drop Pin stays blocked until the user taps
    var o=document.getElementById('dropHookModal');if(o){o.classList.remove('hidden');try{var _mb=o.querySelector('.chat-popup-body');if(_mb)_mb.scrollTop=0;}catch(e){}}
    var li=document.getElementById('hookLocation');
    if(li){li.value=window._pendingDropGuess||(_dropPoint?('Near '+nearestDistrictLabel(_dropPoint.lat,_dropPoint.lng)):'');window._pendingDropGuess=null;}
    var ht=document.getElementById('hookText');if(ht){ht.value=(_lh&&_lh.hook)||'';var ph='';try{ph=(ETIE.traveller&&ETIE.traveller.bio)||'';}catch(e){}ht.placeholder=ph||"e.g. Grabbing late-night claypot rice in Sham Shui Po—who's down to join?";}
    hookCountTick();setHookRole(_hookDraft.role);
    if(_dropMarker){try{_dropMarker.remove();}catch(e){}_dropMarker=null;}
    if(_dropPoint){try{_dropMarker=new maplibregl.Marker({color:'#3ddc97'}).setLngLat([_dropPoint.lng,_dropPoint.lat]).addTo(_map);}catch(e){}}
  }catch(e){}
}
function closeDropHook(){try{var o=document.getElementById('dropHookModal');if(o)o.classList.add('hidden');}catch(e){}}
function handleHookPhotos(input){
  try{
    var files=Array.from(input.files||[]).slice(0,3);
    if(!files.length) return;
    var pv=document.getElementById('hookPhotoPreview'); if(!pv) return;
    files.forEach(function(file){
      if(_hookDraft.photos.length>=3) return;
      var reader=new FileReader();
      reader.onload=function(e){
        _hookDraft.photos.push({dataUrl:e.target.result,name:file.name,type:file.type});
        renderHookPhotoPreviews();
      };
      reader.readAsDataURL(file);
    });
    input.value='';
  }catch(e){}
}
function renderHookPhotoPreviews(){
  try{
    var pv=document.getElementById('hookPhotoPreview'); if(!pv) return;
    pv.innerHTML='';
    (_hookDraft.photos||[]).forEach(function(p,idx){
      var wrap=document.createElement('div'); wrap.style.position='relative'; wrap.style.width='80px'; wrap.style.height='80px'; wrap.style.borderRadius='12px'; wrap.style.overflow='hidden'; wrap.style.flexShrink='0';
      var im=document.createElement('img'); im.src=p.dataUrl; im.style.width='100%'; im.style.height='100%'; im.style.objectFit='cover'; wrap.appendChild(im);
      var del=document.createElement('button'); del.textContent='✕'; del.style.position='absolute'; del.style.top='4px'; del.style.right='4px'; del.style.width='20px'; del.style.height='20px'; del.style.borderRadius='50%'; del.style.background='rgba(0,0,0,.7)'; del.style.border='none'; del.style.color='#fff'; del.style.fontSize='12px'; del.style.cursor='pointer'; del.onclick=function(){_hookDraft.photos.splice(idx,1);renderHookPhotoPreviews();}; wrap.appendChild(del);
      pv.appendChild(wrap);
    });
  }catch(e){}
}
function pinSyncState(p){
  try{
    if(!p)return 'local';
    if(p.syncState==='live'||p.syncState==='syncing'||p.syncState==='local')return p.syncState; // explicit last-push outcome wins (incl. guests on host pins)
    if(p.origin==='cloud'||p.cloudId)return 'live'; // legacy pins pushed before sync tracking
    return 'local';
  }catch(e){return 'local';}
}
function paintSyncBadge(el,p){
  try{
    if(!el)return;
    var st=pinSyncState(p);
    el.style.display='';
    el.className='small sync-badge sync-'+st;
    var label=st==='live'?'':(st==='syncing'?'⏳ Sharing…':'📴 Not synced');
    try{if(st!=='live'&&p.syncError)label+=' · '+p.syncError;}catch(e){}
    el.textContent=label;
    if(!label)el.style.display='none';
  }catch(e){}
}
function markPinSynced(pinId,ok){
  // callback from EtieCloud.pushPin: flip honest sync state without touching anything else
  try{
    var arr=ETIE.mapPins||[];
    for(var i=0;i<arr.length;i++){var p=arr[i];if(p&&(p.id===pinId)){p.syncState=ok?'live':'local';break;}}
    saveState();renderMapPins();
    try{
      if(window._openPinId===pinId){
        var sb=document.getElementById('pinSyncBadge');
        if(sb)paintSyncBadge(sb,findPin(pinId));
      }
    }catch(e){}
  }catch(e){}
}
function persistPinCloud(pin){
  try{if(window.EtieCloud&&window.EtieCloud.pushPin)window.EtieCloud.pushPin(pin);}catch(e){}
}
function retryLocalPins(){
  // upload pins that never reached the cloud: signed-out drops AND failed updates
  // (e.g. a join request that was rejected by RLS). Called once a session exists.
  try{
    var arr=ETIE.mapPins||[],n=0;
    for(var i=0;i<arr.length&&n<20;i++){
      var p=arr[i];
      if(!p)continue;
      try{if(isPinExpired(p))continue;}catch(e){}
      var st=pinSyncState(p);
      if(st!=='local')continue;
      if(p.origin!=='local'&&!p.syncState)continue; // untouched cloud pins stay put
      p.syncState='syncing';p.syncError=null;
      try{persistPinCloud(p);n++;}catch(e){}
    }
    if(n){saveState();renderMapPins();}
  }catch(e){}
}
function saveDropHook(){
  try{
    if(!_dropPoint){toast('Tap the map first to place your pin.');return;}
    var title=((document.getElementById('hookTitle')||{}).value||'').trim().slice(0,60);
    var loc=((document.getElementById('hookLocation')||{}).value||'').trim().replace(/^\s*near\s+/i,'');
    var details=((document.getElementById('hookText')||{}).value||'').trim().slice(0,140);
    if(!title){toast('Give it a title first.');return;}
    var _dStr=((document.getElementById('customDate')||{}).value||'').trim();
    var _sStr=((document.getElementById('customStartTime')||{}).value||'').trim();
    if(!_dStr||!_sStr){toast('Pick a date and start time first.');return;}
    if(!_hookDraft.categoryTouched){toast('Pick a category first.');return;}
    if(!loc){toast('Name the pin location first.');return;}
    var nm=hookNick(),vf=hookVerified();
    var nowTs=Date.now();
    var win=windowExpires(_hookDraft.window||'now',nowTs);
    var cap=Math.min(4,Math.max(2,_hookDraft.capacity||3));
    var hook=details||title;
    // guarantee a filterable category even if no chip was tapped ('general'/'Food' match nothing)
    try{
      var _okCat=(typeof MAP_VIBES!=='undefined')&&MAP_VIBES.some(function(v){return v.id===_hookDraft.category;});
      if(!_okCat)_hookDraft.category='something else on your mind?';
    }catch(e){try{_hookDraft.category='something else on your mind?';}catch(_){}}
    var startsAt=win.s, endsAt=win.e;
    // Lifecycle timestamps. isoOrNull prevents new Date(null) -> 1970-01-01, which
    // made "No expiry" hooks invisible to every other device (vanish time in the past).
    var requestCutoffAt=endsAt; // requests stay open while spots remain, up to hangout end
    var hangoutEndAt=endsAt;
    var pinVanishAt=endsAt ? endsAt + 2*60*60*1000 : null;
    var pin={id:'pin-'+nowTs,kind:'hook',title:title,category:_hookDraft.category,role:_hookDraft.role,derivedRole:(function(){try{return ETIE.derivedRole||_hookDraft.role;}catch(e){return _hookDraft.role;}})(),authorId:(function(){try{return myUid();}catch(e){return null;}})(),
      starts_at:isoOrNull(startsAt),ends_at:isoOrNull(endsAt),expires_at:isoOrNull(endsAt),
      requestCutoffAt:isoOrNull(requestCutoffAt),
      hangoutEndAt:isoOrNull(hangoutEndAt),
      pinVanishAt:isoOrNull(pinVanishAt),
      capacity:cap,spotsAvailable:cap,
      name:nm,verified:vf,location:loc,lat:_dropPoint.lat,lng:_dropPoint.lng,hook:hook,photos:(_hookDraft.photos||[]).map(function(p){return p.dataUrl;}),
      region:_hookDraft.region||'HK',members:[{nick:nm,role:_hookDraft.role,verified:vf,bio:((ETIE.traveller&&ETIE.traveller.bio)||'').slice(0,140)}],pending:[],requests:[],status:'active',
      ts:Date.now(),origin:'local',cloudId:null,syncState:(function(){try{return (window.EtieCloud&&window.EtieCloud.getSession&&window.EtieCloud.getSession())?'syncing':'local';}catch(e){return 'local';}})()};
    if(_hookDraft.window==='custom'){
      var cs=document.getElementById('customDate')?.value;
      var cst=document.getElementById('customStartTime')?.value;
      var cet=document.getElementById('customEndTime')?.value;
      if(cs && cst) pin.customStart=cs+'T'+cst;
      if(cs && cet) pin.customEnd=cs+'T'+cet;
    }
    // Region for dynamic flag
    var reg=document.getElementById('hookRegion');
    if(reg) pin.region=reg.value;
    if(!ETIE.mapPins)ETIE.mapPins=[];
    // remember this drop so the next sheet opens prefilled (photos excluded on purpose)
    try{ETIE.lastHook={title:title,hook:hook,category:_hookDraft.category,capacity:cap,duration:(_hookDraft.duration||'3h'),region:((document.getElementById('hookRegion')||{}).value||'HK')};}catch(e){}
    ETIE.mapPins.push(pin);
    saveState();persistPinCloud(pin);
    _dropPoint=null;
    if(_dropMarker){try{_dropMarker.remove();}catch(e){}_dropMarker=null;}
    closeDropHook();renderMapPins();
    toast(pin.syncState==='local'?'Hook saved on this device only — sign in to share it live.':'Hook dropped — sharing live.');
  }catch(e){toast('Could not drop pin.');}
}
function findPin(id){var all=allMapPins();for(var i=0;i<all.length;i++)if(all[i].id===id)return all[i];return null;}
function storePin(p){
  // write a normalized pin back into ETIE.mapPins (matched by id or cloudId)
  try{
    var arr=ETIE.mapPins||[];
    for(var i=0;i<arr.length;i++){
      if(arr[i]&&(arr[i].id===p.id||(p.cloudId&&arr[i].cloudId===p.cloudId))){arr[i]=p;break;}
    }
    ETIE.mapPins=arr;saveState();persistPinCloud(p);
  }catch(e){}
}
function isPinExpired(p){try{var t=validTs(p.expires_at);return t===null?false:t<Date.now();}catch(e){return false;}}
function checkAndExpireRequests(p){
  try{
    var now=Date.now(),changed=false;
    (p.requests||[]).forEach(function(r){
      if(r.status!=='pending') return;
      // Expire after 30 minutes (1800000ms)
      if(now - r.createdAt > 30*60*1000){
        r.status='expired';
        r.updatedAt=now;
        r.expiredReason='timeout';
        changed=true;
      }
      // Expire if pin is expired
      else if(isPinExpired(p)){
        r.status='expired';
        r.updatedAt=now;
        r.expiredReason='hook_expired';
        changed=true;
      }
    });
    if(changed) storePin(p);
    return changed;
  }catch(e){return false;}
}
function groupBadgeText(p){
  var n=(p.members||[]).length,cap='';
  try{var c=parseInt(p.capacity,10);if(c>=2&&c<=4){var open=Math.max(0,c-n);cap=open===0?' · Full':' · '+open+(open===1?' spot open':' spots open');}}catch(e){}
  if(isPinExpired(p))return 'Ended — log it';
  try{if(getPinLifecycleState(p)==='requests_closed')return 'Requests closed'+cap;}catch(e){}
  if(p.status==='trio'||n>=3)return '3 Connected'+cap;
  if(p.status==='pair'||n===2)return '1-on-1 Meetup'+cap;
  return 'Active'+cap;
}
var _expiryToasted={};
function sweepExpiredPins(){
  try{
    var now=Date.now(),changed=false,me=hookNick();
    (ETIE.mapPins||[]).forEach(function(raw){
      try{
        if(!raw||raw.kind==='guide'||raw.lat==null)return;
        var vanishAt=(function(){var t=validTs(raw.pinVanishAt);if(t!==null)return t;var e=validTs(raw.expires_at);return e===null?0:e+2*60*60*1000;})();
        // Pin vanishes from map after hangoutEndAt + 2hr buffer
        if(vanishAt && vanishAt < now && raw.status!=='archived'){
          raw.status='archived';changed=true;
          // Auto-archive to memory log for all members
          (raw.members||[]).forEach(function(m){
            try{addToMemoryLog(m.nick||m.uid, raw);}catch(e){}
          });
          if(raw.name===me&&!_expiryToasted[raw.id]){_expiryToasted[raw.id]=1;setTimeout((function(t){return function(){toast('🔥 “'+t+'” ended — it\'s now in your Memory Log.');};})((raw.title||raw.location||'Your hook')),1500);}
        } else {
          var ex=validTs(raw.expires_at)||0;
          if(ex&&ex<now&&raw.status==='active'){
            raw.status='pending_memory_log';changed=true;
            if(raw.name===me&&!_expiryToasted[raw.id]){_expiryToasted[raw.id]=1;setTimeout((function(t){return function(){toast('🔥 “'+t+'” ended — log the memory!');};})((raw.title||raw.location||'Your hook')),1500);}
          }
        }
        // Check and expire pending requests
        if(checkAndExpireRequests(raw)) changed=true;
      }catch(e){}
    });
    if(changed){saveState();try{(ETIE.mapPins||[]).forEach(function(raw){try{if(raw&&(raw.status==='pending_memory_log'||raw.status==='archived'))persistPinCloud(raw);}catch(e){}});}catch(e){}}
    return changed;
  }catch(e){return false;}
}
function openPinDetail(id){
  try{
    var p=findPin(id);if(!p){toast('Pin not found.');return;}
    checkAndExpireRequests(p);
    _openPinId=id;
    var me=hookNick();
    var myId=null;try{myId=myUid();}catch(e){}
    // host = author by user id (nicknames are not unique — never use them for permissions).
    var isHost=!!(myId&&p.authorId&&myId===p.authorId);
    var isMember=(p.members||[]).some(function(m){return m.uid?m.uid===myId:m.nick===me;});
    if(isHost)isMember=true;
    // find this user's request if any
    var myReq=null;
    (p.requests||[]).forEach(function(r){if(r.uid===myId||r.nick===me)myReq=r;});
    var reqStatus=myReq?myReq.status:null; // 'pending' | 'approved' | 'declined' | 'expired'
    var nn=document.getElementById('pinNick');if(nn)nn.textContent=p.name||'Someone';
    var av2=document.getElementById('pinAvatar');if(av2)av2.textContent=((p.name||'?').charAt(0)||'?').toUpperCase();
    var cb=document.getElementById('pinChatBtn');if(cb)cb.style.display=isMember?'':'none';
    var lb=document.getElementById('pinLogBtn');if(lb)lb.style.display=isMember?'':'none';
    try{renderPinLogs(p.id);}catch(e){}
    var vb=document.getElementById('pinVerified');if(vb){vb.textContent=p.verified?'Verified':'';vb.style.display=p.verified?'':'none';}
    var rb=document.getElementById('pinRoleBadge');if(rb){var pr=(p.role==='local')?'local':'traveller';rb.textContent=(pr==='local'?getRegionFlag(p)+' ':'')+(pr==='local'?'Local host':'Visiting');rb.classList.toggle('city-host',pr==='local');}
    var ptt=document.getElementById('pinTitle');if(ptt)ptt.textContent=p.title||p.location||'Hook';
    var ph=document.getElementById('pinHook');var hookTxt=p.hook||'';
    // Only show hook text if it differs from the title (avoid repetition)
    if(ph){
      if(hookTxt && hookTxt !== (p.title||'')){
        ph.textContent=hookTxt;
        ph.style.display='';
        var hl=document.querySelector('.hook-label');
        if(hl)hl.style.display='';
      }else{
        ph.style.display='none';
        var hl2=document.querySelector('.hook-label');
        if(hl2)hl2.style.display='none';
      }
    }
    var lc=document.getElementById('pinLoc');
    if(lc){var locTxt=String(p.location||'Hong Kong').replace(/^\s*near\s+/i,'');lc.textContent=mapCatEmoji(p.category)+' '+getRegionFlag(p)+' Near '+locTxt;}
    var pb=document.getElementById('pinBio');if(pb){var bb=p.members&&p.members[0]&&p.members[0].bio;pb.textContent=bb||'';pb.style.display=bb?'':'none';}
    var gb=document.getElementById('pinGroupBadge');if(gb)gb.textContent=groupBadgeText(p);
    try{var _lb0=document.getElementById('pinLifecycleBadge');if(_lb0)_lb0.style.display='none';}catch(e){} // merged into group badge
    var sb=document.getElementById('pinSyncBadge');if(sb)paintSyncBadge(sb,p);
    var mem=document.getElementById('pinMembers');
    if(mem){mem.innerHTML='';var ms=p.members||[];if(ms.length===1){var s=document.createElement('span');s.className='chip';s.textContent='Going: '+(ms[0].nick||'');mem.appendChild(s);}else if(ms.length>1){var s2=document.createElement('span');s2.className='chip';s2.textContent='Going ('+ms.length+')';mem.appendChild(s2);}}
    // GUEST VIEW: request status tab
    renderGuestRequestTab(p, myReq, reqStatus, isMember, isHost);
    // HOST VIEW: pending requests with Approve/Decline
    renderHostRequestView(p, isHost);
    var del=document.getElementById('pinDeleteBtn');
    if(del)del.style.display=isHost?'':'none';
    var claim=document.getElementById('pinClaimBtn');
    // escape hatch only: orphan pins with no recorded author. Creator is host, always.
    if(claim)claim.style.display=(!isHost&&!p.authorId&&isEtieAdmin())?'':'none';
    try{fillMemoryStrip('pinMemories',p.authorId||null);}catch(e){}
    try{fillSpotsStrip('pinSpots',p.authorId||null);}catch(e){}
    var d=document.getElementById('pinDrawer');if(d){d.classList.remove('hidden');d.classList.toggle('pin-drawer-expired',isPinExpired(p));document.body.classList.add('has-open-card');}
  }catch(e){}
}
function closePinDetail(){try{_openPinId=null;var d=document.getElementById('pinDrawer');if(d)d.classList.add('hidden');document.body.classList.remove('has-open-card');}catch(e){}}

// ===== PIN LIFECYCLE STATE =====
function getPinLifecycleState(p){
  // Returns: 'active' | 'requests_closed' | 'ended' | 'vanished'
  var now=Date.now();
  var vanishAt=validTs(p.pinVanishAt);
  var hangoutEndAt=validTs(p.hangoutEndAt);
  if(hangoutEndAt===null)hangoutEndAt=validTs(p.expires_at);
  var requestCutoffAt=validTs(p.requestCutoffAt);
  if(requestCutoffAt===null)requestCutoffAt=hangoutEndAt; // open till hangout end while spots remain
  if(vanishAt!==null && now>=vanishAt) return 'vanished';
  if(hangoutEndAt!==null && now>=hangoutEndAt) return 'ended';
  if(requestCutoffAt!==null && now>=requestCutoffAt) return 'requests_closed';
  return 'active';
}
// ===== GUEST REQUEST STATUS TAB =====
function renderGuestRequestTab(p, myReq, reqStatus, isMember, isHost){
  // hide old pending note
  var wait=document.getElementById('pinPendingNote');if(wait)wait.style.display='none';
  // hide old request button (we rebuild below)
  var req=document.getElementById('pinRequestBtn');if(req)req.style.display='none';

  // hosts never need guest-status UI (no "You're in" box, no duplicate chat button)
  if(isHost){
    var _sb=document.getElementById('pinRequestStatus');if(_sb)_sb.style.display='none';
    return;
  }

  var lifecycle=getPinLifecycleState(p);
  // Don't allow new requests if requests are closed, hangout ended, or pin vanished
  if(lifecycle!=='active'){
    if(req)req.style.display='none';
  }

  // no request yet, not a member, not host → show Request to Connect (only if active)
  if(!myReq && !isMember && !isHost && lifecycle==='active'){
    if(req){req.style.display='';req.textContent='Request to Connect';req.disabled=false;req.onclick=requestPinConnect;}
    return;
  }

  // build status tab
  var statusBox=document.getElementById('pinRequestStatus');
  if(!statusBox){
    statusBox=document.createElement('div');
    statusBox.id='pinRequestStatus';
    statusBox.style.cssText='margin-top:12px;padding:12px;background:rgba(255,255,255,.05);border-radius:10px;border:1px solid rgba(255,255,255,.1);';
    var btn=document.getElementById('pinRequestBtn');
    if(btn)btn.parentNode.insertBefore(statusBox,btn.nextSibling);
  }
  var label='',cls='',actionHtml='';
  if(reqStatus==='pending'){
    label='⏳ Awaiting host approval';cls='pending';actionHtml='<button class="secondary" style="margin-top:8px;padding:10px 16px;" onclick="cancelMyRequest()">Cancel request</button>';
  }else if(reqStatus==='approved'){
    label='✅ Approved — you\'re in!';cls='approved';actionHtml='<button class="primary" style="margin-top:8px;padding:10px 16px;width:100%;" onclick="openChatDrawer(_openPinId)">Join the chat</button>';
  }else if(reqStatus==='declined'){
    label='❌ Request declined';cls='declined';actionHtml='<button class="secondary" style="margin-top:8px;padding:10px 16px;" onclick="clearMyDeclined()">Select another activity</button>';
  }else if(reqStatus==='expired'){
    label='⌛ Request expired (hook filled)';cls='expired';actionHtml='<button class="secondary" style="margin-top:8px;padding:10px 16px;" onclick="clearMyDeclined()">Select another activity</button>';
  }else if(isMember){
    label='✅ You\'re in this hangout';cls='approved';actionHtml='<button class="primary" style="margin-top:8px;padding:10px 16px;width:100%;" onclick="openChatDrawer(_openPinId)">Open chat</button>';
  }else{
    label='—';cls='';
  }
  statusBox.className='pin-request-status '+cls;
  statusBox.style.display='';
  statusBox.innerHTML='<div style="font-weight:600;color:#fff;margin-bottom:4px;">'+label+'</div>'+actionHtml;
}

// ===== HOST REQUEST VIEW (Approve/Decline) =====
function renderHostRequestView(p, isHost){
  var hostBox=document.getElementById('pinHostBox');
  if(!hostBox)return;
  hostBox.innerHTML='';
  if(!isHost)return;
  var pending=(p.requests||[]).filter(function(r){return r.status==='pending';});
  if(!pending.length)return;
  hostBox.innerHTML='<h4 style="margin:0 0 12px;color:#fff;">📋 Pending Requests ('+pending.length+')</h4>';
  pending.forEach(function(r){
    var idx=p.requests.indexOf(r);
    var row=document.createElement('div');
    row.style.cssText='display:flex;gap:12px;align-items:flex-start;padding:12px;background:rgba(255,255,255,.05);border-radius:10px;margin-bottom:8px;';
    var avatar=document.createElement('div');
    avatar.className='avatar';
    avatar.style.width='48px;height:48px;font-size:20px;background:linear-gradient(135deg,#f43f5e,#fb7185);flex-shrink:0;';
    avatar.textContent=(r.nick||'?').charAt(0).toUpperCase();
    var lab=document.createElement('div');
    lab.style.flex='1;min-width:0;';
    lab.innerHTML='<div style="font-weight:600;color:#fff;">'+(r.nick||'Someone')+'</div>'
      +'<div class="small muted">'+(r.role==='local'?'🇭🇰 Local Host':'✈️ Traveller')+(r.verified?' · Verified':'')+'</div>'
      +'<div class="small muted">'+new Date(r.createdAt).toLocaleTimeString()+'</div>'
      +(r.message?'<div class="small" style="margin-top:4px;color:#ffe4e6;">“'+r.message+'”</div>':'')
      +((r.vibe||[]).map(function(v){return '<div class="small" style="margin-top:4px;color:#ffe4e6;">💬 “'+(v.text||'')+'”</div>';}).join(''));
    var actions=document.createElement('div');
    actions.style.cssText='display:flex;flex-direction:column;gap:8px;flex-shrink:0;';
    var ok=document.createElement('button');ok.className='primary';ok.style.padding='10px 16px;width:100%;';ok.textContent='Approve';
    ok.onclick=(function(i){return function(){approveHookRequest(p.id,i);};})(idx);
    var no=document.createElement('button');no.className='secondary';no.style.padding='10px 16px;width:100%;';no.textContent='Decline';
    no.onclick=(function(i){return function(){declineHookRequest(p.id,i);};})(idx);
    actions.appendChild(ok);actions.appendChild(no);
    row.appendChild(avatar);row.appendChild(lab);row.appendChild(actions);
    hostBox.appendChild(row);
  });
}
function cancelMyRequest(){
  try{
    var p=findPin(_openPinId);if(!p)return;
    var myId=myUid();var me=hookNick();
    (p.requests||[]).forEach(function(r,idx){
      if((myId&&r.uid===myId)||r.nick===me){p.requests.splice(idx,1);}
    });
    storePin(p);openPinDetail(p.id);toast('Request cancelled.');
  }catch(e){}
}
function clearMyDeclined(){
  try{
    var p=findPin(_openPinId);if(!p)return;
    var myId=myUid();var me=hookNick();
    (p.requests||[]).forEach(function(r,idx){
      if((myId&&r.uid===myId)||r.nick===me){p.requests.splice(idx,1);}
    });
    storePin(p);openPinDetail(p.id);
  }catch(e){}
}
function requestPinConnect(){
  try{
    if(needProfile('connect'))return;
    // Gate: check if user owes questions for ended hangouts
    if(!checkQuestionGate()){toast('Answer your pending questions before joining a new hangout.');return;}
    var p=findPin(_openPinId);if(!p)return;
    try{if(myUid()&&p.authorId&&myUid()===p.authorId){toast('This is your hook — guests request to join you.');return;}}catch(e){}
    // Block new requests if requests are closed, hangout ended, or pin vanished
    var lifecycle=getPinLifecycleState(p);
    if(lifecycle!=='active'){toast('Requests for this hook have closed.');return;}
    var me={nick:hookNick(),role:(_hookDraft.role)||'traveller',verified:hookVerified(),ts:Date.now()};
    try{me.role=(ETIE.activeRole==='local')?'local':'traveller';}catch(e){}
    if((p.members||[]).some(function(m){return m.nick===me.nick;})){toast('You are already in this hangout.');return;}
    if((p.pending||[]).some(function(r){return r.nick===me.nick;})||(p.requests||[]).some(function(r){return r.nick===me.nick&&r.status==='pending';})){toast('Request already sent — waiting for the group.');return;}
    if(isPinExpired(p)){toast('This hook has ended.');return;}
    var cap=Math.min(4,Math.max(2,parseInt(p.capacity,10)||3));
    if((p.members||[]).length>=Math.min(cap,3)){toast('This group is full ('+cap+' spots).');return;}
    var nowTs=Date.now();
    var reqId=(p.requests||[]).length>0?(p.requests[p.requests.length-1].id||null):null;
    var newReq={id:reqId||uuidv4(),uid:(function(){try{return myUid();}catch(e){return null;}})(),nick:me.nick,role:me.role,verified:me.verified,ts:me.ts,status:'pending',message:'',messageCount:0,vibe:[],createdAt:nowTs,updatedAt:nowTs};
    (p.requests||(p.requests=[])).push(newReq);
    storePin(p);
    openPinDetail(p.id);toast('Request sent — waiting for host approval.');
  }catch(e){toast('Could not send request.');}
}
function declineHookRequest(pinId,idx){
  try{
    var p=findPin(pinId);if(!p||!p.requests||!p.requests[idx])return;
    try{if(!canManagePin(p)){toast('Only the host can decline.');return;}}catch(e){return;}
    var req=p.requests[idx];
    if(req.status!=='pending') return;
    req.status='declined';req.updatedAt=Date.now();
    storePin(p);openPinDetail(p.id);renderMapPins();toast('Request declined.');
  }catch(e){}
}
function approveHookRequest(pinId,idx){
  try{
    // Gate: check if user owes questions for ended hangouts
    if(!checkQuestionGate()){toast('Answer your pending questions before approving a new hangout.');return;}
    var p=findPin(pinId);if(!p||!p.requests||!p.requests[idx])return;
    try{if(!canManagePin(p)){toast('Only the host can approve.');return;}}catch(e){return;}
    var req=p.requests[idx];
    if(req.status!=='pending') return;
    var cap=Math.min(4,Math.max(2,parseInt(p.capacity,10)||3));
    if((p.members||[]).length>=cap){
      toast('This hook is full ('+cap+' spots).');return;
    }
    req.status='approved';
    req.updatedAt=Date.now();
    p.members.push({nick:req.nick,role:req.role,verified:req.verified,uid:req.uid||null});
    req.locationRevealed=true;
    p.spotsAvailable=(p.spotsAvailable!==undefined?p.spotsAvailable:cap)-(p.members||[]).length;
    if(p.spotsAvailable<=0){
      p.requests.forEach(function(r){
        if(r.status==='pending' && r.id!==req.id){
          r.status='expired';r.updatedAt=Date.now();r.expiredReason='full';
        }
      });
    }
    storePin(p);openPinDetail(p.id);renderMapPins();
    toast('Approved! '+req.nick+' can now join the chat.');
    // Create connection (hangout) between host and approved requester
    try{
      var hostId=null;try{hostId=myUid();}catch(e){}
      if(hostId&&req.uid&&window.EtieCloud&&window.EtieCloud.acceptHookConnection){
        window.EtieCloud.acceptHookConnection(hostId, req.uid, function(){});
      }
    }catch(e){}
    try{if(window.EtieCloud&&window.EtieCloud.pushSharedRequest)window.EtieCloud.pushSharedRequest(p.id);}catch(e){}
  }catch(e){toast('Could not approve.');}
}
function renderPinVibe(p,me){
  try{
    var box=document.getElementById('pinVibeBox');if(!box)return;
    box.innerHTML='';box.style.display='none';
    var isMember=(p.members||[]).some(function(m){return m.nick===me;});
    if(isMember)return;
    var req=null;
    (p.requests||[]).forEach(function(r){if(r.status==='pending'&&r.nick===me)req=r;});
    if(!req)return;
    var vibe=req.vibe||[];
    var mine=vibe.filter(function(v){return v.nick===me;}).length;
    var left=Math.max(0,3-mine);
    box.style.display='';
    var h=document.createElement('div');h.className='small';h.style.cssText='font-weight:800;margin:8px 0 6px;color:#fff;';h.textContent='Vibe Check · '+left+'/3 left';box.appendChild(h);
    var list=document.createElement('div');list.style.cssText='display:flex;flex-direction:column;gap:6px;margin-bottom:8px;';
    vibe.forEach(function(v){
      var d=document.createElement('div');d.className='hchat'+(v.nick===me?' me':'');
      var w=document.createElement('span');w.className='who';w.textContent=v.nick||'Someone';
      d.appendChild(w);d.appendChild(document.createTextNode(v.text||''));list.appendChild(d);
    });
    if(!vibe.length){var e=document.createElement('div');e.className='muted small';e.textContent='No messages yet — introduce yourself.';list.appendChild(e);}
    box.appendChild(list);
    var row=document.createElement('div');row.style.cssText='display:flex;gap:8px;';
    var inp=document.createElement('input');inp.id='pinVibeInput';inp.maxLength=140;
    inp.placeholder=left>0?'Introduce yourself & share your ETA...':'Vibe Check complete — wait for approval';
    inp.disabled=left<=0;inp.className='vibe-input';
    inp.onkeydown=function(ev){if(ev.key==='Enter')sendPinVibe();};
    var btn=document.createElement('button');btn.className='secondary';btn.style.padding='10px 14px';btn.textContent='Send';btn.disabled=left<=0;
    btn.onclick=function(){sendPinVibe();};
    row.appendChild(inp);row.appendChild(btn);box.appendChild(row);
  }catch(e){}
}
function sendPinVibe(){
  try{
    var p=findPin(_openPinId);if(!p)return;
    var me=hookNick();
    var req=null;
    (p.requests||[]).forEach(function(r){if(r.status==='pending'&&r.nick===me)req=r;});
    if(!req){toast('No pending request.');return;}
    req.vibe=req.vibe||[];
    var mine=req.vibe.filter(function(v){return v.nick===me;}).length;
    if(mine>=3){toast('Vibe Check complete — wait for host approval.');return;}
    var inp=document.getElementById('pinVibeInput');if(!inp)return;
    var text=(inp.value||'').trim();if(!text){toast('Introduce yourself first.');return;}
    req.vibe.push({nick:me,text:text.slice(0,140),ts:Date.now()});
    req.messageCount=(req.messageCount||0)+1;req.updatedAt=Date.now();
    storePin(p);renderPinVibe(p,me);
  }catch(e){}
}
function claimPinHost(){
  try{
    var p=findPin(_openPinId);if(!p){toast('Pin not found.');return;}
    var myId=myUid();if(!myId){toast('Sign in first.');return;}
    p.authorId=myId;
    storePin(p);
    openPinDetail(p.id);
    toast('You are now the host of this pin.');
  }catch(e){toast('Could not claim host.');}
}
function deletePinSidequest(){
  try{
    if(!_openPinId)return;
    var p=findPin(_openPinId);
    try{if(!canManagePin(p)){toast('Only the host can delete this pin.');return;}}catch(e){return;}
    ETIE.mapPins=(ETIE.mapPins||[]).filter(function(x){return x&&x.id!==_openPinId;});
    try{if(window.EtieCloud&&window.EtieCloud.deletePin&&p)window.EtieCloud.deletePin(p);}catch(e){}
    saveState();closePinDetail();renderMapPins();toast('Pin deleted.');
  }catch(e){}
}
// ---- Hook group chat drawer (Supabase etie_hook_messages realtime, local fallback) ----
var _chatPinId=null,_chatUnsub=null;
function openChatDrawer(pinId){
  try{
    var p=findPin(pinId);if(!p){toast('Hook not found.');return;}
    _chatPinId=pinId;
    var t=document.getElementById('chatHookTitle');if(t)t.textContent=getRegionFlag(p)+' '+(p.location||'Group chat');
    var s=document.getElementById('chatHookSub');
    if(s)s.textContent=((p.members||[]).map(function(m){return m.nick;}).join(' · ')||'Open hook');
    renderQuestBanner(p);
    renderHookChat();
    var d=document.getElementById('chatDrawer');if(d)d.classList.remove('hidden');
    try{fillMemoryStrip('chatMemories',p.authorId||null);}catch(e){}
    try{
      if(window.EtieCloud&&window.EtieCloud.subscribeHookChat){
        try{if(_chatUnsub)_chatUnsub();}catch(e){}
        var chatKey=String((p.cloudId||p.id));
        _chatUnsub=window.EtieCloud.subscribeHookChat(chatKey,function(row){
          try{
            addChatRow(chatKey,row);
            if(_chatPinId===pinId)renderHookChat();
          }catch(e){}
        });
      }
    }catch(e){}
  }catch(e){}
}
function closeChatDrawer(){try{_chatPinId=null;try{if(_chatUnsub)_chatUnsub();}catch(e){}_chatUnsub=null;var d=document.getElementById('chatDrawer');if(d)d.classList.add('hidden');}catch(e){}}
// ---- Chat state lives on the ETIE.mapPins ORIGINALS, never on findPin() copies ----
// findPin() returns a fresh normalized object, so mutating its .chat silently
// discards the message. These helpers always operate on the live array.
function pinChatArr(key,create){
  try{
    var arr=ETIE.mapPins||[];
    for(var i=0;i<arr.length;i++){
      var p=arr[i];
      if(p&&(String(p.cloudId||p.id)===String(key)||String(p.id)===String(key))){
        if(!p.chat&&create)p.chat=[];
        return p.chat||null;
      }
    }
  }catch(e){}
  return null;
}
function addChatRow(key,row){
  // returns true if the visible chat changed. Dedups by server id; upgrades an
  // optimistic local echo (same nick+text, close ts) instead of duplicating it.
  try{
    var arr=pinChatArr(key,true);if(!arr)return false;
    var rts=0;try{rts=new Date(row.created_at).getTime();}catch(e){}
    if(!rts)rts=row.ts||Date.now();
    var nick=row.sender_nick||row.nick||'Someone';
    var text=row.text||'';
    var id=row.id||null;
    var i,changed=false;
    if(id){
      for(i=0;i<arr.length;i++){if(arr[i]&&arr[i].id===id)return false;}
    }
    for(i=0;i<arr.length;i++){
      var m=arr[i];
      if(m&&(!m.id||String(m.id).indexOf('loc-')===0)&&m.nick===nick&&m.text===text&&Math.abs((m.ts||0)-rts)<15000){
        m.id=id||m.id;m.ts=rts;changed=true;break;
      }
    }
    if(!changed){
      arr.push({id:id||('loc-'+Date.now()+'-'+Math.floor(Math.random()*1e6)),nick:nick,role:row.sender_role||row.role||'traveller',text:text,ts:rts});
      if(arr.length>100)arr.splice(0,arr.length-100);
      changed=true;
    }
    if(changed){try{saveState();}catch(e){}}
    return changed;
  }catch(e){return false;}
}
function renderHookChat(){
  try{
    var p=findPin(_chatPinId);if(!p)return;
    var box=document.getElementById('chatMsgList');if(!box)return;
    box.innerHTML='';
    var me=hookNick();
    var msgs=(p.chat||[]).slice().sort(function(a,b){return (a.ts||0)-(b.ts||0);});
    msgs.forEach(function(m){
      try{
        var d=document.createElement('div');
        var mine=m&&m.nick===me;
        d.className='hchat'+(mine?' me':'');
        var w=document.createElement('span');w.className='who';
        w.textContent=((m.role==='local'?'🇭🇰 ':'✈️ ')+(m.nick||'Someone'));
        d.appendChild(w);d.appendChild(document.createTextNode(m.text||''));
        box.appendChild(d);
      }catch(e){}
    });
    if(!(p.chat||[]).length){var e=document.createElement('div');e.className='muted small';e.textContent='No messages yet — say hi to the group.';box.appendChild(e);}
    try{box.scrollTop=box.scrollHeight;}catch(e2){}
  }catch(e){}
}
var _areasCollapsed=false;
function toggleGlobalView(){
  try{
    if(!window.maplibregl||!_map)return;
    var btn=document.querySelector('.fab-globe');
    var isGlobal=_map.getZoom()<5;
    if(!isGlobal){
      // Go global
      _map.setMaxBounds([[-85,-180],[85,180]]);
      _map.flyTo({center:[114.1,22.3],zoom:3,duration:1500});
      if(btn)btn.classList.add('active');
      toast('🌍 Global view — drag to explore');
    }else{
      // Return to HK
      var a=getAnchor();
      _map.setMaxBounds([[-85,-180],[85,180]]);
      _map.flyTo({center:[a.lng,a.lat],zoom:HK_ZOOM,duration:1500});
      if(btn)btn.classList.remove('active');
      toast('🇭🇰 Back to Hong Kong');
    }
  }catch(e){}
}
function flyToArea(lat,lng,label){
  try{
    if(!window.maplibregl||!_map)return;
    _map.setMaxBounds([[lat-1.1,lng-1.8],[lat+1.1,lng+1.8]]);
    _map.flyTo({center:[lng,lat],zoom:13,duration:1000});
    toast(label||'Flying there.');
  }catch(e){}
}
function renderAreaSidebar(){
  try{
    var box=document.getElementById('areaList');if(!box)return;
    box.innerHTML='';
    if(_mapMode==='memories'){renderMemoryAreaSidebar(box);return;}
    var a=getAnchor();
    var me=document.createElement('div');me.className='area-row area-me';
    me.innerHTML='<div><strong></strong><br><span class="muted small">your map home</span></div>';
    me.querySelector('strong').textContent='📍 '+(a.label||'Around you');
    me.onclick=function(){flyToArea(a.lat,a.lng,a.label||'Back home.');};
    box.appendChild(me);
    var groups={};
    (visibleMapPins()||[]).forEach(function(p){
      try{
        var k=(Math.round(p.lat*2)/2).toFixed(1)+','+(Math.round(p.lng*2)/2).toFixed(1);
        var g=groups[k]||(groups[k]={lat:0,lng:0,n:0,people:{},labels:{},regions:{},pins:[]});
        g.lat+=p.lat;g.lng+=p.lng;g.n++;
        var rg=p.region||'HK';g.regions[rg]=(g.regions[rg]||0)+1;
        (p.members||[]).forEach(function(m){if(m&&m.nick)g.people[m.nick]=1;});
        var lb=(p.location||p.district||'Hook spot');
        g.labels[lb]=(g.labels[lb]||0)+1;
        g.pins.push(p);
      }catch(e){}
    });
    var keys=Object.keys(groups).sort(function(x,y){return groups[y].n-groups[x].n;});
    if(!keys.length){var e=document.createElement('div');e.className='muted small';e.textContent='No connections anywhere yet.';box.appendChild(e);}
    keys.slice(0,12).forEach(function(k){
      try{
        var g=groups[k];
        var top=Object.keys(g.labels).sort(function(x,y){return g.labels[y]-g.labels[x];})[0]||'Hook area';
        var np=Object.keys(g.people).length;
        var row=document.createElement('div');row.className='area-row';
        row.innerHTML='<div><strong></strong><br><span class="muted small"></span></div>';
        row.querySelector('strong').textContent=(function(){try{var rk=Object.keys(g.regions).sort(function(x,y){return g.regions[y]-g.regions[x];})[0];return (flagForCountry(rk||'HK')+' ');}catch(e){return '';}})()+(top.length>30?top.slice(0,29)+'…':top);
        row.querySelector('span.muted').textContent=g.n+' hook'+(g.n===1?'':'s')+(np?(' · '+np+' '+(np===1?'person':'people')):'');
        row.onclick=(function(la,ln,lb){return function(){flyToArea(la,ln,lb);};})(g.lat/g.n,g.lng/g.n,top);
        box.appendChild(row);
      }catch(e){}
    });
    var h=document.getElementById('areaCount');
    if(h)h.textContent=keys.length?keys.length+' area'+(keys.length===1?'':'s'):'';
  }catch(e){}
}
var _mapMode='hooks';
var _engineBTerritoryLayers=[];
var _engineBPlaceColors={};
var _memFilter='all';
var _mainMemoryMarkers=[];
function renderMemoryAreaSidebar(box){
  try{
    var logs=window._memoryLogsCache||[];
    var a=getAnchor();
    var me=document.createElement('div');me.className='area-row area-me';
    me.innerHTML='<div><strong></strong><br><span class="muted small">your memory map home</span></div>';
    me.querySelector('strong').textContent='📍 '+(a.label||'Around you');
    me.onclick=function(){flyToArea(a.lat,a.lng,a.label||'Back home.');};
    box.appendChild(me);
    var groups={};
    logs.forEach(function(l){
      try{
        if(!l||l.lat==null||l.lng==null)return;
        var k=(Math.round(l.lat*2)/2).toFixed(1)+','+(Math.round(l.lng*2)/2).toFixed(1);
        var g=groups[k]||(groups[k]={lat:0,lng:0,n:0,people:{},labels:{}});
        g.lat+=l.lat;g.lng+=l.lng;g.n++;
        if(l.tagged_nickname)g.people[l.tagged_nickname]=1;
        var lb=l.location||l.title||'Hangout';
        g.labels[lb]=(g.labels[lb]||0)+1;
      }catch(e){}
    });
    var keys=Object.keys(groups).sort(function(x,y){return groups[y].n-groups[x].n;});
    if(!keys.length){var em=document.createElement('div');em.className='muted small';em.textContent='No memories yet — use Log a memory below.';box.appendChild(em);}
    keys.slice(0,12).forEach(function(k){
      try{
        var g=groups[k];
        var top=Object.keys(g.labels).sort(function(x,y){return g.labels[y]-g.labels[x];})[0]||'Somewhere';
        var np=Object.keys(g.people).length;
        var row=document.createElement('div');row.className='area-row';
        row.innerHTML='<div><strong></strong><br><span class="muted small"></span></div>';
        row.querySelector('strong').textContent=top.length>30?top.slice(0,29)+'…':top;
        row.querySelector('span.muted').textContent=g.n+' memor'+(g.n===1?'y':'ies')+(np?(' · '+np+' '+(np===1?'person':'people')):'');
        row.onclick=(function(la,ln,lb2){return function(){flyToArea(la,ln,lb2);};})(g.lat/g.n,g.lng/g.n,top);
        box.appendChild(row);
      }catch(e){}
    });
    var h=document.getElementById('areaCount');
    if(h)h.textContent=logs.length?(logs.length+' memor'+(logs.length===1?'y':'ies')):'';
  }catch(e){}
}
function setMapMode(mode){
  try{
    _mapMode=(mode==='memories')?'memories':(mode==='engine-b')?'engine-b':'hooks';
    if(_mapMode!=='memories'){_footprintOn=false;hideFootprint();}
    // Engine B: hide hook pins and memory pins; render territories instead
    if(_mapMode==='engine-b'){renderEngineBTerritories();}
    var a=document.getElementById('areaTabHooks'),b=document.getElementById('areaTabMem');
    if(a){a.classList.toggle('active',_mapMode==='hooks');a.setAttribute('aria-pressed',_mapMode==='hooks'?'true':'false');}
    if(b){b.classList.toggle('active',_mapMode==='memories');b.setAttribute('aria-pressed',_mapMode==='memories'?'true':'false');}
    try{renderAreaSidebar();}catch(e){}
    try{var h=document.getElementById('mapTapHint');if(h)h.textContent=_mapMode==='engine-b'?'Territories — tap a place to open its panel.':_mapMode==='memories'?'Tap anywhere on the map to log a memory here.':'Click the map to drop a pin and tell travellers what you can show them.';}catch(_){}
    if(_mapMode==='memories'){
      renderMemoryFilters();
    }else if(_mapMode==='engine-b'){
      // hide hook filter bar, keep engine b clean
      var bar=document.getElementById('mapFilterBar');if(bar)bar.style.display='none';
    }else{
      renderMapFilter();
    }
    applyMapMode();
    toast(_mapMode==='engine-b'?'🏁 Turf — Central territory competition.':_mapMode==='memories'?'📸 Memories — everywhere you have actually been.':'🪝 Hooks — people going out.');
  }catch(e){}
}
function applyMapMode(){
  try{
    if(!window.maplibregl||!_map)return;
    _mainMemoryMarkers.forEach(function(m){
      try{if(m._interval)clearInterval(m._interval);}catch(e){}
      try{m.remove();}catch(e){}
    });
    _mainMemoryMarkers=[];
    try{renderMapPins();}catch(e){}
    if(_mapMode==='memories'){
      loadMainMemoryMarkers();
      // Filter memories by current filter
      filterMainMemoryMarkers();
    }else if(_mapMode==='engine-b'){
      // Engine B: clear hook pins, render territory polygons
      try{clearHookPins();}catch(e){}
      renderEngineBTerritories();
    }
  }catch(e){}
}

// ===== Engine B — Central territory competition =====
// Seven curated places rendered as GeoJSON polygons on MapLibre.
// Coloured by current season holder (neutral grey when unclaimed,
// holder's colour when held, contested treatment when lead is narrow).

function clearHookPins(){
  try{
    _pinMarkers.forEach(function(m){try{m.remove();}catch(e){}});
    _pinMarkers=[];
    ['pins','pin-clusters'].forEach(function(id){
      if(_map&&_map.getLayer(id))_map.removeLayer(id);
      if(_map&&_map.getSource(id))_map.removeSource(id);
    });
    if(_map&&_map._challengeMarkers){_map._challengeMarkers.forEach(function(m){try{m.remove();}catch(e){}});_map._challengeMarkers=[];}
    if(_map&&_map._memoryMarkers){_map._memoryMarkers.forEach(function(m){try{m.remove();}catch(e){}});_map._memoryMarkers=[];}
  }catch(e){}
}

var _ebCrownMarkers=[];
var _ebTerritoryGen=0;
function clearEngineBTerritories(){
  try{
    _engineBTerritoryLayers.forEach(function(id){
      if(_map&&_map.getLayer(id))_map.removeLayer(id);
      if(_map&&_map.getSource(id))_map.removeSource(id);
    });
    _engineBTerritoryLayers=[];
    _ebCrownMarkers.forEach(function(m){try{m.remove();}catch(e){}});
    _ebCrownMarkers=[];
  }catch(e){}
}

function engineBDisplayName(name){
  try{
    var n=String(name==null?'':name).trim();
    return n||'Member';
  }catch(e){return 'Member';}
}

var _ebAccentPalette=['#F43F9E','#38BDF8','#A78BFA','#FACC15','#FB923C','#34D399','#F87171','#818CF8'];
function engineBAccentFor(userId){
  try{
    var s=String(userId||'');
    var h=5381;
    for(var i=0;i<s.length;i++){h=((h*33)^s.charCodeAt(i))>>>0;}
    return _ebAccentPalette[h%_ebAccentPalette.length];
  }catch(e){return '#38BDF8';}
}

function placeColorFor(place){
  try{
    var holderColor=_engineBPlaceColors[place.id];
    if(holderColor)return holderColor;
    return place.display_colour||'#6c757d';
  }catch(e){return place.display_colour||'#6c757d';}
}

function renderEngineBTerritories(){
  try{
    if(!window.maplibregl||!_map)return;
    var _gen=++_ebTerritoryGen;
    clearEngineBTerritories();
    var draw=function(holderByPlace,stateByPlace,nameByUser,eligibleByWeek){
      if(_gen!==_ebTerritoryGen)return; // superseded by a newer render
      var places=window.ETIE_ENGINE_B_PLACES||[];
      places.forEach(function(place){
        if(!place||!place.is_active)return;
        var layerId='eb-territory-'+place.id;
        var sourceId='eb-territory-source-'+place.id;
        var holder=holderByPlace[place.id]||null;
        var _state=holder?((stateByPlace&&stateByPlace[place.id])||'led'):'unclaimed';
        var color=holder?engineBAccentFor(holder.user_id):'#64748B';
        if(holder)_engineBPlaceColors[place.id]=color;else delete _engineBPlaceColors[place.id];
        if(_map.getLayer(layerId+'-fill'))_map.removeLayer(layerId+'-fill');
        if(_map.getLayer(layerId+'-line'))_map.removeLayer(layerId+'-line');
        if(_map.getSource(sourceId))_map.removeSource(sourceId);
        _map.addSource(sourceId,{type:'geojson',data:{type:'Feature',geometry:place.boundary_geojson}});
        _map.addLayer({
          id:layerId+'-fill',
          type:'fill',
          source:sourceId,
          paint:{
            'fill-color':color,
            'fill-opacity':!holder?0:(_state==='contested'?0.06:0.10),
            'fill-antialias':true
          }
        });
        var linePaint={
          'line-color':color,
          'line-width':holder?2:1.5,
          'line-opacity':holder?1:0.35
        };
        if(!holder||_state==='contested')linePaint['line-dasharray']=[2,1.5];
        _map.addLayer({
          id:layerId+'-line',
          type:'line',
          source:sourceId,
          paint:linePaint
        });
        _engineBTerritoryLayers.push(layerId+'-fill');
        _engineBTerritoryLayers.push(layerId+'-line');

        // Floating crown pill at the polygon centre for claimed places
        if(holder&&place.boundary_geojson&&place.boundary_geojson.coordinates&&place.boundary_geojson.coordinates[0]){
          try{
            var coords=place.boundary_geojson.coordinates[0];
            var cLng=coords.reduce(function(s,c){return s+c[0];},0)/coords.length;
            var cLat=coords.reduce(function(s,c){return s+c[1];},0)/coords.length;
            var pill=document.createElement('div');
            pill.className='eb-crown-pill';
            var _showName=!!(eligibleByWeek&&holder.week_number!=null&&eligibleByWeek[holder.week_number]);
            pill.textContent=_showName?('♛ '+engineBDisplayName(nameByUser[holder.user_id])):'♛';
            pill.setAttribute('aria-label',_showName?('Place leader: '+engineBDisplayName(nameByUser[holder.user_id])+'. Open details.'):('Led place. Open details.'));
            pill.style.borderColor=color;
            (function(pid){pill.onclick=function(e){try{e.stopPropagation();}catch(_){}openPlacePanel(pid);};})(place.id);
            var marker=new maplibregl.Marker({element:pill,anchor:'center'}).setLngLat([cLng,cLat]).addTo(_map);
            _ebCrownMarkers.push(marker);
          }catch(e){}
        }
      });
      try{
        var bounds=new maplibregl.LngLatBounds();
        places.forEach(function(p){
          if(!p||!p.boundary_geojson||!p.boundary_geojson.coordinates)return;
          p.boundary_geojson.coordinates[0].forEach(function(c){bounds.extend([c[0],c[1]]);});
        });
        if(!bounds.isEmpty())_map.fitBounds(bounds,{padding:60,maxZoom:15,duration:1000});
      }catch(e){}
    };
    var drawUnclaimed=function(){draw({},{},{});};
    if(!window.EtieCloud||!window.EtieCloud.engineBFetchSeasons){drawUnclaimed();return;}
    engineBFetchSeasons(function(seasons){
      var s=(seasons||[]).find(function(x){return x.status==='active';})
          ||(seasons||[]).find(function(x){return x.status==='lobby';})
          ||(seasons||[])[0]||null;
      if(!s){drawUnclaimed();return;}
      engineBFetchCrowns(s.id,function(crowns){
        var byPlace={};
        (crowns||[]).forEach(function(c){if(c.crown_type==='place_crown'&&c.place_id)byPlace[c.place_id]=c;});
        var ids=[];
        Object.keys(byPlace).forEach(function(k){var uid=byPlace[k].user_id;if(uid&&ids.indexOf(uid)===-1)ids.push(uid);});
        var nameByUser={};
        var stateByPlace={};
        var eligibleWeeks={};
        var done=function(){
          var finish=function(){draw(byPlace,stateByPlace,nameByUser,eligibleWeeks);};
          try{
            if(typeof engineBFetchWeeks!=='function'){finish();return;}
            engineBFetchWeeks(s.id,function(weeks){
              try{
                var revealed={};
                (weeks||[]).forEach(function(w){if(w.status==='revealed')revealed[w.week_number]=true;});
                var needed=[];
                (crowns||[]).forEach(function(c){if(c.week_number!=null&&revealed[c.week_number]&&needed.indexOf(c.week_number)===-1)needed.push(c.week_number);});
                if(!needed.length){finish();return;}
                var remaining=needed.length*2,guarded=false;
                var step=function(){if(guarded)return;if(--remaining<=0){guarded=true;finish();}};
                needed.forEach(function(wn){
                  try{if(window.EtieCloud&&window.EtieCloud.engineBFetchMyEntry)window.EtieCloud.engineBFetchMyEntry(s.id,wn,function(e){if(e)eligibleWeeks[wn]=true;step();});else step();}catch(e){step();}
                  try{if(window.EtieCloud&&window.EtieCloud.engineBFetchMyVotes)window.EtieCloud.engineBFetchMyVotes(s.id,wn,function(v){if(v&&v.length)eligibleWeeks[wn]=true;step();});else step();}catch(e){step();}
                });
              }catch(e){finish();}
            });
          }catch(e){finish();}
        };
        var withScores=function(scores){
          var totals={};
          (scores||[]).forEach(function(sc){
            if(!totals[sc.place_id])totals[sc.place_id]={};
            totals[sc.place_id][sc.user_id]=(totals[sc.place_id][sc.user_id]||0)+Number(sc.total||0);
          });
          Object.keys(byPlace).forEach(function(pid){
            var vals=Object.keys(totals[pid]||{}).map(function(u){return totals[pid][u];}).sort(function(a,b){return b-a;});
            stateByPlace[pid]=(vals.length>1&&(vals[0]-vals[1])<=1)?'contested':'led';
          });
          try{
            var client=window.EtieCloud.getClient&&window.EtieCloud.getClient();
            if(!client||!ids.length){done();return;}
            client.from('etie_profiles').select('user_id,display_name').in('user_id',ids).then(function(r){
              try{(r.data||[]).forEach(function(p){nameByUser[p.user_id]=p.display_name;});}catch(e){}
              done();
            }).catch(function(){done();});
          }catch(e){done();}
        };
        try{engineBFetchAllScores(s.id,withScores);}catch(e){withScores([]);}
      });
    });
  }catch(e){console.error('renderEngineBTerritories',e);}
}

function openPlacePanel(placeId){
  try{
    var place=ETIE_ENGINE_B.findPlace(placeId);
    if(!place)return;
    closeAllModals();
    var panel=document.getElementById('engineBPlacePanel');
    if(!panel){
      panel=document.createElement('div');
      panel.id='engineBPlacePanel';
      panel.className='chat-overlay';
      panel.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;align-items:flex-start;justify-content:flex-end;';
      panel.onclick=function(e){if(e.target===panel)closePlacePanel();};
      document.body.appendChild(panel);
    }
    try{panel.style.alignItems=window.innerWidth<=760?'flex-end':'flex-start';}catch(e){}
    var color=placeColorFor(place);
    var photoHtml=place.photo
      ?'<img class="eb-place-photo-img" src="'+engineBEsc(place.photo)+'" alt="">'
      :'<div class="eb-place-photo-img eb-place-photo-fallback" style="background:linear-gradient(135deg,'+color+',var(--violet));" aria-hidden="true"></div>';
    panel.innerHTML=''
    +'<div class="eb-place-sheet">'
    + photoHtml
    +'<button type="button" class="eb-place-close icon-btn" onclick="closePlacePanel()" aria-label="Close place details"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>'
    +'<div class="eb-place-body">'
    +'<div class="eb-place-eyebrow"><span>'+engineBEsc(place.place_type)+'</span><span id="ebPanelDiff" class="eb-bonus-chip"></span></div>'
    +'<h2 class="eb-place-name">'+engineBEsc(place.name)+(place.name_zh?'<span class="eb-place-name-zh"> · '+engineBEsc(place.name_zh)+'</span>':'')+'</h2>'
    +'<div class="eb-place-desc">'+engineBEsc(place.description)+'</div>'
    +'<div id="ebPanelStatus" class="eb-place-section"><div class="muted small">Checking season…</div></div>'
    +'<div id="ebPanelHolder" class="eb-place-section"><div class="muted small">Checking leader…</div></div>'
    +'<div id="ebPanelNear" class="eb-place-section"></div>'
    +'<div style="display:none;" id="ebPanelEnterWrap">'
    +'<button type="button" class="eb-place-enter" onclick="closePlacePanel();openEngineBSubmission(\''+place.id+'\')">Enter this spot</button>'
    +'</div>'
    +'<div class="eb-place-note">Boundaries are manually reviewed polygons. A submission counts for this place only when its location falls inside this territory.</div>'
    +'</div>'
    +'</div>';
    panel.classList.remove('hidden');
    try{engineBFillPlacePanel(place);}catch(e){}
    // Fly to place
    try{
      var coords=place.boundary_geojson.coordinates[0];
      var centerLng=coords.reduce(function(s,c){return s+c[0];},0)/coords.length;
      var centerLat=coords.reduce(function(s,c){return s+c[1];},0)/coords.length;
      _map.flyTo({center:[centerLng,centerLat],zoom:16,duration:1000});
    }catch(e){}
  }catch(e){console.error('openPlacePanel',e);}
}

function engineBFillPlacePanel(place){
  try{
    var holderBox=document.getElementById('ebPanelHolder');
    var statusBox=document.getElementById('ebPanelStatus');
    var nearBox=document.getElementById('ebPanelNear');
    var enterWrap=document.getElementById('ebPanelEnterWrap');
    var diffEl=document.getElementById('ebPanelDiff');
    var fmt=function(d){try{return typeof engineBFmtDate==='function'?engineBFmtDate(d):'';}catch(e){return '';}};
    var renderStatus=function(weeks){
      if(!statusBox)return;
      var open=(weeks||[]).find(function(w){return w.status==='entries_open';});
      var voting=(weeks||[]).find(function(w){return w.status==='voting';});
      var pending=(weeks||[]).find(function(w){return w.status==='pending';});
      var cur=open||voting||pending||null;
      var rev=(weeks||[]).slice().reverse().find(function(w){return w.status==='revealed';});
      var html='';
      if(open)html='Week '+open.week_number+' · Entries close '+fmt(open.entries_close_at);
      else if(voting)html='Week '+voting.week_number+' · Voting until '+fmt(voting.voting_closes_at);
      else if(pending)html='Week '+pending.week_number+' · Entries open '+fmt(pending.entries_open_at);
      else if(rev)html='Week '+rev.week_number+' revealed '+fmt(rev.voting_closes_at);
      else html='No season running right now';
      var nextReveal=null;
      if(voting)nextReveal=voting.voting_closes_at;
      else if(open)nextReveal=open.voting_closes_at;
      else if(pending)nextReveal=pending.voting_closes_at;
      statusBox.innerHTML='<div class="eb-place-section-label">Season status</div>'
        +'<div class="eb-place-status-main">'+engineBEsc(html)+'</div>'
        +(nextReveal?'<div class="eb-place-status-sub">Next reveal '+engineBEsc(fmt(nextReveal))+' HKT</div>':'');
    };
    var render=function(holder,holderName,weeks,eligible){
      var wk=(weeks||[]).find(function(w){return w.status==='entries_open';})
          ||(weeks||[]).find(function(w){return w.status==='pending';})
          ||null;
      if(diffEl){
        var dbPlace=(_ebPlaces||[]).find(function(p){return p.id===place.id;});
        var mult=dbPlace?dbPlace.difficulty_multiplier:(place.difficulty_multiplier!=null?place.difficulty_multiplier:null);
        diffEl.textContent=(mult!=null&&mult!=='')?('Bonus ×'+Number(mult).toFixed(1)):'';
        diffEl.style.display=(mult!=null&&mult!=='')?'':'none';
      }
      if(enterWrap)enterWrap.style.display=wk&&wk.status==='entries_open'?'':'none';
      renderStatus(weeks);
      if(!holderBox)return;
      if(holder){
        var holderWeek=(weeks||[]).find(function(w){return w.week_number===holder.week_number;});
        var revealed=!!(holderWeek&&holderWeek.status==='revealed');
        if(revealed&&eligible){
          var accent=engineBAccentFor(holder.user_id);
          holderBox.innerHTML=''
            +'<div class="eb-place-section-label">Week '+(holder.week_number!=null?holder.week_number:'')+' leader</div>'
            +'<div style="display:flex;align-items:center;gap:10px;">'
            +'<div style="width:32px;height:32px;border-radius:50%;background:'+accent+';display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:#000;flex:none;">♛</div>'
            +'<div><strong style="font-size:15px;color:#fff;">'+engineBEsc(engineBDisplayName(holderName))+'</strong></div>'
            +'</div>';
        }else if(revealed){
          holderBox.innerHTML='<div class="eb-place-section-label">Leader</div>'
            +'<div class="eb-place-status-main">Week '+engineBEsc(String(holder.week_number!=null?holder.week_number:''))+' revealed — the leader is visible to that week\'s entrants and voters in Turf.</div>';
        }else{
          var revealAt=holderWeek?holderWeek.voting_closes_at:null;
          holderBox.innerHTML='<div class="eb-place-section-label">Leader</div>'
            +'<div class="eb-place-status-main">Leader revealed '+(revealAt?engineBEsc(fmt(revealAt))+' HKT':'soon')+'</div>';
        }
      }else{
        holderBox.innerHTML=''
          +'<div class="eb-place-section-label">Leader</div>'
          +'<div class="eb-place-status-main">Unclaimed · Open for Week '+(wk?wk.week_number:'—')+'</div>';
      }
    };
    var renderNear=function(){
      if(!nearBox)return;
      nearBox.innerHTML='';
      var inPlace=function(lat,lng){
        try{
          if(lat==null||lng==null||!window.ETIE_ENGINE_B||!ETIE_ENGINE_B.findPlaceForPoint)return false;
          var f=ETIE_ENGINE_B.findPlaceForPoint(lng,lat);
          return !!(f&&f.id===place.id);
        }catch(e){return false;}
      };
      var hooks=[];
      try{hooks=(visibleMapPins()||[]).filter(function(p){return p&&inPlace(p.lat,p.lng);}).slice(0,5);}catch(e){}
      var mems=[];
      try{mems=(window._memoryLogsCache||[]).filter(function(l){return l&&inPlace(l.lat,l.lng);}).slice(0,5);}catch(e){}
      if(!hooks.length&&!mems.length){nearBox.style.display='none';return;}
      nearBox.style.display='';
      if(hooks.length){
        var hl=document.createElement('div');hl.className='eb-place-section-label';hl.textContent='Hooks here · '+hooks.length;nearBox.appendChild(hl);
        hooks.forEach(function(p){
          var b=document.createElement('button');b.type='button';b.className='eb-near-row';b.textContent=p.title||p.location||'Hook';
          b.setAttribute('aria-label','Open hook '+(p.title||p.location||''));
          b.addEventListener('click',function(){closePlacePanel();showScreen('map');try{openPinDetail(p.id);}catch(e){}});
          nearBox.appendChild(b);
        });
      }
      if(mems.length){
        var ml=document.createElement('div');ml.className='eb-place-section-label';ml.textContent='Memories here · '+mems.length;nearBox.appendChild(ml);
        mems.forEach(function(l){
          var b=document.createElement('button');b.type='button';b.className='eb-near-row';b.textContent=l.location||l.title||'Memory';
          b.setAttribute('aria-label','Show memory at '+(l.location||l.title||'this spot'));
          b.addEventListener('click',function(){
            closePlacePanel();showScreen('map');
            try{if(_map)_map.flyTo({center:[l.lng,l.lat],zoom:16,duration:(typeof engineBReduceMotion==='function'&&engineBReduceMotion())?0:1000});}catch(e){}
          });
          nearBox.appendChild(b);
        });
      }
    };
    try{renderNear();}catch(e){}
    var seasonId=_ebSeasonId||null;
    var afterWeeks=function(weeks){
      engineBFetchCrowns(seasonId,function(crowns){
        var holder=(crowns||[]).find(function(c){return c.crown_type==='place_crown'&&c.place_id===place.id;})||null;
        var finish=function(name){
          if(!holder){render(null,null,weeks,false);return;}
          var wkObj=(weeks||[]).find(function(w){return w.week_number===holder.week_number;});
          if(!wkObj||wkObj.status!=='revealed'){render(holder,name,weeks,false);return;}
          var eligible=false,remaining=2,guarded=false;
          var step=function(){if(guarded)return;if(--remaining<=0){guarded=true;render(holder,name,weeks,eligible);}};
          try{
            if(window.EtieCloud&&window.EtieCloud.engineBFetchMyEntry)window.EtieCloud.engineBFetchMyEntry(seasonId,holder.week_number,function(e){if(e)eligible=true;step();});
            else step();
          }catch(e){step();}
          try{
            if(window.EtieCloud&&window.EtieCloud.engineBFetchMyVotes)window.EtieCloud.engineBFetchMyVotes(seasonId,holder.week_number,function(v){if(v&&v.length)eligible=true;step();});
            else step();
          }catch(e){step();}
        };
        if(!holder){render(null,null,weeks,false);return;}
        try{
          var client=window.EtieCloud.getClient&&window.EtieCloud.getClient();
          if(!client){finish(null);return;}
          client.from('etie_profiles').select('display_name').eq('user_id',holder.user_id).maybeSingle().then(function(r){
            finish((r&&!r.error&&r.data)?r.data.display_name:null);
          }).catch(function(){finish(null);});
        }catch(e){finish(null);}
      });
    };
    var afterSeason=function(season){
      if(!season){render(null,null,[]);return;}
      seasonId=season.id;
      engineBFetchWeeks(seasonId,afterWeeks);
    };
    if(seasonId){engineBFetchWeeks(seasonId,afterWeeks);}
    else{
      engineBFetchSeasons(function(seasons){
        var s=(seasons||[]).find(function(x){return x.status==='active';})
            ||(seasons||[]).find(function(x){return x.status==='lobby';})
            ||(seasons||[])[0]||null;
        afterSeason(s);
      });
    }
  }catch(e){}
}

function closePlacePanel(){
  try{
    var panel=document.getElementById('engineBPlacePanel');if(panel)panel.classList.add('hidden');
  }catch(e){}
}

function openEngineBSubmission(placeId){
  try{
    // Entries are weekly and place is decided server-side from your
    // coordinates, so any entries-open week works from any place panel.
    var me=myUid();if(!me){toast('Sign in first.');return;}
    var week=(_ebWeeks||[]).find(function(w){return w.status==='entries_open';});
    if(week&&_ebSeasonId){openEngineBSubmissionFromScreen(_ebSeasonId,week.week_number);}
    else{showScreen('engine-b');toast('No week is open for entries right now — see Turf.');}
  }catch(e){toast('Submission failed');}
}

// Engine B map tap: open place panel when tapping a territory
function onEngineBMapTap(e){
  try{
    if(_mapMode!=='engine-b')return;
    var lngLat=e.lngLat;
    var place=ETIE_ENGINE_B.findPlaceForPoint(lngLat.lng,lngLat.lat);
    if(place){openPlacePanel(place.id);return;}
    // Not inside a territory — show nearest place hint
    toast('Tap a coloured territory to open its panel.');
  }catch(e){}
}

// ===== Engine B — Central territory competition ===== end =====

// ===== Engine B Frontend UI (month-long season) =====
var _ebSeason=null;
var _ebSeasonId=null;
var _ebWeeks=[];
var _ebCurrentWeek=null;
var _ebPlaces=[];
var _ebLobbyCount=0;
var _ebMyJoined=false;
var _ebStandings=[];
var _ebCrowns=[];
var _ebMyPointsVal=null;
var _ebWeekCounts={};
var _ebRarityProfiles=[];
var _ebFeatured=[];
var _ebRevealMyEntries=[];
var _ebUploading=false;
var _ebSubmitLat=null;
var _ebSubmitLng=null;

function engineBEsc(s){try{return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}catch(e){return '';}}
function engineBFmtDate(x){try{return new Date(x).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});}catch(e){return '';}}
function engineBPlaceName(id){try{var p=(_ebPlaces||[]).find(function(x){return x.id===id;});return p?(p.name_en||id):String(id||'').replace(/-/g,' ');}catch(e){return id||'';}}

function renderEngineBScreen(){
  try{
    var box=document.getElementById('engineBContent');if(!box)return;
    if(!window.EtieCloud){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    if(!myUid()){box.innerHTML='<div class="muted small">Sign in to play Turf.</div><button class="primary" onclick="EtieCloud.signInWithGoogle()">Sign in with Google</button>';return;}
    box.innerHTML='<div class="muted small">Loading Turf...</div>';
    // Advance any due lifecycle transitions first (stale-reveal-on-load).
    engineBTick(function(){
      engineBFetchAll(function(){
        try{renderEngineBView();}catch(e){console.error('engineB render',e);box.innerHTML='<div class="muted small">Error loading Engine B.</div>';}
      });
    });
  }catch(e){console.error('renderEngineBScreen',e);}
}

function engineBFetchAll(cb){
  var seasonId=null;
  function pickSeason(seasons){
    seasons=seasons||[];
    return seasons.find(function(s){return s.status==='active';})
        || seasons.find(function(s){return s.status==='lobby';})
        || seasons.find(function(s){return s.status==='completed';})
        || seasons[0] || null;
  }
  engineBFetchSeasons(function(seasons){
    _ebSeason=pickSeason(seasons);
    seasonId=_ebSeason?_ebSeason.id:null;
    _ebSeasonId=seasonId;
    if(!seasonId){cb&&cb();return;}
    engineBFetchWeeks(seasonId,function(weeks){
      _ebWeeks=(weeks||[]).slice().sort(function(a,b){return a.week_number-b.week_number;});
      engineBFetchPlaces(function(places){
        _ebPlaces=places||[];
        engineBFetchLobbyCounts(function(counts){
          var row=(counts||[]).find(function(c){return c.season_id===seasonId;});
          _ebLobbyCount=row?(row.join_count||0):0;
          engineBFetchStandings(seasonId,function(standings){
            _ebStandings=standings||[];
            engineBFetchCrowns(seasonId,function(crowns){
              _ebCrowns=crowns||[];
              engineBFetchEntryCounts(seasonId,function(counts){
                _ebWeekCounts={};
                (counts||[]).forEach(function(c){_ebWeekCounts[c.week_number]=c.entry_count||0;});
                engineBFetchRarityProfiles(seasonId,function(profiles){
                  _ebRarityProfiles=profiles||[];
                  _ebFeatured=_ebRarityProfiles.filter(function(p){return p.rarity&&p.rarity!=='common';});
                  engineBFetchMyLobby(seasonId,function(joined){
                    _ebMyJoined=!!joined;
                    engineBMyPoints(seasonId,function(ok,data){
                      _ebMyPointsVal=ok?data:null;
                      cb&&cb();
                    });
                  });
                });
              });
            });
          });
        });
      });
    });
  });
}

// Thin wrappers around window.EtieCloud Engine B methods
function engineBFetchSeasons(cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchSeasons)window.EtieCloud.engineBFetchSeasons(cb);else cb([]);}
function engineBFetchWeeks(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchWeeks)window.EtieCloud.engineBFetchWeeks(seasonId,cb);else cb([]);}
function engineBFetchPlaces(cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchPlaces)window.EtieCloud.engineBFetchPlaces(cb);else cb([]);}
function engineBFetchLobbyCounts(cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchLobbyCounts)window.EtieCloud.engineBFetchLobbyCounts(cb);else cb([]);}
function engineBFetchMyLobby(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchMyLobby)window.EtieCloud.engineBFetchMyLobby(seasonId,cb);else cb(false);}
function engineBFetchPublicEntries(seasonId,weekNumber,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchPublicEntries)window.EtieCloud.engineBFetchPublicEntries(seasonId,weekNumber,cb);else cb([]);}
function engineBFetchMyVotes(seasonId,weekNumber,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchMyVotes)window.EtieCloud.engineBFetchMyVotes(seasonId,weekNumber,cb);else cb([]);}
function engineBFetchPlaceReveals(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchPlaceReveals)window.EtieCloud.engineBFetchPlaceReveals(seasonId,cb);else cb([]);}
function engineBFetchStandings(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchStandings)window.EtieCloud.engineBFetchStandings(seasonId,cb);else cb([]);}
function engineBFetchCrowns(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchCrowns)window.EtieCloud.engineBFetchCrowns(seasonId,cb);else cb([]);}
function engineBFetchEntryCounts(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchEntryCounts)window.EtieCloud.engineBFetchEntryCounts(seasonId,cb);else cb([]);}
function engineBFetchRarityProfiles(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchRarityProfiles)window.EtieCloud.engineBFetchRarityProfiles(seasonId,cb);else cb([]);}
function engineBFetchScores(seasonId,weekNumber,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchScores)window.EtieCloud.engineBFetchScores(seasonId,weekNumber,cb);else cb([]);}
function ebAttrJs(fn,args){
  try{
    var parts=(args||[]).map(function(a){
      if(typeof a==='number')return String(a);
      return "'"+String(a==null?'':a).replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'";
    });
    return 'onclick="'+fn+'('+parts.join(',')+')"';
  }catch(e){return '';}
}
function engineBFetchAllScores(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchAllScores)window.EtieCloud.engineBFetchAllScores(seasonId,cb);else cb([]);}
function engineBFetchAllScores(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchAllScores)window.EtieCloud.engineBFetchAllScores(seasonId,cb);else cb([]);}
function engineBFetchMyEntries(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchMyEntries)window.EtieCloud.engineBFetchMyEntries(seasonId,cb);else cb([]);}
function engineBSetFeaturedSpots(args,cb){if(window.EtieCloud&&window.EtieCloud.engineBSetFeaturedSpots)window.EtieCloud.engineBSetFeaturedSpots(args,cb);else cb(false,'Cloud not ready.');}
function engineBFetchMyEntry(seasonId,weekNumber,cb){if(window.EtieCloud&&window.EtieCloud.engineBFetchMyEntry)window.EtieCloud.engineBFetchMyEntry(seasonId,weekNumber,cb);else cb(null);}
function engineBPhotoUrls(paths,cb){if(window.EtieCloud&&window.EtieCloud.engineBPhotoUrls)window.EtieCloud.engineBPhotoUrls(paths,cb);else cb({});}
function engineBJoinLobby(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBJoinLobby)window.EtieCloud.engineBJoinLobby(seasonId,cb);else cb(false);}
function engineBLeaveLobby(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBLeaveLobby)window.EtieCloud.engineBLeaveLobby(seasonId,cb);else cb(false);}
function engineBSubmitEntry(seasonId,weekNumber,lat,lng,photoPath,note,category,cb){if(window.EtieCloud&&window.EtieCloud.engineBSubmitEntry)window.EtieCloud.engineBSubmitEntry(seasonId,weekNumber,lat,lng,photoPath,note,category,cb);else cb(false,'Cloud not ready.');}
function engineBCastVote(seasonId,weekNumber,entryId,rating,cb){if(window.EtieCloud&&window.EtieCloud.engineBCastVote)window.EtieCloud.engineBCastVote(seasonId,weekNumber,entryId,rating,cb);else cb(false,'Cloud not ready.');}
function engineBMyPoints(seasonId,cb){if(window.EtieCloud&&window.EtieCloud.engineBMyPoints)window.EtieCloud.engineBMyPoints(seasonId,cb);else cb(false);}
function engineBTick(cb){if(window.EtieCloud&&window.EtieCloud.engineBTick)window.EtieCloud.engineBTick(cb);else cb(false);}

function engineBCurrentWeekPick(){
  var weeks=_ebWeeks||[];
  return weeks.find(function(w){return w.status==='entries_open';})
      || weeks.find(function(w){return w.status==='voting';})
      || weeks.find(function(w){return w.status==='pending';})
      || weeks[weeks.length-1] || null;
}

function engineBReduceMotion(){try{return window.matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(e){return false;}}
function engineBCountdownText(targetIso){
  try{
    var ms=new Date(targetIso).getTime()-Date.now();
    if(!(ms>0))return 'Starting now';
    var s=Math.floor(ms/1000),d=Math.floor(s/86400),h=Math.floor((s%86400)/3600),m=Math.floor((s%3600)/60),sec=s%60;
    var pad=function(n){return String(n).padStart(2,'0');};
    return 'Starts in '+(d>0?(d+'d '):'')+pad(h)+':'+pad(m)+':'+pad(sec);
  }catch(e){return '';}
}
function engineBStartCountdown(targetIso){
  try{
    if(window._ebCountdownTimer)clearInterval(window._ebCountdownTimer);
    var tick=function(){
      var el=document.getElementById('ebLobbyCountdown');
      if(!el){clearInterval(window._ebCountdownTimer);window._ebCountdownTimer=null;return;}
      el.textContent=engineBCountdownText(targetIso);
    };
    tick();
    window._ebCountdownTimer=setInterval(tick,1000);
  }catch(e){}
}
function engineBInviteFriends(){
  try{
    var url=window.location.href.split('#')[0];
    var text='Join me in Turf Season 1 — Central territory competition. Pick a spot, log an entry, and vote each week: '+url;
    if(navigator.share){
      navigator.share({title:'Turf — Season 1',text:text,url:url}).catch(function(e){if(e&&e.name==='AbortError')return;engineBCopyInvite(text);});
      return;
    }
    engineBCopyInvite(text);
  }catch(e){engineBCopyInvite('');}
}
function engineBCopyInvite(text){
  try{
    var done=function(){toast('Invite link copied.');};
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done).catch(function(){toast('Copy this page link to invite friends.');});}
    else toast('Copy this page link to invite friends.');
  }catch(e){toast('Copy this page link to invite friends.');}
}
function engineBStepperHtml(week){
  try{
    var steps=[
      {label:'Entries',date:week.entries_open_at},
      {label:'Voting',date:week.entries_close_at},
      {label:'Reveal',date:week.voting_closes_at}
    ];
    var curIdx=week.status==='voting'?1:week.status==='revealed'?2:0;
    var h='<ol aria-label="Week '+week.week_number+' timeline" style="list-style:none;margin:10px 0 2px;padding:0;display:flex;">';
    steps.forEach(function(st,i){
      var done=i<curIdx||week.status==='revealed';
      var current=i===curIdx&&week.status!=='revealed';
      var dotBg=done?'#34D399':current?'#FBBF24':'rgba(255,255,255,.25)';
      h+='<li style="flex:1;text-align:center;position:relative;"'+(current?' aria-current="step"':'')+'>';
      if(i>0)h+='<span aria-hidden="true" style="position:absolute;top:9px;left:-50%;width:100%;height:2px;background:'+(done?'#34D399':'rgba(255,255,255,.25)')+';"></span>';
      h+='<span aria-hidden="true" style="position:relative;display:inline-block;width:20px;height:20px;border-radius:50%;background:'+dotBg+';border:2px solid rgba(255,255,255,.85);"></span>';
      h+='<div style="font-size:12px;font-weight:800;color:#fff;margin-top:4px;">'+engineBEsc(st.label)+'</div>';
      h+='<div style="font-size:11px;color:rgba(255,255,255,.78);">'+engineBFmtDate(st.date)+'</div>';
      h+='</li>';
    });
    h+='</ol>';
    return h;
  }catch(e){return '';}
}

function renderEngineBView(){
  try{
    var box=document.getElementById('engineBContent');if(!box)return;
    var me=myUid();
    if(!me){box.innerHTML='<div class="muted small">Sign in to play.</div>';return;}
    var season=_ebSeason;
    if(!season){box.innerHTML='<div class="muted small">No Turf season found.</div>';return;}
    var week=engineBCurrentWeekPick();
    _ebCurrentWeek=week;

    var _wkCount=week?(_ebWeekCounts[week.week_number]||0):0;
    var _seasonTotal=0;
    Object.keys(_ebWeekCounts||{}).forEach(function(k){_seasonTotal+=(_ebWeekCounts[k]||0);});
    var _dotColor=_wkCount>=3?'#34D399':(_wkCount>=1?'#FB923C':'#64748B');
    var _dotLabel=_wkCount>=3?('Central · Active (Week '+week.week_number+'/4)'):_wkCount>=1?('Central · Warming up ('+_wkCount+' logged)'):(week?('Central · Quiet (Week '+week.week_number+'/4)'):'Central · Quiet');

    var html='';
    html+='<div style="margin-bottom:12px;display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">';
    html+='<div style="flex:1;min-width:0;">';
    html+='<div style="font-size:11px;text-transform:uppercase;letter-spacing:.18em;color:rgba(255,255,255,.78);font-weight:800;margin-bottom:4px;">'+engineBEsc(season.name||'Season')+' · '+engineBEsc(season.status)+'</div>';
    html+='<h2 style="font-family:var(--font-logo, Syne),sans-serif;font-size:20px;font-weight:800;letter-spacing:-.03em;margin:0 0 6px;color:#fff;">Turf — Central Territory</h2>';
    html+='<div style="font-size:13px;color:rgba(255,255,255,.65);line-height:1.5;">'+engineBFmtDate(season.starts_at)+' → '+engineBFmtDate(season.ends_at)+' HKT · All 7 places open all season</div>';
    html+='<div style="display:flex;align-items:center;gap:6px;margin-top:6px;"><span class="eb-status-dot'+(_wkCount>=3?' pulsing':'')+'" style="background:'+_dotColor+';"></span><span style="font-size:12px;color:rgba(255,255,255,.78);font-weight:700;">'+engineBEsc(_dotLabel)+'</span></div>';
    html+='<div style="font-size:11px;color:rgba(255,255,255,.78);margin-top:2px;">'+_seasonTotal+' entries logged this season</div>';
    html+='</div>';
    try{
      if(isEtieAdmin()){
        html+='<button onclick="openEngineBAdminModal()" title="Admin: featured spots" aria-label="Admin: featured spots" style="flex:none;width:36px;height:36px;border-radius:10px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);color:rgba(255,255,255,.75);cursor:pointer;font-size:16px;line-height:1;">⚙️</button>';
      }
    }catch(e){}
    html+='</div>';

    // Featured spots (rarity profiles where rarity != common)
    if(_ebFeatured&&_ebFeatured.length){
      var _tierOrder={exceptional:0,rare:1,uncommon:2};
      var _feat=_ebFeatured.slice().sort(function(a,b){return (_tierOrder[a.rarity]||9)-(_tierOrder[b.rarity]||9);});
      html+='<div style="margin-bottom:10px;"><div style="font-size:11px;text-transform:uppercase;letter-spacing:.15em;color:rgba(255,255,255,.78);font-weight:800;margin-bottom:8px;">This Week\'s Featured Spots</div>';
      html+='<div style="display:flex;gap:8px;overflow-x:auto;padding-bottom:4px;">';
      _feat.forEach(function(p){
        var _dbPlace=(_ebPlaces||[]).find(function(x){return x.id===p.place_id;});
        var _d=_dbPlace?Number(_dbPlace.difficulty_multiplier||1):1;
        var _R=p.rarity==='exceptional'?1:p.rarity==='rare'?0.5:p.rarity==='uncommon'?0.25:0;
        var _pts=(_R*_d*2).toFixed(1);
        var _tierLabel=p.rarity==='exceptional'?'Exceptional bonus':p.rarity==='rare'?'Rare bonus':'Uncommon bonus';
        html+='<button type="button" class="eb-feature-card" aria-label="Featured spot: '+engineBEsc(engineBPlaceName(p.place_id))+' '+engineBEsc(String(p.category||'').replace(/_/g,' '))+'" '+ebAttrJs('engineBOpenFeatured',[p.place_id,p.category])+' style="flex:0 0 auto;min-width:170px;text-align:left;font:inherit;color:#fff;background:rgba(255,255,255,.06);border:1px solid rgba(251,191,36,.35);border-radius:12px;padding:10px 12px;cursor:pointer;">'
          +'<div style="font-size:13px;font-weight:800;color:#fff;">'+engineBEsc(engineBPlaceName(p.place_id))+'</div>'
          +'<div style="font-size:11px;color:rgba(255,255,255,.78);margin:2px 0;">'+engineBEsc(String(p.category||'').replace(/_/g,' '))+'</div>'
          +'<div style="font-size:11px;color:#fbbf24;font-weight:700;">'+engineBEsc(_tierLabel)+' · +'+_pts+' pts</div>'
          +'</button>';
      });
      html+='</div></div>';
    }

    // Season lobby card: progress ring, countdown, invite, prominent join
    var _minJoin=season.min_lobby_joins||4;
    var _ringC=2*Math.PI*26;
    var _ringOff=_ringC*(1-Math.min(1,_ebLobbyCount/Math.max(1,_minJoin)));
    html+='<div style="background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:14px;margin-bottom:10px;">';
    html+='<div style="display:flex;align-items:center;gap:12px;">';
    html+='<svg width="64" height="64" viewBox="0 0 64 64" role="progressbar" aria-valuemin="0" aria-valuemax="'+_minJoin+'" aria-valuenow="'+_ebLobbyCount+'" aria-label="Lobby progress: '+_ebLobbyCount+' of '+_minJoin+' joined" style="flex:none;">'
      +'<circle cx="32" cy="32" r="26" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="7"/>'
      +'<circle cx="32" cy="32" r="26" fill="none" stroke="#F43F5E" stroke-width="7" stroke-linecap="round" stroke-dasharray="'+_ringC.toFixed(1)+'" stroke-dashoffset="'+_ringOff.toFixed(1)+'" transform="rotate(-90 32 32)"/>'
      +'<text x="32" y="36" text-anchor="middle" fill="#fff" font-size="13" font-weight="800">'+_ebLobbyCount+' of '+_minJoin+'</text>'
      +'</svg>';
    html+='<div style="flex:1;min-width:0;"><div style="font-size:12px;color:#fff;font-weight:800;margin-bottom:4px;">Season lobby</div>';
    html+='<div style="font-size:12px;color:rgba(255,255,255,.82);">'+_ebLobbyCount+' of '+_minJoin+' joined'+(_ebMyJoined?' · ✓ you’re in':'')+'</div>';
    if(season.status==='lobby')html+='<div id="ebLobbyCountdown" style="font-size:11px;color:rgba(255,255,255,.78);margin-top:2px;" aria-label="Join deadline countdown">'+engineBEsc(engineBCountdownText(season.starts_at))+'</div>';
    html+='</div>';
    if(season.status==='lobby'){
      html+='<button '+ebAttrJs('engineBToggleLobby',[season.id])+' class="primary" aria-label="'+(_ebMyJoined?'Leave season lobby':'Join season lobby')+'" style="padding:12px 20px;font-size:14px;border-radius:12px;white-space:nowrap;min-height:48px;">'+(_ebMyJoined?'Leave lobby':'Join lobby')+'</button>';
    }
    html+='</div>';
    if(season.status==='lobby'){
      html+='<div style="font-size:11px;color:rgba(255,255,255,.78);margin-top:8px;">Everyone starts together. The season only runs if at least '+_minJoin+' people join before it starts.</div>';
      html+='<button type="button" class="secondary" onclick="engineBInviteFriends()" aria-label="Invite friends to join Turf" style="width:100%;margin-top:10px;padding:11px 14px;border-radius:12px;font-weight:700;">Invite friends</button>';
      try{engineBStartCountdown(season.starts_at);}catch(e){}
    }
    if(season.status==='cancelled')html+='<div style="font-size:12px;color:#fbbf24;margin-top:8px;">Season cancelled — fewer than '+_minJoin+' joined the lobby.</div>';
    if(season.status==='completed')html+='<div style="font-size:12px;color:#86efac;margin-top:8px;">Season complete. Final crowns awarded below.</div>';
    html+='</div>';

    if(engineBWrapEligible(season)){
      html+='<button onclick="openWrapCard()" class="primary" style="width:100%;padding:12px 16px;border-radius:12px;cursor:pointer;font-weight:700;margin-bottom:10px;">Generate My Season 1 Wrap</button>';
    }

    // Weekly strip
    if(_ebWeeks.length){
      html+='<div style="display:flex;gap:6px;margin-bottom:10px;">';
      _ebWeeks.forEach(function(w){
        var active=week&&w.week_number===week.week_number;
        html+='<div style="flex:1;text-align:center;padding:8px 4px;border-radius:10px;border:1px solid '+(active?'rgba(251,191,36,.6)':'rgba(255,255,255,.12)')+';background:'+(active?'rgba(251,191,36,.12)':'rgba(255,255,255,.04)')+';"><div style="font-size:12px;font-weight:800;color:#fff;">W'+w.week_number+'</div><div style="font-size:10px;color:rgba(255,255,255,.78);">'+engineBEsc(w.status)+'</div></div>';
      });
      html+='</div>';
    }

    // Place cards (tap opens the place panel)
    var _placeList=(_ebPlaces&&_ebPlaces.length)?_ebPlaces:(window.ETIE_ENGINE_B_PLACES||[]);
    if(_placeList.length){
      var _pal=['#F43F9E','#38BDF8','#A78BFA','#FACC15','#FB923C','#34D399','#F87171'];
      html+='<div style="margin-bottom:10px;"><div style="font-size:11px;text-transform:uppercase;letter-spacing:.15em;color:rgba(255,255,255,.78);font-weight:800;margin-bottom:8px;">Places</div>';
      html+='<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">';
      _placeList.slice().sort(function(a,b){return (a.display_order||99)-(b.display_order||99);}).forEach(function(p,i){
        var _holder=(_ebCrowns||[]).find(function(c){return c.crown_type==='place_crown'&&c.place_id===p.id;});
        var _col=_pal[i%_pal.length];
        var _pname=p.name_en||p.name||p.id;
        var _letter=String(_pname||'?').charAt(0).toUpperCase();
        var _mult=(p.difficulty_multiplier!=null?Number(p.difficulty_multiplier).toFixed(1):'—');
        var _state=_holder?('♛ Held · '+Number(_holder.score||0).toFixed(1)+' pts'):'Unclaimed';
        html+='<button type="button" class="eb-place-card" '+ebAttrJs('openPlacePanel',[p.id])+' aria-label="View '+engineBEsc(_pname)+'" style="display:flex;align-items:center;gap:10px;text-align:left;font:inherit;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:10px 12px;min-height:64px;color:#fff;cursor:pointer;">'
          +'<span aria-hidden="true" style="flex:none;width:38px;height:38px;border-radius:12px;background:'+_col+';color:#14101c;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:17px;">'+engineBEsc(_letter)+'</span>'
          +'<span style="min-width:0;"><span style="display:block;font-size:13px;font-weight:800;">'+engineBEsc(_pname)+'</span><span style="display:block;font-size:11px;color:rgba(255,255,255,.78);">'+engineBEsc(_state)+' · '+_mult+'× D</span></span>'
          +'</button>';
      });
      html+='</div></div>';
    }

    // How scoring works (collapsible)
    html+='<details style="background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:4px 14px;margin-bottom:10px;"><summary style="min-height:44px;display:flex;align-items:center;cursor:pointer;font-weight:800;font-size:13px;color:#fff;">How scoring works</summary><div style="font-size:12px;color:rgba(255,255,255,.88);line-height:1.65;padding:2px 0 12px;">Your score is 1 point for entering, plus your median star rating, plus a rarity bonus. The rarity bonus is your rarity value multiplied by the place difficulty and by 2. For example, a median of 5 stars on a Vault-grade find at Sheung Wan Cooked Food Market (1.4×) scores 1 + 5 + (1.0 × 1.4 × 2) = 7.6 points. With fewer than 3 ratings, the rating part is 0.</div></details>';

    if(!week){box.innerHTML=html+'<div class="muted small">No weeks scheduled.</div>';return;}

    if(season.status==='cancelled'){box.innerHTML=html;return;}

    if(week.status==='entries_open'){
      engineBFetchMyEntry(season.id,week.week_number,function(myEntry){
        var h=html;
        h+='<div style="background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:14px;">';
        h+='<div style="font-size:12px;color:#fff;font-weight:800;margin-bottom:6px;">Week '+week.week_number+' — entries open</div>';
        h+='<div style="font-size:11px;color:rgba(255,255,255,.78);margin-bottom:10px;">Closes '+engineBFmtDate(week.entries_close_at)+' HKT · 1 entry per person this week · anywhere in the 7 Central places</div>';
        if(!_ebMyJoined){
          h+='<div style="font-size:12px;color:#fbbf24;">You didn’t join the season lobby, so you can’t enter this season.</div>';
        }else if(myEntry){
          h+='<div style="font-size:12px;color:#86efac;">✓ You’ve entered Week '+week.week_number+'. Voting opens when entries close.</div>';
        }else{
          h+='<button '+ebAttrJs('openEngineBSubmissionFromScreen',[season.id,week.week_number])+' class="primary" style="width:100%;padding:12px 16px;border-radius:10px;cursor:pointer;font-weight:700;">Add experience + photo</button>';
        }
        h+='</div>';
        box.innerHTML=h;
      });
      return;
    }

    if(week.status==='voting'){
      renderEngineBVotingSection(season.id,week.week_number,function(votingHtml){
        box.innerHTML=html+votingHtml;
      });
      return;
    }

    if(week.status==='revealed'){
      renderEngineBRevealSection(season.id,week.week_number,function(revealHtml){
        box.innerHTML=html+revealHtml;
      });
      return;
    }

    // pending
    html+='<div style="background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:14px;">';
    html+='<div style="font-size:12px;color:#fff;font-weight:800;margin-bottom:6px;">Week '+week.week_number+' starts soon</div>';
    html+=engineBStepperHtml(week);
    html+='</div>';
    box.innerHTML=html;
  }catch(e){console.error('renderEngineBView',e);var b=document.getElementById('engineBContent');if(b)b.innerHTML='<div class="muted small">Error rendering Engine B view.</div>';}
}

function engineBToggleLobby(seasonId){
  try{
    if(_ebMyJoined){
      engineBLeaveLobby(seasonId,function(ok){
        if(ok){toast('Left season lobby');renderEngineBScreen();}
        else{toast('Could not leave lobby.');}
      });
    }else{
      engineBJoinLobby(seasonId,function(ok){
        if(ok){toast('Joined season lobby');renderEngineBScreen();}
        else{toast('Could not join lobby — it may have closed.');}
      });
    }
  }catch(e){toast('Lobby action failed');}
}

function engineBSetSubmitLoc(lat,lng,label){
  _ebSubmitLat=lat;_ebSubmitLng=lng;
  var el=document.getElementById('ebLocText');
  if(el)el.textContent=(label||'Location')+': '+Number(lat).toFixed(5)+', '+Number(lng).toFixed(5);
}
function engineBUseMapCentre(){
  try{
    if(!_map){toast('Map not ready yet.');return;}
    var c=_map.getCenter();
    engineBSetSubmitLoc(c.lat,c.lng,'Map centre');
  }catch(e){toast('Could not read map centre.');}
}
function engineBUseMyLocation(){
  try{
    if(!navigator.geolocation){toast('Location unavailable on this device.');return;}
    var el=document.getElementById('ebLocText');if(el)el.textContent='Finding your location…';
    navigator.geolocation.getCurrentPosition(function(pos){
      engineBSetSubmitLoc(pos.coords.latitude,pos.coords.longitude,'Your location');
    },function(){toast('Could not get your location. Try map centre.');},{timeout:9000});
  }catch(e){toast('Could not get your location.');}
}

function engineBOpenFeatured(placeId,category){
  try{
    var w=(_ebWeeks||[]).find(function(x){return x.status==='entries_open';});
    if(!w||!_ebSeasonId){toast('Entries open Wed 18:00 HKT — featured spots apply then.');return;}
    openEngineBSubmissionFromScreen(_ebSeasonId,w.week_number,{placeId:placeId,category:category});
  }catch(e){toast('Could not open entry.');}
}

function openEngineBSubmissionFromScreen(seasonId,weekNumber,featured){
  try{
    if(!window.EtieCloud||!window.EtieCloud.engineBUploadPhoto){toast('Cloud not ready.');return;}
    if(!myUid()){toast('Sign in first.');return;}
    var old=document.getElementById('engineBSubmissionModal');if(old)old.remove();
    var m=document.createElement('div');
    m.id='engineBSubmissionModal';
    m.className='chat-overlay';
    m.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7);';
    m.onclick=function(e){if(e.target===m)closeEngineBSubmissionModal();};
    m.innerHTML=''
    +'<div style="width:min(420px,92vw);max-height:92dvh;max-height:92vh;overflow-y:auto;background:#14101c;border:1px solid rgba(255,255,255,.12);border-radius:20px;color:#fff;padding:24px;position:relative;">'
    +'<button onclick="closeEngineBSubmissionModal()" style="position:absolute;top:12px;right:12px;padding:6px 10px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:8px;color:rgba(255,255,255,.7);cursor:pointer;font-size:14px;" aria-label="Close">✕</button>'
    +'<div style="font-size:11px;text-transform:uppercase;letter-spacing:.18em;color:rgba(255,255,255,.78);font-weight:800;margin-bottom:10px;">Week '+weekNumber+' entry</div>'
    +(featured?'<div style="display:inline-block;padding:5px 10px;border-radius:999px;background:rgba(251,191,36,.15);border:1px solid rgba(251,191,36,.45);color:#fbbf24;font-size:11px;font-weight:700;margin-bottom:12px;">Featured: '+engineBEsc(engineBPlaceName(featured.placeId))+' · '+engineBEsc(String(featured.category||'').replace(/_/g,' '))+'</div>':'')
    +'<div style="margin-bottom:12px;"><label style="display:block;font-size:12px;color:rgba(255,255,255,.7);margin-bottom:6px;">Photo (required)</label><input type="file" id="ebPhotoFile" accept="image/*" style="width:100%;padding:10px;background:rgba(255,255,255,.05);border:1px dashed rgba(255,255,255,.2);border-radius:8px;color:#fff;"></div>'
    +'<div style="margin-bottom:12px;"><label style="display:block;font-size:12px;color:rgba(255,255,255,.7);margin-bottom:6px;">Note (max 140 chars)</label><textarea id="ebNote" rows="2" maxlength="140" style="width:100%;padding:10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:8px;color:#fff;" placeholder="What happened here?"></textarea></div>'
    +'<div style="margin-bottom:12px;"><label style="display:block;font-size:12px;color:rgba(255,255,255,.7);margin-bottom:6px;">Category</label><select id="ebCategory" style="width:100%;padding:10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:8px;color:#fff;">'
    +'<option value="food_drink">Food &amp; Drink</option><option value="social">Social</option><option value="culture_exhibitions">Culture &amp; Exhibitions</option><option value="architecture_design">Architecture &amp; Design</option><option value="events_performances">Events &amp; Performances</option><option value="local_discoveries">Local Discoveries</option><option value="personal_experiences">Personal Experiences</option></select></div>'
    +'<div style="margin-bottom:12px;"><label style="display:block;font-size:12px;color:rgba(255,255,255,.7);margin-bottom:6px;">Where are you? (server checks you’re inside a Central place)</label>'
    +'<div id="ebLocText" style="font-size:12px;color:rgba(255,255,255,.78);margin-bottom:8px;">No location chosen yet.</div>'
    +'<div style="display:flex;gap:8px;"><button type="button" class="secondary" onclick="engineBUseMyLocation()" style="flex:1;">📍 My location</button><button type="button" class="secondary" onclick="engineBUseMapCentre()" style="flex:1;">🗺️ Map centre</button></div></div>'
    +'<div id="ebUploadStatus" style="font-size:11px;color:rgba(255,255,255,.78);margin-bottom:12px;"></div>'
    +'<button id="ebSubmitBtn" '+ebAttrJs('engineBDoSubmit',[seasonId,weekNumber])+' class="primary" style="width:100%;padding:12px 16px;background:#22c55e;color:#000;border:0;border-radius:10px;cursor:pointer;font-weight:700;font-size:14px;">Submit entry</button>'
    +'</div>';
    document.body.appendChild(m);
    try{if(featured){var _sel=document.getElementById('ebCategory');if(_sel)_sel.value=featured.category;}}catch(e){}
    _ebSubmitLat=null;_ebSubmitLng=null;
    try{if(_map){var c=_map.getCenter();engineBSetSubmitLoc(c.lat,c.lng,'Map centre');}}catch(e){}
  }catch(e){toast('Submission modal failed');}
}
function closeEngineBSubmissionModal(){try{var m=document.getElementById('engineBSubmissionModal');if(m)m.remove();}catch(e){}}
function engineBDoSubmit(seasonId,weekNumber){
  try{
    if(_ebUploading)return;
    var statusEl=document.getElementById('ebUploadStatus');
    var fileInput=document.getElementById('ebPhotoFile');
    if(!fileInput||!fileInput.files||!fileInput.files[0]){statusEl.textContent='Please select a photo.';return;}
    if(_ebSubmitLat==null||_ebSubmitLng==null){statusEl.textContent='Please choose your location (my location or map centre).';return;}
    var file=fileInput.files[0];
    var note=document.getElementById('ebNote').value;
    var category=document.getElementById('ebCategory').value;
    var lat=_ebSubmitLat,lng=_ebSubmitLng;
    _ebUploading=true;
    document.getElementById('ebSubmitBtn').disabled=true;
    statusEl.textContent='Uploading photo…';
    window.EtieCloud.engineBUploadPhoto(file).then(function(photoPath){
      statusEl.textContent='Submitting entry…';
      engineBSubmitEntry(seasonId,weekNumber,lat,lng,photoPath,note,category,function(ok,data){
        _ebUploading=false;
        document.getElementById('ebSubmitBtn').disabled=false;
        if(ok){toast('Entry submitted!');closeEngineBSubmissionModal();renderEngineBScreen();}
        else{statusEl.textContent='Submit failed: '+(data||'unknown error');}
      });
    }).catch(function(err){
      statusEl.textContent='Upload failed: '+err;
      _ebUploading=false;
      document.getElementById('ebSubmitBtn').disabled=false;
    });
  }catch(e){toast('Submit failed');_ebUploading=false;try{document.getElementById('ebSubmitBtn').disabled=false;}catch(_){}}
}

function renderEngineBVotingSection(seasonId,weekNumber,cb){
  try{
    engineBFetchPublicEntries(seasonId,weekNumber,function(entries){
      entries=entries||[];
      engineBFetchMyVotes(seasonId,weekNumber,function(myVotes){
        var rated={};
        (myVotes||[]).forEach(function(v){rated[v.entry_id]=v.rating;});
        var paths=entries.map(function(e){return e.photo_path;}).filter(Boolean);
        engineBPhotoUrls(paths,function(urlByPath){
          urlByPath=urlByPath||{};
          var html='';
          html+='<div style="background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:14px;">';
          html+='<div style="font-size:12px;color:rgba(255,255,255,.8);font-weight:800;margin-bottom:10px;">Week '+weekNumber+' voting — rate each experience 1–5</div>';
          html+='<div style="font-size:11px;color:rgba(255,255,255,.78);margin-bottom:10px;">Anonymous entries (letters only). No names, places or rarities shown. Your votes stay hidden until reveal.</div>';
          if(!entries.length){
            html+='<div style="font-size:12px;color:rgba(255,255,255,.78);">No entries to vote on yet.</div>';
          }else{
            entries.forEach(function(e){
              var letter=e.letter||'?';
              var mine=rated[e.id];
              html+='<div style="background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:12px;margin-bottom:8px;">';
              html+='<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">';
              html+='<span style="display:inline-block;min-width:24px;height:24px;padding:0 6px;border-radius:12px;background:#fbbf24;color:#000;font-weight:800;font-size:13px;text-align:center;line-height:24px;">'+engineBEsc(letter)+'</span>';
              html+='<span style="font-size:11px;color:rgba(255,255,255,.78);">Rarity: To be revealed</span>';
              if(mine)html+='<span style="font-size:11px;color:#86efac;">Rated ★ '+mine+'</span>';
              html+='</div>';
              if(e.photo_path&&urlByPath[e.photo_path])html+='<img src="'+engineBEsc(urlByPath[e.photo_path])+'" alt="Entry '+engineBEsc(letter)+'" style="width:100%;max-height:200px;object-fit:cover;border-radius:8px;margin-bottom:8px;">';
              html+='<div style="font-size:13px;color:#fff;margin-bottom:8px;">'+engineBEsc(e.note)+'</div>';
              html+='<div style="display:flex;gap:4px;">';
              for(var r=1;r<=5;r++){
                var pressed=(mine===r);
                html+='<button '+(mine?'disabled':'')+' '+ebAttrJs('engineBCastVoteNow',[seasonId,weekNumber,e.id,r])+' style="flex:1;padding:6px 4px;background:'+(pressed?'rgba(251,191,36,.35)':'rgba(255,255,255,.06)')+';border:1px solid rgba(255,255,255,.12);border-radius:6px;color:#fff;font-size:11px;cursor:'+(mine?'default':'pointer')+';">★ '+r+'</button>';
              }
              html+='</div></div>';
            });
          }
          html+='</div>';
          if(cb)cb(html);
        });
      });
    });
  }catch(e){if(cb)cb('<div class="muted small">Error loading voting.</div>');}
}

function engineBCastVoteNow(seasonId,weekNumber,entryId,rating){
  try{
    if(!window.EtieCloud||!window.EtieCloud.engineBCastVote){toast('Cloud not ready.');return;}
    engineBCastVote(seasonId,weekNumber,entryId,rating,function(ok,data){
      if(ok){toast('Vote recorded — thanks!');renderEngineBScreen();}
      else{toast('Vote failed: '+(data||'unknown error'));}
    });
  }catch(e){toast('Vote failed');}
}

function engineBRarityLabel(rarity){
  try{
    if(rarity==='uncommon')return 'Golden hour bonus (+0.5 × D)';
    if(rarity==='rare')return 'Rare pull (+1.0 × D)';
    if(rarity==='exceptional')return 'Vault-grade find (+2.0 × D)';
    return 'Standard roll (+0)';
  }catch(e){return 'Standard roll (+0)';}
}

function renderEngineBRevealSection(seasonId,weekNumber,cb){
  try{
    engineBFetchPlaceReveals(seasonId,function(reveals){
      engineBFetchScores(seasonId,weekNumber,function(scores){
        engineBFetchMyEntries(seasonId,function(myEntries){
          _ebRevealMyEntries=(myEntries||[]).filter(function(e){return e.week_number===weekNumber;});
          var scoreByUser={};
          (scores||[]).forEach(function(s){scoreByUser[s.user_id]=s;});
          // Check which own entries are already copied to Film Roll
          var copiedById={};
          var checkIdx=0;
          var finish=function(){
            var weekReveals=(reveals||[]).filter(function(r){return r.week_number===weekNumber;});
            var html='';
            html+='<div style="background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:14px;">';
            html+='<div style="font-size:12px;color:rgba(255,255,255,.8);font-weight:800;margin-bottom:8px;">Week '+weekNumber+' reveal</div>';
            if(!weekReveals.length){
              html+='<div style="font-size:12px;color:rgba(255,255,255,.78);">Reveal not published yet.</div>';
            }else{
              weekReveals.slice().sort(function(a,b){return String(a.place_id).localeCompare(String(b.place_id));}).forEach(function(r){
                html+='<div style="padding:10px 0;border-bottom:1px solid rgba(255,255,255,.07);">';
                html+='<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;"><strong style="font-size:13px;color:#fff;">'+engineBEsc(engineBPlaceName(r.place_id))+'</strong><span style="font-size:11px;color:rgba(255,255,255,.78);">'+(r.entry_count||0)+' entries · '+(r.vote_count||0)+' votes</span></div>';
                var winners=(r.weekly_winners&&r.weekly_winners.length)?r.weekly_winners:[];
                winners.forEach(function(w){
                  var sc=scoreByUser[w.user_id];
                  html+='<div style="display:flex;align-items:center;gap:8px;padding:3px 0;">';
                  html+='<div style="width:22px;height:22px;border-radius:50%;background:'+engineBEsc(w.colour||'#6c757d')+';display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:#000;">'+engineBEsc(String(w.colour||'#6c757d').charAt(1))+'</div>';
                  html+='<div style="flex:1;min-width:0;"><div style="font-size:12px;color:#fff;">'+engineBEsc(engineBDisplayName(w.name))+(r.place_crown_user_id===w.user_id?' 👑':'')+'</div>';
                  if(sc)html+='<div style="font-size:10px;color:rgba(251,191,36,.85);">'+engineBEsc(engineBRarityLabel(sc.rarity))+' · rarity +'+parseFloat(sc.rarity_points||0).toFixed(2)+' pts</div>';
                  html+='</div>';
                  html+='<div style="font-size:12px;color:rgba(255,255,255,.7);">'+engineBEsc(w.score)+' pts</div>';
                  html+='</div>';
                });
                html+='</div>';
              });
            }
            // Own entries: one-way bridge to Film Roll (post-reveal only)
            if(_ebRevealMyEntries.length){
              html+='<div style="margin-top:12px;padding-top:12px;border-top:1px solid rgba(255,255,255,.08);">';
              html+='<div style="font-size:11px;text-transform:uppercase;letter-spacing:.15em;color:rgba(255,255,255,.78);font-weight:800;margin-bottom:6px;">Your Week '+weekNumber+' entry</div>';
              _ebRevealMyEntries.forEach(function(e){
                var saved=!!copiedById[e.id];
                html+='<div style="display:flex;align-items:center;gap:8px;padding:6px 0;">';
                html+='<div style="flex:1;min-width:0;"><div style="font-size:12px;color:#fff;">'+engineBEsc(e.note||'(no note)')+'</div><div style="font-size:11px;color:rgba(255,255,255,.78);">'+engineBEsc(engineBPlaceName(e.place_id))+'</div></div>';
                html+='<button data-eb-bridge="'+engineBEsc(e.id)+'" '+(saved?'disabled':'')+' '+ebAttrJs('engineBAddToFilmRoll',[e.id])+' class="secondary" style="white-space:nowrap;">'+(saved?'Saved to Film Roll':'Add to my Film Roll Map')+'</button>';
                html+='</div>';
              });
              html+='</div>';
            }
            if(_ebCrowns&&_ebCrowns.length){
              html+='<div style="margin-top:12px;padding-top:12px;border-top:1px solid rgba(255,255,255,.08);">';
              html+='<div style="font-size:11px;text-transform:uppercase;letter-spacing:.15em;color:rgba(255,255,255,.78);font-weight:800;margin-bottom:6px;">Crowns</div>';
              _ebCrowns.forEach(function(c){
                var label=c.crown_type==='keeper_of_central'?'👑 Keeper of Central':('👑 '+engineBPlaceName(c.place_id));
                html+='<div style="display:flex;justify-content:space-between;font-size:12px;color:#fff;padding:3px 0;"><span>'+engineBEsc(label)+'</span><strong>'+engineBEsc(c.score)+' pts</strong></div>';
              });
              html+='</div>';
            }
            html+='<div style="margin-top:12px;padding-top:12px;border-top:1px solid rgba(255,255,255,.08);">';
            html+='<div style="font-size:11px;text-transform:uppercase;letter-spacing:.15em;color:rgba(255,255,255,.78);font-weight:800;margin-bottom:6px;">Season standings</div>';
            var standings=(_ebStandings||[]).slice(0,10);
            if(!standings.length){html+='<div style="font-size:12px;color:rgba(255,255,255,.78);">No standings yet.</div>';}
            standings.forEach(function(s,i){
              html+='<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;font-size:12px;color:#fff;">';
              html+='<span>#'+(i+1)+' · '+(s.user_id===myUid()?'You':engineBEsc(String(s.user_id||'').slice(0,8)+'…'))+'</span>';
              html+='<strong>'+parseFloat(s.total_points||0).toFixed(2)+' pts</strong>';
              html+='</div>';
            });
            if(_ebMyPointsVal)html+='<div style="font-size:12px;color:#86efac;margin-top:8px;">Your private season total: <strong>'+parseFloat(_ebMyPointsVal.total_points||0).toFixed(2)+' pts</strong> (only you can see this)</div>';
            if(engineBWrapEligible(_ebSeason))html+='<button onclick="openWrapCard()" class="primary" style="width:100%;padding:12px 16px;border-radius:12px;cursor:pointer;font-weight:700;margin-top:14px;">Generate My Season 1 Wrap</button>';
            html+='</div></div>';
            if(cb)cb(html);
          };
          var checkNext=function(){
            if(checkIdx>=_ebRevealMyEntries.length){finish();return;}
            var ent=_ebRevealMyEntries[checkIdx++];
            try{
              if(window.EtieCloud&&window.EtieCloud.engineBFindFilmRollCopy){
                window.EtieCloud.engineBFindFilmRollCopy(ent.created_at,function(existing){
                  if(existing)copiedById[ent.id]=true;
                  checkNext();
                });
              }else checkNext();
            }catch(e){checkNext();}
          };
          checkNext();
        });
      });
    });
  }catch(e){if(cb)cb('<div class="muted small">Error loading reveal.</div>');}
}

// ===== Engine B: Wrap card, Film Roll bridge, Admin featured editor =====
function engineBWrapEligible(season){
  try{
    if(season&&season.status==='completed')return true;
    return Date.now()>=new Date('2027-02-03T18:00:00+08:00').getTime();
  }catch(e){return false;}
}
function engineBMyDisplayName(){
  try{
    var n=(ETIE.traveller&&ETIE.traveller.nickname)||(ETIE.local&&ETIE.local.displayName)||'';
    n=String(n).trim();
    return n||'Member';
  }catch(e){return 'Member';}
}
function engineBStampColor(id){
  var map={bad_decision:'#FF3B5C',early_birdy:'#A78BFA',early_hours:'#38BDF8',lunch:'#FACC15',cuppa:'#C084FC',happy_hour:'#FB923C',spoons:'#F43F9E'};
  return map[id]||'#38BDF8';
}
function engineBTopVibe(memories){
  try{
    var counts={},best=null,bestN=0;
    (memories||[]).forEach(function(m){
      var id=m&&m.time_stamp_id;if(!id)return;
      counts[id]=(counts[id]||0)+1;
      if(counts[id]>bestN){bestN=counts[id];best=id;}
    });
    return best;
  }catch(e){return null;}
}
function engineBHexRgba(hex,a){
  try{
    var h=String(hex||'#38BDF8').replace('#','');
    var r=parseInt(h.slice(0,2),16),g=parseInt(h.slice(2,4),16),b=parseInt(h.slice(4,6),16);
    return 'rgba('+r+','+g+','+b+','+a+')';
  }catch(e){return 'rgba(56,189,248,'+a+')';}
}
function wrapFitText(ctx,text,maxW){
  text=String(text==null?'':text);
  if(ctx.measureText(text).width<=maxW)return text;
  var ell='…';
  while(text.length>1&&ctx.measureText(text+ell).width>maxW)text=text.slice(0,-1);
  return text+ell;
}
function wrapCover(ctx,img,x,y,w,h){
  var vr=w/h,ir=img.width/img.height,sw,sh,sx,sy;
  if(ir>vr){sh=img.height;sw=sh*vr;sx=(img.width-sw)/2;sy=0;}
  else{sw=img.width;sh=sw/vr;sx=0;sy=(img.height-sh)/2;}
  ctx.drawImage(img,sx,sy,sw,sh,x,y,w,h);
}
function drawWrapCard(ctx,st){
  try{
    var W=1080,H=1920;
    ctx.fillStyle='#0D0D12';ctx.fillRect(0,0,W,H);
    var glow=ctx.createRadialGradient(540,520,80,540,520,760);
    glow.addColorStop(0,engineBHexRgba(st.vibeColor,0.12));
    glow.addColorStop(1,engineBHexRgba(st.vibeColor,0));
    ctx.fillStyle=glow;ctx.fillRect(0,0,W,H);
    ctx.textAlign='center';
    try{ctx.letterSpacing='8px';}catch(e){}
    ctx.fillStyle='#9aa0b4';ctx.font='600 34px system-ui, sans-serif';
    ctx.fillText('ETIE · SEASON 1 · CENTRAL',540,118);
    try{ctx.letterSpacing='4px';}catch(e){}
    ctx.font='400 28px system-ui, sans-serif';ctx.fillStyle='#6b7280';
    ctx.fillText('FEB 2027',540,166);
    try{ctx.letterSpacing='0px';}catch(e){}
    ctx.fillStyle='#ffffff';ctx.font='800 64px system-ui, sans-serif';
    ctx.fillText(wrapFitText(ctx,'@'+st.handle,920),540,252);
    if(st.crownBadge){
      ctx.fillStyle=st.vibeColor;ctx.font='700 32px system-ui, sans-serif';
      ctx.fillText(st.crownBadge,540,306);
    }

    // Contact sheet (center 50%)
    var photos=st.photos||[];
    var drawCell=function(img,note,x,y,w,h,captionH){
      ctx.save();
      ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
      if(img&&!st.textOnly){
        wrapCover(ctx,img,x,y,w,h);
      }else{
        ctx.fillStyle='#17171f';ctx.fillRect(x,y,w,h);
        ctx.fillStyle=engineBHexRgba(st.vibeColor,0.35);
        for(var dy=y+18;dy<y+h-10;dy+=26){for(var dx=x+18;dx<x+w-10;dx+=26){ctx.beginPath();ctx.arc(dx,dy,2.2,0,Math.PI*2);ctx.fill();}}
      }
      ctx.fillStyle='rgba(13,13,18,.72)';ctx.fillRect(x,y+h-captionH,w,captionH);
      ctx.strokeStyle=st.vibeColor;ctx.lineWidth=6;ctx.strokeRect(x+3,y+3,w-6,h-6);
      ctx.fillStyle='#d8dbe3';ctx.font='26px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillText(wrapFitText(ctx,note||'',w-28),x+w/2,y+h-captionH/2+9);
      ctx.restore();
    };
    if(!photos.length){
      ctx.fillStyle='#17171f';ctx.fillRect(90,360,900,960);
      ctx.strokeStyle=st.vibeColor;ctx.lineWidth=6;ctx.strokeRect(93,363,894,954);
      ctx.fillStyle='#9aa0b4';ctx.font='400 36px system-ui, sans-serif';
      ctx.fillText('No entries logged — yet.',540,850);
    }else if(photos.length===1){
      drawCell(photos[0].img,photos[0].note,190,470,700,700,64);
    }else if(photos.length===2){
      drawCell(photos[0].img,photos[0].note,90,500,436,640,64);
      drawCell(photos[1].img,photos[1].note,554,500,436,640,64);
    }else if(photos.length===3){
      drawCell(photos[0].img,photos[0].note,90,380,436,430,60);
      drawCell(photos[1].img,photos[1].note,554,380,436,430,60);
      drawCell(photos[2].img,photos[2].note,260,838,560,430,60);
    }else{
      drawCell(photos[0].img,photos[0].note,90,360,436,452,64);
      drawCell(photos[1].img,photos[1].note,554,360,436,452,64);
      drawCell(photos[2].img,photos[2].note,90,840,436,452,64);
      drawCell(photos[3].img,photos[3].note,554,840,436,452,64);
    }

    // Editable quote area
    ctx.fillStyle='rgba(255,255,255,.92)';
    ctx.font='italic 600 44px Georgia, serif';
    var quote=String(st.quote||'').trim();
    if(!quote){
      ctx.fillStyle='rgba(255,255,255,.35)';
      ctx.fillText('Add a caption for the card...',540,1455);
    }else{
      var words=quote.split(/\s+/),lines=[],line='';
      words.forEach(function(wd){
        var test=line?line+' '+wd:wd;
        if(ctx.measureText(test).width>880&&line){lines.push(line);line=wd;}else line=test;
      });
      if(line)lines.push(line);
      lines.slice(0,3).forEach(function(ln,i){ctx.fillText(wrapFitText(ctx,ln,880),540,1420+i*58);});
    }

    // Footer
    ctx.strokeStyle='rgba(255,255,255,.25)';ctx.lineWidth=2;
    ctx.beginPath();ctx.moveTo(90,1650);ctx.lineTo(990,1650);ctx.stroke();
    ctx.fillStyle='#8a8fa3';ctx.font='600 28px system-ui, sans-serif';
    ctx.fillText('SPOTS',270,1715);ctx.fillText('TOTAL PTS',540,1715);ctx.fillText('TOP VIBE',810,1715);
    ctx.fillStyle='#ffffff';ctx.font='800 46px system-ui, sans-serif';
    ctx.fillText(String(st.spots)+' / 7',270,1785);
    var ptsTxt=parseFloat(st.totalPoints||0).toFixed(2).replace(/\.?0+$/,'');
    ctx.fillText(ptsTxt,540,1785);
    var vibeTxt=st.topVibeLabel||'—';
    var vibeSize=46;
    ctx.font='800 '+vibeSize+'px system-ui, sans-serif';
    while(ctx.measureText(vibeTxt).width>300&&vibeSize>24){vibeSize-=2;ctx.font='800 '+vibeSize+'px system-ui, sans-serif';}
    ctx.fillText(vibeTxt,810,1785);
    ctx.fillStyle='#5b6070';ctx.font='400 24px system-ui, sans-serif';
    ctx.fillText('etie · central hk',540,1880);
  }catch(e){console.error('drawWrapCard',e);}
}

function wrapDownloadBlob(blob){
  try{
    var url=URL.createObjectURL(blob);
    var a=document.createElement('a');
    a.href=url;a.download='etie-season1-wrap.png';
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(function(){try{URL.revokeObjectURL(url);}catch(e){}},2000);
  }catch(e){}
}
function wrapExport(){
  try{
    var canvas=document.getElementById('wrapCanvas');
    var st=window._wrapState;
    if(!canvas||!st)return;
    var doExport=function(){
      var done=function(blob){
        if(!blob)return;
        try{
          var file=new File([blob],'etie-season1-wrap.png',{type:'image/png'});
          if(navigator.canShare&&navigator.canShare({files:[file]})){
            navigator.share({files:[file],title:'ETIE Season 1 Wrap'}).catch(function(e){
              if(e&&e.name==='AbortError')return;
              wrapDownloadBlob(blob);
            });
            return;
          }
        }catch(e){}
        wrapDownloadBlob(blob);
      };
      try{
        canvas.toBlob(done,'image/png');
      }catch(e){
        // Tainted canvas (CORS): redraw text-only and export that instead
        st.textOnly=true;
        drawWrapCard(canvas.getContext('2d'),st);
        canvas.toBlob(done,'image/png');
      }
    };
    doExport();
  }catch(e){toast('Export failed — try Download.');}
}

function openWrapCard(){
  try{
    if(!window.EtieCloud){toast('Cloud not ready.');return;}
    if(!myUid()){toast('Sign in first.');return;}
    var proceed=function(season){
      if(!season||!engineBWrapEligible(season)){toast('Wrap unlocks after the final reveal — Wed 3 Feb 2027, 18:00 HKT.');return;}
      engineBFetchMyEntries(season.id,function(myEntries){
        engineBFetchStandings(season.id,function(standings){
          engineBFetchCrowns(season.id,function(crowns){
            var memories=[];
            var build=function(){
              var mine=(standings||[]).find(function(s){return s.user_id===myUid();})||{};
              var myCrowns=(crowns||[]).filter(function(c){return c.user_id===myUid();});
              var keeper=myCrowns.some(function(c){return c.crown_type==='keeper_of_central';});
              var placeCrowns=myCrowns.filter(function(c){return c.crown_type==='place_crown';});
              var vibeId=engineBTopVibe(memories);
              var stamp=(window.ETIE_TIME_STAMPS&&ETIE_TIME_STAMPS.byId)?ETIE_TIME_STAMPS.byId(vibeId):null;
              var spotsSet={};
              (myEntries||[]).forEach(function(e){if(e.place_id)spotsSet[e.place_id]=1;});
              var st={
                quote:'',
                vibeId:vibeId,
                vibeColor:engineBStampColor(vibeId),
                topVibeLabel:keeper?'Keeper of Central':(stamp?stamp.short:'—'),
                spots:Object.keys(spotsSet).length,
                totalPoints:mine.total_points||0,
                handle:String(engineBMyDisplayName()).replace(/\s+/g,'_'),
                crownBadge:keeper?'♛ KEEPER OF CENTRAL':(placeCrowns.length?('♛ PLACE CROWN ×'+placeCrowns.length):''),
                photos:[],
                textOnly:false
              };
              var photoEntries=(myEntries||[]).filter(function(e){return e.photo_path;}).slice(-4);
              var paths=photoEntries.map(function(e){return e.photo_path;});
              var showModal=function(urlByPath){
                urlByPath=urlByPath||{};
                var loaded=0;
                var finish=function(){
                  st.photos=photoEntries.map(function(e,i){
                    return {img:(st._imgs&&st._imgs[i])||null,note:e.note||''};
                  });
                  var old=document.getElementById('wrapModal');if(old)old.remove();
                  var m=document.createElement('div');
                  m.id='wrapModal';
                  m.className='chat-overlay';
                  m.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.82);overflow-y:auto;padding:16px;';
                  m.onclick=function(ev){if(ev.target===m)m.remove();};
                  m.innerHTML=''
                    +'<div style="width:min(420px,94vw);color:#fff;text-align:center;">'
                    +'<canvas id="wrapCanvas" width="1080" height="1920" style="width:min(340px,86vw);height:auto;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.6);background:#0D0D12;"></canvas>'
                    +'<input id="wrapQuoteInput" maxlength="60" placeholder="Add a caption for the card..." style="width:100%;margin-top:12px;padding:11px 12px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.15);border-radius:10px;color:#fff;font-size:14px;">'
                    +'<div style="display:flex;gap:8px;margin-top:10px;">'
                    +'<button class="primary" onclick="wrapExport()" style="flex:1;padding:12px;border-radius:12px;font-weight:700;cursor:pointer;">Share / Download PNG</button>'
                    +'<button class="secondary" onclick="document.getElementById(\'wrapModal\').remove()" style="padding:12px 16px;border-radius:12px;cursor:pointer;">Close</button>'
                    +'</div></div>';
                  document.body.appendChild(m);
                  window._wrapState=st;
                  var canvas=document.getElementById('wrapCanvas');
                  drawWrapCard(canvas.getContext('2d'),st);
                  var qi=document.getElementById('wrapQuoteInput');
                  qi.addEventListener('input',function(){
                    st.quote=qi.value;
                    try{drawWrapCard(canvas.getContext('2d'),st);}catch(e){}
                  });
                };
                if(!photoEntries.length){st._imgs=[];finish();return;}
                st._imgs=new Array(photoEntries.length).fill(null);
                if(!paths.length){finish();return;}
                engineBPhotoUrls(paths,function(urlByPath2){
                  var seen=0;
                  photoEntries.forEach(function(e,i){
                    var src=urlByPath2&&urlByPath2[e.photo_path];
                    var called=false;
                    var oneDone=function(){if(called)return;called=true;seen++;if(seen>=photoEntries.length)finish();};
                    if(!src){oneDone();return;}
                    var img=new Image();
                    img.crossOrigin='anonymous';
                    img.onload=function(){st._imgs[i]=img;oneDone();};
                    img.onerror=function(){oneDone();};
                    img.src=src;
                    // Safety timeout so a hung image cannot block the card
                    setTimeout(oneDone,6000);
                  });
                  if(!photoEntries.length)finish();
                });
              };
              engineBPhotoUrls(photoEntries.map(function(e){return e.photo_path;}),showModal);
            };
            try{
              if(window.EtieCloud.fetchMyMemoriesAll){
                window.EtieCloud.fetchMyMemoriesAll(function(rows){memories=rows||[];build();});
              }else build();
            }catch(e){build();}
          });
        });
      });
    };
    if(_ebSeason&&engineBWrapEligible(_ebSeason))proceed(_ebSeason);
    else{
      engineBFetchSeasons(function(seasons){
        var s=(seasons||[]).find(function(x){return x.name&&x.name.indexOf('Season 1')===0;})
            ||(seasons||[]).find(function(x){return x.status==='completed';})
            ||(seasons||[])[0]||_ebSeason||null;
        proceed(s);
      });
    }
  }catch(e){toast('Wrap failed to load.');}
}

function engineBAddToFilmRoll(entryId){
  try{
    var entry=(_ebRevealMyEntries||[]).find(function(e){return e.id===entryId;});
    if(!entry){toast('Entry not found.');return;}
    var btn=document.querySelector('[data-eb-bridge="'+entryId+'"]');
    var setBtn=function(txt,disabled){try{if(btn){btn.disabled=!!disabled;btn.textContent=txt;}}catch(e){}};
    setBtn('Copying…',true);
    var fail=function(msg){setBtn('Add to my Film Roll Map',false);toast(msg||'Copy failed — try again.');};
    if(!window.EtieCloud||!window.EtieCloud.engineBFindFilmRollCopy){fail('Cloud not ready.');return;}
    window.EtieCloud.engineBFindFilmRollCopy(entry.created_at,function(existing){
      if(existing){setBtn('Saved to Film Roll',true);toast('Already in your Film Roll.');return;}
      engineBPhotoUrls([entry.photo_path],function(urls){
        var url=urls&&urls[entry.photo_path];
        if(!url){fail('Photo link unavailable.');return;}
        fetch(url).then(function(r){
          if(!r.ok)throw new Error('fetch failed');
          return r.blob();
        }).then(function(blob){
          var file=new File([blob],'engine-b-entry.jpg',{type:blob.type||'image/jpeg'});
          return window.EtieCloud.uploadPhoto(file,'ebridge');
        }).then(function(photoUrl){
          var row={
            hook_id:null,
            user_id:myUid(),
            nickname:engineBMyDisplayName(),
            photo_url:String(photoUrl||'').slice(0,500),
            activity:'Engine B',
            title:String(entry.note||'').slice(0,120),
            location:engineBPlaceName(entry.place_id),
            lat:entry.lat,lng:entry.lng,
            taken_at:entry.created_at,
            taken_at_source:'upload',
            taken_at_offset_minutes:null,
            time_stamp_id:(window.ETIE_TIME_STAMPS?ETIE_TIME_STAMPS.stampIdFor(entry.created_at):null),
            district_name:null,
            is_sealed:false,
            unlocks_at:null,
            is_live_verified:false,
            tagged_user_id:null,
            tagged_nickname:null,
            status:'confirmed',
            handshake_note:null,
            confirmed_at:null,
            visibility:'tagged'
          };
          window.EtieCloud.engineBInsertFilmRoll(row,function(ok,data){
            if(ok){setBtn('Saved to Film Roll',true);toast('Saved to your Film Roll Map.');}
            else fail('Save failed: '+data);
          });
        }).catch(function(){fail('Copy failed — try again.');});
      });
    });
  }catch(e){toast('Copy failed — try again.');}
}

function openEngineBAdminModal(){
  try{
    if(!isEtieAdmin()){toast('Admins only.');return;}
    if(!_ebSeasonId){toast('Open Turf first to load the season.');return;}
    var places=(_ebPlaces&&_ebPlaces.length)?_ebPlaces:(window.ETIE_ENGINE_B_PLACES||[]);
    var cats=['food_drink','social','culture_exhibitions','architecture_design','events_performances','local_discoveries','personal_experiences'];
    var cur={exceptional:null,rare:null,uncommon:null};
    (_ebRarityProfiles||[]).forEach(function(p){if(cur[p.rarity])cur[p.rarity]=p;});
    var placeOpts=function(sel){
      var h='';
      places.forEach(function(p){
        var id=p.id||p.slug;
        h+='<option value="'+engineBEsc(id)+'"'+(sel===id?' selected':'')+'>'+engineBEsc(p.name_en||p.name||id)+'</option>';
      });
      return h;
    };
    var catOpts=function(sel){
      var h='';
      cats.forEach(function(c){h+='<option value="'+c+'"'+(sel===c?' selected':'')+'>'+engineBEsc(c.replace(/_/g,' '))+'</option>';});
      return h;
    };
    var rowHtml=function(tier,label){
      var c=cur[tier]||{};
      return '<div style="display:flex;gap:8px;align-items:flex-end;margin-bottom:10px;">'
        +'<div style="flex:1;min-width:0;"><label style="display:block;font-size:11px;color:rgba(255,255,255,.78);margin-bottom:4px;">'+label+'</label>'
        +'<select id="ebAdmin-'+tier+'-place" onchange="engineBAdminPreview()" style="width:100%;padding:9px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:8px;color:#fff;">'+placeOpts(c.place_id)+'</select></div>'
        +'<div style="flex:1;min-width:0;"><label style="display:block;font-size:11px;color:rgba(255,255,255,.78);margin-bottom:4px;">&nbsp;</label>'
        +'<select id="ebAdmin-'+tier+'-cat" onchange="engineBAdminPreview()" style="width:100%;padding:9px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:8px;color:#fff;">'+catOpts(c.category)+'</select></div>'
        +'<div id="ebAdmin-'+tier+'-prev" style="flex:0 0 auto;font-size:11px;color:#fbbf24;padding-bottom:10px;min-width:64px;text-align:right;"></div>'
        +'</div>';
    };
    var wk=engineBCurrentWeekPick();
    var warn=(wk&&(wk.status==='entries_open'||wk.status==='voting'))
      ?'<div style="background:rgba(251,191,36,.12);border:1px solid rgba(251,191,36,.4);color:#fbbf24;border-radius:10px;padding:10px 12px;font-size:12px;margin-bottom:12px;">A week is currently '+engineBEsc(wk.status)+' — changing featured spots now affects new submissions only.</div>':'';
    var old=document.getElementById('engineBAdminModal');if(old)old.remove();
    var m=document.createElement('div');
    m.id='engineBAdminModal';
    m.className='chat-overlay';
    m.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.75);';
    m.onclick=function(e){if(e.target===m)m.remove();};
    m.innerHTML=''
      +'<div style="width:min(520px,94vw);max-height:92vh;overflow-y:auto;background:#14101c;border:1px solid rgba(255,255,255,.12);border-radius:20px;color:#fff;padding:24px;position:relative;">'
      +'<button onclick="document.getElementById(\'engineBAdminModal\').remove()" style="position:absolute;top:12px;right:12px;padding:6px 10px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:8px;color:rgba(255,255,255,.7);cursor:pointer;font-size:14px;" aria-label="Close">✕</button>'
      +'<div style="font-size:11px;text-transform:uppercase;letter-spacing:.18em;color:#fb7185;font-weight:800;margin-bottom:10px;">Admin — Featured Spots</div>'
      +warn
      +rowHtml('exceptional','Exceptional')
      +rowHtml('rare','Rare')
      +rowHtml('uncommon','Uncommon')
      +'<div style="margin-bottom:12px;"><label style="display:block;font-size:12px;color:rgba(255,255,255,.7);margin-bottom:6px;">Reason (optional)</label><input id="ebAdminReason" maxlength="120" placeholder="Weekly featured rotation" style="width:100%;padding:10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.12);border-radius:8px;color:#fff;"></div>'
      +'<div id="ebAdminStatus" style="font-size:11px;color:rgba(255,255,255,.78);margin-bottom:10px;"></div>'
      +'<button id="ebAdminApply" class="primary" onclick="engineBAdminApply()" style="width:100%;padding:12px;border-radius:12px;font-weight:700;cursor:pointer;">Apply Featured Spots</button>'
      +'</div>';
    document.body.appendChild(m);
    try{engineBAdminPreview();}catch(e){}
  }catch(e){toast('Admin editor failed to open.');}
}
function engineBAdminPlaceD(placeId){
  try{
    var p=(_ebPlaces||[]).find(function(x){return x.id===placeId;});
    return p?Number(p.difficulty_multiplier||1):1;
  }catch(e){return 1;}
}
function engineBAdminPreview(){
  try{
    var tiers=[['exceptional',1],['rare',0.5],['uncommon',0.25]];
    tiers.forEach(function(t){
      var sel=document.getElementById('ebAdmin-'+t[0]+'-place');
      var out=document.getElementById('ebAdmin-'+t[0]+'-prev');
      if(!sel||!out)return;
      var pts=parseFloat((t[1]*engineBAdminPlaceD(sel.value)*2).toFixed(1));
      out.textContent='+'+pts+' pts';
    });
  }catch(e){}
}
function engineBAdminApply(){
  try{
    var statusEl=document.getElementById('ebAdminStatus');
    var get=function(id){var el=document.getElementById(id);return el?el.value:'';};
    var args={
      seasonId:_ebSeasonId,
      exceptionalPlace:get('ebAdmin-exceptional-place'), exceptionalCat:get('ebAdmin-exceptional-cat'),
      rarePlace:get('ebAdmin-rare-place'), rareCat:get('ebAdmin-rare-cat'),
      uncommonPlace:get('ebAdmin-uncommon-place'), uncommonCat:get('ebAdmin-uncommon-cat'),
      reason:get('ebAdminReason')||'Weekly featured rotation'
    };
    var pairs=[args.exceptionalPlace+'|'+args.exceptionalCat,args.rarePlace+'|'+args.rareCat,args.uncommonPlace+'|'+args.uncommonCat];
    var uniq={};pairs.forEach(function(p){uniq[p]=1;});
    if(Object.keys(uniq).length!==3){statusEl.textContent='Pick three different place + category spots.';return;}
    var btn=document.getElementById('ebAdminApply');
    if(btn)btn.disabled=true;
    statusEl.textContent='Applying…';
    engineBSetFeaturedSpots(args,function(ok,data){
      if(btn)btn.disabled=false;
      if(ok){
        toast('Featured spots updated.');
        var mm=document.getElementById('engineBAdminModal');if(mm)mm.remove();
        renderEngineBScreen();
      }else{
        statusEl.textContent='Apply failed: '+data;
      }
    });
  }catch(e){toast('Apply failed.');}
}

// ---- My Footprint (Stage 3): mist + lantern glow, inside Memories mode ----
// Uses only the signed-in user's own memories. Static drawing, so there is
// nothing to animate under prefers-reduced-motion.
var _footprintOn=false,_footprintRows=[],_footprintCanvas=null,_footprintSprite=null,
    _footprintRaf=null,_footprintListeners=false,_footprintLastDrawMs=0;
var FOOTPRINT_LANTERN_M=200;
function footprintToggle(){
  try{
    if(_mapMode!=='memories'){toast('Footprint lives inside Memories mode.');return;}
    _footprintOn=!_footprintOn;
    var b=document.getElementById('footprintToggle');
    if(b){b.classList.toggle('active',_footprintOn);b.setAttribute('aria-pressed',_footprintOn?'true':'false');}
    if(!_footprintOn){hideFootprint();return;}
    if(!window.EtieCloud||!window.EtieCloud.fetchMyMemoriesAll){toast('Cloud not ready.');_footprintOn=false;return;}
    window.EtieCloud.fetchMyMemoriesAll(function(rows){
      try{
        var me=myUid();
        _footprintRows=(rows||[]).filter(function(r){return r&&r.user_id===me&&r.lat!=null&&r.lng!=null;});
        showFootprint();
      }catch(e){}
    });
  }catch(e){}
}
function footprintCanvasEl(){
  try{
    if(_footprintCanvas&&_footprintCanvas.parentNode)return _footprintCanvas;
    var mapEl=document.getElementById('hkMap');if(!mapEl)return null;
    var c=document.createElement('canvas');
    c.id='footprintCanvas';
    c.setAttribute('aria-hidden','true');
    c.style.cssText='position:absolute;inset:0;z-index:1;pointer-events:none;display:none;';
    mapEl.appendChild(c);
    _footprintCanvas=c;
    return c;
  }catch(e){return null;}
}
function footprintSprite(){
  try{
    if(_footprintSprite)return _footprintSprite;
    var s=document.createElement('canvas');s.width=128;s.height=128;
    var g=s.getContext('2d');
    var grd=g.createRadialGradient(64,64,0,64,64,64);
    grd.addColorStop(0,'rgba(0,0,0,1)');
    grd.addColorStop(.55,'rgba(0,0,0,.92)');
    grd.addColorStop(1,'rgba(0,0,0,0)');
    g.fillStyle=grd;g.fillRect(0,0,128,128);
    _footprintSprite=s;
    return s;
  }catch(e){return null;}
}
function showFootprint(){
  var c=footprintCanvasEl();if(!c)return;
  c.style.display='block';
  if(!_footprintListeners&&_map){
    _footprintListeners=true;
    var kick=function(){
      if(_footprintRaf)return;
      _footprintRaf=requestAnimationFrame(function(){_footprintRaf=null;drawFootprint();});
    };
    try{_map.on('move',kick);_map.on('zoom',kick);_map.on('resize',kick);}catch(e){}
  }
  drawFootprint();
}
function hideFootprint(){
  try{if(_footprintCanvas)_footprintCanvas.style.display='none';}catch(e){}
}
function lanternRadiusPx(lat){
  try{
    var z=_map.getZoom();
    var mpp=156543.03392*Math.cos(lat*Math.PI/180)/Math.pow(2,z);
    var px=FOOTPRINT_LANTERN_M/mpp;
    return Math.max(14,Math.min(160,px));
  }catch(e){return 40;}
}
function drawFootprint(){
  try{
    if(!_footprintOn||_mapMode!=='memories'||!_map)return;
    var c=_footprintCanvas;if(!c)return;
    var el=_map.getContainer();
    var w=el.clientWidth,h=el.clientHeight;
    var dpr=Math.min(window.devicePixelRatio||1,2);
    if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);}
    c.style.width=w+'px';c.style.height=h+'px';
    var ctx=c.getContext('2d');
    var t0=performance.now();
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    // Mist over unvisited areas
    ctx.fillStyle='rgba(7,4,24,.62)';
    ctx.fillRect(0,0,w,h);
    // Lanterns punch soft holes in the mist
    ctx.globalCompositeOperation='destination-out';
    var sprite=footprintSprite();
    _footprintRows.forEach(function(r){
      var pt=_map.project([Number(r.lng),Number(r.lat)]);
      var rad=lanternRadiusPx(Number(r.lat));
      ctx.drawImage(sprite,pt.x-rad,pt.y-rad,rad*2,rad*2);
    });
    ctx.globalCompositeOperation='source-over';
    // Faint amber rim so the glow reads as a lantern, not a hole
    ctx.strokeStyle='rgba(251,191,36,.16)';ctx.lineWidth=1.5;
    _footprintRows.forEach(function(r){
      var pt=_map.project([Number(r.lng),Number(r.lat)]);
      var rad=lanternRadiusPx(Number(r.lat));
      ctx.beginPath();ctx.arc(pt.x,pt.y,rad*.62,0,Math.PI*2);ctx.stroke();
    });
    _footprintLastDrawMs=performance.now()-t0;
  }catch(e){}
}
function filterMainMemoryMarkers(){
  try{
    if(_mapMode!=='memories')return;
    // Re-load with filter applied
    if(!window.EtieCloud||!window.EtieCloud.fetchMyMemories||!_map)return;
    var myId=null;try{myId=myUid();}catch(e){}
    if(!myId)return;
    window.EtieCloud.fetchMyMemories(function(logs){
      try{
        var photoLogs=(logs||[]).filter(function(l){return l&&l.lat!=null&&l.lng!=null&&l.photo_url;});
        var filter=window._memFilter||'all';
        if(filter==='mine'){
          photoLogs=photoLogs.filter(function(l){return l.user_id===myId;});
        }else if(filter==='tagged'){
          photoLogs=photoLogs.filter(function(l){return l.tagged_user_id===myId;});
        }else if(filter==='challenges'){
          // Show challenge entry spots (fetch from challenges_demo)
          // For now, show all memories (challenge spots loaded separately)
          if(window.EtieCloud&&window.EtieCloud.fetchChallenges){
            window.EtieCloud.fetchChallenges(function(chs){
              try{
                // Load challenge entries for each challenge
                (chs||[]).forEach(function(ch){
                  if(window.EtieCloud&&window.EtieCloud.fetchChallengeEntryMemories){
                    window.EtieCloud.fetchChallengeEntryMemories(ch.id, function(entries){
                      try{
                        entries.forEach(function(e){
                          // Render pink ring marker for each challenge entry
                          if(e.lat&&e.lng){
                            var el=document.createElement('div');
                            el.className='challenge-ring-marker';
                            el.style.cssText='width:48px;height:48px;border-radius:50%;border:3px solid #f43f5e;background:rgba(244,63,94,.1);display:flex;align-items:center;justify-content:center;font-size:16px;cursor:pointer;box-shadow:0 0 12px rgba(244,63,94,.3);';
                            el.textContent='\ud83c\udfaf';
                            el.onclick=function(ev){try{ev.stopPropagation();}catch(_){} openChallengeDetail(ch);};
                            new maplibregl.Marker({element:el,anchor:'center'}).setLngLat([e.lng,e.lat]).addTo(_map);
                          }
                        });
                      }catch(e){}
                    });
                  }
                });
              }catch(e){}
            });
          }
          return; // Don't show normal memory markers in challenges mode
        }
        _mainMemoryMarkers.forEach(function(m){
          try{if(m._interval)clearInterval(m._interval);}catch(e){}
          try{m.remove();}catch(e){}
        });
        _mainMemoryMarkers=[];
        if(!photoLogs.length){checkMemoryEmptyState();return;}
        var spots=groupMemoriesIntoSpots(photoLogs);
        spots.forEach(function(spot){
          try{
            var mk=createMemorySpotMarker(spot,_map);
            if(mk)_mainMemoryMarkers.push(mk);
          }catch(e){console.error('spot marker error:',e);}
        });
        checkMemoryEmptyState();
      }catch(e){}
    });
  }catch(e){}
}
function loadMainMemoryMarkers(){
  try{
    if(!window.EtieCloud||!window.EtieCloud.fetchMyMemories||!_map)return;
    var myId=null;try{myId=myUid();}catch(e){}
    if(!myId)return;
    window.EtieCloud.fetchMyMemories(function(logs){
      try{
        window._memoryLogsCache=dedupeMemories(logs);
        if(_mapMode!=='memories'||!_map)return;
        _mainMemoryMarkers.forEach(function(m){
          try{if(m._interval)clearInterval(m._interval);}catch(e){}
          try{m.remove();}catch(e){}
        });
        _mainMemoryMarkers=[];
        var photoLogs=window._memoryLogsCache.filter(function(l){return l&&l.lat!=null&&l.lng!=null&&l.photo_url;});
        if(!photoLogs.length)return;
        var spots=groupMemoriesIntoSpots(photoLogs);
        spots.forEach(function(spot){
          try{
            var mk=createMemorySpotMarker(spot,_map);
            if(mk)_mainMemoryMarkers.push(mk);
          }catch(e){console.error('spot marker error:',e);}
        });
        // Debug: draw radius circles
        if(debugGroupsEnabled() && _map && _map.addSource){
          try{
            spots.forEach(function(spot){
              var c=spot.coords;
              var pts=[];
              var r=MEMORY_GROUP_RADIUS_M/111320;
              for(var i=0;i<=64;i++){
                var a=(i/64)*2*Math.PI;
                pts.push([c.lng+Math.cos(a)*r/Math.cos(c.lat*Math.PI/180), c.lat+Math.sin(a)*r]);
              }
              var srcId='dbg-'+spot.id;
              if(_map.getSource(srcId))_map.removeSource(srcId);
              _map.addSource(srcId,{type:'geojson',data:{type:'Feature',geometry:{type:'Polygon',coordinates:[pts]}}});
              _map.addLayer({id:srcId,type:'fill',source:srcId,paint:{'fill-color':'#f43f5e','fill-opacity':0.08}});
              _map.addLayer({id:srcId+'-line',type:'line',source:srcId,paint:{'line-color':'#f43f5e','line-opacity':0.3,'line-width':1}});
            });
          }catch(e){}
        }
        try{renderAreaSidebar();}catch(e){}
      }catch(e){}
    });
  }catch(e){}
}
function refreshMapMode(){try{applyMapMode();}catch(e){}}
function closeGroupModal(){try{var o=document.getElementById('groupModal');if(o)o.classList.add('hidden');}catch(e){}}
function leaveHookChat(pinId){
  // leave an ended hangout: removes you from members and clears local chat.
  // Syncs (members is a real column), so it sticks on every device.
  try{
    if(!confirm('Leave this hangout? Its chat will be cleared for you.'))return;
    var arr=ETIE.mapPins||[],me=hookNick(),myId=null;
    try{myId=myUid();}catch(e){}
    for(var i=0;i<arr.length;i++){
      var p=arr[i];
      if(!p||(p.id!==pinId&&p.cloudId!==pinId))continue;
      p.members=(p.members||[]).filter(function(m){var mine=m.uid?(m.uid===myId):(m.nick===me);return !mine;});
      p.requests=(p.requests||[]).filter(function(r){var mine=r.uid?(r.uid===myId):(r.nick===me);return !mine;});
      p.chat=[];
      storePin(p);
      break;
    }
    try{if(window._openPinId===pinId)closePinDetail();}catch(e){}
    try{if(window._chatPinId===pinId)closeChatDrawer();}catch(e){}
    saveState();renderHookChatList();renderMapPins();
    toast('Left the hangout.');
  }catch(e){}
}
function renderRequestsRow(box){
  try{
    // Memory tag invites
    if(window.EtieCloud&&window.EtieCloud.fetchPendingTags){
      window.EtieCloud.fetchPendingTags(function(tags){
        try{
          if(!tags||!tags.length)return;
          // For each pending tag, fetch the memory to show thumbnail
          tags.forEach(function(tag){
            try{
              // Fetch memory details
              if(window.EtieCloud&&window.EtieCloud.fetchMyMemories){
                window.EtieCloud.fetchMyMemories(function(logs){
                  try{
                    var mem=null;
                    (logs||[]).forEach(function(l){if(l.id===tag.memory_id)mem=l;});
                    if(!mem)return;
                    var row=document.createElement('div');
                    row.className='list-item';
                    row.style.cssText='border-left:3px solid #f43f5e;';
                    var thumb=document.createElement('img');
                    thumb.src=mem.photo_url||'';
                    thumb.style.cssText='width:48px;height:48px;border-radius:8px;object-fit:cover;flex-shrink:0;';
                    row.appendChild(thumb);
                    var info=document.createElement('div');
                    info.style.flex='1;min-width:0;';
                    info.innerHTML='<strong style="color:#fff;">'+(mem.nickname||'Someone')+' tagged you in a memory</strong>'
                      +'<br><span class="muted small">'+(mem.location||'')+'</span>';
                    row.appendChild(info);
                    var actions=document.createElement('div');
                    actions.style.cssText='display:flex;gap:6px;flex-shrink:0;';
                    var addBtn=document.createElement('button');
                    addBtn.className='primary';addBtn.style.padding='6px 12px';addBtn.style.fontSize='12px';addBtn.textContent='Add to my map';
                    addBtn.onclick=function(){
                      if(window.EtieCloud&&window.EtieCloud.respondToTag){
                        window.EtieCloud.respondToTag(tag.memory_id,'approve',function(res){
                          try{
                            if(res&&res.ok){toast('Added to your map!');renderHookChatList();}
                            else{toast('Could not add: '+(res&&res.error||'unknown'));}
                          }catch(e){}
                        });
                      }
                    };
                    var declineBtn=document.createElement('button');
                    declineBtn.className='secondary';declineBtn.style.padding='6px 12px';declineBtn.style.fontSize='12px';declineBtn.textContent='Not for me';
                    declineBtn.onclick=function(){
                      if(window.EtieCloud&&window.EtieCloud.respondToTag){
                        window.EtieCloud.respondToTag(tag.memory_id,'decline',function(res){
                          try{
                            if(res&&res.ok){toast('Declined.');renderHookChatList();}
                            else{toast('Could not decline: '+(res&&res.error||'unknown'));}
                          }catch(e){}
                        });
                      }
                    };
                    actions.appendChild(addBtn);actions.appendChild(declineBtn);
                    row.appendChild(actions);
                    box.appendChild(row);
                  }catch(e){}
                });
              }
            }catch(e){}
          });
        }catch(e){}
      });
    }
  }catch(e){}
}

// ===== Challenges Demo (C2-C4) =====
var _challengesEnabled=false;
var _challengesAllowed=false;

function checkChallengesEnabled(cb){
  try{
    if(!window.EtieCloud||!window.EtieCloud.isChallengesEnabled||!window.EtieCloud.isChallengesAllowed){
      if(cb)cb(false,false);return;
    }
    window.EtieCloud.isChallengesEnabled(function(enabled){
      try{
        if(!enabled){if(cb)cb(false,false);return;}
        window.EtieCloud.isChallengesAllowed(function(allowed){
          try{if(cb)cb(enabled,allowed);}catch(e){if(cb)cb(false,false);}
        });
      }catch(e){if(cb)cb(false,false);}
    });
  }catch(e){if(cb)cb(false,false);}
}

function renderChallengesScreen(){
  try{
    var box=document.getElementById('challengesContent');if(!box)return;
    // New sidequest challenges section
    var html='<div style="margin-bottom:20px;">'
      +'<h3 style="color:#fff;margin:0 0 12px;font-size:18px;">⚡ Sidequest Challenges</h3>'
      +'<div id="sidequestChallengesList"><div class="muted small">Loading...</div></div>'
      +'</div>'
      +'<div style="border-top:1px solid rgba(255,255,255,.1);padding-top:16px;">'
      +'<h3 style="color:#fff;margin:0 0 12px;font-size:14px;">Demo Challenges</h3>';
    box.innerHTML=html+'<div id="challengesList"></div></div>';
    loadSidequestChallenges();
    // Old demo system below
    checkChallengesEnabled(function(enabled,allowed){
      try{
        if(!enabled||!allowed){
          box.innerHTML='<div class="muted small" style="text-align:center;padding:24px;">Challenges are not available right now.</div>';
          return;
        }
        // Photo header with dark gradient
        var headerHtml='<div style="position:relative;height:84px;border-radius:12px;overflow:hidden;margin-bottom:16px;">'
          +'<img src="photos/hk-bar.jpg" style="width:100%;height:100%;object-fit:cover;" alt="">'
          +'<div style="position:absolute;inset:0;background:linear-gradient(to bottom,rgba(11,6,18,.3),rgba(11,6,18,.85));display:flex;align-items:flex-end;padding:12px;">'
          +'<h2 style="margin:0;font-family:var(--font-logo, Syne),sans-serif;font-size:24px;font-weight:800;color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.5);">Challenges</h2>'
          +'</div></div>';
        // Create button
        headerHtml+='<div style="display:flex;justify-content:flex-end;margin-bottom:12px;">'
          +'<button class="primary" onclick="openCreateChallenge()" style="padding:8px 16px;font-size:12px;min-height:40px;">+ Create Challenge</button>'
          +'</div>';
        // Challenges list (with empty state handled in loadChallengesList)
        headerHtml+='<div id="challengesList"><div class="muted small">Loading...</div></div>';
        // Demo tools (admin-only, collapsed)
        if(isEtieAdmin()){
          headerHtml+='<details style="margin-top:16px;" id="demoToolsDetails">'
            +'<summary style="cursor:pointer;font-size:11px;color:rgba(255,255,255,.4);text-transform:uppercase;letter-spacing:.1em;font-weight:700;">Demo tools</summary>'
            +'<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">'
            +'<button class="secondary" onclick="seedChallengeDemo()" style="padding:6px 12px;font-size:11px;">Seed sample</button>'
            +'<button class="secondary" onclick="resetDemoDataConfirm()" style="padding:6px 12px;font-size:11px;background:rgba(255,60,60,.1);border-color:rgba(255,60,60,.2);color:#f87171;">Reset demo data</button>'
            +'<button class="secondary" onclick="removeDemoConfirm()" style="padding:6px 12px;font-size:11px;background:rgba(255,60,60,.1);border-color:rgba(255,60,60,.2);color:#f87171;">Remove demo</button>'
            +'</div>'
            +'<div id="demoToolsStats" style="margin-top:8px;font-size:10px;color:rgba(255,255,255,.3);"></div>'
            +'</details>';
        }
        box.innerHTML=headerHtml;
        // Load demo stats if admin
        if(isEtieAdmin()){
          loadDemoToolsStats();
        }
        loadChallengesList();
      }catch(e){box.innerHTML='<div class="muted small">Error loading challenges.</div>';}
    });
  }catch(e){box.innerHTML='<div class="muted small">Error.</div>';}
}

function loadSidequestChallenges(){
  try{
    var box=document.getElementById('sidequestChallengesList');if(!box)return;
    if(!window.EtieCloud||!window.EtieCloud.fetchActiveChallenges){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchActiveChallenges(function(rows){
      try{
        if(!rows||!rows.length){box.innerHTML='<div class="muted small" style="text-align:center;padding:16px;">No active challenges yet. Log a memory and start one!</div>';return;}
        box.innerHTML='';
        rows.forEach(function(ch){
          var card=document.createElement('div');
          card.style.cssText='padding:12px;margin-bottom:8px;background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.25);border-radius:12px;cursor:pointer;';
          card.onclick=function(){openChallengeThread(ch.id);};
          var prompt=ch.challenge_prompt||'Can you sidequest harder than me?';
          var expires=(ch.expires_at||ch.challenge_expires_at)?new Date((ch.expires_at||ch.challenge_expires_at)).getTime():0;
          var remaining=expires>Date.now()?Math.ceil((expires-Date.now())/86400000):0;
          card.innerHTML='<div style="font-size:14px;font-weight:700;color:#fff;margin-bottom:4px;">'+logEsc(prompt)+'</div>'
            +'<div class="muted small">by '+logEsc((ch.creator_nickname||ch.nickname)||'Someone')+' · '+(ch.location||'Unknown')+'</div>'
            +'<div style="color:#fbbf24;font-size:11px;font-weight:700;margin-top:6px;">⚡ '+remaining+' days left</div>';
          box.appendChild(card);
        });
      }catch(e){box.innerHTML='<div class="muted small">Error loading challenges.</div>';}
    });
  }catch(e){}
}

function loadDemoToolsStats(){
  try{
    if(!window.EtieCloud||!window.EtieCloud.fetchChallenges)return;
    window.EtieCloud.fetchChallenges(function(chs){
      try{
        var el=document.getElementById('demoToolsStats');
        if(!el)return;
        var n=chs?chs.length:0;
        var entries=0;
        // Count entries across all challenges
        (chs||[]).forEach(function(ch){
          if(window.EtieCloud&&window.EtieCloud.fetchChallengeEntries){
            window.EtieCloud.fetchChallengeEntries(ch.id, function(ents){
              try{entries+=(ents?ents.length:0);}catch(e){}
            });
          }
        });
        el.textContent=n+' challenge'+(n===1?'':'s')+' \u00b7 demo data';
      }catch(e){}
    });
  }catch(e){}
}

function loadChallengesList(){
  try{
    var box=document.getElementById('challengesList');if(!box)return;
    if(!window.EtieCloud||!window.EtieCloud.fetchChallenges){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchChallenges(function(chs){
      try{
        if(!chs||!chs.length){
          box.innerHTML='<div style="text-align:center;padding:20px 0;">'
            +'<div style="display:flex;justify-content:center;gap:16px;margin-bottom:16px;flex-wrap:wrap;">'
            +'<div style="text-align:center;"><div style="font-size:24px;margin-bottom:4px;">1</div><div style="font-size:11px;color:rgba(255,255,255,.5);">Pick a theme</div></div>'
            +'<div style="text-align:center;"><div style="font-size:24px;margin-bottom:4px;">2</div><div style="font-size:11px;color:rgba(255,255,255,.5);">Invite friends</div></div>'
            +'<div style="text-align:center;"><div style="font-size:24px;margin-bottom:4px;">3</div><div style="font-size:11px;color:rgba(255,255,255,.5);">Everyone adds a spot and votes</div></div>'
            +'</div>'
            +'<div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-bottom:16px;">'
            +'<button class="secondary" onclick="openCreateChallengePrefilled(\'Best breakup spot\')" style="padding:6px 12px;font-size:12px;">Best breakup spot</button>'
            +'<button class="secondary" onclick="openCreateChallengePrefilled(\'Best hidden café\')" style="padding:6px 12px;font-size:12px;">Best hidden café</button>'
            +'<button class="secondary" onclick="openCreateChallengePrefilled(\'Best late-night eats\')" style="padding:6px 12px;font-size:12px;">Best late-night eats</button>'
            +'</div>'
            +'<button class="primary" onclick="openCreateChallenge()" style="padding:10px 24px;font-size:13px;font-weight:600;min-height:44px;">+ Create Challenge</button>'
            +'</div>';
          return;
        }
        box.innerHTML='';
        chs.forEach(function(ch){
          try{
            var row=document.createElement('div');
            row.className='list-item';
            row.style.cursor='pointer';
            row.style.borderLeft='3px solid #f43f5e';
            row.innerHTML='<div><strong></strong><br><span class="muted small"></span></div><span class="status"></span>';
            row.querySelector('strong').textContent=ch.theme_title||'Challenge';
            var status=ch.status||'draft';
            var statusColor=status==='active'?'#4ade80':status==='closed'?'#a78bfa':'#fbbf24';
            row.querySelector('span.muted').textContent=status+' \u00b7 '+new Date(ch.created_at).toLocaleDateString();
            row.querySelector('span.status').textContent=status;
            row.querySelector('span.status').style.color=statusColor;
            row.onclick=function(){openChallengeDetail(ch);};
            box.appendChild(row);
          }catch(e){}
        });
      }catch(e){box.innerHTML='<div class="muted small">Error loading.</div>';}
    });
  }catch(e){}
}

function openCreateChallengePrefilled(theme){
  try{
    openCreateChallenge();
  }catch(e){}
}

function openCreateChallenge(){
  try{
    var old=document.getElementById('createChallengeOverlay');if(old)old.remove();
    var overlay=document.createElement('div');
    overlay.id='createChallengeOverlay';
    overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(251,191,36,.3);border-radius:16px;padding:24px;max-width:520px;width:90%;max-height:85vh;overflow-y:auto;color:#fff;text-align:center;';
    card.innerHTML='<div style="font-size:48px;margin-bottom:16px;">⚡</div>'
      +'<h3 style="margin:0 0 8px;color:#fff;">Throw down a challenge</h3>'
      +'<p style="color:rgba(255,255,255,.7);font-size:13px;margin:0 0 20px;">Log a memory on the map and toggle “For the Lore?” to start a sidequest. Others can beat your memory with their own entries.</p>'
      +'<div style="padding:16px;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.25);border-radius:12px;margin-bottom:20px;text-align:left;">'
      +'<div style="color:#fbbf24;font-weight:700;font-size:13px;margin-bottom:8px;">How it works:</div>'
      +'<div style="color:rgba(255,255,255,.6);font-size:12px;line-height:1.5;margin-bottom:8px;">• Tap a pin on the map → log a memory</div>'
      +'<div style="color:rgba(255,255,255,.6);font-size:12px;line-height:1.5;margin-bottom:8px;">• Toggle “⚡ For the Lore? Start a Challenge”</div>'
      +'<div style="color:rgba(255,255,255,.6);font-size:12px;line-height:1.5;margin-bottom:8px;">• Write your prompt, choose visibility, set duration</div>'
      +'<div style="color:rgba(255,255,255,.6);font-size:12px;line-height:1.5;">• Upload a photo → your challenge goes live</div>'
      +'</div>'
      +'<button onclick="document.getElementById(\'createChallengeOverlay\').remove();showScreen(\'map\');" style="padding:12px 24px;background:#FBBF24;color:#000;border:0;border-radius:12px;cursor:pointer;font-size:13px;font-weight:700;">Go to Map</button>'
      +'<button onclick="document.getElementById(\'createChallengeOverlay\').remove()" style="margin-left:8px;padding:12px 24px;background:transparent;border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:12px;cursor:pointer;font-size:13px;">Cancel</button>';
    overlay.appendChild(card);
    overlay.onclick=function(e){if(e.target===overlay)overlay.remove();};
    document.body.appendChild(overlay);
  }catch(e){console.error('openCreateChallenge error:',e);}
}

var _challengeInvites=[];
function addChallengeInvite(){
  try{
    var input=document.getElementById('chInviteInput');
    if(!input)return;
    var val=input.value.trim();
    if(!val)return;
    // Check if it looks like a UUID (user ID)
    var uuidRegex=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if(uuidRegex.test(val)){
      // It's a user ID - fetch display name
      if(window.EtieCloud&&window.EtieCloud.fetchDisplayNames){
        window.EtieCloud.fetchDisplayNames([val], function(nameMap){
          try{
            var name=(nameMap&&nameMap[val])||val.substring(0,8)+'...';
            if(_challengeInvites.some(function(u){return u.user_id===val;})){toast('Already invited.');return;}
            _challengeInvites.push({user_id:val, name:name});
            input.value='';
            renderChallengeInvites();
            toast('Added '+name);
          }catch(e){}
        });
      }else{
        if(_challengeInvites.some(function(u){return u.user_id===val;})){toast('Already invited.');return;}
        _challengeInvites.push({user_id:val, name:val.substring(0,8)+'...'});
        input.value='';
        renderChallengeInvites();
      }
      return;
    }
    // Otherwise, search by name (fuzzy)
    if(window.EtieCloud&&window.EtieCloud.searchProfilesFuzzy){
      window.EtieCloud.searchProfilesFuzzy(val, function(users){
        try{
          if(!users||!users.length){toast('No users found matching "'+val+'".');return;}
          if(users.length===1){
            var u=users[0];
            if(_challengeInvites.some(function(x){return x.user_id===u.user_id;})){toast('Already invited.');return;}
            _challengeInvites.push(u);
            input.value='';
            renderChallengeInvites();
            toast('Added '+u.name);
            return;
          }
          // Multiple matches - show picker
          showInvitePicker(users, val);
        }catch(e){}
      });
    }else if(window.EtieCloud&&window.EtieCloud.exactMatchUser){
      window.EtieCloud.exactMatchUser(val, function(user){
        try{
          if(!user){toast('No match found. Try pasting user ID.');return;}
          if(_challengeInvites.some(function(u){return u.user_id===user.user_id;})){toast('Already invited.');return;}
          _challengeInvites.push(user);
          input.value='';
          renderChallengeInvites();
          toast('Added '+user.name);
        }catch(e){}
      });
    }else{
      toast('Cloud not ready.');
    }
  }catch(e){}
}

function showInvitePicker(users, query){
  try{
    var old=document.getElementById('invitePickerOverlay');if(old)old.remove();
    var overlay=document.createElement('div');
    overlay.id='invitePickerOverlay';
    overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(244,63,94,.3);border-radius:16px;padding:20px;max-width:400px;width:90%;color:#fff;';
    var html='<h3 style="margin:0 0 12px;color:#f43f5e;">Multiple matches for "'+query+'"</h3>';
    html+='<p style="font-size:12px;color:rgba(255,255,255,.5);margin-bottom:12px;">Select the user to invite:</p>';
    users.forEach(function(u){
      html+='<button onclick="pickInviteUser(\''+u.user_id+'\',\''+u.name.replace(/'/g,"\'")+'\')" style="display:block;width:100%;padding:10px 14px;margin-bottom:6px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:13px;text-align:left;min-height:44px;">'+(u.name||'Someone')+(u.city?' ('+u.city+')':'')+'</button>';
    });
    html+='<button onclick="document.getElementById(\'invitePickerOverlay\').remove()" style="margin-top:8px;padding:8px 16px;background:transparent;border:0;color:rgba(255,255,255,.5);cursor:pointer;font-size:12px;">Cancel</button>';
    card.innerHTML=html;
    overlay.appendChild(card);
    overlay.onclick=function(e){if(e.target===overlay)overlay.remove();};
    document.body.appendChild(overlay);
  }catch(e){}
}

function pickInviteUser(userId, name){
  try{
    var overlay=document.getElementById('invitePickerOverlay');if(overlay)overlay.remove();
    if(_challengeInvites.some(function(u){return u.user_id===userId;})){toast('Already invited.');return;}
    _challengeInvites.push({user_id:userId, name:name});
    var input=document.getElementById('chInviteInput');if(input)input.value='';
    renderChallengeInvites();
    toast('Added '+name);
  }catch(e){}
}

function renderChallengeInvites(){
  try{
    var box=document.getElementById('chInviteList');if(!box)return;
    box.innerHTML='';
    _challengeInvites.forEach(function(u,i){
      var row=document.createElement('div');
      row.style.cssText='display:flex;justify-content:space-between;align-items:center;padding:4px 8px;background:rgba(255,255,255,.05);border-radius:6px;margin-bottom:4px;';
      row.innerHTML='<span style="font-size:12px;color:#fff;">'+(u.name||'Someone')+'</span>'
        +'<button onclick="removeChallengeInvite('+i+')" style="background:transparent;border:0;color:rgba(255,255,255,.5);cursor:pointer;font-size:12px;">\u2715</button>';
      box.appendChild(row);
    });
  }catch(e){}
}

function removeChallengeInvite(idx){
  try{_challengeInvites.splice(idx,1);renderChallengeInvites();}catch(e){}
}

function submitCreateChallenge(){
  try{
    var title=document.getElementById('chTitle');
    var stakes=document.getElementById('chStakes');
    var endsAt=document.getElementById('chEndsAt');
    var t=title?title.value.trim():'';
    var s=stakes?stakes.value.trim():'';
    var e=endsAt?endsAt.value:'';
    if(!t){toast('Theme title is required.');return;}
    if(!s){toast('Stakes are required.');return;}
    if(!e){toast('End date is required.');return;}
    if(!_challengeInvites||!_challengeInvites.length){toast('Invite at least one player.');return;}
    var ends=new Date(e).toISOString();
    if(window.EtieCloud&&window.EtieCloud.createChallenge){
      window.EtieCloud.createChallenge(t, s, ends, function(id){
        try{
          if(!id){toast('Create failed. Check console (F12).');return;}
          // Invite players
          _challengeInvites.forEach(function(u){
            try{window.EtieCloud.inviteToChallenge(id, u.user_id, function(){});}catch(e){}
          });
          // Start challenge
          window.EtieCloud.startChallenge(id, function(ok){
            try{
              if(ok)toast('Challenge created and started!');
              else toast('Challenge created. Waiting for members to accept.');
              var overlay=document.getElementById('createChallengeOverlay');if(overlay)overlay.remove();
              renderChallengesScreen();
            }catch(e){}
          });
        }catch(e){}
      });
    }else{
      toast('Cloud not ready.');
    }
  }catch(e){toast('Create failed.');}
}

function openChallengeDetail(ch){
  try{
    // One source of truth: always open the merged challenge thread
    if(ch&&ch.id){openChallengeThread(ch.id);return;}
    console.log('openChallengeDetail:', ch.id, ch.status, ch.theme_title);
    // Auto-close check: close if deadline passed or all entries+votes in
    if(ch.status==='active' && ch.ends_at){
      var now=Date.now();
      var end=new Date(ch.ends_at).getTime();
      if(now>=end){
        // Deadline passed - auto-close
        if(window.EtieCloud&&window.EtieCloud.closeChallenge){
          window.EtieCloud.closeChallenge(ch.id, function(ok){
            try{
              if(ok){ch.status='closed';}
              // Re-open regardless (if close failed, still show as active)
              openChallengeDetail(ch);
            }catch(e){}
          });
          return;
        }
      }
    }
    var old=document.getElementById('challengeDetailOverlay');if(old)old.remove();
    var overlay=document.createElement('div');
    overlay.id='challengeDetailOverlay';
    overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
    var card=document.createElement('div');
    card.style.cssText='background:#1a1428;border:1px solid rgba(244,63,94,.3);border-radius:16px;padding:20px;max-width:640px;width:90%;max-height:85vh;overflow-y:auto;color:#fff;';
    card.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;padding:8px 12px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:12px;backdrop-filter:blur(8px);flex-shrink:0;">'
      +'<button onclick="document.getElementById(\'challengeDetailOverlay\').remove()" style="padding:6px 10px;min-height:40px;min-width:40px;background:transparent;border:0;color:#fff;border-radius:6px;cursor:pointer;font-size:18px;" aria-label="Close challenge">\u2715</button>'
      +'<span style="font-size:13px;color:rgba(255,255,255,.6);font-weight:600;">Challenge</span>'
      +'<div style="display:flex;gap:4px;">'
      +'<button onclick="challengeMoreMenu(\''+ch.id+'\')" style="padding:6px 10px;min-height:40px;min-width:40px;background:transparent;border:0;color:rgba(255,255,255,.4);border-radius:6px;cursor:pointer;font-size:14px;" aria-label="More options">\u22ef</button>'
      +'</div></div>'
      +'<h3 style="margin:0 0 4px;font-family:var(--font-logo, Syne),sans-serif;font-size:24px;font-weight:800;color:#fff;">'+(ch.theme_title||'Challenge')+'</h3>'
      +'<div style="display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap;">'
      +'<span style="padding:2px 8px;border-radius:4px;font-size:10px;font-weight:700;background:rgba(255,255,255,.1);color:#fff;">'+(ch.status||'draft')+'</span>'
      +'<span style="padding:2px 8px;border-radius:4px;font-size:10px;font-weight:700;background:rgba(251,191,36,.15);color:#fbbf24;">countdown</span>'
      +'</div>'
      +'<p class="muted small" style="margin-bottom:12px;">Stakes: '+(ch.stakes||'None')+'</p>'
      +'<div id="challengeDetailContent"><div class="muted small">Loading...</div></div>'
      +'<div style="margin-top:12px;"><button onclick="nominateThemePrompt(\''+ch.id+'\')" style="padding:6px 12px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:rgba(255,255,255,.6);border-radius:6px;cursor:pointer;font-size:11px;">Nominate next theme</button></div>';
    overlay.appendChild(card);
    overlay.onclick=function(e){if(e.target===overlay)overlay.remove();};
    document.body.appendChild(overlay);
    // Add delete button for creator (after render)
    try{
      var myId=myUid();
      if(myId&&ch.creator_id&&myId===ch.creator_id){
        var delBtn=document.createElement('button');
        delBtn.style.cssText='margin-top:8px;padding:8px 16px;background:rgba(255,60,60,.15);border:1px solid rgba(255,60,60,.3);color:#f87171;border-radius:8px;cursor:pointer;font-size:12px;';
        delBtn.textContent='Delete Challenge';
        delBtn.onclick=function(){deleteChallengeConfirm(ch.id);};
        card.appendChild(delBtn);
      }
    }catch(e){}
    loadChallengeDetail(ch);
  }catch(e){console.error('openChallengeDetail error:',e);}
}

function loadChallengeDetail(ch){
  try{
    console.log('loadChallengeDetail:', ch.id, 'status:', ch.status);
    var box=document.getElementById('challengeDetailContent');
    if(!box)return;
    var html='<div class="muted small">Loading...</div>';
    box.innerHTML=html;
    // Load members
    if(window.EtieCloud&&window.EtieCloud.fetchChallengeMembers){
      window.EtieCloud.fetchChallengeMembers(ch.id, function(members){
        try{
          // Update countdown chip
          try{
            var chip=document.getElementById('countdownChip');
            if(chip&&ch.ends_at){
              var end=new Date(ch.ends_at).getTime();
              var now=Date.now();
              var hrs=Math.max(0,Math.ceil((end-now)/3600000));
              var locale=navigator.language||'en-US';
              if(hrs>0){chip.textContent='Ends in '+hrs+'h';}
              else if(end<now){chip.textContent='Closed';chip.style.background='rgba(167,139,250,.15)';chip.style.color='#a78bfa';}
              else{chip.textContent='Ends '+new Date(end).toLocaleString(locale,{weekday:'short',hour:'numeric',minute:'2-digit'});}
            }
          }catch(e){}
          html='<div style="margin-bottom:12px;"><strong style="font-size:13px;">Members ('+(members?members.length:0)+')</strong></div>';
          if(members&&members.length){
            var acceptedCount=members.filter(function(m){return m.status==='accepted';}).length;
            html+='<div style="font-size:11px;color:rgba(255,255,255,.5);margin-bottom:8px;">'+acceptedCount+' of '+members.length+' accepted</div>';
            html+='<div style="width:100%;height:4px;background:rgba(255,255,255,.1);border-radius:2px;margin-bottom:8px;overflow:hidden;"><div style="width:'+Math.round(acceptedCount/members.length*100)+'%;height:100%;background:#4ade80;border-radius:2px;"></div></div>';
            // Render members with IDs first (names loaded async below)
            members.forEach(function(m){
              var name=m.user_id?m.user_id.substring(0,8)+'...':'Friend';
              var statusColor=m.status==='accepted'?'#4ade80':m.status==='invited'?'#fbbf24':'#f87171';
              html+='<div style="display:flex;align-items:center;gap:8px;padding:4px 0;" data-mid="'+(m.user_id||'')+'">'
                +'<div style="width:24px;height:24px;border-radius:50%;background:rgba(255,255,255,.15);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:#fff;flex-shrink:0;" class="m-avatar">'+(name.charAt(0)||'?').toUpperCase()+'</div>'
                +'<span style="font-size:12px;color:#fff;flex:1;" class="m-name">'+name+'</span>'
                +'<span style="font-size:10px;padding:2px 6px;border-radius:4px;background:rgba(255,255,255,.08);color:'+statusColor+';">'+(m.status||'invited')+'</span>'
                +'</div>';
            });
            // Async: fetch display names and update
            var memberIds=members.map(function(m){return m.user_id;}).filter(Boolean);
            if(window.EtieCloud&&window.EtieCloud.fetchDisplayNames&&memberIds.length){
              window.EtieCloud.fetchDisplayNames(memberIds, function(nameMap){
                try{
                  memberIds.forEach(function(uid){
                    var el=document.querySelector('[data-mid="'+uid+'"] .m-name');
                    if(el&&nameMap&&nameMap[uid]){
                      el.textContent=nameMap[uid];
                      var av=el.parentElement.querySelector('.m-avatar');
                      if(av)av.textContent=(nameMap[uid].charAt(0)||'?').toUpperCase();
                    }
                  });
                }catch(e){}
              });
            }
          }else{
            html+='<div class="muted small">No members yet.</div>';
          }
          if(ch.status==='active'||ch.status==='draft'){
            html+='<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">'
              +'<button onclick="openAddEntry(\''+ch.id+'\')" style="padding:8px 16px;background:#f43f5e;color:#fff;border:0;border-radius:8px;cursor:pointer;font-size:12px;font-weight:600;">+ Add your spot</button>'
              +'<button onclick="closeChallengeNow(\''+ch.id+'\')" style="padding:8px 16px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:12px;">Close now</button>'
              +'</div>';
          }
          // Load entries
          if(window.EtieCloud&&window.EtieCloud.fetchChallengeEntryMemories){
            window.EtieCloud.fetchChallengeEntryMemories(ch.id, function(entries){
              try{
                html+='<div style="margin-top:12px;"><strong style="font-size:13px;">Entries ('+(entries?entries.length:0)+')</strong></div>';
                if(entries&&entries.length){
                  entries.forEach(function(e){
                    html+='<div style="padding:8px;background:rgba(255,255,255,.05);border-radius:8px;margin-bottom:8px;">';
                    html+='<div style="display:flex;gap:8px;">';
                    html+='<img src="'+(e.photo_url||'')+'" style="width:48px;height:48px;border-radius:6px;object-fit:cover;flex-shrink:0;background:#0b0b0e;">';
                    html+='<div style="flex:1;min-width:0;">';
                    html+='<div style="font-size:12px;color:#fff;font-weight:600;">'+(e.caption||'Entry')+'</div>';
                    html+='<div style="font-size:10px;color:rgba(255,255,255,.5);">'+(e.location||'')+' \u00b7 '+(e.player_id?e.player_id.substring(0,6)+'...':'')+'</div>';
                    html+='</div></div>';
                    // Viewer actions
                    html+='<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;">';
                    html+='<button onclick="toggleSaveEntry(\''+e.id+'\')" style="padding:3px 8px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:#fff;border-radius:4px;cursor:pointer;font-size:10px;" aria-label="Save spot">\ud83d\udd16 Save</button>';
                    html+='<button onclick="toggleReaction(\''+e.id+'\',\'fire\')" style="padding:3px 8px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:#fff;border-radius:4px;cursor:pointer;font-size:10px;" aria-label="React fire">\ud83d\udd25</button>';
                    html+='<button onclick="toggleReaction(\''+e.id+'\',\'heart\')" style="padding:3px 8px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:#fff;border-radius:4px;cursor:pointer;font-size:10px;" aria-label="React heart">\u2764\ufe0f</button>';
                    html+='<button onclick="beenHereEntry(\''+e.id+'\',\''+(e.memory_id||'')+'\')" style="padding:3px 8px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:#fff;border-radius:4px;cursor:pointer;font-size:10px;" aria-label="I have been here">I\'ve been here</button>';
                    html+='<button onclick="reportEntryPrompt(\''+e.id+'\')" style="padding:3px 8px;background:rgba(255,60,60,.1);border:1px solid rgba(255,60,60,.2);color:#f87171;border-radius:4px;cursor:pointer;font-size:10px;" aria-label="Report entry">\ud83d\udea9</button>';
                    html+='</div>';
                    html+='<div id="beenHereCount_'+e.id+'" style="font-size:10px;color:rgba(255,255,255,.4);margin-top:4px;"></div>';
                    html+='<div style="margin-top:8px;">';
                    html+='<input id="commentInput_'+e.id+'" placeholder="Add a comment..." style="width:100%;padding:6px 8px;border-radius:6px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.05);color:#fff;font-size:11px;box-sizing:border-box;" onkeydown="if(event.key===\'Enter\'){event.preventDefault();submitComment(\''+e.id+'\');}">';
                    html+='<div id="comments_'+e.id+'" style="margin-top:4px;"></div>';
                    html+='</div>';
                    html+='</div>';
                  });
                }else{
                  html+='<div style="text-align:center;padding:16px;background:rgba(255,255,255,.03);border-radius:8px;border:1px dashed rgba(255,255,255,.1);">';
                  html+='<div style="font-size:24px;margin-bottom:4px;">\ud83d\udccd</div>';
                  html+='<div class="muted small">Be the first to add a spot</div>';
                  html+='</div>';
                }
                // Result reveal if closed
                if(ch.status==='closed'&&window.EtieCloud&&window.EtieCloud.fetchChallengeResults){
                  window.EtieCloud.fetchChallengeResults(ch.id, function(res){
                    try{
                      if(res&&res.ok){
                        var rHtml=box.innerHTML;
                        rHtml+='<div style="margin-top:16px;padding:16px;background:rgba(244,63,94,.08);border:1px solid rgba(244,63,94,.2);border-radius:12px;animation:fadeIn .5s ease;">'
                          +'<div style="font-size:16px;font-weight:800;color:#f43f5e;margin-bottom:8px;">Results</div>'
                          +'<div style="font-size:12px;color:rgba(255,255,255,.6);margin-bottom:4px;">Crew pick: highest votes wins</div>'
                          +'<div style="font-size:12px;color:rgba(255,255,255,.6);margin-bottom:8px;">Crowd pick: most popular spot</div>'
                          +'<div style="font-size:11px;color:rgba(255,255,255,.4);">Crew scores: '+JSON.stringify(res.crew_scores||[])+'</div>'
                          +'<div style="font-size:11px;color:rgba(255,255,255,.4);">Crowd scores: '+JSON.stringify(res.crowd_scores||[])+'</div>'
                          +'<div style="margin-top:12px;display:flex;gap:8px;">'
                          +'<button onclick="toast(\'Plan pay-up: lowest crew score buys!\')" style="padding:8px 16px;background:rgba(251,191,36,.15);border:1px solid rgba(251,191,36,.3);color:#fbbf24;border-radius:8px;cursor:pointer;font-size:12px;font-weight:600;">Plan pay-up</button>'
                          +'<button onclick="toast(\'Share coming soon\')" style="padding:8px 16px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:12px;">Share</button>'
                          +'</div>'
                          +'<div style="font-size:10px;color:rgba(255,255,255,.3);margin-top:8px;">We track edit counts and timing for quality. Never your words.</div>'
                          +'</div>';
                        box.innerHTML=rHtml;
                      }
                    }catch(e){}
                  });
                }
                box.innerHTML=html;
              }catch(err){
                box.innerHTML='<div class="muted small">Error loading entries.</div>';
              }
            });
          }else{
            box.innerHTML=html;
          }
        }catch(err){
          box.innerHTML='<div class="muted small">Error loading members.</div>';
        }
      });
    }else{
      box.innerHTML='<div class="muted small">Cloud not ready.</div>';
    }
  }catch(e){
    console.error('loadChallengeDetail error:',e);
  }
}

function deleteChallengeConfirm(challengeId){
  try{
    if(!confirm('Are you sure you want to permanently delete this challenge?'))return;
    if(!window.EtieCloud||!window.EtieCloud.deleteChallenge){toast('Cloud not ready.');return;}
    window.EtieCloud.deleteChallenge(challengeId, function(ok){
      try{
        if(ok){toast('Challenge deleted.');document.getElementById('challengeDetailOverlay').remove();renderChallengesScreen();}
        else{toast('Delete failed.');}
      }catch(e){}
    });
  }catch(e){}
}

function challengeMoreMenu(challengeId){
  try{
    var myId=null;try{myId=myUid();}catch(e){}
    if(window.EtieCloud&&window.EtieCloud.fetchChallenges){
      window.EtieCloud.fetchChallenges(function(chs){
        try{
          var ch=null;
          (chs||[]).forEach(function(c){if(c.id===challengeId)ch=c;});
          if(!ch||!myId||ch.creator_id!==myId){toast('Only the creator can delete.');return;}
          if(!confirm('Delete this challenge permanently?'))return;
          if(window.EtieCloud&&window.EtieCloud.deleteChallenge){
            window.EtieCloud.deleteChallenge(challengeId, function(ok){
              try{
                if(ok){toast('Challenge deleted.');document.getElementById('challengeDetailOverlay').remove();renderChallengesScreen();}
                else{toast('Delete failed.');}
              }catch(e){}
            });
          }
        }catch(e){}
      });
    }
  }catch(e){}
}

function closeChallengeNow(challengeId){
  try{
    // Check if user is creator
    if(window.EtieCloud&&window.EtieCloud.fetchChallenges){
      window.EtieCloud.fetchChallenges(function(chs){
        try{
          var ch=null;
          (chs||[]).forEach(function(c){if(c.id===challengeId)ch=c;});
          var myId=null;try{myId=myUid();}catch(e){}
          if(!ch||!myId||ch.creator_id!==myId){toast('Only the creator can close.');return;}
          if(!confirm('Close this challenge now? Results will be revealed.'))return;
          if(window.EtieCloud&&window.EtieCloud.closeChallenge){
            window.EtieCloud.closeChallenge(challengeId, function(ok){
              try{
                if(ok){toast('Challenge closed. Results revealed.');renderChallengesScreen();}
                else{toast('Close failed.');}
              }catch(e){}
            });
          }
        }catch(e){}
      });
    }
  }catch(e){}
}

function toggleSaveEntry(entryId){
  try{
    if(window.EtieCloud&&window.EtieCloud.fetchEntrySaves){
      window.EtieCloud.fetchEntrySaves(entryId, function(saves){
        try{
          var myId=null;try{myId=myUid();}catch(e){}
          var isSaved=saves.some(function(s){return s.user_id===myId;});
          if(isSaved){
            if(window.EtieCloud.unsaveEntry){window.EtieCloud.unsaveEntry(entryId, function(){toast('Unsaved.');});}
          }else{
            if(window.EtieCloud.saveEntry){window.EtieCloud.saveEntry(entryId, function(ok){toast(ok?'Saved!':'Save failed.');});}
          }
        }catch(e){}
      });
    }
  }catch(e){}
}

function toggleReaction(entryId, reaction){
  try{
    if(window.EtieCloud&&window.EtieCloud.fetchReactions){
      window.EtieCloud.fetchReactions(entryId, function(reactions){
        try{
          var myId=null;try{myId=myUid();}catch(e){}
          var hasReacted=reactions.some(function(r){return r.user_id===myId&&r.reaction===reaction;});
          if(hasReacted){
            if(window.EtieCloud.removeReaction){window.EtieCloud.removeReaction(entryId, reaction, function(){toast('Removed.');});}
          }else{
            if(window.EtieCloud.addReaction){window.EtieCloud.addReaction(entryId, reaction, function(ok){toast(ok?'Reacted!':'React failed.');});}
          }
        }catch(e){}
      });
    }
  }catch(e){}
}

function beenHereEntry(entryId, memoryId){
  try{
    if(!memoryId){toast('No memory to link.');return;}
    if(window.EtieCloud&&window.EtieCloud.beenHere){
      window.EtieCloud.beenHere(entryId, memoryId, function(ok){
        try{
          if(ok){
            toast('Marked as been here!');
            if(window.EtieCloud&&window.EtieCloud.fetchBeenHere){
              window.EtieCloud.fetchBeenHere(entryId, function(bh){
                try{
                  var el=document.getElementById('beenHereCount_'+entryId);
                  if(el)el.textContent=bh.length+' been here';
                }catch(e){}
              });
            }
          }else{toast('Failed.');}
        }catch(e){}
      });
    }
  }catch(e){}
}

function submitComment(entryId){
  try{
    var input=document.getElementById('commentInput_'+entryId);
    if(!input)return;
    var text=input.value.trim();
    if(!text)return;
    if(window.EtieCloud&&window.EtieCloud.addComment){
      window.EtieCloud.addComment(entryId, text, function(ok){
        try{
          if(ok){input.value='';toast('Comment added.');loadComments(entryId);}
          else{toast('Comment failed.');}
        }catch(e){}
      });
    }
  }catch(e){}
}

function loadComments(entryId){
  try{
    if(!window.EtieCloud||!window.EtieCloud.fetchComments)return;
    window.EtieCloud.fetchComments(entryId, function(comments){
      try{
        var box=document.getElementById('comments_'+entryId);
        if(!box)return;
        if(!comments||!comments.length){box.innerHTML='';return;}
        box.innerHTML=comments.map(function(c){
          return '<div style="padding:4px 0;border-bottom:1px solid rgba(255,255,255,.06);">'
            +'<span style="font-size:11px;color:rgba(255,255,255,.5);">'+(c.user_id?c.user_id.substring(0,6)+'...':'Someone')+' \u00b7 '+new Date(c.created_at).toLocaleString()+'</span>'
            +'<div style="font-size:12px;color:#fff;margin-top:2px;">'+(c.comment_text||'')+'</div>'
            +'</div>';
        }).join('');
      }catch(e){}
    });
  }catch(e){}
}

function reportEntryPrompt(entryId){
  try{
    if(!confirm('Report this entry?'))return;
    if(window.EtieCloud&&window.EtieCloud.reportEntry){
      window.EtieCloud.reportEntry(entryId, function(ok){
        try{toast(ok?'Reported.':'Report failed.');}catch(e){}
      });
    }
  }catch(e){}
}

function nominateThemePrompt(challengeId){
  try{
    var theme=prompt('Nominate a theme for the next challenge:');
    if(!theme||!theme.trim())return;
    if(window.EtieCloud&&window.EtieCloud.nominateTheme){
      window.EtieCloud.nominateTheme(challengeId, theme.trim(), function(ok){
        try{toast(ok?'Nominated!':'Nominate failed.');}catch(e){}
      });
    }
  }catch(e){}
}

function generateShareImage(challenge, crewWinner, crowdWinner){
  try{
    var canvas=document.createElement('canvas');
    canvas.width=800;canvas.height=600;
    var ctx=canvas.getContext('2d');
    // Background
    ctx.fillStyle='#0b0b0e';
    ctx.fillRect(0,0,800,600);
    // Header
    ctx.fillStyle='#f43f5e';
    ctx.font='bold 28px Syne, sans-serif';
    ctx.textAlign='center';
    ctx.fillText(challenge.theme_title||'Challenge',400,60);
    // Date stamp
    var d=new Date();
    var months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var dateStr=d.getDate()+' '+months[d.getMonth()]+' \u2019'+String(d.getFullYear()).slice(2);
    ctx.font='bold 12px monospace';
    var filmStamp=(getComputedStyle(document.documentElement).getPropertyValue('--film-stamp')||'').trim();
    if(filmStamp)ctx.fillStyle=filmStamp;
    ctx.textAlign='right';
    ctx.fillText(dateStr,780,40);
    // Crew winner (left)
    ctx.textAlign='center';
    ctx.fillStyle='#fff';
    ctx.font='bold 16px sans-serif';
    ctx.fillText('Crew Pick',200,120);
    if(crewWinner&&crewWinner.photo_url){
      var img=new Image();
      img.onload=function(){
        ctx.drawImage(img,120,140,160,160);
        ctx.fillStyle='#fff';
        ctx.font='12px sans-serif';
        ctx.fillText(crewWinner.caption||'Winner',200,320);
        // Crowd winner (right)
        ctx.fillStyle='#fff';
        ctx.font='bold 16px sans-serif';
        ctx.fillText('Crowd Favourite',600,120);
        if(crowdWinner&&crowdWinner.photo_url){
          var img2=new Image();
          img2.onload=function(){
            ctx.drawImage(img2,520,140,160,160);
            ctx.fillStyle='#fff';
            ctx.font='12px sans-serif';
            ctx.fillText(crowdWinner.caption||'Winner',600,320);
            // Footer
            ctx.fillStyle='rgba(255,255,255,.4)';
            ctx.font='10px sans-serif';
            ctx.fillText('ETIE \u00b7 etie-delta.vercel.app',400,580);
            // Download
            canvas.toBlob(function(blob){
              var url=URL.createObjectURL(blob);
              var a=document.createElement('a');
              a.href=url;
              a.download='challenge-winners.png';
              a.click();
              URL.revokeObjectURL(url);
            });
          };
          img2.src=crowdWinner.photo_url;
        }
      };
      img.src=crewWinner.photo_url;
    }else{
      // No photos, just text
      ctx.fillStyle='#fff';
      ctx.font='12px sans-serif';
      ctx.fillText('Crew: '+(crewWinner?crewWinner.caption:'N/A'),200,200);
      ctx.fillText('Crowd: '+(crowdWinner?crowdWinner.caption:'N/A'),600,200);
      canvas.toBlob(function(blob){
        var url=URL.createObjectURL(blob);
        var a=document.createElement('a');
        a.href=url;
        a.download='challenge-winners.png';
        a.click();
        URL.revokeObjectURL(url);
      });
    }
  }catch(e){console.error('generateShareImage error:',e);toast('Share failed.');}
}

function openAddEntry(challengeId){
  try{
    if(!window.EtieCloud||!window.EtieCloud.fetchMyMemories){toast('Cloud not ready.');return;}
    window.EtieCloud.fetchMyMemories(function(logs){
      try{
        console.log('openAddEntry: logs=', logs ? logs.length : 0);
        if(!logs||!logs.length){toast('Log a memory first.');return;}
        // Show memory picker
        var old=document.getElementById('memPickerOverlay');if(old)old.remove();
        var overlay=document.createElement('div');
        overlay.id='memPickerOverlay';
        overlay.style.cssText='position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);';
        var card=document.createElement('div');
        card.style.cssText='background:#1a1428;border:1px solid rgba(244,63,94,.3);border-radius:16px;padding:20px;max-width:520px;width:90%;max-height:80vh;overflow-y:auto;color:#fff;';
        var html='<h3 style="margin:0 0 12px;color:#f43f5e;">Choose a memory to submit</h3>';
        html+='<button onclick="document.getElementById(\'memPickerOverlay\').remove();startChallengeEntryMode(\''+challengeId+'\');" style="width:100%;padding:10px 16px;margin-bottom:8px;background:#f43f5e;color:#fff;border:0;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;min-height:40px;">+ Create new memory</button>';
        html+='<div style="display:flex;flex-direction:column;gap:8px;">';
        logs.forEach(function(mem){
          if(!mem||!mem.id)return;
          html+='<div onclick="submitEntryFromPicker(\''+challengeId+'\',\''+mem.id+'\')" style="display:flex;gap:8px;padding:8px;background:rgba(255,255,255,.05);border-radius:8px;cursor:pointer;">'
            +'<img src="'+(mem.photo_url||'')+'" style="width:48px;height:48px;border-radius:6px;object-fit:cover;flex-shrink:0;">'
            +'<div style="flex:1;min-width:0;"><div style="font-size:13px;color:#fff;font-weight:600;">'+(mem.title||mem.location||'Memory')+'</div>'
            +'<div style="font-size:11px;color:rgba(255,255,255,.5);">'+(mem.location||'')+'</div></div>'
            +'</div>';
        });
        html+='</div>';
        html+='<button onclick="document.getElementById(\'memPickerOverlay\').remove()" style="margin-top:12px;padding:8px 16px;background:transparent;border:1px solid rgba(255,255,255,.16);color:#fff;border-radius:8px;cursor:pointer;font-size:12px;">Cancel</button>';
        card.innerHTML=html;
        overlay.appendChild(card);
        overlay.onclick=function(e){if(e.target===overlay)overlay.remove();};
        document.body.appendChild(overlay);
      }catch(e){}
    });
  }catch(e){}
}

function startChallengeEntryMode(challengeId){
  try{
    _challengeEntryMode=challengeId;
    openStandaloneLog();
    toast('Log a memory. It will be added to the challenge automatically.');
  }catch(e){}
}

function submitEntryFromPicker(challengeId, memoryId){
  try{
    var overlay=document.getElementById('memPickerOverlay');if(overlay)overlay.remove();
    if(window.EtieCloud&&window.EtieCloud.addChallengeEntry){
      window.EtieCloud.addChallengeEntry(challengeId, memoryId, '', function(ok){
        try{
          console.log('addChallengeEntry result:', ok);
          if(ok){toast('Entry added!');openChallengeDetail({id:challengeId,theme_title:'Challenge',status:'active'});}
          else{toast('Failed to add entry. (Maybe already submitted?)');}
        }catch(e){console.error('submitEntryFromPicker error:',e);}
      });
    }
  }catch(e){}
}

function seedChallengeDemo(){
  try{
    if(!window.EtieCloud||!window.EtieCloud.seedChallenge){toast('Cloud not ready.');return;}
    if(!confirm('Create a sample challenge?'))return;
    window.EtieCloud.seedChallenge(function(ok){
      try{
        if(ok){toast('Sample challenge created!');renderChallengesScreen();}
        else{toast('Seed failed. (Check allowlist/feature flag)');}
      }catch(e){}
    });
  }catch(e){}
}

function resetDemoDataConfirm(){
  try{
    if(!confirm('Delete ALL challenge data? This cannot be undone.'))return;
    if(!window.EtieCloud||!window.EtieCloud.resetDemoData){toast('Cloud not ready.');return;}
    window.EtieCloud.resetDemoData(function(ok){
      try{
        if(ok){toast('Demo data reset.');renderChallengesScreen();}
        else{toast('Reset failed.');}
      }catch(e){}
    });
  }catch(e){}
}

function removeDemoConfirm(){
  try{
    if(!confirm('Remove the demo completely? This runs the down migration.'))return;
    if(!window.EtieCloud||!window.EtieCloud.removeDemo){toast('Cloud not ready.');return;}
    toast('Run supabase-migrate-challenges-demo-down.sql in Supabase SQL Editor to remove the demo.');
    window.open('https://supabase.com/dashboard','_blank');
  }catch(e){}
}

function renderHookChatList(){
  try{
    var box=document.getElementById('hookChatList');if(!box)return;
    box.innerHTML='';
    // Requests row (memory tag invites + hangout join requests)
    renderRequestsRow(box);
    var me=hookNick();
    // Show all pins user is a member of (including vanished/archived) so chat stays accessible
    var mine=(ETIE.mapPins||[]).filter(function(p){return p&&(p.members||[]).some(function(m){return m.nick===me;});});
    if(!mine.length){var e=document.createElement('div');e.className='muted small';e.textContent='No hook chats yet — connect on a pin to start one.';box.appendChild(e);return;}
    // Direct chat threads
    try{
      if(window.EtieCloud&&window.EtieCloud.fetchMyThreads){
        window.EtieCloud.fetchMyThreads(function(threads){
          try{
            if(!threads||!threads.length)return;
            var directHeader=document.createElement('div');
            directHeader.className='eyebrow';
            directHeader.style.marginTop='16px';
            directHeader.textContent='Direct chats';
            box.appendChild(directHeader);
            // Fetch display names for thread participants
            var threadOtherIds=threads.filter(function(th){return th.context_type==='direct';}).map(function(th){return th.other_user;}).filter(Boolean);
            var renderThreads=function(nameMap){
              try{
                threads.forEach(function(th){
                  try{
                    if(th.context_type!=='direct')return;
                    var row=document.createElement('div');
                    row.className='list-item';
                    row.style.cursor='pointer';
                    row.style.borderLeft='3px solid #22d3ee';
                    row.innerHTML='<div><strong></strong><br><span class="muted small"></span></div><span class="status" style="background:rgba(34,211,238,.15);color:#22d3ee;">Direct</span>';
                    var otherName=(nameMap&&th.other_user&&nameMap[th.other_user])||'Direct chat';
                    row.querySelector('strong').textContent=otherName;
                    row.querySelector('span.muted').textContent='Tap to open';
                    row.onclick=function(){
                      showDirectChatOverlay(th.id, null);
                    };
                    box.appendChild(row);
                  }catch(e){}
                });
              }catch(e){}
            };
            if(window.EtieCloud&&window.EtieCloud.fetchDisplayNames&&threadOtherIds.length){
              window.EtieCloud.fetchDisplayNames(threadOtherIds, renderThreads);
            }else{
              renderThreads({});
            }
          }catch(e){}
        });
      }
    }catch(e){}

    // People list (accepted connections)
    try{
      if(window.EtieCloud&&window.EtieCloud.fetchConnections){
        window.EtieCloud.fetchConnections(function(conns){
          try{
            if(!conns||!conns.length)return;
            var peopleHeader=document.createElement('div');
            peopleHeader.className='eyebrow';
            peopleHeader.style.marginTop='16px';
            peopleHeader.textContent='People';
            box.appendChild(peopleHeader);
            // Fetch display names for connections
            var connIds=conns.map(function(c){return c.user_id;}).filter(Boolean);
            var renderPeople=function(nameMap){
              try{
                conns.forEach(function(c){
                  try{
                    var row=document.createElement('div');
                    row.className='list-item';
                    row.innerHTML='<div><strong></strong></div><button class="secondary" style="padding:8px 14px;font-size:12px;">Message</button>';
                    var name=(nameMap&&nameMap[c.user_id])||c.user_id.substring(0,8)+'…';
                    row.querySelector('strong').textContent=name;
                    var btn=row.querySelector('button');
                    btn.onclick=function(){
                      // Open direct chat with this connection
                      if(window.EtieCloud&&window.EtieCloud.getOrCreateDirectThread){
                        window.EtieCloud.getOrCreateDirectThread(c.user_id, function(tid){
                          try{
                            if(tid){showDirectChatOverlay(tid, null);}
                            else{toast('Could not open chat.');}
                          }catch(e){}
                        });
                      }else{toast('Direct chat not ready.');}
                    };
                    box.appendChild(row);
                  }catch(e){}
                });
              }catch(e){}
            };
            if(window.EtieCloud&&window.EtieCloud.fetchDisplayNames){
              window.EtieCloud.fetchDisplayNames(connIds, renderPeople);
            }else{
              renderPeople({});
            }
          }catch(e){}
        });
      }
    }catch(e){}

    mine.forEach(function(p){
      try{
        var last=(p.chat||[])[(p.chat||[]).length-1];
        var row=document.createElement('div');row.className='list-item';row.style.cursor='pointer';
        var state=getPinLifecycleState(p);
        var lifecycleLabel=state==='vanished'?' 👻' : (state==='ended'?' 🏁' : (state==='requests_closed'?' 🔒' : ''));
        row.innerHTML='<div><strong></strong><br><span class="muted"></span></div><span class="status"></span>';
        row.querySelector('strong').textContent=mapCatEmoji(p.category)+' '+getRegionFlag(p)+' '+(p.title||p.location||'Hook')+lifecycleLabel;
        row.querySelector('span.muted').textContent=last?((last.nick||'')+': '+(last.text||'').slice(0,60)):'Tap to open chat';
        row.querySelector('span.status').textContent=groupBadgeText(p);
        // Add Hangout label
        var hangoutLabel=document.createElement('span');
        hangoutLabel.style.cssText='font-size:10px;padding:2px 6px;border-radius:4px;background:rgba(251,191,36,.15);color:#fbbf24;margin-left:6px;';
        hangoutLabel.textContent='Hangout';
        row.querySelector('div').appendChild(hangoutLabel);
        (function(pin){
          row.onclick=function(){showScreen('map');openChatDrawer(pin.id);};
          // expired hangouts get their own delete: leave the hangout (members + chat cleared)
          try{
            var st=getPinLifecycleState(pin);
            if(st==='ended'||st==='vanished'){
              var lv=document.createElement('button');lv.className='secondary';lv.style.padding='8px 12px';lv.style.flexShrink='0';lv.textContent='Leave';
              lv.onclick=function(ev){try{if(ev&&ev.stopPropagation)ev.stopPropagation();}catch(e){}leaveHookChat(pin.id);};
              row.appendChild(lv);
            }
          }catch(e){}
        })(p);
        box.appendChild(row);
      }catch(e){}
    });
  }catch(e){}
}
// ---- Initiative 2: hangout-window photo verification + passion logging ----
var _logPinId=null,_logFile=null,_logTakenAt=0;var _challengeEntryMode=null;
function fmtWhen(ts){try{return new Date(ts).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit'});}catch(e){return '';};}
function pinWindow(p){
  try{
    var s=new Date(p.starts_at||p.ts||Date.now()).getTime();
    var e=new Date(p.ends_at||((p.ts||Date.now())+6*3600*1000)).getTime();
    return {start:s,end:e};
  }catch(e){var n=Date.now();return {start:n,end:n+6*3600*1000};}
}
var _logPeople=[];
var _logSearchResults=[];
var _logStandalone=false;
var _logSpot=null;
function closeLogSheet(){try{_logPinId=null;_logFile=null;_logPeople=[];_logSearchResults=[];_logSpot=null;_logStandalone=false;var o=document.getElementById('logHangoutModal');if(o)o.classList.add('hidden');}catch(e){}}
function logEsc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function renderLogPeopleChips(){
  try{
    var box=document.getElementById('logPeopleChips');if(!box)return;
    if(!_logPeople.length){box.innerHTML='<span class="muted small">No one added yet.</span>';return;}
    box.innerHTML=_logPeople.map(function(u){
      return '<span class="chip"><span>'+logEsc(u.name||'Someone')+'</span><b role="button" aria-label="Remove '+logEsc(u.name||'')+'" onclick="removeLogPerson(\''+u.user_id+'\')" style="cursor:pointer;margin-left:6px;">✕</b></span>';
    }).join('');
  }catch(e){}
}
function addLogPerson(u){
  try{
    if(!u||!u.user_id)return;
    if(_logPeople.some(function(x){return x.user_id===u.user_id;}))return;
    _logPeople.push({user_id:u.user_id,name:u.name||'Someone',city:u.city||''});
    renderLogPeopleChips();
    var si=document.getElementById('logPeopleSearch');if(si)si.value='';
    searchLogPeople('');
  }catch(e){}
}
function addLogPersonByIndex(i){
  try{var u=_logSearchResults[i];if(u)addLogPerson(u);}catch(e){}
}
function removeLogPerson(uid){
  try{_logPeople=_logPeople.filter(function(x){return x.user_id!==uid;});renderLogPeopleChips();searchLogPeople('');}catch(e){}
}
// Suggested first: people already in your life (previous memories + approved hook members)
// Fallback: all registered users on ETIE (paginated search)
function logPeopleSuggestions(){
  try{
    var out={},me=null;try{me=hookNick();}catch(e){}
    // Accepted connections first
    try{
      if(window.EtieCloud&&window.EtieCloud.fetchConnections){
        window.EtieCloud.fetchConnections(function(conns){
          try{
            (conns||[]).forEach(function(c){
              if(c&&c.user_id&&!out[c.user_id])out[c.user_id]={user_id:c.user_id,name:c.user_id.substring(0,8)+'...',city:''};
            });
            // Fetch display names
            if(window.EtieCloud&&window.EtieCloud.fetchDisplayNames){
              var ids=conns.map(function(c){return c.user_id;}).filter(Boolean);
              window.EtieCloud.fetchDisplayNames(ids, function(nameMap){
                try{
                  ids.forEach(function(id){
                    if(out[id]&&nameMap&&nameMap[id])out[id].name=nameMap[id];
                  });
                  // Update UI directly instead of re-calling searchLogPeople (avoids infinite loop)
                  try{
                    var res=document.getElementById('logPeopleResults');
                    if(res&&Object.keys(out).length){
                      var list=Object.keys(out).map(function(k){return out[k];}).slice(0,8);
                      _logSearchResults=list.filter(function(u){return u&&u.user_id;});
                      res.innerHTML='<div class="muted small" style="padding:6px 8px 2px;">Suggested</div>'+_logSearchResults.map(function(u,i){
                        return '<div class="pick-row" role="button" tabindex="0" onclick="addLogPersonByIndex('+i+')"><span>'+logEsc(u.name||'Someone')+'</span>'
                          +(u.city?'<span class="muted small">'+logEsc(u.city)+'</span>':'')+'</div>';
                      }).join('');
                    }
                  }catch(_){}
                }catch(e){}
              });
            }
          }catch(e){}
        });
      }
    }catch(e){}
    try{window.EtieCloud.fetchMyMemories(function(rows){
      (rows||[]).forEach(function(r){
        if(r&&r.tagged_user_id&&!out[r.tagged_user_id])out[r.tagged_user_id]={user_id:r.tagged_user_id,name:r.tagged_nickname||'Someone',city:''};
      });
      // Update UI directly instead of re-calling searchLogPeople (avoids infinite loop)
      try{
        var res=document.getElementById('logPeopleResults');
        if(res&&Object.keys(out).length){
          var list=Object.keys(out).map(function(k){return out[k];}).slice(0,8);
          _logSearchResults=list.filter(function(u){return u&&u.user_id;});
          res.innerHTML='<div class="muted small" style="padding:6px 8px 2px;">Suggested</div>'+_logSearchResults.map(function(u,i){
            return '<div class="pick-row" role="button" tabindex="0" onclick="addLogPersonByIndex('+i+')"><span>'+logEsc(u.name||'Someone')+'</span>'
              +(u.city?'<span class="muted small">'+logEsc(u.city)+'</span>':'')+'</div>';
          }).join('');
        }
      }catch(_){}
    });}catch(e){}
    (allMapPins()||[]).forEach(function(p){
      try{
        (p&&p.members||[]).forEach(function(m){
          if(m&&m.nick!==me&&m.uid&&!out[m.uid])out[m.uid]={user_id:m.uid,name:m.nick,city:''};
        });
      }catch(e){}
    });
    return Object.keys(out).map(function(k){return out[k];}).slice(0,8);
  }catch(e){return [];}
}
function searchLogPeople(q){
  try{
    var res=document.getElementById('logPeopleResults');if(!res)return;
    q=String(q||'').trim();
    var mine={};_logPeople.forEach(function(u){mine[u.user_id]=1;});
    var draw=function(list){
      _logSearchResults=(list||[]).filter(function(u){return u&&u.user_id&&!mine[u.user_id];}).slice(0,8);
      if(!_logSearchResults.length){res.innerHTML='';return;}
      res.innerHTML=_logSearchResults.map(function(u,i){
        return '<div class="pick-row" role="button" tabindex="0" onclick="addLogPersonByIndex('+i+')"><span>'+logEsc(u.name||'Someone')+'</span>'
          +(u.city?'<span class="muted small">'+logEsc(u.city)+'</span>':'')+'</div>';
      }).join('');
    };
    if(!q){
      var sug=logPeopleSuggestions();
      if(!sug.length){
        res.innerHTML=_logSearchResults.length?res.innerHTML:'<div class="muted small" style="padding:6px 8px;">Type a name to find people on ETIE.</div>';
        return;
      }
      res.innerHTML='<div class="muted small" style="padding:6px 8px 2px;">Suggested</div>';
      draw(sug);
      return;
    }
    if(!window.EtieCloud||!window.EtieCloud.searchPeople){res.innerHTML='';return;}
    res.innerHTML='<div class="muted small" style="padding:6px 8px;">Searching…</div>';
    window.EtieCloud.searchPeople(q,function(list){draw(list||[]);});
  }catch(e){}
}
function useMapSpotForLog(){
  try{
    if(!window.maplibregl||!_map){toast('Map is not ready yet.');return;}
    var c=_map.getCenter();
    _logSpot={lat:c.lat,lng:c.lng};
    var n=document.getElementById('logSpotNote');
    if(n)n.textContent='Pinned to this spot · '+c.lat.toFixed(4)+', '+c.lng.toFixed(4)+' — it will show on your Memory Map.';
    toast('📍 Memory pinned here.');
  }catch(e){}
}
var _logParentChallengeId=null;
var _logChallengeVisibility='public';
var _logChallengeDuration=7;
function setChallengeDuration(days){
  try{
    _logChallengeDuration=days||7;
    var d3=document.getElementById('dur3');var d7=document.getElementById('dur7');
    if(days===3){
      if(d3){d3.classList.add('active');d3.style.background='rgba(251,191,36,.15)';d3.style.color='#fbbf24';d3.style.borderColor='rgba(251,191,36,.4)';}
      if(d7){d7.classList.remove('active');d7.style.background='rgba(255,255,255,.05)';d7.style.color='rgba(255,255,255,.6)';d7.style.borderColor='rgba(255,255,255,.16)';}
    }else{
      if(d7){d7.classList.add('active');d7.style.background='rgba(251,191,36,.15)';d7.style.color='#fbbf24';d7.style.borderColor='rgba(251,191,36,.4)';}
      if(d3){d3.classList.remove('active');d3.style.background='rgba(255,255,255,.05)';d3.style.color='rgba(255,255,255,.6)';d3.style.borderColor='rgba(255,255,255,.16)';}
    }
  }catch(e){}
}

function toggleSidequestChallenge(){
  try{
    var checked=document.getElementById('logIsSidequest').checked;
    var wrap=document.getElementById('logChallengePromptWrap');
    if(wrap)wrap.style.display=checked?'block':'none';
    if(checked){
      _logChallengeVisibility='public';
      var cityBtn=document.getElementById('visCitywide');if(cityBtn)cityBtn.classList.add('active');
      var friendsBtn=document.getElementById('visFriends');if(friendsBtn)friendsBtn.classList.remove('active');
    }
  }catch(e){}
}
function setChallengeVisibility(vis){
  try{
    _logChallengeVisibility=vis||'public';
    var cityBtn=document.getElementById('visCitywide');
    var friendsBtn=document.getElementById('visFriends');
    if(vis==='public'){
      if(cityBtn){cityBtn.classList.add('active');cityBtn.style.background='rgba(251,191,36,.15)';cityBtn.style.color='#fbbf24';cityBtn.style.borderColor='rgba(251,191,36,.4)';}
      if(friendsBtn){friendsBtn.classList.remove('active');friendsBtn.style.background='rgba(255,255,255,.05)';friendsBtn.style.color='rgba(255,255,255,.6)';friendsBtn.style.borderColor='rgba(255,255,255,.16)';}
    }else{
      if(friendsBtn){friendsBtn.classList.add('active');friendsBtn.style.background='rgba(251,191,36,.15)';friendsBtn.style.color='#fbbf24';friendsBtn.style.borderColor='rgba(251,191,36,.4)';}
      if(cityBtn){cityBtn.classList.remove('active');cityBtn.style.background='rgba(255,255,255,.05)';cityBtn.style.color='rgba(255,255,255,.6)';cityBtn.style.borderColor='rgba(255,255,255,.16)';}
    }
  }catch(e){}
}

function openLogSheet(pinId,spot,parentChallengeId){
  try{
    _logParentChallengeId=parentChallengeId||null;
    var p=pinId?findPin(pinId):null;
    if(pinId&&!p){toast('Hook not found.');return;}
    // End the hangout if still active (first log tap ends it)
    if(p){
      var now=Date.now();
      var endAt=validTs(p.hangoutEndAt)||validTs(p.expires_at);
      if(!endAt||now<endAt){
        p.hangoutEndAt=new Date(now).toISOString();
        p.expires_at=new Date(now).toISOString();
        try{storePin(p);}catch(e){}
        try{if(window.EtieCloud&&window.EtieCloud.pushSharedRequest)window.EtieCloud.pushSharedRequest(p.id);}catch(e){}
      }
    }
    var me=hookNick();
    if(p&&!(p.members||[]).some(function(m){return m.nick===me;})){toast('Join this hook first to log photos.');return;}
    _logPinId=p?pinId:null;_logStandalone=!p;_logFile=null;_logTakenAt=0;_logTakenAtSource=null;_logTakenAtOffset=null;_logTakenAtInputValue='';_logPeople=[];_logSearchResults=[];_logSpot=null;
    // Called from a map tap: keep the tapped point (this reset just cleared it)
    if(spot&&spot.lat!=null)_logSpot={lat:Number(spot.lat),lng:Number(spot.lng)};
    var t=document.getElementById('logHookName');
    if(t)t.textContent=p?((p.title||p.location||'Hook')):'A hangout off ETIE';
    var w=document.getElementById('logWindow');
    if(w){
      if(p){var pw=pinWindow(p);w.textContent=fmtWhen(pw.start)+'–'+fmtWhen(pw.end);try{var tz=Intl.DateTimeFormat().resolvedOptions().timeZone;if(tz&&tz!=='Asia/Hong_Kong')w.textContent+=' '+tz;}catch(e){}}
      else{w.textContent='No hook, no matching, no approval needed. Photo + who you were with is enough.';}
    }
    var sel=document.getElementById('logActivity');
    if(sel&&p){for(var i=0;i<sel.options.length;i++){if(sel.options[i].text===p.category){sel.selectedIndex=i;break;}}}
    var cap=document.getElementById('logCaption');if(cap)cap.value='';
    var loc=document.getElementById('logLocation');
    if(loc)loc.value=p?(p.location||''):((spot&&spot.label)?spot.label:'');
    var note=document.getElementById('logSpotNote');
    if(note)note.textContent='Pan the map to where it happened, then tap Use map view so it shows on your Memory Map.';
    var si=document.getElementById('logPeopleSearch');if(si)si.value='';
    renderLogPeopleChips();
    var pv=document.getElementById('logPreview');if(pv)pv.innerHTML='';
    var pi=document.getElementById('logPhotoInput');if(pi)pi.value='';
    var sealCb=document.getElementById('logSeal24');if(sealCb){sealCb.checked=false;sealCb.disabled=false;}
    var sealWrap=document.getElementById('logSealWrap');if(sealWrap)sealWrap.style.display=_logParentChallengeId?'none':'';
    var noteWrap=document.getElementById('logFutureNoteWrap');if(noteWrap)noteWrap.style.display='none';
    var noteEl=document.getElementById('logFutureNote');if(noteEl)noteEl.value='';
    try{toggleSeal24();}catch(e){}
    var btn=document.getElementById('logUploadBtn');if(btn){btn.disabled=false;btn.textContent='Upload Log';}
    updateOutboxNote();
    var toggleWrap=document.getElementById('logSidequestToggleWrap');
    if(toggleWrap){
      if(_logParentChallengeId){toggleWrap.style.display='none';}
      else{
        // Check feature flag
        if(window.EtieCloud&&window.EtieCloud.isChallengesEnabled){
          window.EtieCloud.isChallengesEnabled(function(enabled){
            if(!enabled){toggleWrap.style.display='none';return;}
            window.EtieCloud.isChallengesAllowed(function(allowed){
              toggleWrap.style.display=allowed?'block':'none';
            });
          });
        }else{toggleWrap.style.display='none';}
      }
    }
    var promptWrap=document.getElementById('logChallengePromptWrap');
    if(promptWrap)promptWrap.style.display='none';
    var sqCheck=document.getElementById('logIsSidequest');if(sqCheck)sqCheck.checked=false;
    var sqPrompt=document.getElementById('logChallengePrompt');if(sqPrompt)sqPrompt.value='';
    _logChallengeVisibility='public';
    setChallengeVisibility('public');
    _logChallengeDuration=7;
    setChallengeDuration(7);
    // Show challenge context if replying
    var titleEl=document.getElementById('logHookName');
    if(_logParentChallengeId){
      try{
        window.EtieCloud.fetchChallenge(_logParentChallengeId,function(ch){
          if(ch&&titleEl)titleEl.textContent='Replying to: '+(ch.challenge_prompt||'Challenge');
        });
      }catch(e){}
    }
    var o=document.getElementById('logHangoutModal');if(o)o.classList.remove('hidden');
    searchLogPeople('');
  }catch(e){}
}
// Door 2: log a hangout that happened off the app, with no hook involved.
function openStandaloneLog(){
  try{openLogSheet(null);}catch(e){}
}
function handleLogPhoto(input){
  try{
    var f=input.files&&input.files[0];if(!f)return;
    _logFile=f;
    _logTakenAt=f.lastModified||Date.now();
    _logTakenAtSource=f.lastModified?'file_modified':'upload';
    _logTakenAtOffset=null;
    var pv=document.getElementById('logPreview');
    if(pv){pv.innerHTML='';var im=document.createElement('img');im.src=URL.createObjectURL(f);im.style.cssText='width:100%;max-height:180px;object-fit:cover;border-radius:12px;';pv.appendChild(im);}
    // Show editable photo date
    var dateRow=document.getElementById('logPhotoDateRow');
    if(dateRow){dateRow.style.display='block';}
    applyLogPhotoDateUI();
    // Read EXIF from the original file before upload strips it
    readExifTakenAt(f).then(function(exif){
      try{
        if(exif&&exif.takenAt){
          _logTakenAt=new Date(exif.takenAt).getTime();
          _logTakenAtSource='camera';
          _logTakenAtOffset=exif.offsetMinutes;
        }
        applyLogPhotoDateUI();
      }catch(e){}
    });
  }catch(e){}
}
function fileToDataURL(file,cb){try{var r=new FileReader();r.onload=function(e){cb(e.target.result);};r.onerror=function(){cb(null);};r.readAsDataURL(file);}catch(e){cb(null);}}

function queueLog(hookId,act,taken,nick,du){
  try{
    ETIE.photoOutbox=ETIE.photoOutbox||[];
    ETIE.photoOutbox.push({hookId:hookId,activity:act,takenAt:taken,nick:nick,dataUrl:du||null,ts:Date.now()});
    saveState();updateOutboxNote();
  }catch(e){}
}
function updateOutboxNote(){
  try{
    var n=document.getElementById('logOutboxNote');if(!n)return;
    var q=(ETIE.photoOutbox||[]).length;
    n.style.display=q?'':'none';
    if(q)n.textContent=q+' photo'+(q===1?'':'s')+' queued for upload (offline).';
  }catch(e){}
}
function submitHangoutLog(){
  try{
    var p=_logStandalone?null:findPin(_logPinId);
    if(!_logStandalone&&!p){toast('Hook not found.');return;}
    if(!_logFile){toast('Choose a photo first.');return;}
    var isSidequestNow=document.getElementById('logIsSidequest')&&document.getElementById('logIsSidequest').checked;
    if(isSidequestNow&&!_logParentChallengeId){
      // Cap check: max 3 active root challenges per user
      if(window.EtieCloud&&window.EtieCloud.fetchActiveChallenges){
        window.EtieCloud.fetchActiveChallenges(function(rows){
          try{
            var myId=myUid();
            var myActive=(rows||[]).filter(function(r){return r.user_id===myId;}).length;
            if(myActive>=3){toast('Max 3 active challenges. Complete or wait for one to expire.');return;}
            // Proceed with upload
            _doSubmitHangoutLog();
          }catch(e){_doSubmitHangoutLog();}
        });
        return; // async, exit early
      }
    }
    _doSubmitHangoutLog();
    return;
  }catch(e){}
}
function _doSubmitHangoutLog(){
  try{
    var p=_logStandalone?null:findPin(_logPinId);
    if(!_logStandalone&&!p){toast('Hook not found.');return;}
    if(!_logFile){toast('Choose a photo first.');return;}
    var sel=document.getElementById('logActivity');
    var act=sel?sel.options[sel.selectedIndex].text:'';
    var capEl=document.getElementById('logCaption');
    var locEl=document.getElementById('logLocation');
    var visEl=document.getElementById('logVisibility');
    var caption=capEl?capEl.value.trim().slice(0,120):'';
    var location=locEl?locEl.value.trim().slice(0,120):'';
    var visibility=visEl?visEl.value:'tagged';
    var isSidequest=document.getElementById('logIsSidequest')&&document.getElementById('logIsSidequest').checked;
    var challengePrompt=(document.getElementById('logChallengePrompt')||{}).value||'';
    var parentChallengeId=_logParentChallengeId||null;
    var challengeExpiresAt=isSidequest?new Date(Date.now()+7*24*60*60*1000).toISOString():null;
    // Challenge visibility overrides memory visibility
    if(isSidequest||parentChallengeId){
      visibility=_logChallengeVisibility==='friends'?'connections':'public';
    }
    // Sealed film: no challenge, no entry, until it develops.
    var isSealed=document.getElementById('logSeal24')&&document.getElementById('logSeal24').checked;
    if(isSealed){isSidequest=false;parentChallengeId=null;challengeExpiresAt=null;}
    var unlocksAt=isSealed?new Date(Date.now()+24*60*60*1000).toISOString():null;

    // Read photo date (editable). Only treat it as manual if it really changed.
    var dateInput=document.getElementById('logPhotoDate');
    if(dateInput&&dateInput.value){
      var parsed=new Date(dateInput.value);
      if(!isNaN(parsed.getTime())&&Math.abs(parsed.getTime()-_logTakenAt)>60000){
        _logTakenAt=parsed.getTime();
        _logTakenAtSource='manual';
        _logTakenAtOffset=-parsed.getTimezoneOffset();
      }
    }
    var taken=_logTakenAt||Date.now();
    var takenIso=new Date(taken).toISOString();
    var timeStampId=null;
    try{timeStampId=window.ETIE_TIME_STAMPS?window.ETIE_TIME_STAMPS.stampIdFor(takenIso,_logTakenAtOffset):null;}catch(e){}
    var ok=false,w=null;
    if(p){w=pinWindow(p);ok=taken>=w.start-5*60*1000&&taken<=w.end+2*3600*1000;}
    var pid=p?(p.cloudId||p.id):null;
    var lat=null,lng=null;
    if(_logSpot){lat=_logSpot.lat;lng=_logSpot.lng;}
    else if(p){lat=p.lat;lng=p.lng;}
    var districtName=storedDistrictLabel(lat,lng);
    var title=caption||location||act||'Hangout';
    var me=hookNick(), file=_logFile, tagged=(_logPeople||[]).slice(), urlFor=null;
    var btn=document.getElementById('logUploadBtn');
    var restore=function(){if(btn){btn.disabled=false;btn.textContent='Upload Log';}};
    var done=function(){
      try{
        var entries=[];
        if(!tagged.length){
          entries.push({hookId:pid,nick:me,photoUrl:urlFor,activity:act,title:title,location:location,lat:lat,lng:lng,takenAt:takenIso,takenAtSource:_logTakenAtSource,takenAtOffset:_logTakenAtOffset,timeStampId:timeStampId,districtName:districtName,isSealed:isSealed,unlocksAt:unlocksAt,verified:ok,status:'confirmed',confirmedAt:new Date().toISOString(),visibility:visibility});
        }else{
          tagged.forEach(function(u){
            entries.push({hookId:pid,nick:me,photoUrl:urlFor,activity:act,title:title,location:location,lat:lat,lng:lng,takenAt:takenIso,takenAtSource:_logTakenAtSource,takenAtOffset:_logTakenAtOffset,timeStampId:timeStampId,districtName:districtName,isSealed:isSealed,unlocksAt:unlocksAt,verified:ok,taggedUserId:u.user_id,taggedNickname:u.name||'Someone',status:'pending',visibility:visibility});
          });
        }
        var chain=Promise.resolve();
        entries.forEach(function(en){chain=chain.then(function(){return window.EtieCloud.pushHangoutLog(en);});});
        chain.then(function(){
          if(isSealed){
            toast('Memory sealed. It develops in 24h.');
          }else if(tagged.length){
            toast('Memory logged — asked '+tagged.map(function(u){return u.name;}).join(', ')+' to confirm.');
          }else{
            if(ok&&p)bumpPassion(act);
            toast(ok?('⚡ Verified Live Log · '+fmtWhen(taken)):'Memory logged to your map.');
          }
          // Create challenge or entry if applicable
          var isSidequestNow=document.getElementById('logIsSidequest')&&document.getElementById('logIsSidequest').checked;
          var challengePrompt=(document.getElementById('logChallengePrompt')||{}).value||'';
          if(isSidequestNow&&!_logParentChallengeId){
            // Create root challenge from this memory
            setTimeout(function(){
              try{
                if(window.EtieCloud&&window.EtieCloud.fetchMyMemories){
                  window.EtieCloud.fetchMyMemories(function(logs){
                    try{
                      if(!logs||!logs.length){return;}
                      var mem=logs[0];
                      var dur=_logChallengeDuration||7;
                      if(window.EtieCloud&&window.EtieCloud.createChallengeFromMemory){
                        window.EtieCloud.createChallengeFromMemory(mem.id,challengePrompt.trim()||'Can you sidequest harder than me?',_logChallengeVisibility||'public',dur,function(cid){
                          try{
                            if(cid){toast('⚡ Challenge created! Others can now beat it.');refreshWeeklyBanner();}
                          }catch(e){}
                        });
                      }
                    }catch(e){}
                  });
                }
              }catch(e){}
            },1000);
          }else if(_logParentChallengeId&&!isSealed){
            // Create entry from this memory
            var cid=_logParentChallengeId;
            _logParentChallengeId=null;
            setTimeout(function(){
              try{
                if(window.EtieCloud&&window.EtieCloud.fetchMyMemories){
                  window.EtieCloud.fetchMyMemories(function(logs){
                    try{
                      if(!logs||!logs.length){toast('Memory logged. Add it to the challenge from the challenge page.');return;}
                      var mem=logs[0];
                      if(window.EtieCloud&&window.EtieCloud.addEntryFromMemory){
                        window.EtieCloud.addEntryFromMemory(cid,mem.id,function(ok){
                          try{
                            if(ok){toast('Entry added to challenge!');}
                            else{toast('Memory logged. Add it to the challenge from the challenge page.');}
                          }catch(e){}
                        });
                      }
                    }catch(e){}
                  });
                }
              }catch(e){}
            },1000);
          }
          // Save the private note before the form is cleared.
          var futureNote=(document.getElementById('logFutureNote')||{}).value||'';
          if(isSealed&&futureNote.trim()&&window.EtieCloud&&window.EtieCloud.pushFutureNote){
            window.EtieCloud.pushFutureNote(futureNote.trim());
          }
          closeLogSheet();
          if(p)renderPinLogs(p.id);
          refreshMapMode();
          // Invalidate memory cache
          try{if(window.EtieCloud)window.EtieCloud._invalidateMemCache();}catch(e){}
        });
      }catch(e){restore();}
    };
    var finishUpload=function(url){
      urlFor=url||null;
      if(!url){
        if(_logStandalone){restore();toast('Upload failed — please try again while online.');return;}
        fileToDataURL(file,function(du){queueLog(pid,act,taken,me,du);toast('Upload failed — queued for retry.');closeLogSheet();updateOutboxNote();});return;
      }
      done();
    };
    if(!navigator.onLine){
      if(_logStandalone){toast('You are offline — connect to log a memory.');return;}
      fileToDataURL(file,function(du){queueLog(pid,act,taken,me,du);toast('Offline — queued, will upload on reconnect.');closeLogSheet();updateOutboxNote();});return;
    }
    if(btn){btn.disabled=true;btn.textContent='Uploading…';}
    if(window.EtieCloud&&window.EtieCloud.uploadPhoto){
      window.EtieCloud.uploadPhoto(file,'log').then(function(url){finishUpload(url||null);}).catch(function(){
        if(_logStandalone){restore();toast('Upload failed — please try again.');return;}
        fileToDataURL(file,function(du){restore();queueLog(pid,act,taken,me,du);toast('Upload failed — queued for retry.');closeLogSheet();updateOutboxNote();});
      });
    }else{
      if(_logStandalone){restore();toast('Upload unavailable — please try again while online.');return;}
      fileToDataURL(file,function(du){restore();queueLog(pid,act,taken,me,du);toast('Offline — queued, will upload on reconnect.');closeLogSheet();updateOutboxNote();});
    }
  }catch(e){}
}
function processPhotoOutbox(){
  try{
    var q=ETIE.photoOutbox||[];if(!q.length)return;
    if(!navigator.onLine)return;
    if(!window.EtieCloud||!window.EtieCloud.uploadPhoto||!isSignedIn())return;
    var it=q[0];
    var pin=null;
    try{
      var all=allMapPins()||[];
      for(var i=0;i<all.length;i++){if(all[i]&&(all[i].id===it.hookId||all[i].cloudId===it.hookId)){pin=all[i];break;}}
    }catch(e){}
    if(!pin){ETIE.photoOutbox.shift();saveState();setTimeout(processPhotoOutbox,500);return;}
    if(!it.dataUrl){ETIE.photoOutbox.shift();saveState();setTimeout(processPhotoOutbox,500);return;}
    var f=dataURLtoFile(it.dataUrl,'log.jpg');
    if(!f){ETIE.photoOutbox.shift();saveState();setTimeout(processPhotoOutbox,500);return;}
    window.EtieCloud.uploadPhoto(f,'log').then(function(url){
      if(!url){setTimeout(processPhotoOutbox,10000);return;}
      var w=pinWindow(pin);
      var vok=it.takenAt>=w.start-5*60*1000&&it.takenAt<=w.end+2*3600*1000;
      window.EtieCloud.pushHangoutLog({hookId:(pin.cloudId||pin.id),nick:it.nick,photoUrl:url,activity:it.activity,takenAt:new Date(it.takenAt).toISOString(),verified:vok}).then(function(saved){
        if(vok&&saved)bumpPassion(it.activity);
        ETIE.photoOutbox.shift();saveState();updateOutboxNote();
        if((ETIE.photoOutbox||[]).length)setTimeout(processPhotoOutbox,1500);
        else toast('Queued logs uploaded.');
      });
    }).catch(function(){setTimeout(processPhotoOutbox,10000);});
  }catch(e){}
}
// ---- Handshake / Co-tagging ----
var _handshakeLogId=null;
var _handshakeTimer=null;
function closeHandshakeModal(){try{_handshakeLogId=null;if(_handshakeTimer){clearInterval(_handshakeTimer);_handshakeTimer=null;}var o=document.getElementById('handshakeModal');if(o)o.classList.add('hidden');}catch(e){}}
// ---- Quest / Custom Quest Engine ----
var _questPinId=null;
var _questStep=1;
var _questPhotos=[null,null];
var _questStream=null;
var _questFacing='environment';
function openSetQuestModal(){
  try{
    var p=findPin(_chatPinId);if(!p)return;
    _questPinId=p.id;
    var inp=document.getElementById('setQuestTitle');
    if(inp){inp.value=''; inp.placeholder='e.g. Best group selfie at sunset';}
    var o=document.getElementById('setQuestModal');if(o)o.classList.remove('hidden');
  }catch(e){}
}
function closeSetQuestModal(){try{var o=document.getElementById('setQuestModal');if(o)o.classList.add('hidden');}catch(e){}}
function saveCustomQuest(){
  try{
    var inp=document.getElementById('setQuestTitle');
    var title=inp?inp.value.trim():'';
    if(!title){toast('Enter a quest title.');return;}
    if(title.length>60){toast('Max 60 characters.');return;}
    var p=findPin(_questPinId);if(!p)return;
    p.quest={title:title,setBy:hookNick(),setAt:Date.now(),completed:false};
    storePin(p);
    closeSetQuestModal();
    renderQuestBanner(p);
    toast('Quest set: '+title);
  }catch(e){toast('Could not set quest.');}
}
function refreshWeeklyBanner(){
  // Floating top pill: shows active challenges as expandable list
  try{
    if(!window.EtieCloud||!window.EtieCloud.isChallengesEnabled){return;}
    window.EtieCloud.isChallengesEnabled(function(enabled){
      if(!enabled){var w=document.getElementById('challengeBannerWrap');if(w)w.classList.add('hidden');return;}
      window.EtieCloud.isChallengesAllowed(function(allowed){
        if(!allowed){var w=document.getElementById('challengeBannerWrap');if(w)w.classList.add('hidden');return;}
        var wrap=document.getElementById('challengeBannerWrap');
    if(!wrap)return;
    if(!window.EtieCloud||!window.EtieCloud.fetchActiveChallenges){wrap.classList.add('hidden');return;}
    window.EtieCloud.fetchActiveChallenges(function(rows){
      try{
        if(!rows||!rows.length){wrap.classList.add('hidden');return;}
        var countEl=document.getElementById('challengeBannerCount');
        if(countEl)countEl.textContent=rows.length;
        var listEl=document.getElementById('challengeBannerList');
        if(listEl){
          listEl.innerHTML='';
          rows.slice(0,5).forEach(function(ch){
            var prompt=ch.challenge_prompt||'Can you sidequest harder than me?';
            var expires=(ch.expires_at||ch.challenge_expires_at)?new Date((ch.expires_at||ch.challenge_expires_at)).getTime():0;
            var remaining=expires>Date.now()?Math.ceil((expires-Date.now())/86400000):0;
            var item=document.createElement('div');
            item.style.cssText='padding:8px 10px;border-radius:8px;cursor:pointer;margin-bottom:4px;background:rgba(255,255,255,.05);';
            item.onclick=function(){openChallengeThread(ch.id);toggleChallengeBannerList(true);};
            item.innerHTML='<div style="font-size:12px;font-weight:700;color:#fff;">'+logEsc(prompt)+'</div>'
              +'<div class="muted small">by '+logEsc((ch.creator_nickname||ch.nickname)||'Someone')+' · '+(remaining>0?remaining+'d left':'expired')+'</div>';
            listEl.appendChild(item);
          });
        }
        wrap.classList.remove('hidden');
        try{document.body.classList.add('has-weekly-quest');}catch(e){}
      }catch(e){wrap.classList.add('hidden');}
    });
      });
    });
  }catch(e){}
}
function toggleChallengeBannerList(forceClose){
  try{
    var list=document.getElementById('challengeBannerList');
    var chevron=document.getElementById('challengeBannerChevron');
    if(!list)return;
    if(forceClose){list.style.display='none';if(chevron)chevron.textContent='▾';return;}
    if(list.style.display==='none'||!list.style.display){
      list.style.display='block';if(chevron)chevron.textContent='▴';
    }else{
      list.style.display='none';if(chevron)chevron.textContent='▾';
    }
  }catch(e){}
}
function dismissWeeklyQuest(){
  try{
    var q=null;try{q=window._weeklyQuest;}catch(e){}
    try{ETIE.dismissedWeeklyQuest=q&&q.id?q.id:'none';}catch(e){}
    try{saveState();}catch(e){}
    var b=document.getElementById('weeklyQuestBanner');if(b)b.classList.add('hidden');
    try{document.body.classList.remove('has-weekly-quest');}catch(e){}
  }catch(e){}
}
function openQuestDrawer(){  try{
    var p=null;try{p=findPin(_chatPinId);}catch(e){}
    var hint=document.getElementById('questNoPinHint');if(hint)hint.style.display=p?'none':'block';
    var paint=function(q){
      try{
        window._weeklyQuest=(q&&q.title)?{title:q.title,desc:q.description||q.desc||'',ends_at:q.ends_at||null}:null;
        var has=!!window._weeklyQuest;
        var t=document.getElementById('questWeekTitle');if(t)t.textContent=has?window._weeklyQuest.title:'No sidequest this week yet.';
        var d=document.getElementById('questWeekDesc');if(d)d.textContent=has?window._weeklyQuest.desc:'Check back soon — new quests drop weekly.';
        var cd=document.getElementById('questWeekCountdown');if(cd){
          if(has&&window._weeklyQuest.ends_at){
            var ms=new Date(window._weeklyQuest.ends_at).getTime()-Date.now();
            if(ms>0){var days=Math.floor(ms/86400000);var hrs=Math.floor((ms%86400000)/3600000);cd.textContent='⏱ '+days+'d '+hrs+'h remaining';cd.style.display='block';}
            else{cd.textContent='⏱ Expired';cd.style.display='block';}
          }else{cd.style.display='none';}
        }
        var c=document.getElementById('questWeekCard');if(c)c.style.display='block';
        var ab=document.querySelector('#questWeekCard .quest-accept');if(ab)ab.style.display=(has&&p)?'':'none';
      }catch(e){}
    };
    if(window.EtieCloud&&window.EtieCloud.fetchSidequest){try{window.EtieCloud.fetchSidequest(paint);}catch(e){paint(null);}}
    else paint(null);
    document.getElementById('customQuestInput').classList.add('hidden');
    document.getElementById('activeQuestDisplay').classList.add('hidden');
    var o=document.getElementById('questDrawer');
    if(o)o.classList.remove('hidden');
  }catch(e){}
}
function closeQuestDrawer(){
  try{var o=document.getElementById('questDrawer');if(o)o.classList.add('hidden');}catch(e){}
}
var _sqPhotoUrl=null;
function handleSqPhoto(input){
  try{
    var f=input.files&&input.files[0];if(!f)return;
    var pv=document.getElementById('sqPhotoPreview');
    if(pv){pv.innerHTML='';var im=document.createElement('img');im.src=URL.createObjectURL(f);im.style.cssText='width:100%;max-height:160px;object-fit:cover;border-radius:12px;';pv.appendChild(im);}
    // Compress and upload
    if(window.EtieCloud&&window.EtieCloud.uploadPhoto){
      window.EtieCloud.uploadPhoto(f,'quest').then(function(url){_sqPhotoUrl=url;toast('Photo ready.');}).catch(function(){toast('Photo upload failed.');_sqPhotoUrl=null;});
    }else{
      // Offline: read as data URL
      var r=new FileReader();r.onload=function(e){_sqPhotoUrl=e.target.result;};r.readAsDataURL(f);
    }
  }catch(e){}
}
function clearSqPhoto(){
  try{_sqPhotoUrl=null;var pv=document.getElementById('sqPhotoPreview');if(pv)pv.innerHTML='';var fi=document.getElementById('sqPhotoInput');if(fi)fi.value='';}catch(e){}
}

function saveSidequest(){
  // admin publishes the sidequest of the week (admin UI only; RLS: signed-in writes)
  try{
    var t=((document.getElementById('sqTitle')||{}).value||'').trim().slice(0,80);
    var d=((document.getElementById('sqDesc')||{}).value||'').trim().slice(0,280);
    if(!t){toast('Give the sidequest a title first.');return;}
    if(!(window.EtieCloud&&window.EtieCloud.pushSidequest)){toast('Cloud not ready — sign in first.');return;}
    window.EtieCloud.pushSidequest(t,d,_sqPhotoUrl).then(function(ok){
      try{
        var s=document.getElementById('sqStatus');
        if(ok){if(s)s.textContent='Live now: '+t;toast('Sidequest live.');
          try{document.getElementById('sqTitle').value='';document.getElementById('sqDesc').value='';clearSqPhoto();}catch(e){}
          try{renderSidequestHistory();}catch(e){}
          try{refreshWeeklyBanner();}catch(e){}}
        else{if(s)s.textContent='Save failed. Check console (F12).';toast('Could not save sidequest. Check browser console (F12).');}
      }catch(e){}
    });
  }catch(e){toast('Could not save sidequest.');}
}
function renderSidequestHistory(){
  try{
    var box=document.getElementById('sqHistoryList');if(!box)return;
    if(!window.EtieCloud||!window.EtieCloud.fetchAllSidequests){box.innerHTML='<div class="muted small">Cloud not ready.</div>';return;}
    window.EtieCloud.fetchAllSidequests(function(rows){
      try{
        box.innerHTML='';
        if(!rows||!rows.length){box.innerHTML='<div class="muted small">No sidequests yet.</div>';return;}
        rows.forEach(function(q){
          var item=document.createElement('div');item.className='list-item';
          var active=q.is_active?'🟢 Live':'';
          var date=q.created_at?new Date(q.created_at).toLocaleDateString():'';
          var ends=q.ends_at?' · ends '+new Date(q.ends_at).toLocaleDateString():'';
          item.innerHTML='<div style="flex:1;min-width:0;"><strong>'+ (q.title||'Untitled') +'</strong>'
            +'<div class="muted small">'+date+ends+' '+(active?'· '+active:'')+'</div>'
            +(q.description?'<div class="muted small" style="margin-top:2px;">'+q.description.slice(0,80)+'</div>':'')+'</div>'
            +'<button class="secondary" style="padding:4px 8px;font-size:11px;" onclick="deleteSidequestAdmin(\''+q.id+'\')">Delete</button>';
          box.appendChild(item);
        });
      }catch(e){box.innerHTML='<div class="muted small">Error loading history.</div>';}
    });
  }catch(e){}
}
function deleteSidequestAdmin(id){
  try{
    if(!confirm('Delete this sidequest?'))return;
    if(!window.EtieCloud||!window.EtieCloud.deleteSidequest){toast('Cloud not ready.');return;}
    window.EtieCloud.deleteSidequest(id).then(function(ok){
      if(ok){toast('Sidequest deleted.');renderSidequestHistory();refreshWeeklyBanner();}
      else toast('Delete failed.');
    });
  }catch(e){toast('Delete failed.');}
}

function clearSidequestLive(){
  try{
    if(!(window.EtieCloud&&window.EtieCloud.clearSidequest)){toast('Cloud not ready — sign in first.');return;}
    window.EtieCloud.clearSidequest().then(function(ok){
      try{var s=document.getElementById('sqStatus');if(s)s.textContent=ok?'No live sidequest.':'Clear failed.';}catch(e){}
      if(ok){toast('Sidequest cleared.');clearSqPhoto();try{renderSidequestHistory();}catch(e){}try{refreshWeeklyBanner();}catch(e){}}
    });
  }catch(e){}
}
// ===== Memory Card Modal =====
function openMemoryCard(log){
  try{
    var m=document.getElementById('memoryCardModal');
    if(!m)return;
    m.classList.remove('hidden');
    // Dual photo display (for now single photo, split view)
    var dual=document.getElementById('memoryCardDualPhoto');
    if(dual && log.photo_url){
      dual.innerHTML='<img src="'+log.photo_url+'" style="width:100%;height:100%;object-fit:cover;">';
    }
    var title=document.getElementById('memoryCardTitle');
    if(title)title.textContent=log.title||log.location||'Hangout Memory';
    var meta=document.getElementById('memoryCardMeta');
    if(meta){
      var taken=log.taken_at ? new Date(log.taken_at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '';
      var loc=log.location||'';
      var owner=log.nickname||log.owner||'';
      meta.textContent=(taken||'')+(loc?' · '+loc:'')+(owner?' · by '+owner:'');
    }
    var cos=document.getElementById('memoryCardCosigners');
    if(cos && log.cosigners && log.cosigners.length){
      cos.textContent='Co-signed by: '+log.cosigners.map(function(c){return c.nick||c;}).join(', ');
    }
    var quest=document.getElementById('memoryCardQuest');
    var qtitle=document.getElementById('memoryCardQuestTitle');
    var qbadge=document.getElementById('memoryCardQuestBadge');
    if(log.questCompleted && log.questTitle){
      if(quest)quest.style.display='block';
      if(qtitle)qtitle.textContent=log.questTitle;
      if(qbadge){qbadge.textContent='⚡ Quest Completed';qbadge.style.display='inline-block';}
    }else{
      if(quest)quest.style.display='none';
      if(qbadge)qbadge.style.display='none';
    }
    var cosigners=document.getElementById('memoryCardCosigners');
    if(cosigners && log.cosigners && log.cosigners.length){
      cosigners.textContent='Co-signed by: '+log.cosigners.map(function(c){return c.nick||c;}).join(', ');
      cosigners.style.display='block';
    }else if(cosigners){
      cosigners.style.display='none';
    }
  }catch(e){}
}
function closeMemoryCard(){
  try{var m=document.getElementById('memoryCardModal');if(m)m.classList.add('hidden');}catch(e){}
}
function acceptCuratedQuest(){
  try{
    var p=findPin(_chatPinId);
    if(!p){toast('Open a hook\'s chat first, then accept a quest.');return;}
    var qw=null;try{qw=window._weeklyQuest;}catch(e){}
    if(!qw||!qw.title){toast('No live sidequest right now.');return;}
    p.quest={title:qw.title,setBy:'Side Quest',setAt:Date.now(),completed:false};
    storePin(p);
    closeQuestDrawer();
    renderQuestBanner(p);
    // Pin quest banner to chat
    pinQuestToChat(p);
    toast('Quest accepted: '+qw.title);
  }catch(e){toast('Could not accept quest.');}
}
function openCustomQuestInput(){
  try{
    document.getElementById('questWeekCard').style.display='none';
    document.getElementById('customQuestInput').classList.remove('hidden');
    var inp=document.getElementById('customQuestTitle');
    if(inp){inp.value=''; inp.focus();}
  }catch(e){}
}
function closeCustomQuestInput(){
  try{
    document.getElementById('customQuestInput').classList.add('hidden');
    document.getElementById('questWeekCard').style.display='block';
  }catch(e){}
}
function acceptCustomQuest(){
  try{
    var inp=document.getElementById('customQuestTitle');
    var title=inp?inp.value.trim():'';
    if(!title){toast('Enter a quest title.');return;}
    if(title.length>60){toast('Max 60 characters.');return;}
    var p=findPin(_chatPinId);
    if(!p){toast('Open a hook\'s chat first, then propose a quest.');return;}
    p.quest={title:title,setBy:hookNick(),setAt:Date.now(),completed:false};
    storePin(p);
    closeQuestDrawer();
    renderQuestBanner(p);
    pinQuestToChat(p);
    toast('Sidequest proposed: '+title);
  }catch(e){toast('Could not set quest.');}
}
function pinQuestToChat(p){
  // retired: the top quest banner card is the single quest surface now.
  // (Previously this injected a second, near-identical banner as a chat message.)
  try{}catch(e){}
}
function renderQuestBanner(p){
  try{
    var banner=document.getElementById('questBanner');
    if(!banner)return;
    var q=p?.quest;
    var actionBtn=banner.querySelector('.quest-action');
    var completeBtn=banner.querySelector('.quest-complete');
    if(!q){
      // no hook quest: surface the live weekly sidequest instead, with Accept
      var wq=null;
      try{wq=window._weeklyQuest;}catch(e){}
      if(!wq||!wq.title){banner.classList.add('hidden');return;}
      banner.classList.remove('hidden');
      banner.classList.add('quest-weekly');
      var titleEl=banner.querySelector('.quest-title');
      var subEl=banner.querySelector('.quest-sub');
      if(titleEl)titleEl.textContent='⚡ '+wq.title;
      if(subEl)subEl.textContent='Sidequest of the week · tap Accept to play it on this hook';
      if(actionBtn){actionBtn.style.display='inline-flex';actionBtn.textContent='Accept';actionBtn.onclick=function(){acceptCuratedQuest();};}
      if(completeBtn)completeBtn.style.display='none';
      return;
    }
    banner.classList.remove('quest-weekly');
    banner.classList.remove('hidden');
    var titleEl=banner.querySelector('.quest-title');
    var subEl=banner.querySelector('.quest-sub');
    var actionBtn=banner.querySelector('.quest-action');
    var completeBtn=banner.querySelector('.quest-complete');
    if(titleEl)titleEl.textContent=q.title;
    if(subEl)subEl.textContent='Set by '+q.setBy+' · '+fmtWhen(q.setAt);
    if(actionBtn){actionBtn.style.display=q.completed?'none':'inline-flex';actionBtn.textContent='✍️ Set Custom Quest';actionBtn.onclick=function(){openSetQuestModal();};}
    if(completeBtn)completeBtn.style.display=q.completed?'none':'inline-flex';
  }catch(e){}
}
function openQuestCamera(){
  try{
    var p=findPin(_chatPinId);if(!p||!p.quest||p.quest.completed){toast('No active quest.');return;}
    _questPinId=p.id;
    _questStep=1;
    _questPhotos=[null,null];
    _questFacing='environment';
    var stepEl=document.getElementById('questCamStep');
    var labelEl=document.getElementById('questCamLabel');
    var guidanceEl=document.getElementById('questCamGuidance');
    var hintEl=document.getElementById('questCamHint');
    var video=document.getElementById('questVideo');
    var canvas=document.getElementById('questCanvas');
    var captured=document.getElementById('questCaptured');
    var capturedImg=document.getElementById('questCapturedImg');
    var overlay=document.getElementById('questCamOverlay');
    var retakeBtn=document.getElementById('questRetakeBtn');
    var nextBtn=document.getElementById('questNextBtn');
    if(stepEl)stepEl.textContent='1';
    if(labelEl)labelEl.textContent='Step 1: Group/Environment (rear camera)';
    if(guidanceEl)guidanceEl.textContent='📷 Frame the group & surroundings';
    if(hintEl)hintEl.textContent='Tap the screen or press Capture';
    if(video){video.style.display='none'; video.srcObject=null;}
    if(canvas){canvas.style.display='none';}
    if(captured){captured.style.display='none';}
    if(overlay){overlay.style.display='flex';}
    if(retakeBtn){retakeBtn.classList.remove('show');}
    if(nextBtn){nextBtn.textContent='Capture'; nextBtn.disabled=false;}
    startQuestCamera();
    var o=document.getElementById('questCameraModal');if(o)o.classList.remove('hidden');
  }catch(e){toast('Could not open camera.');}
}
function startQuestCamera(){
  try{
    var video=document.getElementById('questVideo');
    if(!video) return;
    var constraints={video:{facingMode:{exact:_questFacing}},audio:false};
    navigator.mediaDevices.getUserMedia(constraints).then(function(stream){
      _questStream=stream;
      video.srcObject=stream;
      video.style.display='block';
      video.onloadedmetadata=function(){video.play();};
    }).catch(function(err){
      console.warn('Camera error:',err);
      toast('Camera access denied or unavailable.');
    });
  }catch(e){}
}
function stopQuestCamera(){
  try{if(_questStream){_questStream.getTracks().forEach(function(t){t.stop();});_questStream=null;}}catch(e){}
}
function captureQuestPhoto(){
  try{
    var video=document.getElementById('questVideo');
    var canvas=document.getElementById('questCanvas');
    var captured=document.getElementById('questCaptured');
    var capturedImg=document.getElementById('questCapturedImg');
    var overlay=document.getElementById('questCamOverlay');
    var retakeBtn=document.getElementById('questRetakeBtn');
    var nextBtn=document.getElementById('questNextBtn');
    if(!video||!canvas)return;
    var ctx=canvas.getContext('2d');
    canvas.width=video.videoWidth;
    canvas.height=video.videoHeight;
    ctx.drawImage(video,0,0,canvas.width,canvas.height);
    _questPhotos[_questStep-1]=canvas.toDataURL('image/jpeg',0.85);
    video.style.display='none';
    canvas.style.display='none';
    if(captured && capturedImg){
      capturedImg.src=_questPhotos[_questStep-1];
      captured.style.display='flex';
    }
    if(overlay)overlay.style.display='none';
    if(retakeBtn)retakeBtn.classList.add('show');
    if(nextBtn){
      if(_questStep===1){
        nextBtn.textContent='Next: Selfie';
      }else{
        nextBtn.textContent='Finish & Save';
      }
    }
  }catch(e){}
}
function retakeQuestPhoto(){
  try{
    var video=document.getElementById('questVideo');
    var canvas=document.getElementById('questCanvas');
    var captured=document.getElementById('questCaptured');
    var overlay=document.getElementById('questCamOverlay');
    var retakeBtn=document.getElementById('questRetakeBtn');
    var nextBtn=document.getElementById('questNextBtn');
    _questPhotos[_questStep-1]=null;
    if(video){video.style.display='block';}
    if(canvas){canvas.style.display='none';}
    if(captured){captured.style.display='none';}
    if(overlay){overlay.style.display='flex';}
    if(retakeBtn)retakeBtn.classList.remove('show');
    if(nextBtn){nextBtn.textContent='Capture'; nextBtn.disabled=false;}
  }catch(e){}
}
function nextQuestPhotoStep(){
  try{
    if(!_questPhotos[_questStep-1]){
      captureQuestPhoto();
      return;
    }
    if(_questStep===1){
      _questStep=2;
      _questFacing='user';
      var stepEl=document.getElementById('questCamStep');
      var labelEl=document.getElementById('questCamLabel');
      var guidanceEl=document.getElementById('questCamGuidance');
      var hintEl=document.getElementById('questCamHint');
      if(stepEl)stepEl.textContent='2';
      if(labelEl)labelEl.textContent='Step 2: Selfie (front camera)';
      if(guidanceEl)guidanceEl.textContent='🤳 Quick selfie!';
      if(hintEl)hintEl.textContent='Tap the screen or press Capture';
      stopQuestCamera();
      setTimeout(startQuestCamera,300);
      var retakeBtn=document.getElementById('questRetakeBtn');
      var nextBtn=document.getElementById('questNextBtn');
      if(retakeBtn)retakeBtn.classList.remove('show');
      if(nextBtn){nextBtn.textContent='Capture'; nextBtn.disabled=false;}
    }else{
      // Both photos captured, stitch and upload
      finishQuestSnap();
    }
  }catch(e){}
}
function finishQuestSnap(){
  try{
    stopQuestCamera();
    var p=findPin(_questPinId);if(!p||!p.quest)return;
    if(!_questPhotos[0] || !_questPhotos[1]){toast('Both photos required.');return;}
    // Stitch side-by-side
    var canvas=document.createElement('canvas');
    var ctx=canvas.getContext('2d');
    var img1=new Image();
    var img2=new Image();
    img1.onload=function(){
      img2.onload=function(){
        var h=Math.max(img1.height,img2.height);
        canvas.width=img1.width+img2.width;
        canvas.height=h;
        ctx.drawImage(img1,0,0,img1.width,h);
        ctx.drawImage(img2,img1.width,0,img2.width,h);
        var dataUrl=canvas.toDataURL('image/jpeg',0.85);
        uploadQuestResult(p, dataUrl);
      };
      img2.src=_questPhotos[1];
    };
    img1.src=_questPhotos[0];
    closeQuestCamera();
  }catch(e){toast('Failed to stitch photos.');}
}
function uploadQuestResult(p, dataUrl){
  try{
    var me=hookNick();
    var file=dataURLtoFile(dataUrl,'quest.jpg');
    if(!file){toast('Failed to prepare image.');return;}
    var btn=document.getElementById('questNextBtn');
    if(btn){btn.disabled=true;btn.textContent='Uploading…';}
    var act=p.quest?.title||'Quest';
    var taken=Date.now();
    var w=pinWindow(p);
    var ok=taken>=w.start-5*60*1000&&taken<=w.end+2*3600*1000;
    var pid=p.cloudId||p.id;
    var restore=function(){if(btn){btn.disabled=false;btn.textContent='Finish & Save';}};
    window.EtieCloud.uploadPhoto(file,'quest').then(function(url){
      if(!url){restore();fileToDataURL(file,function(du){queueLog(pid,act,taken,me,du);toast('Upload failed — queued.');updateOutboxNote();});return;}
      var logEntry={
        hookId:pid,nick:me,photoUrl:url,activity:act,takenAt:new Date(taken).toISOString(),
        verified:ok,questTitle:p.quest.title,questCompleted:true
      };
      window.EtieCloud.pushHangoutLog(logEntry).then(function(saved){
        if(ok&&saved)bumpPassion(act);
        // Mark quest completed
        p.quest.completed=true;p.quest.completedAt=Date.now();p.quest.completedBy=me;
        storePin(p);
        renderQuestBanner(p);
        toast('🏆 Quest completed! ⚡ Quest Completed: '+p.quest.title);
        renderPinLogs(p.id);
      });
    }).catch(function(){
      restore();
      fileToDataURL(file,function(du){queueLog(pid,act,taken,me,du);toast('Upload failed — queued.');updateOutboxNote();});
    });
  }catch(e){toast('Upload failed.');}
}
function closeQuestCamera(){
  try{stopQuestCamera();_questPinId=null;_questStep=1;_questPhotos=[null,null];_questFacing='environment';
  var o=document.getElementById('questCameraModal');if(o)o.classList.add('hidden');}catch(e){}
}
function dataURLtoFile(du,name){
  try{
    var arr=du.split(','),mime=(arr[0].match(/:(.*?);/)||[])[1]||'image/jpeg';
    var bstr=atob(arr[1]),n=bstr.length,u8=new Uint8Array(n);
    for(var i=0;i<n;i++)u8[i]=bstr.charCodeAt(i);
    return new File([u8],name||'img.jpg',{type:mime});
  }catch(e){return null;}
}
function confirmHandshake(){
  try{
    if(!_handshakeLogId){toast('No handshake pending.');return;}
    var note=document.getElementById('handshakeNoteInput');
    var text=note?note.value.trim():'';
    if(!text){toast('Handshake note is required.');return;}
    if(text.length>140){toast('Note too long (max 140 chars).');return;}
    var me=hookNick();
    var now=new Date().toISOString();
    window.EtieCloud.updateHangoutLog(_handshakeLogId,{
      status:'confirmed',
      handshake_note:text,
      confirmed_at:now
    }).then(function(ok){
      if(ok){
        // Publish to both profiles' activity diaries
        publishToActivityDiary(_handshakeLogId, text, me);
        toast('🤝 Handshake confirmed — memory published to both diaries!');
        closeHandshakeModal();
        // Refresh any relevant views
        try{if(typeof renderProfile==='function')renderProfile();}catch(e){}
        try{if(typeof renderPassport==='function')renderPassport();}catch(e){}
      }else{toast('Failed to confirm.');}
    });
  }catch(e){toast('Error confirming handshake.');}
}
function declineHandshake(){
  try{
    if(!_handshakeLogId){toast('No handshake pending.');return;}
    window.EtieCloud.updateHangoutLog(_handshakeLogId,{
      status:'expired',
      handshake_note:'Declined by tagged user.'
    }).then(function(ok){
      if(ok){toast('Handshake declined — photo stays private to host.');closeHandshakeModal();}
      else{toast('Failed to decline.');}
    });
  }catch(e){toast('Error declining handshake.');}
}
function publishToActivityDiary(logId, handshakeNote, guestNick){
  try{
    // Fetch the log to get full details
    window.EtieCloud.fetchHookLogs(logId, function(logs){
      // Actually we need to fetch by log ID - let's use a different approach
      // For now, store in local state for both users
      var logEntry={
        logId:logId,
        handshakeNote:handshakeNote,
        guestNick:guestNick,
        timestamp:Date.now()
      };
      // Store in traveller profile
      if(typeof ETIE!=='undefined' && ETIE.traveller){
        ETIE.traveller.activityDiary=ETIE.traveller.activityDiary||[];
        ETIE.traveller.activityDiary.unshift(logEntry);
        if(ETIE.traveller.activityDiary.length>50) ETIE.traveller.activityDiary=ETIE.traveller.activityDiary.slice(0,50);
      }
      if(typeof ETIE!=='undefined' && ETIE.local){
        ETIE.local.activityDiary=ETIE.local.activityDiary||[];
        ETIE.local.activityDiary.unshift(logEntry);
        if(ETIE.local.activityDiary.length>50) ETIE.local.activityDiary=ETIE.local.activityDiary.slice(0,50);
      }
      saveState();
    });
  }catch(e){}
}
function bumpPassion(act){
  try{
    if(!act)return;
    ETIE.traveller.activityStats=ETIE.traveller.activityStats||{};
    ETIE.traveller.activityStats[act]=(ETIE.traveller.activityStats[act]||0)+1;
    saveState();renderPassions();
  }catch(e){}
}
function passionEmoji(tag){
  var m={'Salsa':'💃','Football':'⚽','Coffee':'☕'};
  if(m[tag])return m[tag];
  try{return mapCatEmoji(tag);}catch(e){return '⚡';}
}
function renderPassions(){
  try{
    var box=document.getElementById('donePassions');if(!box)return;
    box.innerHTML='';
    var st={};try{st=ETIE.traveller.activityStats||{};}catch(e){}
    var keys=Object.keys(st).filter(function(k){return st[k]>0;}).sort(function(a,b){return st[b]-st[a];});
    if(!keys.length){var e=document.createElement('span');e.className='muted small';e.textContent='No verified logs yet — log a hangout photo to earn badges.';box.appendChild(e);return;}
    keys.forEach(function(k){var s=document.createElement('span');s.className='chip active';s.textContent=passionEmoji(k)+' '+k+' Regular · '+st[k]+' Verified Log'+(st[k]===1?'':'s');box.appendChild(s);});
  }catch(e){}
}
function renderPinLogs(pinId){
  try{
    var p=findPin(pinId);if(!p)return;
    var box=document.getElementById('pinLogs');if(!box)return;
    box.innerHTML='';box.style.display='none';
    var w=pinWindow(p);
    var wt=document.getElementById('pinWindow');
    if(wt){wt.textContent=fmtWhen(w.start)+'–'+fmtWhen(w.end);try{var tz=Intl.DateTimeFormat().resolvedOptions().timeZone;if(tz&&tz!=='Asia/Hong_Kong')wt.textContent+=' '+tz;}catch(e){}wt.style.display='';}
    if(!window.EtieCloud||!window.EtieCloud.fetchHookLogs)return;
    window.EtieCloud.fetchHookLogs(p.cloudId||p.id,function(rows){
      try{
        var verified=(rows||[]).filter(function(r){return r&&r.is_live_verified;});
        if(!verified.length)return;
        verified.slice(0,3).forEach(function(r){
          var d=document.createElement('div');d.className='live-badge';
          d.style.position='relative';
          var ts='';try{ts=new Date(r.taken_at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});}catch(e){}
          d.textContent='⚡ Verified Live Log · '+ts;
          if(r.questCompleted && r.questTitle){
            var qb=document.createElement('span');qb.className='quest-badge';
            qb.textContent='⚡ Quest Completed: '+r.questTitle;
            qb.style.marginLeft='8px';
            d.appendChild(qb);
          }
          box.appendChild(d);
        });
        box.style.display='';
      }catch(e){}
    });
  }catch(e){}
}
function sendHookMessage(){
  try{
    var inp=document.getElementById('chatMsgInput');if(!inp)return;
    var text=(inp.value||'').trim();if(!text)return;
    var p=findPin(_chatPinId);if(!p){toast('Hook not found.');return;}
    var role='traveller';try{role=(ETIE.activeRole==='local')?'local':'traveller';}catch(e){}
    var msg={id:('loc-'+Date.now()+'-'+Math.floor(Math.random()*1e6)),nick:hookNick(),role:role,text:text,ts:Date.now()};
    try{
      var key=String(p.cloudId||p.id);
      addChatRow(key,{id:msg.id,nick:msg.nick,role:msg.role,text:msg.text,ts:msg.ts});
    }catch(e){}
    inp.value='';renderHookChat();
    try{if(window.EtieCloud&&window.EtieCloud.pushHookMessage)window.EtieCloud.pushHookMessage(p,msg);}catch(e){}
  }catch(e){}
}
document.addEventListener('DOMContentLoaded',function(){
  restoreAll();
  try{ updateAuthHeader(); renderHeaderProfile(); }catch(e){}
  try{ initHKMap(); renderMapFilter(); renderMapPins(); }catch(e){}
  try{ if(typeof refreshWeeklyBanner==='function')refreshWeeklyBanner(); }catch(e){}
  // belt-and-braces: re-render once late so slow tiles/session can't leave an empty map
  try{setTimeout(function(){try{initHKMap();renderMapPins();}catch(e){}},2500);}catch(e){}
  try{ renderDerivedBadge(); locateUser(); }catch(e){}
  try{ refreshGate(); }catch(e){}
  try{ processPhotoOutbox(); }catch(e){}
  // Check for wrap-up card (ended hangouts needing questions)
  try{setTimeout(function(){checkWrapupCard();},3000);}catch(e){}
  try{ window.addEventListener('online',function(){try{processPhotoOutbox();}catch(e){}}); }catch(e){}
  document.addEventListener('keydown',function(e){if(e.key==='Escape'){try{closeQuestDrawer();}catch(e2){}try{closeAdmin();}catch(e3){}try{closeAvatarMenu();}catch(e4){}try{closeChatDrawer();}catch(e5){}try{closePinDetail();}catch(e6){}try{closeGroupModal();}catch(e7){}try{closeDropHook();}catch(e8){}try{closeLogSheet();}catch(e9){}try{closeMemoryCard();}catch(e10){}try{closeSettingsModal();}catch(e11){}try{closePinMemoryPicker();}catch(e12){}try{closeChallengeThread();}catch(e13){}}});
  document.addEventListener('click',function(e){try{var d=document.getElementById('avatarDropdown');var btn=document.getElementById('headerProfile');if(d&&!d.classList.contains('hidden')&&e.target!==btn&&!d.contains(e.target)&&e.target!==btn)closeAvatarMenu();}catch(err){}});
  // re-sync header whenever the tab regains focus (session may have landed elsewhere)
  try{
    document.addEventListener('visibilitychange',function(){if(!document.hidden){try{updateAuthHeader();renderHeaderProfile();}catch(e){}try{if(window.EtieCloud&&window.EtieCloud.pullPins)window.EtieCloud.pullPins();}catch(e){}try{if(typeof refreshWeeklyBanner==='function')refreshWeeklyBanner();}catch(e){}}});
    window.addEventListener('focus',function(){try{updateAuthHeader();renderHeaderProfile();}catch(e){}try{if(window.EtieCloud&&window.EtieCloud.pullPins)window.EtieCloud.pullPins();}catch(e){}try{if(typeof refreshWeeklyBanner==='function')refreshWeeklyBanner();}catch(e){}});
  }catch(e){}
  // Subscribe to reviews/reports when cloud is on
  setTimeout(function(){
    if(window.EtieCloud && window.EtieCloud.subscribeReviews) window.EtieCloud.subscribeReviews();
    if(window.EtieCloud && window.EtieCloud.subscribeReports) window.EtieCloud.subscribeReports();
  }, 2000);
  // Periodic lifecycle sweep (every 60s) to auto-archive vanished pins
  setInterval(function(){try{if(sweepExpiredPins())renderMapPins();}catch(e){}}, 60000);
});

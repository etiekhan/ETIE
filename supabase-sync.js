// Etie Phase 2 — Full Supabase sync (cloud-first, local fallback)
// Tables: etie_profiles, etie_requests, etie_messages, etie_meetups, etie_reviews, etie_reports
// Storage: etie-photos bucket
// Realtime: all shared tables
// Auto-tier promotion on review/meetup completion
(function(){
  var client=null, session=null, pushTimer=null, profileTimer=null, sharedSyncTimer=null, realtimeChannel=null, lastProfileSig=null;
  var reviewChannel=null, reportChannel=null, profileLiveChannel=null;

  function keys(){return {url:(window.ETIE_SUPABASE_URL||'').trim(), key:(window.ETIE_SUPABASE_ANON_KEY||'').trim()};}
  function table(){return window.ETIE_CLOUD_TABLE||'etie_states';}
  function profTable(){return window.ETIE_CLOUD_PROFILES_TABLE||'etie_profiles';}
  function reqTable(){return window.ETIE_CLOUD_REQUESTS_TABLE||'etie_requests';}
  function msgTable(){return window.ETIE_CLOUD_MESSAGES_TABLE||'etie_messages';}
  function meetTable(){return window.ETIE_CLOUD_MEETUPS_TABLE||'etie_meetups';}
  function revTable(){return window.ETIE_CLOUD_REVIEWS_TABLE||'etie_reviews';}
  function repTable(){return window.ETIE_CLOUD_REPORTS_TABLE||'etie_reports';}
  function badge(){return document.getElementById('cloudStatus');}
  function paint(status, text){
    var b=badge();if(!b)return;
    b.textContent=text||('Cloud: '+status);
    b.dataset.cloud=status;
    try{b.style.display='';}catch(e){}
  }
  function status(){
    var k=keys();
    if(!k.url||!k.key)return 'off';
    if(!window.supabase||!window.supabase.createClient)return 'offline-no-cdn';
    if(!client)return 'offline';
    return session?'on':'offline-no-login';
  }
  function isSharedOn(){
    if(!client||!session)return false;
    return true;
  }

  function init(){
    try{
      var k=keys();
      if(!k.url||!k.key){paint('off','Cloud: offline demo');return;}
      if(!window.supabase||!window.supabase.createClient){paint('offline','Cloud: offline (CDN blocked)');return;}
      client=window.supabase.createClient(k.url,k.key,{auth:{detectSessionInUrl:false}});
      try{handleAuthCallback();}catch(e){}
      try{pullPins();subscribePins();}catch(e){}
      client.auth.getSession().then(function(r){
        session=r&&r.data&&r.data.session?r.data.session:null;
        // header FIRST — sync calls below must never block it
        try{ if(typeof updateAdminVisibility==='function')updateAdminVisibility(); }catch(e){}
        try{ if(typeof updateAuthHeader==='function')updateAuthHeader(); if(typeof renderHeaderProfile==='function')renderHeaderProfile(); }catch(e){}
        if(session){
          paint('on','Cloud: on');
          try{pull();}catch(e){}
          setTimeout(function(){try{pullShared();}catch(e){}},200);
          setTimeout(function(){try{subscribeShared();}catch(e){}},300);
          setTimeout(function(){try{subscribeLiveProfiles();}catch(e){}},400);
          setTimeout(function(){try{syncProfile();}catch(e){}},500);
          setTimeout(function(){try{pullPins();}catch(e){}},600);
          setTimeout(function(){try{if(typeof retryLocalPins==='function')retryLocalPins();}catch(e){}},700);
          setTimeout(function(){try{fetchOwnProfile();}catch(e){}},800);
        }
        else{paint('offline','Cloud: offline — sign in');try{if(typeof refreshGate==='function')refreshGate();}catch(e){}}
        // safety net: session can land a beat after first paint — re-sync header once settled
        setTimeout(function(){try{ if(typeof updateAuthHeader==='function')updateAuthHeader(); if(typeof renderHeaderProfile==='function')renderHeaderProfile(); }catch(e){}},800);
      }).catch(function(){paint('offline','Cloud: offline');});
      client.auth.onAuthStateChange(function(ev,s){
        session=s;
        try{ if(realtimeChannel){ client.removeChannel(realtimeChannel); realtimeChannel=null; } }catch(e){}
        try{ if(reviewChannel){ client.removeChannel(reviewChannel); reviewChannel=null; } }catch(e){}
        try{ if(reportChannel){ client.removeChannel(reportChannel); reportChannel=null; } }catch(e){}
        try{ if(profileLiveChannel){ client.removeChannel(profileLiveChannel); profileLiveChannel=null; } }catch(e){}
        // header FIRST — sync calls below must never block it
        try{ if(typeof updateAdminVisibility==='function')updateAdminVisibility(); }catch(e){}
        try{ if(typeof updateAuthHeader==='function')updateAuthHeader(); if(typeof renderHeaderProfile==='function')renderHeaderProfile(); }catch(e){}
        if(s){
          paint('on','Cloud: on');
          try{pull();}catch(e){}
          setTimeout(function(){try{pullShared();}catch(e){}},200);
          setTimeout(function(){try{subscribeShared();}catch(e){}},300);
          setTimeout(function(){try{subscribeLiveProfiles();}catch(e){}},400);
          setTimeout(function(){try{syncProfile();}catch(e){}},500);
          setTimeout(function(){try{pullPins();subscribePins();}catch(e){}},600);
          setTimeout(function(){try{if(typeof retryLocalPins==='function')retryLocalPins();}catch(e){}},700);
          setTimeout(function(){try{fetchOwnProfile();}catch(e){}},800);
        }
        else{paint('offline','Cloud: offline — sign in');try{if(typeof refreshGate==='function')refreshGate();}catch(e){}}
        setTimeout(function(){try{ if(typeof updateAuthHeader==='function')updateAuthHeader(); if(typeof renderHeaderProfile==='function')renderHeaderProfile(); }catch(e){}},800);
      });
    }catch(e){paint('offline','Cloud: offline');}
  }
  function signInWithGoogle(){
    try{
      if(!client){toast('Add Supabase keys first (supabase-config.js).');return;}
      var redirect=window.location.origin + window.location.pathname;
      client.auth.signInWithOAuth({provider:'google',options:{redirectTo:redirect}}).then(function(r){
        if(r&&r.error){toast('Google sign-in error: '+r.error.message);return;}
        // browser now redirects to Google; callback lands back here (?code=) and handleAuthCallback finishes it
      }).catch(function(err){toast('Google sign-in failed: '+((err&&err.message)||'try again'));});
    }catch(e){toast('Google sign-in unavailable.');}
  }
  function handleAuthCallback(){
    // Auth callback (?code=… or #access_token=…): exchange explicitly so failures are visible, not silent.
    var q;
    try{q=new URLSearchParams(window.location.search);}catch(e){return;}
    var err=q.get('error'), errDesc=q.get('error_description'), code=q.get('code');
    function cleanUrl(){
      try{
        ['code','error','error_code','error_description'].forEach(function(k){q.delete(k);});
        var rest=q.toString();
        var clean=window.location.pathname+(rest?('?'+rest):'')+window.location.hash;
        window.history.replaceState(null,'',clean);
      }catch(e){}
    }
    if(err){
      cleanUrl();
      toast('Link failed: '+((errDesc||err).replace(/\+/g,' '))+'. Request a fresh link below.');
      return;
    }
    // OAuth implicit callback (#access_token=…&refresh_token=…): set session explicitly
    try{
      var h=window.location.hash||'';
      if(h.indexOf('access_token=')!==-1){
        var hp=new URLSearchParams(h.replace(/^#/,''));
        var at=hp.get('access_token'), rt=hp.get('refresh_token');
        var herr=hp.get('error')||hp.get('error_code'), herrDesc=hp.get('error_description');
        try{window.history.replaceState(null,'',window.location.pathname+window.location.search);}catch(e){}
        if(herr){toast('Google sign-in failed: '+((herrDesc||herr).replace(/\+/g,' ')));return;}
        if(at){
          toast('Finishing sign-in…');
          client.auth.setSession({access_token:at,refresh_token:rt||''}).then(function(r2){
            if(r2&&r2.error){toast('Google sign-in failed: '+r2.error.message);return;}
            toast('Signed in with Google — welcome back.');
          }).catch(function(e3){toast('Google sign-in failed: '+((e3&&e3.message)||'try again'));});
          return;
        }
      }
    }catch(e){}
    if(!code)return;
    toast('Finishing sign-in…');
    client.auth.exchangeCodeForSession(code).then(function(r){
      cleanUrl();
      if(r&&r.error){toast('Link rejected: '+r.error.message+'. Open the newest link in the same browser.');return;}
      toast('Signed in — welcome back.');
    }).catch(function(e2){
      cleanUrl();
      toast('Link rejected: '+((e2&&e2.message)||'browser mismatch — open the link where you requested it'));
    });
  }
  function signOut(){
    try{ if(!confirm('Are you sure you want to sign out?')) return; }catch(e){ return; }
    try{if(client)try{ client.removeChannel(realtimeChannel); client.removeChannel(reviewChannel); client.removeChannel(reportChannel); client.removeChannel(profileLiveChannel); if(pinChannel)client.removeChannel(pinChannel); }catch(e){};realtimeChannel=reviewChannel=reportChannel=profileLiveChannel=pinChannel=null; try{for(var hk in hookChatChannels){try{client.removeChannel(hookChatChannels[hk]);}catch(e){}} hookChatChannels={};}catch(e){} if(client)client.auth.signOut();}catch(e){}
    session=null;window.ETIE_LIVE_LOCALS=[];paint('offline','Cloud: offline — sign in');
    // privacy: clear local profile/trips/chats so next user on a public device sees blank (cloud copy stays for next sign-in)
    try{ localStorage.removeItem('etie-v1'); localStorage.removeItem('etie-v1-user-backup'); localStorage.removeItem('etie-v1-backup'); }catch(e){}
    try{ if(typeof etieDefaults==='function') window.ETIE=etieDefaults(); }catch(e){}
    try{ if(typeof restoreAll==='function') restoreAll(); }catch(e){}
    try{ if(typeof updateAuthHeader==='function')updateAuthHeader(); if(typeof renderHeaderProfile==='function')renderHeaderProfile(); if(typeof updateProfileVisibility==='function')updateProfileVisibility(); }catch(e){}
    // guarantee the gate screen: close everything, back to map, show sign-in wall
    try{ if(typeof closeAllModals==='function')closeAllModals(); }catch(e){}
    try{ if(typeof showScreen==='function')showScreen('map'); }catch(e){}
    try{ if(typeof refreshGate==='function')refreshGate(); }catch(e){}
  }
  // ---- Phase 2: single-user backup (etie_states) ----
  function push(){
    try{
      if(!client||!session)return;
      clearTimeout(pushTimer);
      pushTimer=setTimeout(function(){
        try{
          var payload={user_id:session.user.id, data:(typeof window.ETIE!=='undefined'?window.ETIE:{}), updated_at:new Date().toISOString()};
          client.from(table()).upsert(payload).then(function(r){
            if(r&&r.error)console.warn('Etie cloud push failed',r.error.message);
          });
        }catch(e){console.warn('Etie cloud push skipped',e);}
      },800);
      scheduleProfileSync();
      scheduleSharedPush();
    }catch(e){}
  }
  function pull(){
    try{
      if(!client||!session)return;
      client.from(table()).select('data,updated_at').eq('user_id',session.user.id).maybeSingle().then(function(r){
        if(r&&(r.error||!r.data))return;
        var cloud=r.data&&r.data.data;
        if(!cloud||typeof cloud!=='object')return;
        var hasLocal=false;
        try{
          var cur=(typeof window.ETIE!=='undefined'?window.ETIE:{});
          hasLocal=cur&&(Object.keys(cur.requests||{}).length||Object.keys(cur.messages||{}).length||Object.keys(cur.meetups||{}).length);
        }catch(e){}
        if(hasLocal){
          console.info('Etie cloud row exists; keeping local demo data. Reset demo to adopt cloud.');
          return;
        }
        try { localStorage.setItem('etie-v1-backup', localStorage.getItem('etie-v1')||''); }catch(e){}
        try{
          window.ETIE=Object.assign(window.ETIE||{},cloud);
          saveState();
          if(typeof restoreAll==='function')restoreAll();
          try{if(typeof refreshGate==='function')refreshGate();}catch(e){}
          toast('Cloud data loaded.');
        }catch(e){console.warn('Etie cloud pull skipped',e);}
      });
    }catch(e){}
  }
  // ---- Profile sync ----
  function scheduleProfileSync(){
    if(!isSharedOn())return;
    clearTimeout(profileTimer);
    profileTimer=setTimeout(syncProfile, 5000); // quiet mode: 5s debounce
  }
  function syncProfile(){
    try{
      if(!isSharedOn())return;
      if(typeof window.ETIE==='undefined'||!window.ETIE.local)return;
      var p=window.ETIE.local;
      var travNick=(typeof window.ETIE!=='undefined'&&window.ETIE.traveller&&window.ETIE.traveller.nickname)||'';
      var localNick=p.displayName||'';
      var chosen=localNick || travNick || (window.ETIE.traveller && window.ETIE.traveller.name) || 'Member';
      var base={
        user_id: session.user.id,
        display_name: chosen,
        city: (function(){try{var cs=(typeof homeCities==='function'?homeCities():null)||[];if(cs.length)return cs.join(', ');}catch(e){}return p.city||'Hong Kong';})(),
        age: parseInt(p.age,10)||28,
        interests: p.interests||[],
        personality: p.personality||{},
        offer: p.offer||'',
        offer_tags: p.offerTags||[],
        availability: p.availability||[],
        verification: {identity:true, local:true, methods:p.verificationMethods||[]},
        stats: {travellersMet:18, rating:4.9},
        updated_at: new Date().toISOString()
      };
      var extra={
        nationality: p.nationality || '',
        traveller_nationality: (typeof window.ETIE!=='undefined'&&window.ETIE.traveller&&window.ETIE.traveller.nationality)||'HK',
        district: p.district || 'Central / Soho',
        tier: p.tier || 'Rookie',
        hosted_count: p.hostedCount || 0,
        avg_host_rating: p.avgHostRating || 0,
        references: p.references || [],
        activities: p.activities || [],
        avail_dates: (p.availDates||[]),
        travel_photos: (p.travelPhotos||[]),
        social_vibe: (p.socialVibe!=null?p.socialVibe:1),
        travel_pace: (p.travelPace!=null?p.travelPace:1),
        style_interests: (p.styleInterests||[]),
        personal_hook: ((typeof window.ETIE!=='undefined'&&window.ETIE.traveller&&window.ETIE.traveller.bio)||'').slice(0,140),
        memories: ((typeof window.ETIE!=='undefined'&&window.ETIE.traveller&&window.ETIE.traveller.memories)||[]).slice(0,3),
        role: (function(){try{return ((window.ETIE.activeRole||window.ETIE.derivedRole)==='local')?'local_host':'traveller';}catch(e){return 'traveller';}})(),
        recommended_spots: ((typeof window.ETIE!=='undefined'&&window.ETIE.traveller&&window.ETIE.traveller.spots)||[]).slice(0,3),
        is_onboarded: !!((typeof window.ETIE!=='undefined')&&window.ETIE.onboardingCompleted),
        activity_stats: ((typeof window.ETIE!=='undefined'&&window.ETIE.traveller&&window.ETIE.traveller.activityStats)||{}),
        featured_memories: ((typeof window.ETIE!=='undefined'&&window.ETIE.traveller&&window.ETIE.traveller.featuredMemories)||[]).slice(0,3),
        photo_url: (function(){try{var ph=(typeof window.ETIE!=='undefined'&&window.ETIE.traveller&&window.ETIE.traveller.photo)||'';return (ph.indexOf('http')===0)?ph.slice(0,500):'';}catch(e){return '';}})(),
        show_time_stamps: !!(p.showTimeStamps)
      };
      function tryUpsert(payload){
        return client.from(profTable()).upsert(payload).then(function(r){
          if(r&&r.error){
            var msg=(r.error.message||'').toLowerCase();
            // if column missing (migrate not run), retry with base only
            // PostgREST says either "column X does not exist" or "Could not find the 'X' column ... in the schema cache"
            if(msg.indexOf('column')!==-1 && (msg.indexOf('does not exist')!==-1||msg.indexOf('could not find')!==-1||msg.indexOf('schema cache')!==-1)){
              console.warn('Etie profile sync: extra columns missing, retrying base only', r.error.message);
              return client.from(profTable()).upsert(base).then(function(r2){
                if(r2&&r2.error) console.warn('Etie profile sync (base) failed', r2.error.message);
                else console.info('Etie profile sync OK (base fallback)');
              });
            }
            console.warn('Etie profile sync failed',r.error.message);
          } else console.info('Etie profile sync OK');
        });
      }
      var payload=Object.assign({}, base, extra);
      try{ // quiet mode: skip upsert when nothing changed (updated_at excluded)
        var sig=JSON.stringify(payload,function(k,v){return k==='updated_at'?undefined:v;});
        if(sig===lastProfileSig)return;
        lastProfileSig=sig;
      }catch(e){}
      tryUpsert(payload);
    }catch(e){console.warn('Etie profile sync skipped',e);}
  }
  // ---- Shared requests/messages/meetups ----
  function scheduleSharedPush(){
    if(!isSharedOn())return;
    clearTimeout(sharedSyncTimer);
      sharedSyncTimer=setTimeout(pushSharedRequests, 5000); // quiet mode
  }
  function pushSharedRequest(localMockId){
    try{
      if(!isSharedOn())return Promise.resolve(null);
      if(!localMockId) localMockId=(typeof reqKey==='function'?reqKey():'local-marta');
      var k=localMockId;
      var localReq=(typeof window.ETIE!=='undefined' && window.ETIE.requests && window.ETIE.requests[k])?window.ETIE.requests[k]:null;
      if(!localReq)return Promise.resolve(null);
      return client.from(reqTable()).select('id,traveller_id,status').eq('local_mock_id', k).order('updated_at',{ascending:false}).limit(1).maybeSingle().then(function(found){
        var existing=found&&found.data;
        if(found&&found.error&&found.error.code!=='PGRST116') console.warn('pushSharedRequest lookup failed',found.error.message);
        if(existing&&existing.traveller_id!==session.user.id){
          return client.from(reqTable()).update({
            status: localReq.status,
            message: localReq.message||'',
            local_name: localReq.localName||k,
destination: (typeof window.ETIE!=='undefined' && window.ETIE.trip && window.ETIE.trip.destination)||'Hong Kong',
            dates: (typeof window.ETIE!=='undefined' && window.ETIE.trip && window.ETIE.trip.dates)||'',
            updated_at: new Date().toISOString()
          }).eq('id', existing.id).select('id').maybeSingle().then(function(r){
            if(r&&r.error)console.warn('pushSharedRequest (local update) failed',r.error.message);
            if(r&&r.data&&r.data.id) syncPendingMessages(k, r.data.id);
            return r&&r.data;
          });
        }
        var payload={
          traveller_id: session.user.id,
          local_mock_id: k,
          local_id: null,
          status: localReq.status,
          message: localReq.message||'',
          destination: (typeof window.ETIE!=='undefined' && window.ETIE.trip && window.ETIE.trip.destination)||'Hong Kong',
          dates: (typeof window.ETIE!=='undefined' && window.ETIE.trip && window.ETIE.trip.dates)||'',
          traveller_name: (typeof window.ETIE!=='undefined' && window.ETIE.traveller && (window.ETIE.traveller.nickname||window.ETIE.traveller.name))||'Traveller',
          local_name: localReq.localName||k,
          updated_at: new Date().toISOString()
        };
        return client.from(reqTable()).upsert(payload, {onConflict:'traveller_id,local_mock_id'}).select('id').maybeSingle().then(function(r){
          if(r&&r.error)console.warn('pushSharedRequest failed',r.error.message);
          if(r&&r.data&&r.data.id) syncPendingMessages(k, r.data.id);
          return r&&r.data;
        });
      });
    }catch(e){console.warn('pushSharedRequest skipped',e); return Promise.resolve(null);}
  }
  var _pushSharedBusy=false;
  function pushSharedRequests(){
    try{
      if(_pushSharedBusy)return;
      if(!isSharedOn()||typeof window.ETIE==='undefined'||!window.ETIE.requests)return;
      _pushSharedBusy=true;
      Object.keys(window.ETIE.requests).forEach(function(k){ pushSharedRequest(k); });
      setTimeout(function(){_pushSharedBusy=false;}, 5000);
    }catch(e){_pushSharedBusy=false;}
  }
  function syncPendingMessages(localMockId, requestId){
    try{
      if(!isSharedOn())return;
      var arr=(window.ETIE.messages&&window.ETIE.messages[localMockId])||[];
      if(!arr.length)return;
      client.from(msgTable()).select('id,text,sender_role,created_at').eq('request_id', requestId).then(function(r){
        var existing=(r&&r.data)||[];
        var seen={};
        existing.forEach(function(m){ seen[m.sender_role+':'+m.text]=1; });
        var toInsert=[];
        arr.forEach(function(m){
          var role=m.from==='local'?'local':'traveller';
          var key=role+':'+m.text;
          if(seen[key])return;
          seen[key]=1;
          toInsert.push({request_id:requestId, sender_id: session.user.id, sender_role: role, text: m.text});
        });
        if(!toInsert.length)return;
        client.from(msgTable()).insert(toInsert).then(function(ir){
          if(ir&&ir.error)console.warn('syncPendingMessages insert failed',ir.error.message);
        });
      });
    }catch(e){console.warn('syncPendingMessages skipped',e);}
  }
  function pushSharedMessage(localMockId, text, senderRole){
    try{
      if(!isSharedOn())return;
      var k=localMockId|| (typeof reqKey==='function'?reqKey():'local-marta');
      client.from(reqTable()).select('id').eq('traveller_id', session.user.id).eq('local_mock_id', k).maybeSingle().then(function(r){
        var rid=r&&r.data&&r.data.id;
        if(!rid){
          client.from(reqTable()).select('id').eq('local_mock_id', k).order('updated_at',{ascending:false}).limit(1).maybeSingle().then(function(r2){
            var rid2=r2&&r2.data&&r2.data.id;
            if(rid2) doInsert(rid2); else console.warn('pushSharedMessage: no request_id for',k);
          });
        } else doInsert(rid);
        function doInsert(requestId){
          client.from(msgTable()).insert({request_id: requestId, sender_id: session.user.id, sender_role: senderRole, text: text}).then(function(ir){
            if(ir&&ir.error)console.warn('pushSharedMessage failed',ir.error.message);
          });
        }
      });
    }catch(e){console.warn('pushSharedMessage skipped',e);}
  }
  function pushSharedMeetup(localMockId){
    try{
      if(!isSharedOn()||typeof window.ETIE==='undefined'||!window.ETIE.meetups)return;
      var k=localMockId|| (typeof meetKey==='function'?meetKey():(typeof reqKey==='function'?reqKey():'local-marta'));
      var mu=window.ETIE.meetups[k];
      if(!mu||mu.status==='none')return;
      client.from(reqTable()).select('id').eq('local_mock_id', k).order('updated_at',{ascending:false}).limit(1).maybeSingle().then(function(r){
        var rid=r&&r.data&&r.data.id;
        if(!rid)return;
        var payload={request_id:rid, activity:mu.activity, when_text:mu.when, where_text:mu.where, status:mu.status, with_name:mu.with||''};
        client.from(meetTable()).upsert(payload,{onConflict:'request_id'}).then(function(ir){
          if(ir&&ir.error)console.warn('pushSharedMeetup failed',ir.error.message);
        });
      });
    }catch(e){console.warn('pushSharedMeetup skipped',e);}
  }
  function pullShared(){
    try{
      if(!isSharedOn())return;
      if(_pullSharedBusy)return;
      _pullSharedBusy=true;
      client.from(reqTable()).select('*').order('updated_at',{ascending:false}).limit(50).then(function(r){
        if(r&&r.error){ console.warn('pullShared requests failed',r.error.message); return; }
        var rows=r&&r.data||[];
        if(!rows.length){_pullSharedBusy=false;return;}
        var changed=false;
        rows.forEach(function(row){
          var k=row.local_mock_id;
          var existing=(window.ETIE.requests&&window.ETIE.requests[k])||null;
          var cloudTs=new Date(row.updated_at).getTime();
          var localTs=existing&&existing.updatedAt?existing.updatedAt:0;
          if(!existing || cloudTs > localTs + 1500){
            if(!window.ETIE.requests)window.ETIE.requests={};
            window.ETIE.requests[k]={status: row.status, message: row.message||'', updatedAt: cloudTs, localName: row.local_name||k, travellerName: row.traveller_name||'Traveller', destination: row.destination||'', dates: row.dates||''};
            changed=true;
          }
        });
        if(changed){
          try{ saveState(); }catch(e){}
          try{ if(typeof renderRequests==='function')renderRequests(); if(typeof renderLocalDashboard==='function')renderLocalDashboard(); if(typeof renderMessagesList==='function')renderMessagesList(); if(typeof renderMeetup==='function')renderMeetup(); if(typeof renderTrips==='function')renderTrips(); }catch(e){}
        }
        _pullSharedBusy=false;
        var ids=rows.map(function(x){return x.id;});
        if(ids.length) pullSharedMessages(ids);
        if(ids.length) pullSharedMeetups(ids);
      });
    }catch(e){_pullSharedBusy=false;console.warn('pullShared skipped',e);}
  }
  function pullSharedMessages(requestIds){
    try{
      if(!isSharedOn()||!requestIds.length)return;
      client.from(msgTable()).select('*').in('request_id', requestIds).order('created_at',{ascending:true}).limit(200).then(function(r){
        if(r&&r.error){ console.warn('pullSharedMessages failed',r.error.message); return; }
        var rows=r&&r.data||[];
        if(!rows.length)return;
        client.from(reqTable()).select('id,local_mock_id').in('id', requestIds).then(function(rr){
          var idToKey={};
          (rr&&rr.data||[]).forEach(function(x){ idToKey[x.id]=x.local_mock_id; });
          var changed=false;
          rows.forEach(function(m){
            var k=idToKey[m.request_id];
            if(!k)return;
            if(!window.ETIE.messages)window.ETIE.messages={};
            if(!window.ETIE.messages[k])window.ETIE.messages[k]=[];
            var role=m.sender_role;
            var text=m.text;
            var exists=window.ETIE.messages[k].some(function(x){ return x.text===text && x.from===role; });
            if(exists)return;
            window.ETIE.messages[k].push({from: role, text: text, ts: new Date(m.created_at).getTime()});
            changed=true;
          });
          if(changed){
            Object.keys(window.ETIE.messages).forEach(function(k){ window.ETIE.messages[k].sort(function(a,b){return a.ts-b.ts;}); });
            try{ saveState(); }catch(e){}
            try{ if(typeof renderChat==='function')renderChat(); if(typeof renderMessagesList==='function')renderMessagesList(); }catch(e){}
          }
        });
      });
    }catch(e){}
  }
  function pullSharedMeetups(requestIds){
    try{
      if(!isSharedOn()||!requestIds.length)return;
      client.from(meetTable()).select('*').in('request_id', requestIds).then(function(r){
        if(r&&r.error){ console.warn('pullSharedMeetups failed',r.error.message); return; }
        var rows=r&&r.data||[];
        if(!rows.length)return;
        client.from(reqTable()).select('id,local_mock_id').in('id', requestIds).then(function(rr){
          var idToKey={}; (rr&&rr.data||[]).forEach(function(x){ idToKey[x.id]=x.local_mock_id; });
          var changed=false;
          rows.forEach(function(mu){
            var k=idToKey[mu.request_id];
            if(!k)return;
            if(!window.ETIE.meetups)window.ETIE.meetups={};
            var cur=window.ETIE.meetups[k];
            var cloudStatus=mu.status;
            if(!cur || cur.status!==cloudStatus || cur.activity!==mu.activity){
              window.ETIE.meetups[k]={activity:mu.activity, when:mu.when_text, where:mu.where_text, status:mu.status, with:mu.with_name||k};
              changed=true;
            }
          });
          if(changed){
            try{ saveState(); }catch(e){}
            try{ if(typeof renderMeetup==='function')renderMeetup(); if(typeof renderTrips==='function')renderTrips(); }catch(e){}
          }
        });
      });
    }catch(e){}
  }
  function subscribeShared(){
    try{
      if(!isSharedOn())return;
      if(realtimeChannel) try{ client.removeChannel(realtimeChannel); }catch(e){}
      realtimeChannel=client.channel('etie-8b-live');
      realtimeChannel.on('postgres_changes',{event:'*', schema:'public', table:reqTable()}, function(payload){
        clearTimeout(sharedSyncTimer); sharedSyncTimer=setTimeout(pullShared, 2500); // quiet mode
      }).on('postgres_changes',{event:'*', schema:'public', table:msgTable()}, function(payload){
        clearTimeout(sharedSyncTimer); sharedSyncTimer=setTimeout(function(){ pullShared(); }, 2500);
      }).on('postgres_changes',{event:'*', schema:'public', table:meetTable()}, function(payload){
        clearTimeout(sharedSyncTimer); sharedSyncTimer=setTimeout(function(){ pullShared(); }, 2500);
      }).subscribe(function(status){
        if(status==='SUBSCRIBED') console.info('Etie realtime subscribed');
      });
    }catch(e){console.warn('subscribeShared skipped',e);}
  }
  // ---- Phase 2: Reviews ----
  function pushSharedReview(localMockId, role, reviewData){
    try{
      if(!isSharedOn())return Promise.resolve(null);
      var k=localMockId|| (typeof reqKey==='function'?reqKey():'local-marta');
      return client.from(reqTable()).select('id').eq('local_mock_id', k).order('updated_at',{ascending:false}).limit(1).maybeSingle().then(function(r){
        var rid=r&&r.data&&r.data.id;
        if(!rid)return Promise.resolve(null);
        var payload={request_id: rid};
        if(role==='trav'){
          payload.traveller_id=session.user.id;
          payload.local_id=null;
          payload.trav_rating=reviewData.rating;
          payload.trav_meet_again=reviewData.meetAgain;
          payload.trav_highlights=reviewData.highlights||[];
          payload.trav_private_text=reviewData.privateText||'';
        } else {
          payload.traveller_id=null;
          payload.local_id=session.user.id;
          payload.local_rating=reviewData.rating;
          payload.local_meet_again=reviewData.meetAgain;
          payload.local_highlights=reviewData.highlights||[];
          payload.local_private_text=reviewData.privateText||'';
        }
        return client.from(revTable()).upsert(payload, {onConflict:'request_id'}).then(function(ir){
          if(ir&&ir.error)console.warn('pushSharedReview failed',ir.error.message);
          // trigger auto-tier check
          checkAutoTier(role, reviewData.rating);
          return ir;
        });
      });
    }catch(e){console.warn('pushSharedReview skipped',e); return Promise.resolve(null);}
  }
  function subscribeReviews(){
    try{
      if(!isSharedOn())return;
      if(reviewChannel) try{ client.removeChannel(reviewChannel); }catch(e){}
      reviewChannel=client.channel('etie-reviews-live');
      reviewChannel.on('postgres_changes',{event:'*', schema:'public', table:revTable()}, function(payload){
        clearTimeout(sharedSyncTimer); sharedSyncTimer=setTimeout(pullSharedReviews, 2500); // quiet mode
      }).subscribe(function(status){
        if(status==='SUBSCRIBED') console.info('Etie reviews realtime subscribed');
      });
    }catch(e){console.warn('subscribeReviews skipped',e);}
  }
  function pullSharedReviews(){
    try{
      if(!isSharedOn())return;
      client.from(revTable()).select('*').order('created_at',{ascending:false}).limit(20).then(function(r){
        if(r&&r.error){ console.warn('pullSharedReviews failed',r.error.message); return; }
        var rows=r&&r.data||[];
        var changed=false;
        rows.forEach(function(row){
          // need to find localMockId from request_id
          client.from(reqTable()).select('local_mock_id').eq('id', row.request_id).maybeSingle().then(function(r){
            var k=r&&r.data&&r.data.local_mock_id;
            if(!k)return;
            if(!window.ETIE.reviews)window.ETIE.reviews={};
            window.ETIE.reviews[k]=window.ETIE.reviews[k]||{};
            if(row.trav_rating){
              window.ETIE.reviews[k].trav={rating:row.trav_rating,meetAgain:row.trav_meet_again,highlights:row.trav_highlights,privateText:row.trav_private_text,at:new Date(row.created_at).getTime()};
            }
            if(row.local_rating){
              window.ETIE.reviews[k].local={rating:row.local_rating,meetAgain:row.local_meet_again,highlights:row.local_highlights,privateText:row.local_private_text,at:new Date(row.created_at).getTime()};
            }
            changed=true;
          });
        });
        if(changed){
          try{ saveState(); }catch(e){}
          try{ if(typeof renderMeetup==='function')renderMeetup(); if(typeof renderThanks==='function')renderThanks(); if(typeof renderTrips==='function')renderTrips(); }catch(e){}
        }
      });
    }catch(e){console.warn('pullSharedReviews skipped',e);}
  }
  // ---- Phase 2: Reports ----
  function pushSharedReport(reportData){
    try{
      if(!isSharedOn())return;
      var payload={
        reporter_id: session.user.id,
        reported_id: reportData.reportedId,
        request_id: reportData.requestId,
        category: reportData.category,
        details: reportData.details
      };
      client.from(repTable()).insert(payload).then(function(ir){
        if(ir&&ir.error)console.warn('pushSharedReport failed',ir.error.message);
      });
    }catch(e){console.warn('pushSharedReport skipped',e);}
  }
  function subscribeReports(){
    try{
      if(!isSharedOn())return;
      if(reportChannel) try{ client.removeChannel(reportChannel); }catch(e){}
      reportChannel=client.channel('etie-reports-live');
      reportChannel.on('postgres_changes',{event:'*', schema:'public', table:repTable()}, function(payload){
        // reports are admin-only visible, just log
        console.info('New report:', payload.new);
      }).subscribe(function(status){
        if(status==='SUBSCRIBED') console.info('Etie reports realtime subscribed');
      });
    }catch(e){console.warn('subscribeReports skipped',e);}
  }
  // ---- Live profiles for clean Discover (real users only) ----
  function profileToLocal(row){
    try{
      var hc = (row.hosted_count!=null?row.hosted_count:((row.stats&&row.stats.travellersMet)||0));
      var tier = row.tier || 'Rookie';
      var veteran = (tier==='Host'||tier==='Verified'||hc>=10);
      return {
        id: row.user_id,
        name: row.display_name || 'Guide',
        city: row.city || 'Hong Kong',
        district: row.district || row.city || 'Central / Soho',
        nationality: row.nationality || '',
        age: row.age || 28,
        interests: row.interests || [],
        personality: row.personality || {social:5, spontaneous:5, curious:5},
        offer: row.offer || '',
        offerTags: row.offer_tags || [],
        availability: row.availability || [],
        availDates: row.avail_dates || [],
        stats: row.stats || {rating:4.9, reviews:0, travellersMet:hc},
        tier: tier,
        hostedCount: hc,
        veteran: veteran,
        showTimeStamps: !!row.show_time_stamps
      };
    }catch(e){ return null; }
  }
  function pullLiveProfiles(){
    try{
      if(!client||!session) return;
      client.from(profTable()).select('*').order('updated_at',{ascending:false}).limit(50).then(function(r){
        if(r&&r.error){ console.warn('pullLiveProfiles failed', r.error.message); return; }
        var rows=r&&r.data||[];
        // drop legacy kan_win demo row (old Kevin account) — never match it
        rows=rows.filter(function(x){ var n=((x&&x.display_name)||'').toLowerCase().trim(); return n!=='kan_win'&&n!=='kan win'&&n!=='kanwin'; });
        window.ETIE_LIVE_LOCALS = rows.map(profileToLocal).filter(Boolean);
        try{ if(typeof renderMatches==='function') renderMatches(); if(typeof renderLocalDashboard==='function') renderLocalDashboard(); if(typeof renderMapPins==='function') renderMapPins(); }catch(e){}
      });
    }catch(e){ console.warn('pullLiveProfiles skipped', e); }
  }
  function subscribeLiveProfiles(){
    try{
      if(!isSharedOn()) return;
      if(profileLiveChannel) try{ client.removeChannel(profileLiveChannel); }catch(e){}
      profileLiveChannel=client.channel('etie-profiles-live');
      profileLiveChannel.on('postgres_changes',{event:'*', schema:'public', table:profTable()}, function(){ setTimeout(pullLiveProfiles, 2000); }).subscribe(function(s){ if(s==='SUBSCRIBED') console.info('Etie live profiles subscribed'); }); // quiet mode
      pullLiveProfiles();
    }catch(e){ console.warn('subscribeLiveProfiles skipped', e); }
  }
  // ---- Auto-tier promotion ----
  function checkAutoTier(role, rating){
    try{
      if(!isSharedOn()||typeof window.ETIE==='undefined')return;
      var p = role==='trav' ? window.ETIE.traveller : window.ETIE.local;
      var completed = role==='trav' ? (p.completedTrips||0)+1 : (p.hostedCount||0)+1;
      var avgRating = role==='trav' ? (p.avgRatingReceived||0) : (p.avgHostRating||0);
      var newAvg = avgRating===0 ? rating : Math.round((avgRating*(completed-1)+rating)/completed);
      if(role==='trav'){
        p.completedTrips = completed;
        p.avgRatingReceived = newAvg;
        if(p.tier==='Rookie' && completed>=3 && newAvg>=4){
          p.tier='Trusted';
          toast('🎉 You earned Trusted status! Full Discover unlocked.');
        }
      } else {
        p.hostedCount = completed;
        p.avgHostRating = newAvg;
        if(p.tier==='Rookie' && completed>=3 && newAvg>=4){
          p.tier='Verified';
          toast('🎉 You earned Verified status! Full Discover + Host Activities unlocked.');
        } else if(p.tier==='Verified' && completed>=10 && newAvg>=4.8 && (p.references||[]).length>=2){
          p.tier='Host';
          toast('🌟 You earned Host status! Create activities + top placement.');
        }
      }
      // persist locally + schedule cloud sync
      saveState();
      scheduleProfileSync();
    }catch(e){console.warn('checkAutoTier skipped',e);}
  }
  // ---- Photo upload to Supabase Storage ----
  function uploadPhoto(file, role){
    return new Promise(function(resolve, reject){
      if(!client||!session){ reject('Not signed in'); return; }
      if(!file){ reject('No file'); return; }
      if(file.size > 10 * 1024 * 1024){ reject('File too large (max 10MB)'); return; }
      // Strip EXIF + compress before upload (Canvas API removes all metadata)
      var MAX_PX = 1920;
      var QUALITY = 0.82;
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function(){
        try{
          var w = img.naturalWidth, h = img.naturalHeight;
          if(w > MAX_PX || h > MAX_PX){
            var scale = MAX_PX / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          URL.revokeObjectURL(url);
          canvas.toBlob(function(blob){
            if(!blob){ reject('Compression failed'); return; }
            var ext = 'jpg';
            var path = session.user.id + '/' + role + '_' + Date.now() + '.' + ext;
            client.storage.from('etie-photos').upload(path, blob, {cacheControl:'3600', upsert:false, contentType:'image/jpeg'}).then(function(up){
              if(up.error){ reject(up.error.message); return; }
              client.storage.from('etie-photos').createSignedUrl(path, 60*60*24*30).then(function(su){
                if(su.error){ reject(su.error.message); return; }
                resolve(su.data.signedUrl);
              });
            }).catch(reject);
          }, 'image/jpeg', QUALITY);
        }catch(e){ URL.revokeObjectURL(url); reject(e.message || 'Compression failed'); }
      };
      img.onerror = function(){ URL.revokeObjectURL(url); reject('Invalid image'); };
      img.src = url;
    });
  }
  function deletePhoto(url){
    return new Promise(function(resolve, reject){
      if(!client||!session){ reject('Not signed in'); return; }
      if(!url){ reject('No URL'); return; }
      try{
        // Extract storage path from signed URL
        var marker = '/etie-photos/';
        var idx = url.indexOf(marker);
        if(idx === -1){ reject('Invalid photo URL'); return; }
        var path = url.substring(idx + marker.length);
        // Remove query string
        var q = path.indexOf('?');
        if(q !== -1) path = path.substring(0, q);
        client.storage.from('etie-photos').remove([path]).then(function(res){
          if(res.error){ reject(res.error.message); return; }
          resolve(true);
        }).catch(reject);
      }catch(e){ reject(e.message || 'Delete failed'); }
    });
  }
  // ---- Map-first hooks: Supabase hooks table (run supabase-schema-hooks.sql once) ----
  var pinChannel=null, pinPullTimer=null;
  function pinTable(){return 'hooks';}
  function pinRowToPin(r){
    try{
      // derive lifecycle fields from stored timestamps so every device agrees,
      // even though the hooks table has no dedicated columns for them
      // reject bogus timestamps (new Date(null) -> 1970) so "no expiry" hooks stay visible
      var _ok=function(v){if(!v)return null;var t=new Date(v).getTime();if(!t||isNaN(t)||t<946684800000)return null;return t;};
      var startsT=_ok(r.starts_at), endsT=_ok(r.ends_at);
      if(endsT===null)endsT=_ok(r.expires_at);
      var starts=startsT===null?null:new Date(startsT).toISOString();
      var ends=endsT===null?null:new Date(endsT).toISOString();
      var vanish=endsT===null?null:new Date(endsT+2*60*60*1000).toISOString();
      return {id:String(r.id),kind:'hook',category:r.category||'something else on your mind?',role:(r.role==='local'?'local':'traveller'),
        derivedRole:r.derived_role||r.role||'traveller',title:String(r.title||r.location||'Hook').slice(0,60),
        capacity:Math.min(4,Math.max(2,parseInt(r.capacity,10)||3)),expires_at:ends,
        name:r.nickname||'Someone',verified:!!r.verified,location:r.location||'Hong Kong',
        lat:r.lat,lng:r.lng,hook:String(r.activity_hook||r.content||r.hook||'').slice(0,140),
        starts_at:starts,ends_at:ends,
        requestCutoffAt:ends,hangoutEndAt:ends,pinVanishAt:vanish,
        region:r.region||'HK',photos:r.photos||[],
        members:r.members||[{nick:r.nickname||'Someone',role:(r.role==='local'?'local':'traveller'),verified:!!r.verified}],
        pending:r.pending||[],requests:r.requests||[],spotsAvailable:r.spots_available,status:r.status||'open',ts:(r.updated_at?new Date(r.updated_at).getTime():Date.now()),
        origin:'cloud',cloudId:String(r.id),authorId:r.user_id||null};
    }catch(e){return null;}
  }
  function pinToRow(p){
    var dr='traveller';try{dr=(typeof window.ETIE!=='undefined'&&window.ETIE.derivedRole)||p.role||'traveller';}catch(e){}
    return {id:String(p.cloudId||p.id),user_id:(session&&session.user&&session.user.id)||null,
      nickname:p.name||'Someone',verified:!!p.verified,role:p.role||'traveller',derived_role:dr,category:p.category||'Food',
      location:p.location||'Hong Kong',lat:p.lat,lng:p.lng,content:String(p.hook||'').slice(0,140),activity_hook:String(p.hook||'').slice(0,140),
      title:String(p.title||p.location||'Hook').slice(0,60),capacity:Math.min(4,Math.max(2,parseInt(p.capacity,10)||3)),expires_at:p.expires_at||p.ends_at||null,
      region:p.region||'HK',photos:p.photos||[],
      members:p.members||[],pending:p.pending||[],requests:p.requests||[],spots_available:p.spotsAvailable,status:p.status||'open',starts_at:p.starts_at||null,ends_at:p.ends_at||null,updated_at:new Date().toISOString()};
  }
  var _pullPinsBusy=false;
  var _pullSharedBusy=false;
  function pullPins(){
    try{
      if(!client||!session)return; // hard wall: no pin data until login
      if(_pullPinsBusy)return;
      _pullPinsBusy=true;
      client.from(pinTable()).select('*').order('updated_at',{ascending:false}).limit(200).then(function(r){
        try{
          if(r&&(r.error||!r.data)){_pullPinsBusy=false;return;} // table not migrated yet → stay local-only
          var cloud=(r.data||[]).map(pinRowToPin).filter(Boolean);
          if(typeof window.ETIE==='undefined')return;
          var local=(window.ETIE.mapPins||[]).filter(function(p){return p&&p.origin!=='cloud';});
          var openReqN=-1;
          var pinsChanged=false;
          try{if(typeof _openPinId!=='undefined'&&_openPinId&&typeof findPin==='function'){var _op=findPin(_openPinId);openReqN=_op?((_op.requests||[]).filter(function(r){return r.status==='pending';}).length):-1;}}catch(e){}
          cloud.forEach(function(c){
            var di=-1;
            for(var i=0;i<local.length;i++){var l=local[i];if(l&&(l.cloudId===c.cloudId||l.id===c.id)){di=i;break;}}
            if(di<0){local.push(c);pinsChanged=true;return;}
            // own pins: cloud wins so guest mutations (requests, vibes) arrive.
            // A host's own edits always push successfully, so cloud is authoritative —
            // unless this copy has unsent changes (failed push), which retry will deliver.
            var l2=local[di],own=false,unsent=false;
            try{own=!!(l2&&session&&session.user&&l2.authorId&&l2.authorId===session.user.id);}catch(e){}
            try{unsent=(typeof pinSyncState==='function'&&pinSyncState(l2)==='local');}catch(e){}
            // cloud wins for own pins, or whenever the cloud copy is newer (guest
            // requests/vibes only exist there). Unsent local work is never clobbered.
            var lt=0,ct=0;
            try{lt=new Date(l2.updated_at||l2.ts||0).getTime()||0;}catch(e){}
            try{ct=new Date(c.ts||0).getTime()||0;}catch(e){}
            if(!unsent&&(own||ct>lt)){
              // cloud rows carry no chat (separate table) — keep local history across the replace
              try{if(l2.chat&&l2.chat.length&&!(c.chat&&c.chat.length))c.chat=l2.chat;}catch(e){}
              local[di]=c;pinsChanged=true;
            }
            // guest copies with unsent changes keep local until they upload
          });
          window.ETIE.mapPins=local;
          // persist only when the merge changed something, so reloads show
          // last-known pins instantly (otherwise cloud pins vanish until pull)
          try{if(pinsChanged&&typeof saveState==='function')saveState();}catch(e){}
          try{if(typeof renderMapPins==='function')renderMapPins();}catch(e){}
          _pullPinsBusy=false;
          try{
            if(openReqN>=0&&typeof findPin==='function'&&typeof openPinDetail==='function'&&typeof _openPinId!=='undefined'&&_openPinId){
              var _np=findPin(_openPinId);
              var _nn=_np?((_np.requests||[]).filter(function(r){return r.status==='pending';}).length):-1;
              if(_nn!==openReqN)openPinDetail(_openPinId); // new request/approval arrived on the open pin
            }
          }catch(e){}
        }catch(e){}
      }).catch(function(){});
    }catch(e){}
  }
  var _lastPinErrToast=0;
  function notePinErr(code,msg){
    // surface the real Supabase error: console always, toast throttled, code kept on the pin for the badge
    try{console.error('[Etie] pushPin failed:',code,msg);}catch(e){}
    try{
      var now=Date.now();
      if(now-_lastPinErrToast>15000){_lastPinErrToast=now;if(typeof toast==='function')toast('Pin kept on this device — share failed ('+(code||'offline')+').');}
    }catch(e){}
  }
  function pushPin(pin){
    try{
      if(!pin||pin.lat==null)return;
      if(!client||!session){
        try{if(typeof markPinSynced==='function'&&pin.id)markPinSynced(pin.id,false);}catch(e){}
        return;
      }
      var row=pinToRow(pin);
      client.from(pinTable()).upsert(row).then(function(r){
        try{
          var ok=!!(r&&!r.error);
          var code=(r&&r.error&&(r.error.code||r.error.message))||null;
          if(!ok)notePinErr(code,(r&&r.error&&r.error.message)||'');
          if(typeof window.ETIE!=='undefined'){
            (window.ETIE.mapPins||[]).forEach(function(p){if(p&&(p.id===pin.id)){p.cloudId=String(row.id);p.syncState=ok?'live':'local';p.syncError=ok?null:code;}});
            try{if(typeof saveState==='function')saveState();}catch(e){}
          }
          try{if(typeof markPinSynced==='function')markPinSynced(pin.id,ok);}catch(e){}
        }catch(e){}
      }).catch(function(e){
        try{notePinErr(null,e&&e.message);}catch(_){}
        try{if(typeof markPinSynced==='function')markPinSynced(pin.id,false);}catch(_){}
      });
    }catch(e){}
  }
  function deletePin(pin){
    try{
      if(!client||!session||!pin)return;
      var id=pin.cloudId||pin.id;
      client.from(pinTable()).delete().eq('id',String(id)).then(function(){}).catch(function(){});
    }catch(e){}
  }
  var pinPollTimer=null;
  function subscribePins(){
    try{
      if(!client||!session||pinChannel)return; // hard wall: no realtime until login
      pinChannel=client.channel('hooks-live')
        .on('postgres_changes',{event:'*',schema:'public',table:pinTable()},function(){
          try{clearTimeout(pinPullTimer);}catch(e){}
          pinPullTimer=setTimeout(function(){try{pullPins();}catch(e){}},1200);
        }).subscribe(function(st){
          try{
            if(st==='SUBSCRIBED'){console.info('Etie pins realtime subscribed');}
            else{console.warn('Etie pins realtime state:',st,'— falling back to poll');try{pullPins();}catch(e){}}
          }catch(e){}
        });
      // safety net: 30s poll so pins appear/vanish even if realtime events stall
      if(!pinPollTimer){
        pinPollTimer=setInterval(function(){
          try{if(document.hidden)return;pullPins();}catch(e){}
        },30000);
      }
    }catch(e){}
  }
  // ---- Hook group chat: messages table filtered by hook_id (run supabase-schema-hook-chat.sql once) ----
  var hookChatChannels={};
  function hookMsgTable(){return 'messages';}
  function pushHookMessage(pin,msg){
    try{
      if(!client||!session||!pin||!msg||!msg.text)return; // logged-out chat stays local-only
      client.from(hookMsgTable()).insert({
        hook_id:String((pin.cloudId||pin.id)),
        sender_id:session.user.id, sender_nick:msg.nick||'Someone',
        sender_role:(msg.role==='local'?'local':'traveller'), text:String(msg.text).slice(0,500)
      }).then(function(r){
        try{
          if(r&&r.error){
            try{console.error('[Etie] chat send failed:',r.error.code,r.error.message);}catch(e){}
            try{if(typeof toast==='function')toast('Message not sent ('+(r.error.code||'offline')+').');}catch(e){}
          }
        }catch(e){}
      }).catch(function(e){
        try{console.error('[Etie] chat send failed:',e&&e.message);}catch(_){}
        try{if(typeof toast==='function')toast('Message not sent (offline).');}catch(e){}
      });
    }catch(e){}
  }
  function subscribeHookChat(pinId,cb){
    try{
      if(!client||typeof cb!=='function')return function(){};
      var key=String(pinId);
      try{if(hookChatChannels[key])client.removeChannel(hookChatChannels[key]);}catch(e){}
      var ch=client.channel('hook-chat-'+key)
        .on('postgres_changes',{event:'INSERT',schema:'public',table:hookMsgTable(),filter:'hook_id=eq.'+key},function(payload){
          try{if(payload&&payload.new)cb(payload.new);}catch(e){}
        }).subscribe();
      hookChatChannels[key]=ch;
      // seed recent history (best effort — table may not exist yet)
      try{
        client.from(hookMsgTable()).select('*').eq('hook_id',key).order('created_at',{ascending:true}).limit(100).then(function(r){
          try{
            if(r&&(r.error||!r.data))return;
            if(typeof addChatRow==='function'){
              var changed=false;
              (r.data||[]).forEach(function(row){try{if(addChatRow(key,row))changed=true;}catch(e){}});
              if(changed){try{if(typeof renderHookChat==='function')renderHookChat();}catch(e){}}
              return;
            }
            var all=(typeof window.ETIE==='undefined')?null:window.ETIE;
            (r.data||[]).forEach(function(row){
              try{
                if(!all||!all.mapPins)return;
                for(var i=0;i<all.mapPins.length;i++){
                  var p=all.mapPins[i];
                  if(p&&(String(p.cloudId||p.id)===key)){
                    var rts=0;try{rts=new Date(row.created_at).getTime();}catch(e){}
                    p.chat=p.chat||[];
                    var dup=p.chat.some(function(m){return m&&m.text===row.text&&m.nick===(row.sender_nick||'Someone')&&Math.abs((m.ts||0)-rts)<8000;});
                    if(!dup)p.chat.push({nick:row.sender_nick||'Someone',role:row.sender_role||'traveller',text:row.text||'',ts:rts||Date.now()});
                    break;
                  }
                }
              }catch(e){}
            });
            try{if(typeof renderHookChat==='function')renderHookChat();}catch(e){}
          }catch(e){}
        }).catch(function(){});
      }catch(e){}
      return function(){try{client.removeChannel(ch);delete hookChatChannels[key];}catch(e){}};
    }catch(e){return function(){};}
  }
  // ---- Sidequest of the week (admin-published, read by everyone) ----
  function sidequestTable(){return 'sidequests';}
  function pushSidequest(title,desc,imageUrl){
    return new Promise(function(resolve){
      try{
        if(!client||!session){console.warn('pushSidequest: no client/session');resolve(null);return;}
        client.from(sidequestTable()).update({is_active:false}).eq('is_active',true).then(function(upRes){
          if(upRes&&upRes.error){console.warn('pushSidequest deactivate error:',upRes.error.message);}
          var now=new Date();
          var ends=new Date(now.getTime()+7*24*60*60*1000);
          client.from(sidequestTable()).insert({title:String(title||'').slice(0,80),description:String(desc||'').slice(0,280),image_url:imageUrl||null,is_active:true,starts_at:now.toISOString(),ends_at:ends.toISOString()}).then(function(r){
            if(r&&r.error){console.warn('pushSidequest insert error:',r.error.message);console.warn('pushSidequest insert details:',JSON.stringify(r.error));}
            resolve(r&&!r.error);
          }).catch(function(e){console.warn('pushSidequest insert catch:',e&&e.message);resolve(null);});
        }).catch(function(e){console.warn('pushSidequest deactivate catch:',e&&e.message);resolve(null);});
      }catch(e){console.warn('pushSidequest catch:',e&&e.message);resolve(null);}
    });
  }
  function fetchSidequest(cb){
    try{
      if(!client||typeof cb!=='function'){cb(null);return;}
      client.from(sidequestTable()).select('*').eq('is_active',true).order('created_at',{ascending:false}).limit(1).maybeSingle().then(function(r){
        try{cb(r&&!r.error?r.data:null);}catch(e){cb(null);}
      }).catch(function(){cb(null);});
    }catch(e){try{cb(null);}catch(_){}}
  }
  function clearSidequest(){
    return new Promise(function(resolve){
      try{
        if(!client||!session){resolve(null);return;}
        client.from(sidequestTable()).update({is_active:false}).eq('is_active',true).then(function(r){resolve(r&&!r.error);}).catch(function(){resolve(null);});
      }catch(e){resolve(null);}
    });
  }
  function fetchAllSidequests(cb){
    try{
      if(!client||typeof cb!=='function'){cb([]);return;}
      client.from(sidequestTable()).select('*').order('created_at',{ascending:false}).limit(50).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function deleteSidequest(id){
    return new Promise(function(resolve){
      try{
        if(!client||!session||!id){resolve(null);return;}
        client.from(sidequestTable()).delete().eq('id',id).then(function(r){resolve(r&&!r.error);}).catch(function(){resolve(null);});
      }catch(e){resolve(null);}
    });
  }
  function fetchOwnProfile(cb){
    try{
      if(!client||!session){if(typeof cb==='function')cb(null);return;}
      client.from(profTable()).select('*').eq('user_id',session.user.id).maybeSingle().then(function(r){
        try{
          var row=r&&!r.error?r.data:null;
          if(row&&typeof window.ETIE!=='undefined'){
            try{window.ETIE.cloudOnboarded=!!row.is_onboarded;}catch(e){}
            try{if(row.is_onboarded)window.ETIE.onboardingCompleted=true;}catch(e){}
            try{
              var adopted=false;
              if(row.display_name&&!window.ETIE.traveller.nickname&&!window.ETIE.local.displayName){window.ETIE.traveller.nickname=row.display_name;window.ETIE.local.displayName=row.display_name;adopted=true;}
              if(row.photo_url&&row.photo_url.indexOf('http')===0&&!window.ETIE.traveller.photo){window.ETIE.traveller.photo=row.photo_url;window.ETIE.local.photo=row.photo_url;adopted=true;}
              if(row.personal_hook&&!window.ETIE.traveller.bio){window.ETIE.traveller.bio=row.personal_hook;adopted=true;}
              try{
                var _hc=String(row.city||'').split(',').map(function(s){return s.trim();}).filter(Boolean).slice(0,5);
                if(_hc.length&&(!(window.ETIE.local.cities||[]).length)){window.ETIE.local.cities=_hc;window.ETIE.local.city=_hc[0];adopted=true;}
              }catch(e){}
              try{
                if(row.nationality&&!window.ETIE.local.nationality){window.ETIE.local.nationality=row.nationality;window.ETIE.traveller.nationality=row.nationality;adopted=true;}
              }catch(e){}
              try{
                if(Array.isArray(row.style_interests)&&row.style_interests.length&&!(window.ETIE.local.styleInterests||[]).length){window.ETIE.local.styleInterests=row.style_interests.slice(0,5);adopted=true;}
              }catch(e){}
              if(row.city&&row.city!==window.ETIE.local.city&&(!window.ETIE.local.city||window.ETIE.local.city==='Hong Kong')){window.ETIE.local.city=row.city;adopted=true;}
              if(Array.isArray(row.memories)&&row.memories.length&&!(window.ETIE.traveller.memories||[]).length){window.ETIE.traveller.memories=row.memories.slice(0,3);adopted=true;}
              if(Array.isArray(row.featured_memories)&&row.featured_memories.length&&!(window.ETIE.traveller.featuredMemories||[]).length){window.ETIE.traveller.featuredMemories=row.featured_memories.slice(0,3);adopted=true;}
              if(row.verification&&Array.isArray(row.verification.methods)&&row.verification.methods.length&&!(window.ETIE.traveller.verificationMethods||[]).length){window.ETIE.traveller.verificationMethods=row.verification.methods.slice();window.ETIE.local.verificationMethods=row.verification.methods.slice();adopted=true;}
              if(adopted){saveState();try{if(typeof renderLiteProfile==='function')renderLiteProfile();}catch(e){}}
            }catch(e){}
          }
          try{if(typeof refreshGate==='function')refreshGate();}catch(e){}
          if(typeof cb==='function')cb(row);
        }catch(e){if(typeof cb==='function')cb(null);}
      }).catch(function(){if(typeof cb==='function')cb(null);});
    }catch(e){try{if(typeof cb==='function')cb(null);}catch(_){}}
  }
  function redeemInvite(code){
    return new Promise(function(resolve){
      try{
        code=String(code||'').trim().toUpperCase();
        if(!client||!session||!code){resolve(false);return;}
        client.from('invite_codes').select('code,used_by').eq('code',code).maybeSingle().then(function(r){
          var row=r&&!r.error?r.data:null;
          if(!row){resolve(false);return;}
          if(row.used_by&&row.used_by!==session.user.id){resolve(false);return;}
          client.from('invite_codes').update({used_by:session.user.id,used_at:new Date().toISOString()}).eq('code',code).then(function(u){
            if(u&&u.error){resolve(false);return;}
            try{window.ETIE.inviteOk=true;window.ETIE.inviteCode=code;saveState();}catch(e){}
            try{if(typeof refreshGate==='function')refreshGate();}catch(e){}
            resolve(true);
          }).catch(function(){resolve(false);});
        }).catch(function(){resolve(false);});
      }catch(e){resolve(false);}
    });
  }
  function fetchProfile(userId,cb){
    try{
      if(!client||!userId||typeof cb!=='function'){cb(null);return;}
      client.from(profTable()).select('*').eq('user_id',userId).maybeSingle().then(function(r){
        try{cb(r&&!r.error?r.data:null);}catch(e){cb(null);}
      }).catch(function(){cb(null);});
    }catch(e){try{cb(null);}catch(_){}}
  }
  function hangoutTable(){return 'hangout_logs';}
  function pushHangoutLog(entry){
    return new Promise(function(resolve){
      try{
        if(!client||!session||!entry){resolve(null);return;}
        var row={
          hook_id:entry.hookId?String(entry.hookId):null, user_id:session.user.id,
          nickname:entry.nick||'Someone', photo_url:String(entry.photoUrl||'').slice(0,500),
          activity:String(entry.activity||'').slice(0,40),
          title:String(entry.title||'').slice(0,120),
          location:String(entry.location||'').slice(0,120),
          lat:entry.lat==null?null:Number(entry.lat),
          lng:entry.lng==null?null:Number(entry.lng),
          taken_at:entry.takenAt||new Date().toISOString(),
          is_live_verified:!!entry.verified,
          tagged_user_id:entry.taggedUserId||null,
          tagged_nickname:entry.taggedNickname||null,
          status:entry.status||'confirmed',
          handshake_note:entry.handshakeNote||null,
          confirmed_at:entry.confirmedAt||null,
          visibility:entry.visibility||'tagged',
          is_sidequest:!!entry.isSidequest,
          challenge_prompt:entry.challengePrompt||null,
          parent_challenge_id:entry.parentChallengeId||null,
          challenge_expires_at:entry.challengeExpiresAt||null
        };
        // Living Film Roll fields (Stages 1-2). If the migrations have not
        // been applied yet, retry without them instead of losing the memory.
        var lfrFields=['taken_at_source','taken_at_offset_minutes','time_stamp_id','district_name','is_sealed','unlocks_at'];
        row.taken_at_source=entry.takenAtSource||null;
        row.taken_at_offset_minutes=entry.takenAtOffset==null?null:Number(entry.takenAtOffset);
        row.time_stamp_id=entry.timeStampId||null;
        row.district_name=entry.districtName||null;
        row.is_sealed=!!entry.isSealed;
        row.unlocks_at=entry.unlocksAt||null;
        var isMissingColumn=function(msg){
          msg=(msg||'').toLowerCase();
          return msg.indexOf('schema cache')!==-1 ||
            (msg.indexOf('column')!==-1 && (msg.indexOf('does not exist')!==-1||msg.indexOf('could not find')!==-1));
        };
        var send=function(payload,isRetry){
          return client.from(hangoutTable()).insert(payload).then(function(r){
            if(r&&r.error&&!isRetry&&isMissingColumn(r.error.message)){
              var retry={};
              for(var k in payload){if(lfrFields.indexOf(k)===-1)retry[k]=payload[k];}
              console.warn('Living Film Roll columns missing, retrying without them');
              return send(retry,true);
            }
            resolve(r&&!r.error);
          }).catch(function(){resolve(null);});
        };
        send(row,false);
      }catch(e){resolve(null);}
    });
  }
  function updateHangoutLog(logId, updates){
    return new Promise(function(resolve){
      try{
        if(!client||!session||!logId){resolve(null);return;}
        client.from(hangoutTable()).update(updates).eq('id',logId).then(function(r){resolve(r&&!r.error);}).catch(function(){resolve(null);});
      }catch(e){resolve(null);}
    });
  }
  function deleteHangoutLog(logId){
    return new Promise(function(resolve){
      try{
        if(!client||!session||!logId){resolve(false);return;}
        client.from(hangoutTable()).delete().eq('id',String(logId)).then(function(r){resolve(!r||!r.error);}).catch(function(){resolve(false);});
      }catch(e){resolve(false);}
    });
  }
  function fetchTaggedLogs(userId,cb){
    try{
      if(!client||!session||!userId||typeof cb!=='function'){cb([]);return;}
      client.from(hangoutTable()).select('*').eq('tagged_user_id',userId).eq('status','pending').order('taken_at',{ascending:false}).limit(50).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function fetchHookLogs(hookId,cb){
    try{
      if(!client||!session||!hookId||typeof cb!=='function'){cb([]);return;}
      client.from(hangoutTable()).select('*').eq('hook_id',String(hookId)).order('taken_at',{ascending:false}).limit(50).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function fetchUserLogs(userId,cb){
    try{
      if(!client||!session||!userId||typeof cb!=='function'){cb([]);return;}
      client.from(hangoutTable()).select('*').eq('user_id',userId).order('taken_at',{ascending:false}).limit(100).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  // Every memory visible to me: ones I logged + ones I was tagged in.
  var _memCache=null, _memCacheTime=0;
  function _invalidateMemCache(){_memCache=null;_memCacheTime=0;}
  // Like fetchMyMemories but without the 300-row cache cap, for the footprint
  // and the monthly roll. Other screens keep using fetchMyMemories.
  function fetchMyMemoriesAll(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      var me=session.user.id;
      client.from(hangoutTable()).select('*').or('user_id.eq.'+me+',tagged_user_id.eq.'+me)
        .order('taken_at',{ascending:false}).limit(1000).then(function(r){
          try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function fetchMyMemories(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      // Return cached if less than 30s old
      var now=Date.now();
      if(_memCache && now-_memCacheTime < 30000){
        try{cb(_memCache.slice());}catch(e){cb([]);}
        return;
      }
      var me=session.user.id;
      client.from(hangoutTable()).select('*').or('user_id.eq.'+me+',tagged_user_id.eq.'+me)
        .order('taken_at',{ascending:false}).limit(300).then(function(r){
          try{
            var data=r&&!r.error?(r.data||[]):[];
            _memCache=data;
            _memCacheTime=Date.now();
            cb(data.slice());
          }catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  // People directory: any signed-in member of window.ETIE, searchable by name.
  // Needed because nickname strings collide across cities (two "Kan").
  function searchPeople(query,cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      var me=session.user.id;
      var q=String(query||'').trim();
      var run=function(rows){
        try{
          var out=(rows||[]).filter(function(r){return r&&r.user_id!==me;}).map(function(r){
            return {user_id:r.user_id, name:r.display_name||'Someone', city:r.city||''};
          });
          cb(out.slice(0,12));
        }catch(e){cb([]);}
      };
      var qy=client.from(profTable()).select('user_id,display_name,city').neq('user_id',me);
      qy=(q?qy.ilike('display_name','%'+q+'%'):qy.order('display_name',{ascending:true}).limit(40));
      qy.then(function(r){run(r&&!r.error?r.data:[]);}).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  // ---- Connections + Memory Tags (M2/M3) ----
  function fetchConnections(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      var me=session.user.id;
      client.from('connections').select('*').or('user_low.eq.'+me+',user_high.eq.'+me)
        .eq('status','accepted').then(function(r){
          try{
            var rows=r&&!r.error?r.data||[]:[];
            var out=rows.map(function(c){
              var other = c.user_low===me ? c.user_high : c.user_low;
              return {user_id:other, created_via:c.created_via, created_at:c.created_at};
            });
            cb(out);
          }catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function exactMatchUser(displayName, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb(null);return;}
      var q=String(displayName||'').trim();
      if(!q){cb(null);return;}
      client.from('etie_profiles').select('user_id,display_name,city')
        .ilike('display_name', '%'+q+'%').limit(10).then(function(r){
          try{
            var rows=r&&!r.error?r.data||[]:[];
            if(!rows.length){cb(null);return;}
            // If exact match exists, return it; otherwise return first match
            var exact=null;
            rows.forEach(function(row){
              if(row.display_name && row.display_name.toLowerCase()===q.toLowerCase()){
                exact={user_id:row.user_id, name:row.display_name, city:row.city||''};
              }
            });
            if(exact){cb(exact);return;}
            // Return first match as suggestion
            cb({user_id:rows[0].user_id, name:rows[0].display_name||'Someone', city:rows[0].city||''});
          }catch(e){cb(null);}
        }).catch(function(){cb(null);});
    }catch(e){try{cb(null);}catch(_){}}
  }
  // Fuzzy search for profile suggestions (returns multiple results)
  function searchProfilesFuzzy(query, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      var q=String(query||'').trim();
      if(!q){cb([]);return;}
      client.from('etie_profiles').select('user_id,display_name,city')
        .ilike('display_name', '%'+q+'%').limit(8).then(function(r){
          try{
            var rows=r&&!r.error?r.data||[]:[];
            var out=rows.map(function(row){
              return {user_id:row.user_id, name:row.display_name||'Someone', city:row.city||''};
            });
            cb(out);
          }catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function tagUser(memoryId, userId, cb){
    try{
      if(!client||!session){if(cb)cb({ok:false,error:'not signed in'});return;}
      client.rpc('tag_user',{p_memory_id:memoryId, p_tagged_user_id:userId}).then(function(r){
        try{if(cb)cb(r&&!r.error?r.data:{ok:false,error:r&&r.error?r.error.message:'rpc failed'});}catch(e){if(cb)cb({ok:false,error:e.message});}
      }).catch(function(e){if(cb)cb({ok:false,error:e&&e.message});});
    }catch(e){if(cb)cb({ok:false,error:e&&e.message});}
  }
  function respondToTag(memoryId, action, cb){
    try{
      if(!client||!session){if(cb)cb({ok:false,error:'not signed in'});return;}
      client.rpc('respond_to_tag',{p_memory_id:memoryId, p_action:action}).then(function(r){
        try{if(cb)cb(r&&!r.error?r.data:{ok:false,error:r&&r.error?r.error.message:'rpc failed'});}catch(e){if(cb)cb({ok:false,error:e.message});}
      }).catch(function(e){if(cb)cb({ok:false,error:e&&e.message});});
    }catch(e){if(cb)cb({ok:false,error:e&&e.message});}
  }
  function fetchPendingTags(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from('memory_tags').select('*').eq('tagged_user_id',session.user.id).eq('status','pending').then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function fetchMemoryTags(memoryId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from('memory_tags').select('*').eq('memory_id',memoryId).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function acceptHookConnection(hostId, requesterId, cb){
    try{
      if(!client||!session){if(cb)cb({ok:false});return;}
      client.rpc('accept_hook_connection',{p_host_id:hostId, p_requester_id:requesterId}).then(function(r){
        try{if(cb)cb(r&&!r.error?r.data:{ok:false});}catch(e){if(cb)cb({ok:false});}
      }).catch(function(){if(cb)cb({ok:false});});
    }catch(e){if(cb)cb({ok:false});}
  }

  // ---- Direct Chat Threads (M4) ----
  function getOrCreateDirectThread(otherUserId, cb){
    try{
      if(!client||!session||!otherUserId){if(cb)cb(null);return;}
      var me=session.user.id;
      // Check if thread already exists between these two users
      client.from('chat_participants').select('thread_id').eq('user_id',me).then(function(r1){
        try{
          var myThreads=(r1&&!r1.error?r1.data||[]:[]).map(function(x){return x.thread_id;});
          if(!myThreads.length){createDirectThread(me,otherUserId,cb);return;}
          client.from('chat_participants').select('thread_id').eq('user_id',otherUserId)
            .in('thread_id',myThreads).then(function(r2){
              try{
                var shared=(r2&&!r2.error?r2.data||[]:[]).map(function(x){return x.thread_id;});
                if(shared.length){
                  // Verify it's a direct thread
                  client.from('chat_threads').select('id').eq('id',shared[0]).eq('context_type','direct').then(function(r3){
                    try{
                      if(r3&&!r3.error&&r3.data&&r3.data.length){if(cb)cb(r3.data[0].id);return;}
                      createDirectThread(me,otherUserId,cb);
                    }catch(e){createDirectThread(me,otherUserId,cb);}
                  }).catch(function(){createDirectThread(me,otherUserId,cb);});
                }else{
                  createDirectThread(me,otherUserId,cb);
                }
              }catch(e){createDirectThread(me,otherUserId,cb);}
            }).catch(function(){createDirectThread(me,otherUserId,cb);});
        }catch(e){createDirectThread(me,otherUserId,cb);}
      }).catch(function(){createDirectThread(me,otherUserId,cb);});
    }catch(e){if(cb)cb(null);}
  }
  function createDirectThread(me, otherUserId, cb){
    try{
      client.from('chat_threads').insert({context_type:'direct',context_id:null}).select('id').single().then(function(r){
        try{
          if(r&&r.error){if(cb)cb(null);return;}
          var tid=r.data&&r.data.id;
          if(!tid){if(cb)cb(null);return;}
          // Add both participants
          client.from('chat_participants').insert([
            {thread_id:tid,user_id:me},
            {thread_id:tid,user_id:otherUserId}
          ]).then(function(){
            try{if(cb)cb(tid);}catch(e){}
          }).catch(function(){if(cb)cb(tid);});
        }catch(e){if(cb)cb(null);}
      }).catch(function(){if(cb)cb(null);});
    }catch(e){if(cb)cb(null);}
  }
  function fetchThreadMessages(threadId, cb){
    try{
      if(!client||!session||!threadId||typeof cb!=='function'){cb([]);return;}
      client.from(msgTable()).select('*').eq('thread_id',threadId).order('created_at',{ascending:true}).limit(100).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function sendThreadMessage(threadId, text, memoryId, cb){
    try{
      if(!client||!session||!threadId){if(cb)cb(false);return;}
      client.from(msgTable()).insert({
        thread_id:threadId, sender_id:session.user.id,
        sender_nick: (window.ETIE&&window.ETIE.traveller&&window.ETIE.traveller.nickname)||'Someone',
        sender_role: (window.ETIE&&window.ETIE.activeRole)||'traveller',
        text:String(text||'').slice(0,2000),
        memory_id: memoryId||null
      }).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchMyThreads(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      var me=session.user.id;
      client.from('chat_participants').select('thread_id').eq('user_id',me).then(function(r){
        try{
          var tids=(r&&!r.error?r.data||[]:[]).map(function(x){return x.thread_id;});
          if(!tids.length){cb([]);return;}
          client.from('chat_threads').select('*').in('id',tids).then(function(r2){
            try{
              var threads=r2&&!r2.error?r2.data||[]:[];
              // For each thread, get the other participant
              var out=[];
              var done=0;
              if(!threads.length){cb([]);return;}
              threads.forEach(function(th){
                try{
                  client.from('chat_participants').select('user_id').eq('thread_id',th.id).neq('user_id',me).then(function(r3){
                    try{
                      var other=(r3&&!r3.error&&r3.data&&r3.data.length)?r3.data[0].user_id:null;
                      out.push({id:th.id, context_type:th.context_type, context_id:th.context_id, other_user:other, created_at:th.created_at});
                    }catch(e){}
                    done++;
                    if(done>=threads.length)cb(out);
                  }).catch(function(){done++;if(done>=threads.length)cb(out);});
                }catch(e){done++;if(done>=threads.length)cb(out);}
              });
            }catch(e){cb([]);}
          }).catch(function(){cb([]);});
        }catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function subscribeThread(threadId, cb){
    try{
      if(!client||!session||!threadId||typeof cb!=='function')return function(){};
      var channel=client.channel('thread-'+threadId)
        .on('postgres_changes',{event:'INSERT',schema:'public',table:msgTable(),filter:'thread_id=eq.'+threadId},function(payload){
          try{cb(payload&&payload.new?payload.new:null);}catch(e){}
        }).subscribe();
      return function(){try{client.removeChannel(channel);}catch(e){}};
    }catch(e){return function(){};}
  }

  // ---- Safety (M5) ----
  function reportMemory(memoryId, reason, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from('reports').insert({reporter_id:session.user.id, memory_id:memoryId, reason:reason||'unspecified'}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function blockUser(userId, cb){
    try{
      if(!client||!session||!userId){if(cb)cb(false);return;}
      client.from('blocks').insert({blocker_id:session.user.id, blocked_id:userId}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function unblockUser(userId, cb){
    try{
      if(!client||!session||!userId){if(cb)cb(false);return;}
      client.from('blocks').delete().eq('blocker_id',session.user.id).eq('blocked_id',userId).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchReports(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from('reports').select('*').eq('status','pending').order('created_at',{ascending:false}).limit(50).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }

  // ---- Display name lookup (M3 improvement) ----
  function fetchDisplayNames(userIds, cb){
    try{
      if(!client||!session||!userIds||!userIds.length||typeof cb!=='function'){cb({});return;}
      var ids=userIds.filter(Boolean);
      if(!ids.length){cb({});return;}
      client.from('etie_profiles').select('user_id,display_name').in('user_id',ids).then(function(r){
        try{
          var map={};
          (r&&!r.error?r.data||[]:[]).forEach(function(row){
            if(row.user_id)map[row.user_id]=row.display_name||'Someone';
          });
          cb(map);
        }catch(e){cb({});}
      }).catch(function(){cb({});});
    }catch(e){try{cb({});}catch(_){}}
  }

  // ---- Profile search (fuzzy, for tag suggestions) ----
  function searchProfiles(query, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      var q=String(query||'').trim();
      if(!q){cb([]);return;}
      client.from('etie_profiles').select('user_id,display_name,city')
        .ilike('display_name','%'+q+'%').limit(8).then(function(r){
          try{
            var rows=r&&!r.error?r.data||[]:[];
            var out=rows.map(function(row){
              return {user_id:row.user_id, name:row.display_name||'Someone', city:row.city||''};
            });
            cb(out);
          }catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }

  // ---- Cancel pending tag (M3 addition) ----
  function cancelTag(memoryId, taggedUserId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.rpc('cancel_tag',{p_memory_id:memoryId, p_tagged_user_id:taggedUserId}).then(function(r){
        try{if(cb)cb(r&&!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }

  // ---- Deep-question exchange (Q2) ----
  function createQuestion(hangoutId, askerId, answererId, questionText, hangoutEnd, cb){
    try{
      if(!client||!session){if(cb)cb({ok:false,error:'not signed in'});return;}
      client.rpc('create_question',{p_hangout_id:hangoutId, p_asker_id:askerId, p_answerer_id:answererId, p_question_text:questionText, p_hangout_end:hangoutEnd}).then(function(r){
        try{if(cb)cb(r&&!r.error?r.data:{ok:false,error:r&&r.error?r.error.message:'rpc failed'});}catch(e){if(cb)cb({ok:false,error:e.message});}
      }).catch(function(e){if(cb)cb({ok:false,error:e&&e.message});});
    }catch(e){if(cb)cb({ok:false,error:e&&e.message});}
  }
  function insertAnswer(questionId, answerText, cb){
    try{
      if(!client||!session){if(cb)cb({ok:false,error:'not signed in'});return;}
      client.rpc('insert_answer',{p_question_id:questionId, p_answer_text:answerText}).then(function(r){
        try{if(cb)cb(r&&!r.error?r.data:{ok:false,error:r&&r.error?r.error.message:'rpc failed'});}catch(e){if(cb)cb({ok:false,error:e.message});}
      }).catch(function(e){if(cb)cb({ok:false,error:e&&e.message});});
    }catch(e){if(cb)cb({ok:false,error:e&&e.message});}
  }
  function getLatestAnswer(questionId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb({ok:false,error:'not signed in'});return;}
      client.rpc('get_latest_answer',{p_question_id:questionId}).then(function(r){
        try{if(cb)cb(r&&!r.error?r.data:{ok:false,error:r&&r.error?r.error.message:'rpc failed'});}catch(e){if(cb)cb({ok:false,error:e.message});}
      }).catch(function(e){if(cb)cb({ok:false,error:e&&e.message});});
    }catch(e){if(cb)cb({ok:false,error:e&&e.message});}
  }
  function reportQuestion(questionId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.rpc('report_question',{p_question_id:questionId}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchMyQuestions(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      var me=session.user.id;
      client.from('hangout_questions').select('*').or('asker_id.eq.'+me+',answerer_id.eq.'+me)
        .order('created_at',{ascending:false}).limit(100).then(function(r){
          try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function fetchMyVersions(questionId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from('hangout_answer_versions').select('*').eq('question_id',questionId).eq('author_id',session.user.id)
        .order('created_at',{ascending:false}).limit(50).then(function(r){
          try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }

  // ---- Question safety + metrics (Q4) ----
  function fetchReportedQuestions(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from('hangout_questions').select('*').eq('status','reported')
        .order('created_at',{ascending:false}).limit(50).then(function(r){
          try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function fetchAnswerMetrics(questionId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb(null);return;}
      client.from('hangout_answer_versions').select('created_at').eq('question_id',questionId)
        .order('created_at',{ascending:true}).then(function(r){
          try{
            var versions=r&&!r.error?r.data||[]:[];
            if(!versions.length){cb({editCount:0,timeToFinal:0});return;}
            var first=new Date(versions[0].created_at).getTime();
            var last=new Date(versions[versions.length-1].created_at).getTime();
            cb({editCount:versions.length, timeToFinal:Math.round((last-first)/1000)});
          }catch(e){cb(null);}
        }).catch(function(){cb(null);});
    }catch(e){try{cb(null);}catch(_){}}
  }

  // ---- Wrap-up confirmations (W1) ----
  function confirmHangout(hangoutId, happened, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from('hangout_confirmations').upsert({
        hangout_id:hangoutId, user_id:session.user.id,
        happened:happened, confirmed_at:new Date().toISOString()
      },{onConflict:'hangout_id,user_id'}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function markPopupSeen(hangoutId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.rpc('mark_popup_seen',{p_hangout_id:hangoutId}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function checkHangoutConfirmation(hangoutId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb(null);return;}
      client.rpc('check_hangout_confirmation',{p_hangout_id:hangoutId}).then(function(r){
        try{cb(r&&!r.error?r.data:null);}catch(e){cb(null);}
      }).catch(function(){cb(null);});
    }catch(e){try{cb(null);}catch(_){}}
  }
  function fetchMyConfirmations(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from('hangout_confirmations').select('*').eq('user_id',session.user.id).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }

  // ---- Challenges Demo (C1-C4) ----
  var CHALLENGES_SCHEMA = '';

  function isChallengesEnabled(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_config').select('value').eq('key','CHALLENGES_DEMO_ENABLED').maybeSingle().then(function(r){
        try{cb(r&&!r.error&&r.data&&r.data.value==='true');}catch(e){cb(false);}
      }).catch(function(){cb(false);});
    }catch(e){try{cb(false);}catch(_){}}
  }
  function isChallengesAllowed(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_allowlist').select('user_id').eq('user_id',session.user.id).maybeSingle().then(function(r){
        try{
          // If allowlist is empty, everyone is allowed
          client.from(CHALLENGES_SCHEMA+'demo_challenge_allowlist').select('user_id', {count:'exact',head:true}).then(function(r2){
            try{
              var count=r2&&r2.count?r2.count:0;
              if(count===0){cb(true);return;} // empty allowlist = open to all
              cb(!!(r&&!r.error&&r.data));
            }catch(e){cb(false);}
          }).catch(function(){cb(!!(r&&!r.error&&r.data));});
        }catch(e){cb(false);}
      }).catch(function(){cb(false);});
    }catch(e){try{cb(false);}catch(_){}}
  }
  function fetchChallenges(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenges').select('*').order('created_at',{ascending:false}).limit(50).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function createChallenge(title, stakes, endsAt, cb){
    try{
      if(!client||!session){if(cb)cb(null);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenges').insert({
        theme_title:String(title||'').slice(0,100),
        creator_id:session.user.id,
        status:'draft',
        voting_rules:'both',
        stakes:String(stakes||'').slice(0,200),
        safety_note:'Stay safe and don\'t enter private or restricted areas.',
        ends_at:endsAt||null
      }).select('id').single().then(function(r){
        try{
          if(r&&r.error){console.warn('createChallenge insert error:',r.error.message);console.warn('details:',JSON.stringify(r.error));if(cb)cb(null);return;}
          var id=r.data&&r.data.id;
          if(id){
            // Add creator as accepted member
            client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_members').insert({
              challenge_id:id, user_id:session.user.id, status:'accepted', responded_at:new Date().toISOString()
            }).then(function(){if(cb)cb(id);}).catch(function(e){console.warn('member insert error:',e&&e.message);if(cb)cb(id);});
          }else{if(cb)cb(null);}
        }catch(e){console.warn('createChallenge callback error:',e&&e.message);if(cb)cb(null);}
      }).catch(function(e){console.warn('createChallenge catch:',e&&e.message);if(cb)cb(null);});
    }catch(e){console.warn('createChallenge error:',e&&e.message);if(cb)cb(null);}
  }
  function inviteToChallenge(challengeId, userId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_members').insert({
        challenge_id:challengeId, user_id:userId, status:'invited'
      }).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function respondToChallengeInvite(challengeId, accept, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_members').update({
        status:accept?'accepted':'declined',
        responded_at:new Date().toISOString()
      }).eq('challenge_id',challengeId).eq('user_id',session.user.id).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchChallengeMembers(challengeId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_members').select('*').eq('challenge_id',challengeId).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function startChallenge(challengeId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      // Check all members accepted
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_members').select('status').eq('challenge_id',challengeId).then(function(r){
        try{
          var members=r&&!r.error?r.data||[]:[];
          var allAccepted=members.length>0 && members.every(function(m){return m.status==='accepted';});
          if(!allAccepted){if(cb)cb(false,'Not all members accepted');return;}
          client.from(CHALLENGES_SCHEMA+'demo_challenge_challenges').update({status:'active',starts_at:new Date().toISOString()}).eq('id',challengeId).then(function(r2){
            try{if(cb)cb(!r2||!r2.error);}catch(e){if(cb)cb(false);}
          }).catch(function(){if(cb)cb(false);});
        }catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchChallengeEntries(challengeId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      // Read the entry-memories view so every caller gets the same shape:
      // entry id + memory photo/caption/location, not just the raw entry row.
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_entry_memories').select('*').eq('challenge_id',challengeId).order('entry_created_at',{ascending:true}).then(function(r){
        try{
          var rows=(r&&!r.error?(r.data||[]):[]).map(function(e){
            return {
              id:e.entry_id, entry_id:e.entry_id, challenge_id:e.challenge_id,
              player_id:e.player_id, memory_id:e.memory_id, note:e.note,
              photo_url:e.photo_url, title:e.caption, caption:e.caption,
              location:e.location, lat:e.lat, lng:e.lng, taken_at:e.taken_at,
              created_at:e.entry_created_at
            };
          });
          var me=session.user.id;
          client.from('blocks').select('blocked_id').eq('blocker_id',me).then(function(br){
            try{
              var blocked=new Set((br&&!br.error?br.data:[]).map(function(b){return b.blocked_id;}));
              cb(rows.filter(function(e){return !blocked.has(e.player_id);}));
            }catch(e){cb(rows);}
          }).catch(function(){cb(rows);});
        }catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function addChallengeEntry(challengeId, memoryId, note, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_entries').insert({
        challenge_id:challengeId, memory_id:memoryId, player_id:session.user.id, note:note||null
      }).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function submitVote(challengeId, entryId, kind, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_votes').insert({
        challenge_id:challengeId, voter_id:session.user.id, entry_id:entryId, kind:kind
      }).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchChallengeResults(challengeId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb(null);return;}
      client.rpc('demo_challenge_get_challenge_results',{p_challenge_id:challengeId}).then(function(r){
        try{cb(r&&!r.error?r.data:null);}catch(e){cb(null);}
      }).catch(function(){cb(null);});
    }catch(e){try{cb(null);}catch(_){}}
  }
  function fetchChallengeEntryMemories(challengeId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from('demo_challenge_challenge_entry_memories').select('*').eq('challenge_id',challengeId).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  // Note to future you: owner-only, and unreadable until the memory unlocks.
  function pushFutureNote(note, cb){
    try{
      if(!client||!session||!note){if(cb)cb(false);return;}
      client.from(hangoutTable()).select('id').eq('user_id',session.user.id)
        .order('created_at',{ascending:false}).limit(1).maybeSingle().then(function(r){
          try{
            var id=r&&!r.error&&r.data?r.data.id:null;
            if(!id){if(cb)cb(false);return;}
            client.from('memory_future_notes').insert({
              memory_id:id, user_id:session.user.id, note:String(note).slice(0,500)
            }).then(function(ir){if(cb)cb(!!(ir&&!ir.error));}).catch(function(){if(cb)cb(false);});
          }catch(e){if(cb)cb(false);}
        }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchFutureNote(memoryId, cb){
    try{
      if(!client||!memoryId){if(cb)cb(null);return;}
      client.from('memory_future_notes').select('note').eq('memory_id',memoryId).maybeSingle().then(function(r){
        try{if(cb)cb(r&&!r.error&&r.data?r.data.note:null);}catch(e){if(cb)cb(null);}
      }).catch(function(){if(cb)cb(null);});
    }catch(e){if(cb)cb(null);}
  }
  function closeChallenge(challengeId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenges').update({status:'closed'}).eq('id',challengeId).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function deleteChallenge(challengeId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      // Rely on ON DELETE CASCADE for child tables (RLS allows creator to delete)
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenges').delete().eq('id',challengeId).then(function(r){
        try{
          if(r&&r.error){console.warn('deleteChallenge error:',r.error.message);if(cb)cb(false);return;}
          if(cb)cb(true);
        }catch(e){if(cb)cb(false);}
      }).catch(function(e){console.warn('deleteChallenge catch:',e&&e.message);if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function recordDemoItem(type, itemId, storagePath, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_demo_created_items').insert({item_type:type, item_id:itemId, storage_path:storagePath}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchAllowlist(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_allowlist').select('*').then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function addToAllowlist(userId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_allowlist').insert({user_id:userId}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function toggleFeatureFlag(enabled, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_config').upsert({key:'CHALLENGES_DEMO_ENABLED',value:enabled?'true':'false'}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function seedChallenge(cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      // Find fleming.spur@gmail.com user_id
      client.from('etie_profiles').select('user_id').eq('display_name','fleming.spur@gmail.com').maybeSingle().then(function(r){
        // Actually search by email won't work on profiles. Try searching by display_name.
        // Fallback: just create challenge with current user as both players for demo
        createChallenge('Best breakup spot in Hong Kong', 'Lowest crew score buys drinks', new Date(Date.now()+7*86400000).toISOString(), function(challengeId){
          try{
            if(!challengeId){if(cb)cb(false);return;}
            // Add current user as member (already added in createChallenge)
            // Add fleming as member if found
            if(r&&!r.error&&r.data&&r.data.user_id){
              inviteToChallenge(challengeId, r.data.user_id, function(){});
            }
            if(cb)cb(true);
          }catch(e){if(cb)cb(false);}
        });
      }).catch(function(){
        // Fallback without fleming
        createChallenge('Best breakup spot in Hong Kong', 'Lowest crew score buys drinks', new Date(Date.now()+7*86400000).toISOString(), function(challengeId){
          try{if(cb)cb(!!challengeId);}catch(e){if(cb)cb(false);}
        });
      });
    }catch(e){if(cb)cb(false);}
  }
  function resetDemoData(cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      // Delete all demo data tables in sequence
      var tables = ['reports','been_here','entry_comments','entry_reactions','entry_saves','challenge_votes','challenge_entries','nominations','challenge_members','challenges'];
      var idx = 0;
      function deleteNext(){
        if(idx >= tables.length){
          // Delete demo-created memories
          client.from(CHALLENGES_SCHEMA+'demo_challenge_demo_created_items').select('*').then(function(r){
            var items = r&&!r.error ? r.data||[] : [];
            items.filter(function(i){return i.item_type==='memory'&&i.item_id;}).forEach(function(i){
              // Demo reset must never unseal or delete a sealed memory, and it
              // never rewrites taken_at. It only deletes unsealed demo rows.
              client.from('hangout_logs').delete().eq('id', i.item_id).eq('is_sealed', false).then(function(dr){
                if(dr&&dr.error){
                  // is_sealed column not migrated yet: no sealed rows can exist
                  client.from('hangout_logs').delete().eq('id', i.item_id).then(function(){}).catch(function(){});
                }
              }).catch(function(){});
            });
            // Reset demo_created_items
            client.from(CHALLENGES_SCHEMA+'demo_challenge_demo_created_items').delete().neq('id','00000000-0000-0000-0000-000000000000').then(function(){
              // Reset metrics
              client.from(CHALLENGES_SCHEMA+'demo_challenge_metrics').update({count:0}).neq('key','').then(function(){
                if(cb)cb(true);
              }).catch(function(){if(cb)cb(true);});
            }).catch(function(){if(cb)cb(true);});
          }).catch(function(){if(cb)cb(true);});
          return;
        }
        var tbl = tables[idx];
        idx++;
        client.from(CHALLENGES_SCHEMA+'demo_challenge_'+tbl).delete().neq('id','00000000-0000-0000-0000-000000000000').then(function(){
          deleteNext();
        }).catch(function(){
          deleteNext();
        });
      }
      deleteNext();
    }catch(e){if(cb)cb(false);}
  }
  function removeDemo(cb){
    // Cannot drop schema from client. User must run down migration manually.
    if(cb)cb(false);
  }

  // ---- Challenge viewer interactions (C5) ----
  function saveEntry(entryId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_entry_saves').insert({entry_id:entryId, user_id:session.user.id}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function unsaveEntry(entryId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_entry_saves').delete().eq('entry_id',entryId).eq('user_id',session.user.id).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchEntrySaves(entryId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_entry_saves').select('*').eq('entry_id',entryId).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function addReaction(entryId, reaction, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_entry_reactions').insert({entry_id:entryId, user_id:session.user.id, reaction:reaction}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function removeReaction(entryId, reaction, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_entry_reactions').delete().eq('entry_id',entryId).eq('user_id',session.user.id).eq('reaction',reaction).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchReactions(entryId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_entry_reactions').select('*').eq('entry_id',entryId).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function addComment(entryId, text, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_entry_comments').insert({entry_id:entryId, user_id:session.user.id, comment_text:String(text||'').slice(0,500)}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchComments(entryId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_entry_comments').select('*').eq('entry_id',entryId).order('created_at',{ascending:true}).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function beenHere(entryId, memoryId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_been_here').insert({entry_id:entryId, memory_id:memoryId, user_id:session.user.id}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchBeenHere(entryId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_been_here').select('*').eq('entry_id',entryId).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function nominateTheme(challengeId, themeTitle, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_nominations').insert({challenge_id:challengeId, user_id:session.user.id, theme_title:themeTitle}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchNominations(challengeId, cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_nominations').select('*').eq('challenge_id',challengeId).then(function(r){
        try{cb(r&&!r.error?r.data||[]:[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function reportEntry(entryId, cb){
    try{
      if(!client||!session){if(cb)cb(false);return;}
      client.from('reports').insert({reporter_id:session.user.id, memory_id:entryId, reason:'challenge entry'}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }

  // TODO(OAuth): Set up custom domain (e.g. auth.etie.app) in Supabase OAuth settings
// to replace the raw supabase.co redirect URL on Google login.
// Configure in Supabase Dashboard > Authentication > URL Configuration > Site URL & Redirect URLs.
// Then update Google Cloud Console OAuth 2.0 Client ID > Authorized redirect URIs.
//  // ---- Sidequest Challenges (user-driven, built on memories) ----
  function fetchActiveChallenges(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      var now=new Date().toISOString();
      var me=session.user.id;
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenges').select('*')
        .eq('status','active').gt('expires_at',now)
        .order('created_at',{ascending:false}).limit(100).then(function(r){
          try{
            var rows=r&&!r.error?(r.data||[]):[];
            client.from('connections').select('user_low,user_high').or('user_low.eq.'+me+',user_high.eq.'+me).then(function(cr){
              try{
                var connIds=new Set();
                (cr&&!cr.error?cr.data:[]).forEach(function(c){connIds.add(c.user_low===me?c.user_high:c.user_low);});
                var filtered=rows.filter(function(ch){
                  if(ch.creator_id===me)return true;
                  if(ch.visibility==='public')return true;
                  if(ch.visibility==='friends')return connIds.has(ch.creator_id);
                  return false;
                });
                cb(filtered);
              }catch(e){cb(rows);}
            }).catch(function(){cb(rows);});
          }catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function fetchChallenge(challengeId,cb){
    try{
      if(!client||!challengeId||typeof cb!=='function'){cb(null);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenges').select('*').eq('id',challengeId).maybeSingle().then(function(r){
        try{cb(r&&!r.error?r.data:null);}catch(e){cb(null);}
      }).catch(function(){cb(null);});
    }catch(e){try{cb(null);}catch(_){}}
  }

  function fetchVotesForChallenge(challengeId,cb){
    try{
      if(!client||!challengeId||typeof cb!=='function'){cb([]);return;}
      // Single source of truth for votes (same table the winner RPC reads).
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_votes').select('*').eq('challenge_id',challengeId).then(function(r){
        try{
          var rows=r&&!r.error?(r.data||[]):[];
          cb(rows.map(function(v){
            var o={};for(var k in v)o[k]=v[k];
            // Backwards-compatible aliases for older callers
            if(!o.entry_memory_id)o.entry_memory_id=o.entry_id;
            if(!o.user_id)o.user_id=o.voter_id;
            return o;
          }));
        }catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function voteOnEntry(entryId, challengeId, cb){
    // Toggle vote: if exists, delete; if not, insert. Cannot vote for own entry.
    // Writes to the merged challenge vote table so demo_challenge_get_challenge_results counts it.
    try{
      if(!client||!session||!entryId||typeof cb!=='function'){if(cb)cb(false);return;}
      var me=session.user.id;
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_entries').select('player_id').eq('id',entryId).maybeSingle().then(function(r){
        try{
          var entry=r&&!r.error?r.data:null;
          if(entry&&entry.player_id===me){if(cb)cb(false,'own_entry');return;}
          client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_votes').select('id,entry_id').eq('challenge_id',challengeId).eq('voter_id',me).then(function(vr){
            try{
              var mine=vr&&!vr.error?(vr.data||[]):[];
              var alreadyVotedForThis=!!mine.filter(function(v){return v.entry_id===entryId;}).length;
              var afterClear=function(){
                if(alreadyVotedForThis){if(cb)cb(true);return;} // toggled off
                client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_votes').insert({
                  challenge_id:challengeId, voter_id:me, entry_id:entryId, kind:'crowd'
                }).then(function(ir){
                  try{if(cb)cb(!!(ir&&!ir.error), ir&&ir.error?ir.error.message:null);}catch(e){cb(false);}
                }).catch(function(){if(cb)cb(false);});
              };
              if(!mine.length){afterClear();return;}
              // One vote per user per challenge: clear any previous vote first
              client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_votes').delete().eq('challenge_id',challengeId).eq('voter_id',me).then(function(){afterClear();}).catch(function(){afterClear();});
            }catch(e){cb(false);}
          }).catch(function(){cb(false);});
        }catch(e){cb(false);}
      }).catch(function(){cb(false);});
    }catch(e){try{cb(false);}catch(_){}}
  }
  function reportChallengeEntry(entryId, challengeId, reason, cb){
    try{
      if(!client||!session||!entryId||typeof cb!=='function'){if(cb)cb(false);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_reports').insert({
        reporter_id:session.user.id,
        entry_id:entryId,
        challenge_id:challengeId,
        reason:reason||'unspecified'
      }).then(function(r){if(cb)cb(!r||!r.error);}).catch(function(){if(cb)cb(false);});
    }catch(e){try{if(cb)cb(false);}catch(_){}}
  }
function fetchChallengeReports(cb){
    try{
      if(!client||typeof cb!=='function'){cb([]);return;}
      client.from(CHALLENGES_SCHEMA+'demo_challenge_reports').select('*').order('created_at',{ascending:false}).limit(100).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function fetchBlockedUsers(cb){
    try{
      if(!client||typeof cb!=='function'){cb([]);return;}
      client.from('blocks').select('*').order('created_at',{ascending:false}).limit(200).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function createChallengeFromMemory(memoryId, prompt, visibility, durationDays, cb){
    try{
      if(!client||!session){if(cb)cb(null);return;}
      var me=session.user.id;
      client.from('etie_profiles').select('display_name').eq('user_id',me).maybeSingle().then(function(pr){
        try{
          var nick=pr&&!pr.error&&pr.data?pr.data.display_name:'Someone';
          var expires=new Date(Date.now()+(durationDays||7)*24*60*60*1000).toISOString();
          client.from(hangoutTable()).select('*').eq('id',memoryId).maybeSingle().then(function(mr){
            try{
              var mem=mr&&!mr.error?mr.data:null;
              client.from(CHALLENGES_SCHEMA+'demo_challenge_challenges').insert({
                theme_title:String(prompt||'Challenge').slice(0,100),
                creator_id:me,
                creator_nickname:nick,
                challenge_prompt:String(prompt||'').slice(0,200),
                visibility:visibility||'public',
                status:'active',
                starts_at:new Date().toISOString(),
                expires_at:expires,
                lat:mem?mem.lat:null,
                lng:mem?mem.lng:null,
                location:mem?mem.location:null,
                photo_url:mem?mem.photo_url:null
              }).select('id').single().then(function(r){
                try{
                  if(r&&r.error){console.warn('createChallenge error:',r.error.message);if(cb)cb(null);return;}
                  var id=r.data&&r.data.id;
                  if(id){
                    client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_members').insert({
                      challenge_id:id, user_id:me, status:'accepted', responded_at:new Date().toISOString()
                    }).then(function(){if(cb)cb(id);}).catch(function(){if(cb)cb(id);});
                    // Track for wipe
                    client.from(CHALLENGES_SCHEMA+'demo_challenge_demo_created_items').insert({item_type:'memory',item_id:memoryId}).then(function(){}).catch(function(){});
                  }else{if(cb)cb(null);}
                }catch(e){if(cb)cb(null);}
              }).catch(function(e){console.warn('createChallenge catch:',e&&e.message);if(cb)cb(null);});
            }catch(e){if(cb)cb(null);}
          }).catch(function(){if(cb)cb(null);});
        }catch(e){if(cb)cb(null);}
      }).catch(function(){if(cb)cb(null);});
    }catch(e){if(cb)cb(null);}
  }
  function addEntryFromMemory(challengeId, memoryId, cb){
    try{
      if(!client||!session||!challengeId||!memoryId){if(cb)cb(false);return;}
      var me=session.user.id;
      client.from(hangoutTable()).select('*').eq('id',memoryId).maybeSingle().then(function(mr){
        try{
          var mem=mr&&!mr.error?mr.data:null;
          if(!mem){if(cb)cb(false);return;}
          // Sealed film waits until it develops before it can enter a challenge.
          if(mem.is_sealed&&(!mem.unlocks_at||new Date(mem.unlocks_at).getTime()>Date.now())){if(cb)cb(false);return;}
          client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_entries').insert({
            challenge_id:challengeId,
            memory_id:memoryId,
            player_id:me,
            photo_url:mem.photo_url,
            location:mem.location,
            lat:mem.lat,
            lng:mem.lng,
            caption:mem.title||mem.location||'',
            visibility:mem.visibility||'public'
          }).then(function(r){
            try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
          }).catch(function(){if(cb)cb(false);});
        }catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function fetchMySidequestEntries(cb){
    try{
      if(!client||!session||typeof cb!=='function'){cb([]);return;}
      var me=session.user.id;
      client.from(CHALLENGES_SCHEMA+'demo_challenge_challenge_entries').select('*').eq('player_id',me)
        .order('created_at',{ascending:false}).limit(200).then(function(r){
          try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
        }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }

  // ---- Expose ----
  // ===== Engine B — Central territory competition =====
  function engineBTick(cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false);return;}
      client.rpc('engine_b_tick',{}).then(function(r){
        try{if(cb)cb(!r||!r.error,r&&r.data);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function engineBJoinLobby(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false);return;}
      client.from('engine_b_season_lobby').insert({season_id:seasonId,user_id:session.user.id}).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function engineBLeaveLobby(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false);return;}
      client.from('engine_b_season_lobby').delete().eq('season_id',seasonId).eq('user_id',session.user.id).then(function(r){
        try{if(cb)cb(!r||!r.error);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function engineBFetchMyLobby(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false);return;}
      client.from('engine_b_season_lobby').select('season_id').eq('season_id',seasonId).eq('user_id',session.user.id).maybeSingle().then(function(r){
        try{cb(!!(r&&!r.error&&r.data));}catch(e){cb(false);}
      }).catch(function(){cb(false);});
    }catch(e){try{cb(false);}catch(_){}}
  }
  function engineBSubmitEntry(seasonId,weekNumber,lat,lng,photoPath,note,category,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false,'Cloud not ready.');return;}
      client.rpc('engine_b_submit_entry',{p_season_id:seasonId,p_week_number:weekNumber,p_lat:lat,p_lng:lng,p_photo_path:photoPath,p_note:note||'',p_category:category||'food_drink',p_memory_id:null}).then(function(r){
        try{if(cb)cb(!r||!r.error,(!r||!r.error)?(r&&r.data):((r.error&&r.error.message)||'Submit failed'));}catch(e){if(cb)cb(false,'Submit failed');}
      }).catch(function(){if(cb)cb(false,'Submit failed');});
    }catch(e){if(cb)cb(false,'Submit failed');}
  }
  function engineBCastVote(seasonId,weekNumber,entryId,rating,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false,'Cloud not ready.');return;}
      client.rpc('engine_b_cast_vote',{p_season_id:seasonId,p_week_number:weekNumber,p_entry_id:entryId,p_rating:rating}).then(function(r){
        try{if(cb)cb(!r||!r.error,(!r||!r.error)?(r&&r.data):((r.error&&r.error.message)||'Vote failed'));}catch(e){if(cb)cb(false,'Vote failed');}
      }).catch(function(){if(cb)cb(false,'Vote failed');});
    }catch(e){if(cb)cb(false,'Vote failed');}
  }
  function engineBFinalizeWeek(seasonId,weekNumber,force,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false);return;}
      client.rpc('engine_b_finalize_week',{p_season_id:seasonId,p_week_number:weekNumber,p_force:force===true}).then(function(r){
        try{if(cb)cb(!r||!r.error,r&&r.data);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function engineBMyPoints(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false);return;}
      client.rpc('engine_b_my_points',{p_season_id:seasonId}).then(function(r){
        try{if(cb)cb(!r||!r.error,r&&r.data);}catch(e){if(cb)cb(false);}
      }).catch(function(){if(cb)cb(false);});
    }catch(e){if(cb)cb(false);}
  }
  function engineBFetchSeasons(cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_seasons').select('*').order('starts_at',{ascending:false}).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchWeeks(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_weeks').select('*').eq('season_id',seasonId).order('week_number',{ascending:true}).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchLobbyCounts(cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_season_lobby_counts').select('*').then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchPublicEntries(seasonId,weekNumber,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_entries_public').select('*').eq('season_id',seasonId).eq('week_number',weekNumber).order('created_at',{ascending:true}).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchMyVotes(seasonId,weekNumber,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_votes').select('entry_id,rating').eq('season_id',seasonId).eq('week_number',weekNumber).eq('voter_id',session.user.id).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchMyEntry(seasonId,weekNumber,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(null);return;}
      client.from('engine_b_entries').select('*').eq('season_id',seasonId).eq('week_number',weekNumber).eq('user_id',session.user.id).maybeSingle().then(function(r){
        try{cb((r&&!r.error&&r.data)||null);}catch(e){cb(null);}
      }).catch(function(){cb(null);});
    }catch(e){try{cb(null);}catch(_){}}
  }
  function engineBFetchCrowns(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_season_crowns').select('*').eq('season_id',seasonId).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchPlaces(cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_places').select('*').order('display_order',{ascending:true}).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchPlaceReveals(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_place_reveals').select('*').eq('season_id',seasonId).order('published_at',{ascending:false}).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchStandings(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_season_standings').select('*').eq('season_id',seasonId).order('total_points',{ascending:false}).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBUploadPhoto(file,cb){
    return new Promise(function(resolve,reject){
      if(!client||!session){reject('Not signed in');return;}
      if(!file){reject('No file');return;}
      if(file.size > 10 * 1024 * 1024){reject('File too large (max 10MB)');return;}
      var MAX_PX=1920,QUALITY=0.82;
      var img=new Image();
      var url=URL.createObjectURL(file);
      img.onload=function(){
        try{
          var w=img.naturalWidth,h=img.naturalHeight;
          if(w>MAX_PX||h>MAX_PX){var scale=MAX_PX/Math.max(w,h);w=Math.round(w*scale);h=Math.round(h*scale);}
          var canvas=document.createElement('canvas');
          canvas.width=w;canvas.height=h;
          var ctx=canvas.getContext('2d');
          ctx.drawImage(img,0,0,w,h);
          URL.revokeObjectURL(url);
          canvas.toBlob(function(blob){
            if(!blob){reject('Compression failed');return;}
            var ext='jpg';
            var path=session.user.id+'/eb_'+Date.now()+'.'+ext;
            client.storage.from('engine-b-photos').upload(path,blob,{cacheControl:'3600',upsert:false,contentType:'image/jpeg'}).then(function(up){
              if(up.error){reject(up.error.message);return;}
              // Resolve with the storage PATH, not a signed URL:
              // engine_b_submit_entry requires photo_path to start with
              // "<user_id>/". Signed URLs are minted at display time.
              resolve(path);
            }).catch(reject);
          },'image/jpeg',QUALITY);
        }catch(e){URL.revokeObjectURL(url);reject(e.message||'Compression failed');}
      };
      img.onerror=function(){URL.revokeObjectURL(url);reject('Invalid image');};
      img.src=url;
    });
  }

  function engineBPhotoUrls(paths,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb({});return;}
      var uniq={};(paths||[]).forEach(function(p){if(p)uniq[p]=1;});
      var list=Object.keys(uniq);
      if(!list.length){cb({});return;}
      client.storage.from('engine-b-photos').createSignedUrls(list,60*60).then(function(r){
        var map={};
        try{
          if(r&&!r.error&&(r.data||[]).length){
            r.data.forEach(function(d){if(d&&d.path&&d.signedUrl)map[d.path]=d.signedUrl;});
          }
        }catch(e){}
        try{cb(map);}catch(e){cb({});}
      }).catch(function(){try{cb({});}catch(e){}});
    }catch(e){try{cb({});}catch(_){}}
  }

  function engineBFetchRarityProfiles(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_rarity_profiles').select('*').eq('season_id',seasonId).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchEntryCounts(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_entry_counts').select('*').eq('season_id',seasonId).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchScores(seasonId,weekNumber,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_weekly_scores').select('*').eq('season_id',seasonId).eq('week_number',weekNumber).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchAllScores(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_weekly_scores').select('place_id,user_id,total').eq('season_id',seasonId).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBFetchMyEntries(seasonId,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb([]);return;}
      client.from('engine_b_entries').select('*').eq('season_id',seasonId).eq('user_id',session.user.id).order('created_at',{ascending:true}).then(function(r){
        try{cb(r&&!r.error?(r.data||[]):[]);}catch(e){cb([]);}
      }).catch(function(){cb([]);});
    }catch(e){try{cb([]);}catch(_){}}
  }
  function engineBSetFeaturedSpots(args,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false,'Cloud not ready.');return;}
      client.rpc('engine_b_set_featured_spots',{
        p_season_id:args.seasonId,
        p_exceptional_place:args.exceptionalPlace, p_exceptional_cat:args.exceptionalCat,
        p_rare_place:args.rarePlace, p_rare_cat:args.rareCat,
        p_uncommon_place:args.uncommonPlace, p_uncommon_cat:args.uncommonCat,
        p_reason:args.reason||'Weekly featured rotation'
      }).then(function(r){
        try{if(cb)cb(!r||!r.error,(!r||!r.error)?(r&&r.data):((r.error&&r.error.message)||'Forbidden'));}catch(e){if(cb)cb(false,'Forbidden');}
      }).catch(function(){if(cb)cb(false,'Forbidden');});
    }catch(e){if(cb)cb(false,'Forbidden');}
  }
  function engineBFindFilmRollCopy(takenAtIso,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(null);return;}
      client.from(hangoutTable()).select('id').eq('user_id',session.user.id).eq('taken_at',takenAtIso).maybeSingle().then(function(r){
        try{cb((r&&!r.error&&r.data)||null);}catch(e){cb(null);}
      }).catch(function(){cb(null);});
    }catch(e){try{cb(null);}catch(_){}}
  }
  function engineBInsertFilmRoll(row,cb){
    try{
      if(!client||!session||typeof cb!=='function'){if(cb)cb(false,'Cloud not ready.');return;}
      client.from(hangoutTable()).insert(row).then(function(r){
        try{if(cb)cb(!r||!r.error,(!r||!r.error)?true:((r.error&&r.error.message)||'Save failed'));}catch(e){if(cb)cb(false,'Save failed');}
      }).catch(function(){if(cb)cb(false,'Save failed');});
    }catch(e){if(cb)cb(false,'Save failed');}
  }

  window.EtieCloud={
    init:init, signInWithGoogle:signInWithGoogle, signOut:signOut,
    push:push, pull:pull, status:status,
    pullPins:pullPins, pushPin:pushPin, deletePin:deletePin,
    pushHookMessage:pushHookMessage, subscribeHookChat:subscribeHookChat,
    fetchProfile:fetchProfile, fetchOwnProfile:fetchOwnProfile, redeemInvite:redeemInvite,
    pushHangoutLog:pushHangoutLog, fetchHookLogs:fetchHookLogs, fetchUserLogs:fetchUserLogs, updateHangoutLog:updateHangoutLog, fetchTaggedLogs:fetchTaggedLogs,
    fetchMyMemories:fetchMyMemories, fetchMyMemoriesAll:fetchMyMemoriesAll, _invalidateMemCache:_invalidateMemCache, deleteHangoutLog:deleteHangoutLog, searchPeople:searchPeople,
    fetchConnections:fetchConnections, exactMatchUser:exactMatchUser, tagUser:tagUser,
    respondToTag:respondToTag, fetchPendingTags:fetchPendingTags, fetchMemoryTags:fetchMemoryTags,
    acceptHookConnection:acceptHookConnection,
    getOrCreateDirectThread:getOrCreateDirectThread, fetchThreadMessages:fetchThreadMessages,
    sendThreadMessage:sendThreadMessage, fetchMyThreads:fetchMyThreads, subscribeThread:subscribeThread,
    reportMemory:reportMemory, blockUser:blockUser, unblockUser:unblockUser, fetchReports:fetchReports,
    fetchDisplayNames:fetchDisplayNames,
    searchProfiles:searchProfiles,
    searchProfilesFuzzy:searchProfilesFuzzy,
    cancelTag:cancelTag,
    isChallengesEnabled:isChallengesEnabled, isChallengesAllowed:isChallengesAllowed,
    fetchChallenges:fetchChallenges, createChallenge:createChallenge, inviteToChallenge:inviteToChallenge,
    respondToChallengeInvite:respondToChallengeInvite, fetchChallengeMembers:fetchChallengeMembers,
    startChallenge:startChallenge, fetchChallengeEntries:fetchChallengeEntries, addChallengeEntry:addChallengeEntry,
    submitVote:submitVote, fetchChallengeResults:fetchChallengeResults, fetchChallengeEntryMemories:fetchChallengeEntryMemories,
    closeChallenge:closeChallenge, deleteChallenge:deleteChallenge, recordDemoItem:recordDemoItem, fetchAllowlist:fetchAllowlist,
    saveEntry:saveEntry, unsaveEntry:unsaveEntry, fetchEntrySaves:fetchEntrySaves,
    addReaction:addReaction, removeReaction:removeReaction, fetchReactions:fetchReactions,
    addComment:addComment, fetchComments:fetchComments,
    beenHere:beenHere, fetchBeenHere:fetchBeenHere,
    nominateTheme:nominateTheme, fetchNominations:fetchNominations,
    reportEntry:reportEntry,
    addToAllowlist:addToAllowlist, toggleFeatureFlag:toggleFeatureFlag, seedChallenge:seedChallenge,
    resetDemoData:resetDemoData, resetChallengeDemo:resetDemoData, removeDemo:removeDemo,
    createQuestion:createQuestion, insertAnswer:insertAnswer, getLatestAnswer:getLatestAnswer,
    reportQuestion:reportQuestion, fetchMyQuestions:fetchMyQuestions, fetchMyVersions:fetchMyVersions,
    fetchReportedQuestions:fetchReportedQuestions, fetchAnswerMetrics:fetchAnswerMetrics,
    confirmHangout:confirmHangout, markPopupSeen:markPopupSeen, checkHangoutConfirmation:checkHangoutConfirmation,
    fetchMyConfirmations:fetchMyConfirmations,
    pushSidequest:pushSidequest, fetchSidequest:fetchSidequest, clearSidequest:clearSidequest, fetchAllSidequests:fetchAllSidequests, deleteSidequest:deleteSidequest, fetchActiveChallenges:fetchActiveChallenges, fetchChallenge:fetchChallenge, fetchChallengeEntries:fetchChallengeEntries, fetchVotesForChallenge:fetchVotesForChallenge, voteOnEntry:voteOnEntry, fetchMySidequestEntries:fetchMySidequestEntries, reportChallengeEntry:reportChallengeEntry, fetchChallengeReports:fetchChallengeReports, fetchBlockedUsers:fetchBlockedUsers, createChallengeFromMemory:createChallengeFromMemory, addEntryFromMemory:addEntryFromMemory, pushFutureNote:pushFutureNote, fetchFutureNote:fetchFutureNote,
    syncProfile:syncProfile, pushSharedRequest:pushSharedRequest, pushSharedMessage:pushSharedMessage, pushSharedMeetup:pushSharedMeetup,
    pushSharedReview:pushSharedReview, pushSharedReport:pushSharedReport,
    uploadPhoto:uploadPhoto,
    deletePhoto:deletePhoto,
    pullShared:pullShared, subscribeReviews:subscribeReviews, subscribeReports:subscribeReports,
    engineBTick:engineBTick, engineBJoinLobby:engineBJoinLobby, engineBLeaveLobby:engineBLeaveLobby,
    engineBSubmitEntry:engineBSubmitEntry, engineBCastVote:engineBCastVote, engineBFinalizeWeek:engineBFinalizeWeek,
    engineBMyPoints:engineBMyPoints, engineBFetchSeasons:engineBFetchSeasons, engineBFetchWeeks:engineBFetchWeeks, engineBFetchLobbyCounts:engineBFetchLobbyCounts,
    engineBFetchMyLobby:engineBFetchMyLobby, engineBFetchMyVotes:engineBFetchMyVotes, engineBFetchMyEntry:engineBFetchMyEntry, engineBFetchCrowns:engineBFetchCrowns,
    engineBFetchPublicEntries:engineBFetchPublicEntries, engineBFetchPlaces:engineBFetchPlaces,
    engineBFetchPlaceReveals:engineBFetchPlaceReveals, engineBFetchStandings:engineBFetchStandings, engineBUploadPhoto:engineBUploadPhoto, engineBPhotoUrls:engineBPhotoUrls,
    engineBFetchRarityProfiles:engineBFetchRarityProfiles, engineBFetchEntryCounts:engineBFetchEntryCounts, engineBFetchScores:engineBFetchScores, engineBFetchAllScores:engineBFetchAllScores,
    engineBFetchMyEntries:engineBFetchMyEntries, engineBSetFeaturedSpots:engineBSetFeaturedSpots,
    engineBFindFilmRollCopy:engineBFindFilmRollCopy, engineBInsertFilmRoll:engineBInsertFilmRoll,
    getClient:function(){return client;}, getSession:function(){return session;}, isSharedOn:isSharedOn
  };
  document.addEventListener('DOMContentLoaded',init);
})();
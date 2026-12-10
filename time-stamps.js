// Living Film Roll - time stamps.
// Single source of wording, windows, colours and icons. Loaded before app.js.
// No emoji: icons are inline SVG path data, stroked at 1.6px by CSS.
(function(root){
  var TIME_STAMPS=[
    {id:'bad_decision',start:0,   end:299, label:'do i smell a bad decision?', short:'bad decision', token:'--stamp-1', icon:'moon'},
    {id:'early_birdy', start:300, end:419, label:'early birdy time',            short:'early birdy', token:'--stamp-2', icon:'sunrise'},
    {id:'early_hours', start:420, end:719, label:'early hours',                short:'early hours', token:'--stamp-3', icon:'sun'},
    {id:'lunch',       start:720, end:839, label:'lunchtime adventures',       short:'lunch',       token:'--stamp-4', icon:'plate'},
    {id:'cuppa',       start:840, end:1019,label:'a cuppa in honour of lizzy', short:'cuppa',       token:'--stamp-5', icon:'teacup'},
    {id:'happy_hour',  start:1020,end:1199,label:'happy hour duh',             short:'happy hour',  token:'--stamp-6', icon:'cocktail'},
    {id:'spoons',      start:1200,end:1439,label:'i love spoons spoons spoons',short:'spoons',      token:'--stamp-7', icon:'pint'}
  ];
  var ICONS={
    moon:'<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>',
    sunrise:'<path d="M4 18h16"/><path d="M12 3v4"/><path d="M5.6 8.6l2.8 2.8"/><path d="M18.4 8.6l-2.8 2.8"/><path d="M8 18a4 4 0 0 1 8 0"/>',
    sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
    plate:'<circle cx="13" cy="12" r="7"/><circle cx="13" cy="12" r="3.2"/><path d="M5 4v6a2 2 0 0 0 2 2v8"/><path d="M3 4v4"/>',
    teacup:'<path d="M5 10h11v4a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5v-4Z"/><path d="M16 11h2a2 2 0 0 1 0 4h-2"/><path d="M4 21h13"/><path d="M8 6c0-1 1-1 1-2M12 6c0-1 1-1 1-2"/>',
    cocktail:'<path d="M4 5h16l-8 8-8-8Z"/><path d="M12 13v6"/><path d="M8 21h8"/><circle cx="17" cy="7" r="1.2"/>',
    pint:'<path d="M7 3h9l1.3 16.2a2 2 0 0 1-2 2.1H7.7a2 2 0 0 1-2-2.1L7 3Z"/><path d="M7.3 8h8.4"/><path d="M8 12h7"/>',
    city:'<path d="M3 21h18"/><path d="M5 21V8l5-3v16"/><path d="M10 21V11l5-3v13"/><path d="M15 21V9l4 2v10"/><path d="M7 11h1M7 14h1M12 14h1M17 13h1"/>',
    bolt:'<path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z"/>',
    camera:'<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/>',
    canister:'<rect x="6" y="4" width="12" height="16" rx="3"/><path d="M6 8h12"/><path d="M9 4V2h6v2"/><path d="M10 12h4M10 16h4"/>'
  };
  function normalize(mins){ mins=Math.floor(Number(mins)||0)%1440; return mins<0?mins+1440:mins; }
  function stampIdForMinutes(mins){
    mins=normalize(mins);
    for(var i=0;i<TIME_STAMPS.length;i++){
      var s=TIME_STAMPS[i];
      if(mins>=s.start&&mins<=s.end)return s.id;
    }
    return null;
  }
  // takenAtISO plus the capture offset when known. Without an offset the
  // viewer's usual time zone is used.
  function stampIdFor(takenAtISO, offsetMinutes){
    var d=new Date(takenAtISO);
    if(isNaN(d.getTime()))return null;
    if(offsetMinutes==null||isNaN(offsetMinutes)){
      return stampIdForMinutes(d.getHours()*60+d.getMinutes());
    }
    var wall=new Date(d.getTime()+Number(offsetMinutes)*60000);
    return stampIdForMinutes(wall.getUTCHours()*60+wall.getUTCMinutes());
  }
  function byId(id){
    for(var i=0;i<TIME_STAMPS.length;i++)if(TIME_STAMPS[i].id===id)return TIME_STAMPS[i];
    return null;
  }
  root.ETIE_TIME_STAMPS={
    TIME_STAMPS:TIME_STAMPS, ICONS:ICONS,
    stampIdForMinutes:stampIdForMinutes, stampIdFor:stampIdFor, byId:byId
  };
})(typeof window!=='undefined'?window:this);

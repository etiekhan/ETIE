// Run with: jsc tests/time-stamps.test.js   (from the project root)
// jsc is the JavaScriptCore shell shipped with macOS. Plain load() + assertions.
load('time-stamps.js');
var T=ETIE_TIME_STAMPS;
var fails=[];
function eq(name,got,want){ if(got!==want)fails.push(name+': got '+got+' want '+want); }

// ---- boundaries (inclusive start, full 24h coverage) ----
eq('04:59', T.stampIdForMinutes(4*60+59), 'bad_decision');
eq('05:00', T.stampIdForMinutes(5*60+0),  'early_birdy');
eq('06:59', T.stampIdForMinutes(6*60+59), 'early_birdy');
eq('07:00', T.stampIdForMinutes(7*60+0),  'early_hours');
eq('11:59', T.stampIdForMinutes(11*60+59),'early_hours');
eq('12:00', T.stampIdForMinutes(12*60+0), 'lunch');
eq('13:59', T.stampIdForMinutes(13*60+59),'lunch');
eq('14:00', T.stampIdForMinutes(14*60+0), 'cuppa');
eq('16:59', T.stampIdForMinutes(16*60+59),'cuppa');
eq('17:00', T.stampIdForMinutes(17*60+0), 'happy_hour');
eq('19:59', T.stampIdForMinutes(19*60+59),'happy_hour');
eq('20:00', T.stampIdForMinutes(20*60+0), 'spoons');
eq('23:59', T.stampIdForMinutes(23*60+59),'spoons');
eq('00:00', T.stampIdForMinutes(0),       'bad_decision');

// ---- every minute of the day has exactly one stamp ----
for(var m=0;m<1440;m++){ if(!T.stampIdForMinutes(m))fails.push('gap at minute '+m); }
if(T.TIME_STAMPS.length!==7)fails.push('expected 7 stamps, got '+T.TIME_STAMPS.length);
T.TIME_STAMPS.forEach(function(s){
  if(!T.ICONS[s.icon])fails.push('missing icon '+s.icon+' for '+s.id);
  if(!/^--stamp-[1-7]$/.test(s.token))fails.push('bad token '+s.token+' for '+s.id);
});

// ---- photo with a time zone offset: 15:30Z at +08:00 is 23:30 in Hong Kong ----
eq('offset +08:00', T.stampIdFor('2026-12-05T15:30:00Z', 480), 'spoons');
// 15:30Z at -05:00 is 10:30 in New York
eq('offset -05:00', T.stampIdFor('2026-12-05T15:30:00Z', -300), 'early_hours');

// ---- photo with no EXIF / no offset: fall back to the device time zone ----
var d=new Date('2026-12-05T15:30:00Z');
eq('no offset uses device tz', T.stampIdFor('2026-12-05T15:30:00Z', null), T.stampIdForMinutes(d.getHours()*60+d.getMinutes()));

// ---- manual edit: the form value is device wall time, offset derived from it ----
var manual=new Date(2026,11,5,23,30,0);
eq('manual edit 23:30', T.stampIdFor(manual.toISOString(), -manual.getTimezoneOffset()), 'spoons');

// ---- unusable date ----
eq('invalid date', T.stampIdFor('not-a-date', null), null);

if(fails.length){ print('FAIL\n'+fails.join('\n')); quit(1); }
print('PASS: all time-stamp tests ('+T.TIME_STAMPS.length+' stamps, 1440 minutes covered)');

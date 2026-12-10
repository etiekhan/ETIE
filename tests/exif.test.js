// Run with: jsc tests/exif.test.js   (from the project root)
// Loads app.js with DOM stubs, then feeds it synthetic JPEG EXIF segments.
var window={};
var document={addEventListener:function(){},getElementById:function(){return null;},
  createElement:function(){return {style:{},classList:{add:function(){},remove:function(){}},appendChild:function(){}};},
  querySelector:function(){return null;},body:{appendChild:function(){}}};
var localStorage={getItem:function(){return null;},setItem:function(){},removeItem:function(){}};
var navigator={language:'en-US',userAgent:'jsc'};
load('app.js');

var fails=[];
function eq(name,got,want){ if(got!==want)fails.push(name+': got '+JSON.stringify(got)+' want '+JSON.stringify(want)); }

// Build a minimal JPEG: SOI + APP1(Exif) + TIFF with IFD0 -> Exif IFD.
function makeExifJpeg(dateStr, offStr, little){
  if(little===undefined)little=true;
  var dateBytes=dateStr.length+1;
  var offBytes=offStr?offStr.length+1:0;
  var exifIfdAt=26;                      // 8 header + 18 IFD0
  var dataAt=exifIfdAt+2+24+4;           // after Exif IFD with 2 entries
  var tiffLen=dataAt+dateBytes+offBytes;
  var app1Len=2+6+tiffLen;
  var total=12+tiffLen;
  var buf=new ArrayBuffer(total), v=new DataView(buf), b0=12;
  v.setUint16(0,0xFFD8,false);
  v.setUint8(2,0xFF); v.setUint8(3,0xE1);
  v.setUint16(4,app1Len,false);
  [0x45,0x78,0x69,0x66,0,0].forEach(function(b,i){v.setUint8(6+i,b);});
  var set16=function(o,x){v.setUint16(o,x,little);};
  var set32=function(o,x){v.setUint32(o,x,little);};
  v.setUint8(b0,little?0x49:0x4D); v.setUint8(b0+1,little?0x49:0x4D);
  set16(b0+2,42); set32(b0+4,8);
  var ifd0=b0+8; set16(ifd0,1);
  var e=ifd0+2;
  set16(e,0x8769); set16(e+2,4); set32(e+4,1); set32(e+8,exifIfdAt); set32(e+12,0);
  var ex=b0+exifIfdAt;
  set16(ex,offStr?2:1);
  var e1=ex+2;
  set16(e1,0x9003); set16(e1+2,2); set32(e1+4,dateBytes); set32(e1+8,dataAt);
  if(offStr){
    var e2=e1+12;
    set16(e2,0x9011); set16(e2+2,2); set32(e2+4,offBytes); set32(e2+8,dataAt+dateBytes);
    set32(e2+12,0);
  }else{
    set32(e1+12,0);
  }
  for(var i=0;i<dateBytes;i++)v.setUint8(b0+dataAt+i,i<dateStr.length?dateStr.charCodeAt(i):0);
  if(offStr)for(var j=0;j<offBytes;j++)v.setUint8(b0+dataAt+dateBytes+j,j<offStr.length?offStr.charCodeAt(j):0);
  return {view:v,base:b0};
}

// 1. offset present (+08:00): 23:30 Hong Kong = 15:30 UTC
var a=makeExifJpeg('2026:12:05 23:30:00','+08:00',true);
var ra=exifReadDate(a.view,a.base);
eq('offset takenAt', ra&&ra.takenAt, '2026-12-05T15:30:00.000Z');
eq('offset minutes', ra&&ra.offsetMinutes, 480);

// 2. negative offset (-05:00)
var b=makeExifJpeg('2026:12:05 10:30:00','-05:00',true);
var rb=exifReadDate(b.view,b.base);
eq('negative offset takenAt', rb&&rb.takenAt, '2026-12-05T15:30:00.000Z');
eq('negative offset minutes', rb&&rb.offsetMinutes, -300);

// 3. big-endian EXIF
var c=makeExifJpeg('2026:12:05 23:30:00','+08:00',false);
var rc=exifReadDate(c.view,c.base);
eq('big endian takenAt', rc&&rc.takenAt, '2026-12-05T15:30:00.000Z');
eq('big endian offset', rc&&rc.offsetMinutes, 480);

// 4. no offset: interpreted in the device's usual time zone
var d=makeExifJpeg('2026:12:05 23:30:00',null,true);
var rd=exifReadDate(d.view,d.base);
eq('no offset takenAt', rd&&rd.takenAt, new Date(2026,11,5,23,30,0).toISOString());
eq('no offset minutes', rd&&rd.offsetMinutes, null);

// 5. no EXIF pointer at all -> null (screenshots, chat-app photos)
var buf=new ArrayBuffer(20), v=new DataView(buf);
v.setUint8(0,0x49);v.setUint8(1,0x49);v.setUint16(2,42,true);v.setUint32(4,8,true);v.setUint16(8,0,true);
eq('no exif pointer', exifReadDate(v,0), null);

if(fails.length){ print('FAIL\n'+fails.join('\n')); quit(1); }
print('PASS: EXIF tests (offset, negative offset, big endian, no offset, no EXIF)');

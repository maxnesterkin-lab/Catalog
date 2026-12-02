(function(root){
'use strict';
const photos = {
  "ASPIRE / BRUSKO": "dabbler minican-2 minican-3-pro minican-5-pro minican-6 vilter",
  "FOOSE": "rizz",
  "GEEKVAPE": "aegis-b60-boost-2 aegis-boost-3 aegis-hero-5 aegis-hero-q aegis-q-aq an-2 h45-classic h45-hero-2 sonder-q wenax-q-mini wenax-q-ultra wenax-q",
  "JOYETECH": "evio-box",
  "PLONQ": "meta-lite meta-smart",
  "RINCOE": "jellybox-nano-x jellybox-nano",
  "SMOANT": "knight-80 levin pasito-2 pasito-3",
  "SMOK": "novo-2x propod",
  "UWELL": "caliburn-gk2",
  "VAPORESSO": "apex armour-g armour-gs eco-nano luxe-q2-se luxe-q2 luxe-x-pro luxe-x2 luxe-xr-max-2 luxe-xr-max vibe-nano-pro vibe xros-2 xros-3-mini xros-3-nano xros-3 xros-4-mini xros-4-nano xros-4 xros-5-mini xros-5-nano xros-5 xros-6-mini xros-6 xros-cube xros-mini xros-pro-2 xros-pro xtra zero-2",
  "VOOPOO": "argus-g argus-g2-mini argus-p1-s argus-z vmate-e vmate-i2 vmate-i3 vmate-infinity-edition vmate-max vmate-mini vmate-pro-2 vmate-pro-power-edition vmate-pro vthru-pro",
};
function deviceModel(name){
 let s=String(name).split(/\s+(?:—|–|-)\s+/)[0].trim().toUpperCase().replace(/\s+/g," ").replace(/\s+\(3ML VERSION\)$/,"").replace(/\s+KIT$/,"").trim();
 const aliases={"AQ (AEGIS Q)":"AEGIS Q (AQ)","AEGIS B60 (AEGIS BOOST 2)":"AEGIS B60 (BOOST 2)","H45 (AEGIS HERO 2)":"H45 (HERO 2)","H45 CLASSIC (AEGIS HERO 2 CLASSIC)":"H45 CLASSIC","VMATE (INFINITY EDITION)":"VMATE INFINITY EDITION","VMATE PRO (POWER EDITION)":"VMATE PRO POWER EDITION","VTHRU PRO (ETERNITY EDITION)":"VTHRU PRO ETERNITY EDITION"};
 return aliases[s]||s;
}
function deviceSlug(s){return String(s).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");}
function devicePhotoFile(brand, model){
  const slug=deviceSlug(model);
  return (Object.hasOwn(photos,brand) ? photos[brand] : '').split(' ').includes(slug) ? deviceSlug(brand)+'--'+slug+'.webp' : null;
}
const api={deviceModel,devicePhotoFile};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else root.CatalogDeviceModels=api;
})(globalThis);

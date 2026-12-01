'use strict';

const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const normalize = value => value.normalize('NFKC').toUpperCase().replace(/\s+/gu, ' ').trim();

// Known brands in the existing catalog groups, including multiword names and collaboration labels.
const families = {
  'Альтернативный табак': 'ANGRY CHEW|ARQA|CORVUS|DRYMOST|DZEN|FJORD|HUSKY|ICEBURN|IZI|KENTUCKY|MONSTER CHEWER|ODENS TAR|PITBULL|PODGONKI|QVKS|RUSH|SIBERIA|SNAGS / SNAX|STELS|STIMORAL|SWAG|SWEDDISHOT|TOYZ|TRAVA|VOLT POWER|ZВЕРЬ|Айсберг (ICEBERG)|LOST MARY|LOOP',
  'Ароматизаторы': 'МОНО|ОЛД СКУЛЛ|ПОДГОНКИ|ANTAGONIST|AROMA BASE|BG BRYZGI|CHROME|DUALL|ELFLIQ x OGGO|FMO|FROST WIND|HUSKY|INFLV|JOYSTICK|LEGA|LOST MARY|MOLECULA|NARCOZ|OGGO x VLIQ|OGGO|PICK ME|RICK AND MORTY|ROLLUP|SCNDL|STEKLO|TOYZ|TRAVA|NUM НЯМ',
  'Жидкости': 'АУРА|ЛОГОТИП НЕ НАЙДЕН|НА ЧИЛЕ|ХОТСПОТ|ХУЛИГАН|BRUSKO|BRYZGI|CATACLYSM|CATSWILL|CHROME|COSMO Juice|CRAZY VAPE|CRAZY VIBE|DICH|DOCTOR GRIMES|DUALL|ELFLIQ x OGGO|FALCON|HOTSPOT|HUSKY|ICE FOX CATSWILL|MALASIAN & CATSWILL|MEW|MONSTERVAPOR|MORIARTY|NARCOZ|OGGO x VLIQ|OGGO|QVKS|RELL|RICK AND MORTY|SEVER|SKALA|SWONQ|TheDvizh|TIGER|TRAVA|VLIQ|WAKA|БАЙТ',
  'Комплектующие для систем': 'ASPIRE BRUSKO|GEEKVAPE|LOST VAPE|RINCOE|SMOANT|SMOK|VAPORESSO|VOOPOO|FOOSE|PLONQ|VANZA',
  'Одноразовые сигареты': 'AIRTOUCH|ARTERY|BJORN|BOSS BAR|BRUSKO|CAMOBAR|CNPT|CRZ|DOJO|DUALL|DUFT|ELFBAR|ESCOBAR|FALCON|FRUITS BULL|FUNKY LANDS x LOST MARY|FUNKY LANDS|GEEK BAR|GTMBAR|HALO Vapor|HOTSPOT|HQD|ICON|iFORCE|IGNITE|INSTABAR|IZI|JNR|JOYSTICK|KAOS|LAISKA|LOST MARY|LOST VAPE|MK (MIKING)|MOOI|ONU x SOTO|OUKITEL|PILLOW TALK x ICE CONTROL|PLONQ|PUFFMI|RELX|ROCK ME|SOLOBAR|SOTO|SUPERSENSE|SVL|TOPOL|UDN|UGOBAR|VAPENGIN|VAPORESSO|VERS|VOZOL|VUSE|WAKA|YCO|YOOZ|YOVO',
  'Табак и смеси для кальяна': 'BRUSKO|BLUR|Darkside',
};
const brands = Object.fromEntries(Object.entries(families).map(([category, names]) => [
  category, names.split('|').sort((a, b) => b.length - a.length),
]));
const prefix = /^(?:АРОМАТИЗАТОР ПИЩЕВОЙ |ТАБАК ЖЕВАТЕЛЬНЫЙ |НИКОТИНОВЫЕ ПЛАСТИНКИ |ЭНЕРГЕТИЧЕСКИЕ ПАУЧИ |КАРТРИДЖИ? |БЕЗНИКОТИНОВАЯ СМЕСЬ Д\/КАЛЬЯНА |ТАБАК Д\/КАЛЬЯНА )/u;

function groupTaxonomy(category, groupName) {
  if (category === 'Системы и устройства') {
    const [brand, line] = groupName.split(' — ', 2);
    return line ? { brand, line } : { brand: null, line: null };
  }
  const normalized = normalize(groupName).replace(prefix, '');
  const brand = brands[category]?.find(label => {
    const key = normalize(label);
    return normalized === key || normalized.startsWith(key + ' ') || normalized.startsWith(key + ' (');
  });
  if (!brand) return { brand: null, line: null };
  const display = groupName.replace(/\s+/gu, ' ').slice(normalize(groupName).length - normalized.length);
  const rest = display.slice(brand.length).trim();
  return { brand: brand === 'ASPIRE BRUSKO' ? 'ASPIRE / BRUSKO' : brand, line: rest || null };
}

function productTaxonomy(category, group, product, inferred = groupTaxonomy(category, group.name)) {
  return {
    brand: text(product.brand) ?? text(group.brand) ?? inferred.brand,
    line: text(product.line) ?? text(product.series) ?? text(group.line) ?? text(group.series) ?? inferred.line,
    series: text(product.series) ?? text(group.series) ?? inferred.line,
  };
}

module.exports = { groupTaxonomy, productTaxonomy };

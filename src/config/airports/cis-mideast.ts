import type { AirportCatalogueEntry } from './types.js';

export const CIS_AIRPORTS: readonly AirportCatalogueEntry[] = [
  {
    canonicalName: 'Yerevan',
    aliases: ['Ереван', 'Երևան'],
    iata: ['EVN'],
    default: 'EVN',
    country: 'AM',
  },
  {
    canonicalName: 'Tbilisi',
    aliases: ['Тбилиси', 'Тифлис', 'Tiflis'],
    iata: ['TBS'],
    default: 'TBS',
    country: 'GE',
  },
  {
    canonicalName: 'Baku',
    aliases: ['Баку', 'Bakı'],
    iata: ['GYD'],
    default: 'GYD',
    country: 'AZ',
  },
  {
    canonicalName: 'Almaty',
    aliases: ['Алматы', 'Алма-Ата', 'Alma-Ata'],
    iata: ['ALA'],
    default: 'ALA',
    country: 'KZ',
  },
  {
    canonicalName: 'Astana',
    aliases: ['Астана', 'Nur-Sultan', 'Нур-Султан'],
    iata: ['NQZ'],
    default: 'NQZ',
    country: 'KZ',
  },
  {
    canonicalName: 'Tashkent',
    aliases: ['Ташкент', 'Toshkent'],
    iata: ['TAS'],
    default: 'TAS',
    country: 'UZ',
  },
  {
    canonicalName: 'Bishkek',
    aliases: ['Бишкек', 'Frunze'],
    iata: ['FRU'],
    default: 'FRU',
    country: 'KG',
  },
  {
    canonicalName: 'Dushanbe',
    aliases: ['Душанбе'],
    iata: ['DYU'],
    default: 'DYU',
    country: 'TJ',
  },
  {
    canonicalName: 'Ashgabat',
    aliases: ['Ашхабад', 'Aşgabat'],
    iata: ['ASB'],
    default: 'ASB',
    country: 'TM',
  },
];

export const MIDDLE_EAST_AIRPORTS: readonly AirportCatalogueEntry[] = [
  {
    canonicalName: 'Tel Aviv',
    aliases: ['Тель-Авив', 'Tel-Aviv', 'Tel Aviv-Yafo'],
    iata: ['TLV'],
    default: 'TLV',
    country: 'IL',
  },
  {
    canonicalName: 'Dubai',
    aliases: ['Дубай', 'Dubayy'],
    iata: ['DXB'],
    default: 'DXB',
    country: 'AE',
  },
  {
    canonicalName: 'Abu Dhabi',
    aliases: ['Абу-Даби', 'Abu-Dhabi'],
    iata: ['AUH'],
    default: 'AUH',
    country: 'AE',
  },
  {
    canonicalName: 'Doha',
    aliases: ['Доха'],
    iata: ['DOH'],
    default: 'DOH',
    country: 'QA',
  },
  {
    canonicalName: 'Riyadh',
    aliases: ['Эр-Рияд', 'Er-Riyad'],
    iata: ['RUH'],
    default: 'RUH',
    country: 'SA',
  },
  {
    canonicalName: 'Amman',
    aliases: ['Амман'],
    iata: ['AMM'],
    default: 'AMM',
    country: 'JO',
  },
  {
    canonicalName: 'Cairo',
    aliases: ['Каир', 'Al-Qahirah'],
    iata: ['CAI'],
    default: 'CAI',
    country: 'EG',
  },
];

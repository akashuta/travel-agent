export type Iso3166Region =
  | 'Africa'
  | 'Americas'
  | 'Asia'
  | 'Europe'
  | 'Oceania'
  | 'Antarctica';

export type Iso3166Country = Readonly<{
  iso2: string;
  name: string;
  region: Iso3166Region;
}>;

const c = (iso2: string, name: string, region: Iso3166Region): Iso3166Country => ({
  iso2,
  name,
  region,
});

const AFRICA: readonly Iso3166Country[] = [
  c('DZ', 'Algeria', 'Africa'), c('AO', 'Angola', 'Africa'), c('BJ', 'Benin', 'Africa'),
  c('BW', 'Botswana', 'Africa'), c('BF', 'Burkina Faso', 'Africa'), c('BI', 'Burundi', 'Africa'),
  c('CV', 'Cabo Verde', 'Africa'), c('CM', 'Cameroon', 'Africa'),
  c('CF', 'Central African Republic', 'Africa'), c('TD', 'Chad', 'Africa'),
  c('KM', 'Comoros', 'Africa'), c('CG', 'Congo', 'Africa'),
  c('CD', 'Congo (Democratic Republic)', 'Africa'), c('CI', "Côte d'Ivoire", 'Africa'),
  c('DJ', 'Djibouti', 'Africa'), c('EG', 'Egypt', 'Africa'),
  c('GQ', 'Equatorial Guinea', 'Africa'), c('ER', 'Eritrea', 'Africa'),
  c('SZ', 'Eswatini', 'Africa'), c('ET', 'Ethiopia', 'Africa'),
  c('GA', 'Gabon', 'Africa'), c('GM', 'Gambia', 'Africa'), c('GH', 'Ghana', 'Africa'),
  c('GN', 'Guinea', 'Africa'), c('GW', 'Guinea-Bissau', 'Africa'),
  c('KE', 'Kenya', 'Africa'), c('LS', 'Lesotho', 'Africa'), c('LR', 'Liberia', 'Africa'),
  c('LY', 'Libya', 'Africa'), c('MG', 'Madagascar', 'Africa'), c('MW', 'Malawi', 'Africa'),
  c('ML', 'Mali', 'Africa'), c('MR', 'Mauritania', 'Africa'), c('MU', 'Mauritius', 'Africa'),
  c('YT', 'Mayotte', 'Africa'), c('MA', 'Morocco', 'Africa'),
  c('MZ', 'Mozambique', 'Africa'), c('NA', 'Namibia', 'Africa'), c('NE', 'Niger', 'Africa'),
  c('NG', 'Nigeria', 'Africa'), c('RE', 'Réunion', 'Africa'), c('RW', 'Rwanda', 'Africa'),
  c('SH', 'Saint Helena', 'Africa'), c('ST', 'Sao Tome and Principe', 'Africa'),
  c('SN', 'Senegal', 'Africa'), c('SC', 'Seychelles', 'Africa'),
  c('SL', 'Sierra Leone', 'Africa'), c('SO', 'Somalia', 'Africa'),
  c('ZA', 'South Africa', 'Africa'), c('SS', 'South Sudan', 'Africa'),
  c('SD', 'Sudan', 'Africa'), c('TZ', 'Tanzania', 'Africa'), c('TG', 'Togo', 'Africa'),
  c('TN', 'Tunisia', 'Africa'), c('UG', 'Uganda', 'Africa'),
  c('EH', 'Western Sahara', 'Africa'), c('ZM', 'Zambia', 'Africa'),
  c('ZW', 'Zimbabwe', 'Africa'),
];

const AMERICAS: readonly Iso3166Country[] = [
  c('AI', 'Anguilla', 'Americas'), c('AG', 'Antigua and Barbuda', 'Americas'),
  c('AR', 'Argentina', 'Americas'), c('AW', 'Aruba', 'Americas'),
  c('BS', 'Bahamas', 'Americas'), c('BB', 'Barbados', 'Americas'),
  c('BZ', 'Belize', 'Americas'), c('BM', 'Bermuda', 'Americas'),
  c('BO', 'Bolivia', 'Americas'), c('BQ', 'Bonaire, Sint Eustatius and Saba', 'Americas'),
  c('BR', 'Brazil', 'Americas'), c('VG', 'British Virgin Islands', 'Americas'),
  c('CA', 'Canada', 'Americas'), c('KY', 'Cayman Islands', 'Americas'),
  c('CL', 'Chile', 'Americas'), c('CO', 'Colombia', 'Americas'),
  c('CR', 'Costa Rica', 'Americas'), c('CU', 'Cuba', 'Americas'),
  c('CW', 'Curaçao', 'Americas'), c('DM', 'Dominica', 'Americas'),
  c('DO', 'Dominican Republic', 'Americas'), c('EC', 'Ecuador', 'Americas'),
  c('SV', 'El Salvador', 'Americas'), c('FK', 'Falkland Islands', 'Americas'),
  c('GF', 'French Guiana', 'Americas'), c('GL', 'Greenland', 'Americas'),
  c('GD', 'Grenada', 'Americas'), c('GP', 'Guadeloupe', 'Americas'),
  c('GT', 'Guatemala', 'Americas'), c('GY', 'Guyana', 'Americas'),
  c('HT', 'Haiti', 'Americas'), c('HN', 'Honduras', 'Americas'),
  c('JM', 'Jamaica', 'Americas'), c('MQ', 'Martinique', 'Americas'),
  c('MX', 'Mexico', 'Americas'), c('MS', 'Montserrat', 'Americas'),
  c('NI', 'Nicaragua', 'Americas'), c('PA', 'Panama', 'Americas'),
  c('PY', 'Paraguay', 'Americas'), c('PE', 'Peru', 'Americas'),
  c('PR', 'Puerto Rico', 'Americas'), c('BL', 'Saint Barthélemy', 'Americas'),
  c('KN', 'Saint Kitts and Nevis', 'Americas'), c('LC', 'Saint Lucia', 'Americas'),
  c('MF', 'Saint Martin (French part)', 'Americas'),
  c('PM', 'Saint Pierre and Miquelon', 'Americas'),
  c('VC', 'Saint Vincent and the Grenadines', 'Americas'),
  c('SX', 'Sint Maarten (Dutch part)', 'Americas'),
  c('SR', 'Suriname', 'Americas'), c('TT', 'Trinidad and Tobago', 'Americas'),
  c('TC', 'Turks and Caicos Islands', 'Americas'),
  c('US', 'United States', 'Americas'), c('UY', 'Uruguay', 'Americas'),
  c('VE', 'Venezuela', 'Americas'), c('VI', 'U.S. Virgin Islands', 'Americas'),
];

const ASIA: readonly Iso3166Country[] = [
  c('AF', 'Afghanistan', 'Asia'), c('AM', 'Armenia', 'Asia'),
  c('AZ', 'Azerbaijan', 'Asia'), c('BH', 'Bahrain', 'Asia'),
  c('BD', 'Bangladesh', 'Asia'), c('BT', 'Bhutan', 'Asia'),
  c('BN', 'Brunei Darussalam', 'Asia'), c('KH', 'Cambodia', 'Asia'),
  c('CN', 'China', 'Asia'), c('CY', 'Cyprus', 'Asia'),
  c('GE', 'Georgia', 'Asia'), c('HK', 'Hong Kong', 'Asia'),
  c('IN', 'India', 'Asia'), c('ID', 'Indonesia', 'Asia'),
  c('IR', 'Iran', 'Asia'), c('IQ', 'Iraq', 'Asia'),
  c('IL', 'Israel', 'Asia'), c('JP', 'Japan', 'Asia'),
  c('JO', 'Jordan', 'Asia'), c('KZ', 'Kazakhstan', 'Asia'),
  c('KW', 'Kuwait', 'Asia'), c('KG', 'Kyrgyzstan', 'Asia'),
  c('LA', "Lao People's Democratic Republic", 'Asia'),
  c('LB', 'Lebanon', 'Asia'), c('MO', 'Macao', 'Asia'),
  c('MY', 'Malaysia', 'Asia'), c('MV', 'Maldives', 'Asia'),
  c('MN', 'Mongolia', 'Asia'), c('MM', 'Myanmar', 'Asia'),
  c('NP', 'Nepal', 'Asia'), c('KP', 'North Korea', 'Asia'),
  c('OM', 'Oman', 'Asia'), c('PK', 'Pakistan', 'Asia'),
  c('PS', 'Palestine', 'Asia'), c('PH', 'Philippines', 'Asia'),
  c('QA', 'Qatar', 'Asia'), c('SA', 'Saudi Arabia', 'Asia'),
  c('SG', 'Singapore', 'Asia'), c('KR', 'South Korea', 'Asia'),
  c('LK', 'Sri Lanka', 'Asia'), c('SY', 'Syria', 'Asia'),
  c('TW', 'Taiwan', 'Asia'), c('TJ', 'Tajikistan', 'Asia'),
  c('TH', 'Thailand', 'Asia'), c('TL', 'Timor-Leste', 'Asia'),
  c('TR', 'Turkey', 'Asia'), c('TM', 'Turkmenistan', 'Asia'),
  c('AE', 'United Arab Emirates', 'Asia'), c('UZ', 'Uzbekistan', 'Asia'),
  c('VN', 'Viet Nam', 'Asia'), c('YE', 'Yemen', 'Asia'),
];

const EUROPE: readonly Iso3166Country[] = [
  c('AL', 'Albania', 'Europe'), c('AD', 'Andorra', 'Europe'),
  c('AT', 'Austria', 'Europe'), c('BY', 'Belarus', 'Europe'),
  c('BE', 'Belgium', 'Europe'), c('BA', 'Bosnia and Herzegovina', 'Europe'),
  c('BG', 'Bulgaria', 'Europe'), c('HR', 'Croatia', 'Europe'),
  c('CZ', 'Czechia', 'Europe'), c('DK', 'Denmark', 'Europe'),
  c('EE', 'Estonia', 'Europe'), c('FO', 'Faroe Islands', 'Europe'),
  c('FI', 'Finland', 'Europe'), c('FR', 'France', 'Europe'),
  c('DE', 'Germany', 'Europe'), c('GI', 'Gibraltar', 'Europe'),
  c('GR', 'Greece', 'Europe'), c('GG', 'Guernsey', 'Europe'),
  c('VA', 'Holy See', 'Europe'), c('HU', 'Hungary', 'Europe'),
  c('IS', 'Iceland', 'Europe'), c('IE', 'Ireland', 'Europe'),
  c('IM', 'Isle of Man', 'Europe'), c('IT', 'Italy', 'Europe'),
  c('JE', 'Jersey', 'Europe'), c('XK', 'Kosovo', 'Europe'),
  c('LV', 'Latvia', 'Europe'), c('LI', 'Liechtenstein', 'Europe'),
  c('LT', 'Lithuania', 'Europe'), c('LU', 'Luxembourg', 'Europe'),
  c('MT', 'Malta', 'Europe'), c('MD', 'Moldova', 'Europe'),
  c('MC', 'Monaco', 'Europe'), c('ME', 'Montenegro', 'Europe'),
  c('NL', 'Netherlands', 'Europe'), c('MK', 'North Macedonia', 'Europe'),
  c('NO', 'Norway', 'Europe'), c('PL', 'Poland', 'Europe'),
  c('PT', 'Portugal', 'Europe'), c('RO', 'Romania', 'Europe'),
  c('RU', 'Russia', 'Europe'), c('SM', 'San Marino', 'Europe'),
  c('RS', 'Serbia', 'Europe'), c('SK', 'Slovakia', 'Europe'),
  c('SI', 'Slovenia', 'Europe'), c('ES', 'Spain', 'Europe'),
  c('SJ', 'Svalbard and Jan Mayen', 'Europe'), c('SE', 'Sweden', 'Europe'),
  c('CH', 'Switzerland', 'Europe'), c('UA', 'Ukraine', 'Europe'),
  c('GB', 'United Kingdom', 'Europe'),
];

const OCEANIA: readonly Iso3166Country[] = [
  c('AS', 'American Samoa', 'Oceania'), c('AU', 'Australia', 'Oceania'),
  c('CX', 'Christmas Island', 'Oceania'), c('CC', 'Cocos (Keeling) Islands', 'Oceania'),
  c('CK', 'Cook Islands', 'Oceania'), c('FJ', 'Fiji', 'Oceania'),
  c('PF', 'French Polynesia', 'Oceania'), c('GU', 'Guam', 'Oceania'),
  c('KI', 'Kiribati', 'Oceania'), c('MH', 'Marshall Islands', 'Oceania'),
  c('FM', 'Micronesia (Federated States of)', 'Oceania'),
  c('NR', 'Nauru', 'Oceania'), c('NC', 'New Caledonia', 'Oceania'),
  c('NZ', 'New Zealand', 'Oceania'), c('NU', 'Niue', 'Oceania'),
  c('NF', 'Norfolk Island', 'Oceania'),
  c('MP', 'Northern Mariana Islands', 'Oceania'),
  c('PW', 'Palau', 'Oceania'), c('PG', 'Papua New Guinea', 'Oceania'),
  c('PN', 'Pitcairn', 'Oceania'), c('WS', 'Samoa', 'Oceania'),
  c('SB', 'Solomon Islands', 'Oceania'), c('TK', 'Tokelau', 'Oceania'),
  c('TO', 'Tonga', 'Oceania'), c('TV', 'Tuvalu', 'Oceania'),
  c('VU', 'Vanuatu', 'Oceania'), c('WF', 'Wallis and Futuna', 'Oceania'),
];

const ANTARCTICA: readonly Iso3166Country[] = [
  c('AQ', 'Antarctica', 'Antarctica'),
  c('BV', 'Bouvet Island', 'Antarctica'),
  c('TF', 'French Southern Territories', 'Antarctica'),
  c('HM', 'Heard Island and McDonald Islands', 'Antarctica'),
  c('GS', 'South Georgia and the South Sandwich Islands', 'Antarctica'),
];

export const ISO_3166_COUNTRIES: readonly Iso3166Country[] = [
  ...AFRICA, ...AMERICAS, ...ASIA, ...EUROPE, ...OCEANIA, ...ANTARCTICA,
];
